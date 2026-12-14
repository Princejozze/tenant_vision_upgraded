// =========================================================================
// pesapal-ipn — the notification that actually grants a plan.
//
// Pesapal calls this when a transaction changes state. It is PUBLIC: it is
// deployed with JWT verification off, because Pesapal's servers have no
// Supabase session. That makes it the one endpoint in the system a stranger can
// reach, so it is written on the assumption that whoever is calling it is lying.
//
// WHAT MAKES THAT SAFE: the notification body is treated as a hint, never as
// evidence. All it is used for is to look up an order. Whether that order was
// paid is then asked of Pesapal directly, over an authenticated call, using the
// credentials only this function holds. A forged notification therefore buys
// nothing — the worst it can do is make us ask Pesapal about an order that was
// never paid, and be told so.
//
// THE GRANT is confirm_subscription_order (migration 0025): one transaction
// that locks the order, refuses an order already confirmed, refuses a sandbox
// order (unless ALLOW_SANDBOX_GRANTS=true on staging), refuses an amount that
// is not the order's, and only then marks it completed and extends the plan.
// The order and the plan change together or not at all.
//
// IDEMPOTENT: Pesapal retries until it gets a 200, and a person can also be
// redirected back before the notification lands. An order that already carries
// confirmed_at is never extended twice. If Pesapal later reports it REVERSED,
// that is recorded loudly for a person to review — it is not undone
// automatically, because a reversal is a dispute, and a dispute is a
// conversation before it is a downgrade. Likewise an order closed unpaid after
// 24 hours (billing_housekeeping, migration 0023) that is paid afterwards is
// flagged PAID AFTER CLOSE, not granted: admin_grant_plan() is the repair.
//
// THE REPLY is the one Pesapal documents: it echoes orderNotificationType,
// orderTrackingId and orderMerchantReference, with status 200 (received) or
// 500 (try again). Internal error text never goes into it.
// =========================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2';

/**
 * PESAPAL_ENV, read strictly: "live" or "sandbox", unset means sandbox, and
 * anything else refuses to run instead of quietly meaning sandbox.
 */
function readEnv(name: string): { env: 'live' | 'sandbox'; error: string | null } {
  const raw = (Deno.env.get(name) ?? '').trim();
  if (raw === '' || raw === 'sandbox') return { env: 'sandbox', error: null };
  if (raw === 'live') return { env: 'live', error: null };
  return { env: 'sandbox', error: `${name} must be "live" or "sandbox"; refusing to guess.` };
}

const { env: ENV, error: ENV_ERROR } = readEnv('PESAPAL_ENV');
const BASE = ENV === 'live'
  ? 'https://pay.pesapal.com/v3'
  : 'https://cybqa.pesapal.com/pesapalv3';

/** Staging only. Anything other than exactly 'true' leaves sandbox grants off. */
const ALLOW_SANDBOX_GRANTS = Deno.env.get('ALLOW_SANDBOX_GRANTS') === 'true';

/** A real notification is a few hundred bytes. */
const MAX_BODY_BYTES = 16 * 1024;

/** How long any one Pesapal call may take before we stop waiting for it. */
const GATEWAY_TIMEOUT_MS = 15_000;

/**
 * A Pesapal call, with a distinction that matters here.
 *
 * `strict` throws on anything wrong, including an error object returned inside
 * a 200 — right for RequestToken, where an error means we cannot proceed.
 *
 * Without it, only real transport failures throw. That is what
 * GetTransactionStatus needs: for an order that simply has not been paid yet,
 * Pesapal answers 200 with an error object reading "Pending Payment". Treating
 * that as an exception made this function return 500 for the most ordinary
 * outcome there is, so Pesapal would have retried a merely-unpaid order until
 * it gave up. A pending payment is a status, not a failure.
 */
async function pesapal(path: string, init: RequestInit, strict = true) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  });
  const text = await res.text();
  let data: any;
  try { data = JSON.parse(text); } catch { throw new Error(`Pesapal non-JSON (${res.status}): ${text.slice(0, 200)}`); }

  // A transport or auth failure is worth retrying and always throws.
  if (!res.ok) {
    const msg = data?.error?.message ?? data?.message ?? text.slice(0, 200);
    throw new Error(`Pesapal ${path}: ${msg}`);
  }
  if (strict && data?.error) {
    throw new Error(`Pesapal ${path}: ${data.error.message ?? JSON.stringify(data.error)}`);
  }
  return data;
}

async function getToken() {
  const data = await pesapal('/api/Auth/RequestToken', {
    method: 'POST',
    body: JSON.stringify({
      consumer_key: Deno.env.get('PESAPAL_CONSUMER_KEY'),
      consumer_secret: Deno.env.get('PESAPAL_CONSUMER_SECRET'),
    }),
  });
  if (!data.token) throw new Error('Pesapal did not return a token.');
  return data.token as string;
}

/** A string or number field as trimmed text, capped; anything else is ''. */
function clip(v: unknown, max = 100): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '';
}

/** The amount Pesapal reported, or null if it did not report a usable one. */
function parseAmount(v: unknown): number | null {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** The request body as text, or null if it is bigger than `max` bytes. */
async function readCapped(req: Request, max: number): Promise<string | null> {
  const declared = Number(req.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return '';

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

type Notice = { trackingId: string; reference: string; type: string; tooLarge?: boolean };

/** Pesapal sends these on the query string, and sometimes in a JSON body. */
async function readNotification(req: Request): Promise<Notice> {
  const url = new URL(req.url);
  const n: Notice = {
    trackingId: clip(url.searchParams.get('OrderTrackingId')),
    reference: clip(url.searchParams.get('OrderMerchantReference')),
    type: clip(url.searchParams.get('OrderNotificationType'), 40),
  };

  if (!n.trackingId || !n.reference) {
    const raw = await readCapped(req, MAX_BODY_BYTES);
    if (raw === null) return { ...n, tooLarge: true };
    try {
      const body = JSON.parse(raw);
      if (body && typeof body === 'object') {
        n.trackingId = n.trackingId || clip(body.OrderTrackingId);
        n.reference = n.reference || clip(body.OrderMerchantReference);
        n.type = n.type || clip(body.OrderNotificationType, 40);
      }
    } catch { /* not JSON — the query string was all there was */ }
  }
  return n;
}

/**
 * The reply Pesapal documents: the notification echoed back, and status 200
 * ("received, stop") or 500 ("try again"). `message` is ours, and generic.
 */
function reply(n: Notice, httpStatus: number, message: string) {
  return new Response(
    JSON.stringify({
      orderNotificationType: n.type || 'IPNCHANGE',
      orderTrackingId: n.trackingId,
      orderMerchantReference: n.reference,
      status: httpStatus === 200 ? 200 : 500,
      message,
    }),
    { status: httpStatus, headers: { 'Content-Type': 'application/json' } },
  );
}

/**
 * Pesapal reports something about a SETTLED order that a person has to look
 * at: a completed order now reversed (or failed), or an order closed unpaid by
 * billing_housekeeping() (migration 0023) that has since been paid.
 *
 * Recorded where a person will see it — the order's gateway_note, a row in
 * gateway_callbacks, and the function log — and nothing else. No plan is taken
 * away or handed out automatically. Returns false only if nothing could be
 * recorded, so Pesapal is asked to try again.
 */
async function flagForReview(
  admin: any, order: any, n: Notice, label: string, explanation: string,
  statusCode: number, description: string, status: any,
): Promise<boolean> {
  // Once is enough: Pesapal may notify again, and each replay would otherwise
  // add another row.
  if (String(order.gateway_note ?? '').startsWith(label)) return true;

  const message =
    `${label} — review manually. Pesapal reports status_code ${statusCode}` +
    `${description ? ` (${description})` : ''} for this order, ${explanation}`;
  console.error(`PESAPAL ${label}`, {
    order: order.id, user: order.user_id, reference: n.reference, trackingId: n.trackingId, statusCode,
  });

  const { error: noteErr } = await admin
    .from('subscription_orders')
    .update({ gateway_note: `${message} Previous note: ${order.gateway_note ?? '—'}`.slice(0, 500) })
    .eq('id', order.id);
  if (noteErr) {
    console.error('could not flag the order', noteErr);
    return false;
  }

  const { error: logErr } = await admin.from('gateway_callbacks').insert({
    provider: 'pesapal',
    environment: ENV,
    reference: n.reference,
    txn_id: n.trackingId,
    status_text: (description || `status_code ${statusCode}`).slice(0, 40),
    payload: {
      status_code: statusCode,
      payment_status_description: clip(status?.payment_status_description, 40),
      amount: clip(status?.amount, 20),
      currency: clip(status?.currency, 8),
      payment_method: clip(status?.payment_method, 60),
      confirmation_code: clip(status?.confirmation_code, 60),
      created_date: clip(status?.created_date, 40),
    },
    note: message.slice(0, 500),
  });
  // The order's note already carries it; a missing log row is not worth a retry.
  if (logErr) console.error('could not log the reversal', logErr);
  return true;
}

async function handle(n: Notice): Promise<Response> {
  if (n.tooLarge) return reply(n, 413, 'payload too large');
  if (!n.trackingId || !n.reference) {
    return reply(n, 400, 'Missing OrderTrackingId or OrderMerchantReference.');
  }
  if (ENV_ERROR) {
    console.error('pesapal-ipn:', ENV_ERROR);
    return reply(n, 503, 'not configured');
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // Look the order up by BOTH values. The pair has to match an order we created,
  // which is a cheap way to throw out a notification naming an order that is not
  // ours before spending a call on it.
  const { data: order, error: findErr } = await admin
    .from('subscription_orders')
    .select('id, user_id, amount, status, confirmed_at, environment, merchant_reference, gateway_note')
    .eq('merchant_reference', n.reference)
    .eq('pesapal_tracking_id', n.trackingId)
    .eq('provider', 'pesapal')
    .maybeSingle();

  if (findErr) {
    // Not "unknown order": answering 200 to a database hiccup would tell
    // Pesapal to stop retrying a notification we never processed.
    console.error('order lookup failed', findErr);
    return reply(n, 500, 'db');
  }
  if (!order) {
    console.warn('IPN for an unknown order', { reference: n.reference, trackingId: n.trackingId });
    // 200 on purpose: this is not Pesapal's fault and retrying will not help.
    return reply(n, 200, 'unknown order, ignored');
  }

  // The only thing that decides whether money arrived.
  const token = await getToken();
  const status = await pesapal(
    `/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(n.trackingId)}`,
    { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
    false,   // an unpaid order answers with an error body; read it, do not throw
  );

  // status_code is the field Pesapal documents and the one reliably present:
  //   1 COMPLETED   2 FAILED   3 REVERSED   0 nothing paid yet
  //
  // Reading the prose instead is a trap. An order the customer has not paid yet
  // answers "Pending Payment", and a tracking id Pesapal does not recognise
  // answers "Invalid order id provided" — matching either against "invalid" or
  // "failed" marks a perfectly live order dead while the customer is still
  // typing their PIN.
  const statusCode = Number(status?.status_code ?? 0);
  const description = clip(status?.payment_status_description, 40).toLowerCase();
  const gatewayError = clip(status?.error?.message, 200) || null;

  const isCompleted = statusCode === 1 || description === 'completed';
  const isReversed = statusCode === 3 || description === 'reversed';
  const isFailed = statusCode === 2 || isReversed || description === 'failed';

  const detail = [status?.payment_method, status?.confirmation_code, status?.description, gatewayError]
    .map((v) => clip(v, 120)).filter(Boolean).join(' · ').slice(0, 300) || null;

  // --- already settled: the only news left needs a person -----------------
  if (order.confirmed_at) {
    let label = '';
    let explanation = '';
    if (order.status === 'completed' && isFailed) {
      label = isReversed ? 'REVERSED' : 'FAILED AFTER COMPLETION';
      explanation = `which was confirmed ${order.confirmed_at}. The plan was NOT changed automatically.`;
    } else if (order.status !== 'completed' && isCompleted) {
      // Closed unpaid after 24 hours (status 'cancelled'), then paid.
      label = 'PAID AFTER CLOSE';
      explanation = `which was closed as ${order.status} on ${order.confirmed_at}. No plan was granted; ` +
        'if the money arrived, grant it with admin_grant_plan().';
    }
    if (label) {
      const recorded = await flagForReview(admin, order, n, label, explanation, statusCode, description, status);
      if (!recorded) return reply(n, 500, 'db');
      return reply(n, 200, `${label} — review manually`);
    }
    return reply(n, 200, order.status === 'completed' ? 'already applied' : 'order already closed');
  }

  if (!isCompleted) {
    // Anything short of a definite failure stays pending: the person may still
    // be part-way through paying, and Pesapal will notify again when they are.
    const { error: updErr } = await admin.from('subscription_orders')
      .update({ status: isFailed ? 'failed' : 'pending', gateway_note: detail })
      .eq('id', order.id)
      .is('confirmed_at', null);
    if (updErr) {
      console.error('could not record status', updErr);
      return reply(n, 500, 'db');
    }
    return reply(n, 200, `status_code ${statusCode}${description ? ` (${description})` : ''}`);
  }

  // --- paid: is it THIS order, in shillings? -----------------------------
  const currency = clip(status?.currency, 8).toUpperCase();
  const statusRef = clip(status?.merchant_reference, 100);
  if ((currency && currency !== 'TZS') || (statusRef && statusRef !== order.merchant_reference)) {
    console.error('REVIEW MANUALLY: Pesapal confirmation does not match the order', {
      order: order.id, currency, statusRef, expected: order.merchant_reference,
    });
    const { error: invErr } = await admin.from('subscription_orders')
      .update({
        status: 'invalid',
        gateway_note: 'The payment confirmation did not match this order, so your plan was not ' +
          'changed. Contact us with this reference.',
      })
      .eq('id', order.id)
      .is('confirmed_at', null);
    if (invErr) {
      console.error('could not record refusal', invErr);
      return reply(n, 500, 'db');
    }
    return reply(n, 200, 'confirmation does not match the order, not applied');
  }

  // --- claim and grant, in one transaction --------------------------------
  // A missing amount is passed as null and refused there; it is no longer a
  // reason to skip the check.
  const { data: result, error: rpcErr } = await admin.rpc('confirm_subscription_order', {
    p_order_id: order.id,
    p_amount: parseAmount(status?.amount),
    p_provider_ref: n.trackingId,
    p_note: detail ?? 'Pesapal: confirmed',
    p_allow_sandbox: ALLOW_SANDBOX_GRANTS,
  });
  if (rpcErr) {
    // Rolled back: nothing was half-written. Pesapal will try again.
    console.error('confirm_subscription_order failed', { reference: n.reference, rpcErr });
    return reply(n, 500, 'db');
  }

  const outcome = String(result?.outcome ?? '');
  switch (outcome) {
    case 'granted':
      return reply(n, 200, 'applied');
    case 'already_confirmed':
      if (result?.status && result.status !== 'completed') {
        // Closed by billing_housekeeping() between the lookup above and now.
        const closed = { ...order, status: result.status, confirmed_at: result.confirmed_at };
        const recorded = await flagForReview(
          admin, closed, n, 'PAID AFTER CLOSE',
          `which was closed as ${result.status} on ${result.confirmed_at}. No plan was granted; ` +
            'if the money arrived, grant it with admin_grant_plan().',
          statusCode, description, status,
        );
        if (!recorded) return reply(n, 500, 'db');
        return reply(n, 200, 'PAID AFTER CLOSE — review manually');
      }
      return reply(n, 200, 'already applied by a concurrent notification');
    case 'not_found':
      return reply(n, 200, 'unknown order, ignored');
    case 'sandbox_not_granted':
      console.warn('test payment, no plan granted', { order: order.id, environment: order.environment });
      return reply(n, 200, 'test payment, no plan granted');
    case 'amount_missing':
    case 'amount_mismatch':
      console.error('REVIEW MANUALLY: paid amount does not match the order', {
        order: order.id, paid: clip(status?.amount, 20), expected: order.amount,
      });
      return reply(n, 200, 'amount mismatch, not applied');
    case 'duplicate_reference':
      console.error('REVIEW MANUALLY: tracking id already confirmed another order', {
        order: order.id, trackingId: n.trackingId,
      });
      return reply(n, 200, 'duplicate transaction, not applied');
    default:
      console.error('unexpected outcome from confirm_subscription_order', result);
      return reply(n, 200, 'recorded');
  }
}

Deno.serve(async (req) => {
  let n: Notice = { trackingId: '', reference: '', type: '' };
  try {
    n = await readNotification(req);
    return await handle(n);
  } catch (err) {
    // A 500 makes Pesapal retry, which is what we want for a transient fault.
    // The cause stays in the log; the reply says nothing about it.
    console.error('pesapal-ipn', err);
    return reply(n, 500, 'internal error');
  }
});
