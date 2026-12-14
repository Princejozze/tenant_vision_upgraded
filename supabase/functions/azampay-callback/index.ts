// =========================================================================
// azampay-callback — the only way an AzamPay payment becomes a plan.
//
// AzamPay POSTs here when a push payment resolves. The body looks like:
//
//   {
//     "msisdn": "0748100100",
//     "amount": "25000",
//     "message": "any message",
//     "utilityref": "TV-1758...-a1b2c3d4",   <- our merchant_reference
//     "operator": "Azampesa",
//     "reference": "99f79534...",            <- AzamPay's transaction id
//     "transactionstatus": "success",
//     "submerchantAcc": "01723113"
//   }
//
// This function is PUBLIC. It has to be: AzamPay's servers cannot hold a
// Supabase user JWT, so it is deployed with verify_jwt off. That makes the
// first question the only one that matters —
//
//   WHY SHOULD THIS BODY BE BELIEVED?
//
// Anyone who learns the URL can POST {"utilityref": "...", "transactionstatus":
// "success"} and, in a naive implementation, be handed an Enterprise plan. The
// URL is not a secret: it is registered in a third-party portal, it appears in
// logs, and it is guessable from the Pesapal one.
//
// So the body is believed only once all of these hold:
//
//   1. The shared secret in the query string matches. REQUIRED: register the
//      callback URL as .../azampay-callback?k=<AZAMPAY_CALLBACK_SECRET>. If
//      the secret is not configured, every callback is refused (503) — an
//      endpoint that grants plans has to fail closed. It is compared in
//      constant time, and checked BEFORE the body is read or anything is
//      written, so a stranger cannot even fill the log table.
//
//   2. The callback says transactionstatus "success", names AzamPay's
//      transaction reference, and carries an amount EQUAL to the order's.
//      A missing amount is a refusal, not a skipped check.
//
//   3. The order is a LIVE order. A sandbox payment is test money anyone can
//      make, so it never grants a plan — unless ALLOW_SANDBOX_GRANTS=true,
//      which belongs on a staging project only.
//
// 2 and 3, and the grant itself, happen inside confirm_subscription_order
// (migration 0025): one transaction that locks the order, so the money is
// applied exactly once, and the order and the plan change together or not at
// all.
//
// NOT A GATE ANY MORE: AzamPay's transaction-inquiry endpoint. It is not in
// AzamPay's published API spec, so its answers could not be read reliably:
// "could not tell" used to grant, `success: true` (which on the checkout call
// means only "request received") was read as "paid", and a regex for
// "fail|cancel|..." over the whole reply could fail an order that was paid.
// It is still called, after the decision, and what it said is kept in
// gateway_callbacks as an audit record for anyone reviewing a payment by hand.
// =========================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2';

/**
 * AZAMPAY_ENV, read strictly: "live" or "sandbox", unset means sandbox, and
 * anything else refuses to run rather than quietly meaning sandbox.
 */
function readEnv(name: string): { env: 'live' | 'sandbox'; error: string | null } {
  const raw = (Deno.env.get(name) ?? '').trim();
  if (raw === '' || raw === 'sandbox') return { env: 'sandbox', error: null };
  if (raw === 'live') return { env: 'live', error: null };
  return { env: 'sandbox', error: `${name} must be "live" or "sandbox"; refusing to guess.` };
}

const { env: ENV, error: ENV_ERROR } = readEnv('AZAMPAY_ENV');
const SANDBOX = ENV !== 'live';

const AUTH_BASE = SANDBOX
  ? 'https://authenticator-sandbox.azampay.co.tz'
  : 'https://authenticator.azampay.co.tz';
const API_BASE = SANDBOX
  ? 'https://sandbox.azampay.co.tz'
  : 'https://checkout.azampay.co.tz';

/** Staging only. Anything other than exactly 'true' leaves sandbox grants off. */
const ALLOW_SANDBOX_GRANTS = Deno.env.get('ALLOW_SANDBOX_GRANTS') === 'true';

/** A real callback is a few hundred bytes. A body near this size is not one. */
const MAX_BODY_BYTES = 16 * 1024;

/** The audit inquiry must not hold up the answer to AzamPay for long. */
const INQUIRY_TIMEOUT_MS = 6_000;

/**
 * AzamPay wants a 200 or it will keep retrying.
 *
 * Every outcome below that is not an internal fault answers 200 — including
 * "I refused this" and "I already applied this". A retry would not change any
 * of them, and a gateway retrying forever against a rejection is noise that
 * hides the real failures.
 */
function respond(status: number, success: boolean, message: string) {
  return new Response(JSON.stringify({ success, message }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
const ok = (message: string) => respond(200, true, message);
// 500 on purpose: something on our side broke and a retry might work.
const fault = (message: string) => respond(500, false, message);

/**
 * Constant-time comparison of the callback secret.
 *
 * Both sides are hashed first, so the comparison always walks 32 bytes no
 * matter how long either string is or where the first difference sits.
 */
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given)),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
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

/** A string or number field as trimmed text, capped; anything else is ''. */
function text(v: unknown, max: number): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '';
}

/** The amount the gateway reported, or null if it did not report a usable one. */
function parseAmount(v: unknown): number | null {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function oneLine(s: string, max: number): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, max);
}

/** A bearer token for the audit inquiry. */
async function getToken(): Promise<string> {
  const res = await fetch(`${AUTH_BASE}/AppRegistration/GenerateToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      appName: Deno.env.get('AZAMPAY_APP_NAME'),
      clientId: Deno.env.get('AZAMPAY_CLIENT_ID'),
      clientSecret: Deno.env.get('AZAMPAY_CLIENT_SECRET'),
    }),
    signal: AbortSignal.timeout(INQUIRY_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.success === false || !data?.data?.accessToken) {
    throw new Error(`AzamPay auth failed (HTTP ${res.status})`);
  }
  return data.data.accessToken as string;
}

type Inquiry = { agreed: boolean; summary: string };

/**
 * What AzamPay's inquiry endpoint says about a transaction — for the record.
 *
 * Called only AFTER the decision has been made and written, and its answer
 * changes nothing. `agreed` is set only from an explicit status field reading
 * "success": never from `success: true`, which most likely means "your inquiry
 * was processed", exactly as it does on the checkout call, and never from a
 * pattern matched over the whole reply. It is stored as gateway_callbacks
 * .verified so a person reviewing payments can see where AzamPay's two
 * answers disagreed.
 */
async function inquire(txnId: string, operator: string): Promise<Inquiry> {
  try {
    const token = await getToken();
    const res = await fetch(`${API_BASE}/azam/v1/mno/transactioninquiry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'X-API-Key': Deno.env.get('AZAMPAY_API_KEY') ?? '',
      },
      body: JSON.stringify({
        type: 'MNO',
        // AzamPay's Provider enum is lowercase but accepts the capitalised
        // spelling its own checkout API returns. Passed through as given.
        provider: operator || 'Azampesa',
        pgReferenceId: txnId,
      }),
      signal: AbortSignal.timeout(INQUIRY_TIMEOUT_MS),
    });
    const body = (await res.text()).slice(0, 4000);
    let data: any = null;
    try { data = JSON.parse(body); } catch { /* kept as text */ }

    const field = [
      data?.data?.transactionstatus, data?.data?.transactionStatus,
      data?.transactionstatus, data?.transactionStatus,
    ].find((v) => typeof v === 'string') as string | undefined;
    const agreed = res.ok && !!field && field.trim().toLowerCase() === 'success';
    return { agreed, summary: `inquiry (audit only) HTTP ${res.status}: ${oneLine(body, 160) || '(empty)'}` };
  } catch (err) {
    return {
      agreed: false,
      summary: `inquiry (audit only) unavailable: ${oneLine(String((err as Error)?.message ?? err), 80)}`,
    };
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { status: 200 });
  if (req.method !== 'POST') return ok('ignored: not a POST');

  // --- configuration: fail closed ----------------------------------------
  if (ENV_ERROR) {
    console.error('azampay-callback:', ENV_ERROR);
    return respond(503, false, 'not configured');
  }
  const expected = Deno.env.get('AZAMPAY_CALLBACK_SECRET') ?? '';
  if (!expected) {
    console.error(
      'azampay-callback: AZAMPAY_CALLBACK_SECRET is not set, so every callback is refused. ' +
      'Set it, and register the callback URL in the AzamPay portal with ?k=<the same value>.',
    );
    return respond(503, false, 'not configured');
  }

  // --- GATE 1: the shared secret, before anything is read or written -----
  const given = new URL(req.url).searchParams.get('k') ?? '';
  if (!(await sameSecret(given, expected))) {
    console.warn('azampay-callback: refused a callback with a missing or wrong secret');
    return respond(401, false, 'rejected');
  }

  // --- the body, read once and capped ------------------------------------
  const raw = await readCapped(req, MAX_BODY_BYTES);
  if (raw === null) {
    console.warn(`azampay-callback: refused a body over ${MAX_BODY_BYTES} bytes`);
    return respond(413, false, 'payload too large');
  }
  let parsed: unknown = null;
  try { parsed = JSON.parse(raw); } catch { /* kept as text below */ }
  const isObject = !!parsed && typeof parsed === 'object' && !Array.isArray(parsed);
  const payload: Record<string, unknown> = isObject
    ? (parsed as Record<string, unknown>)
    : { _unparsed: raw.slice(0, 2000) };

  const reference = text(payload.utilityref, 100);
  const txnId = text(payload.reference, 200);
  const statusText = text(payload.transactionstatus, 40).toLowerCase();
  const operator = text(payload.operator, 40);
  const paidAmount = parseAmount(payload.amount);

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // Kept before it is interpreted. AzamPay sends a callback once; if the logic
  // below throws, the money has moved and this row is the only evidence we
  // were told. It makes a failed callback replayable by hand instead of
  // reconstructable from a dashboard. Only an authenticated caller gets here.
  const { data: logRow, error: logErr } = await admin
    .from('gateway_callbacks')
    .insert({
      provider: 'azampay',
      environment: ENV,
      reference: reference || null,
      txn_id: txnId || null,
      status_text: statusText || null,
      payload,
    })
    .select('id')
    .maybeSingle();
  if (logErr) console.error('could not log callback', logErr);

  const logId = logRow?.id ?? null;
  // Never throws: a note that cannot be written must not change the answer.
  const note = async (msg: string, patch: Record<string, unknown> = {}) => {
    if (!logId) { console.log('azampay-callback:', msg); return; }
    try {
      const { error } = await admin.from('gateway_callbacks')
        .update({ note: msg.slice(0, 500), ...patch }).eq('id', logId);
      if (error) console.error('could not annotate callback', error);
    } catch (err) {
      console.error('could not annotate callback', err);
    }
  };

  // A success for an order billing_housekeeping() (0023) already closed unpaid
  // after 24 hours. It is never granted automatically — the order is settled —
  // but somebody may have paid, so it is flagged where the owner will look.
  const paidAfterClose = async (status: string, closedAt: unknown) => {
    console.error('AZAMPAY PAID AFTER CLOSE', { reference, txnId, status, closedAt });
    await note(
      `REVIEW MANUALLY: success callback (amount ${paidAmount ?? 'missing'}) for an order closed as ` +
      `${status} on ${closedAt}. No plan was granted. If the money arrived, grant it with admin_grant_plan().`,
    );
    return ok('order already closed; recorded for review');
  };

  try {
    if (!isObject) {
      await note('rejected: body is not a JSON object');
      return ok('rejected: unreadable body');
    }
    if (!reference) {
      await note('rejected: no utilityref in payload');
      return ok('rejected: no reference');
    }

    // --- find the order --------------------------------------------------
    const { data: order, error: findErr } = await admin
      .from('subscription_orders')
      .select('id, amount, environment, status, confirmed_at')
      .eq('merchant_reference', reference)
      .eq('provider', 'azampay')
      .maybeSingle();

    if (findErr) {
      console.error('order lookup failed', findErr);
      await note('db error finding order');
      return fault('db');
    }
    if (!order) {
      // A callback for an order we never wrote. Worth keeping; not worth a retry.
      await note('rejected: no matching order');
      return ok('rejected: unknown reference');
    }
    if (order.confirmed_at) {
      if (order.status !== 'completed' && statusText === 'success') {
        return await paidAfterClose(order.status, order.confirmed_at);
      }
      await note('ignored: order already confirmed');
      return ok('already applied');
    }

    // --- what the gateway says happened ----------------------------------
    if (!statusText) {
      // Neither a success nor a failure. Nothing to act on; the order stays
      // as it was rather than being guessed at in either direction.
      await note('ignored: no transactionstatus; order left as it was');
      return ok('ignored: no status');
    }
    if (statusText !== 'success') {
      const word = statusText.replace(/[^a-z0-9 _-]/g, '') || 'not successful';
      const { error: failErr } = await admin.from('subscription_orders')
        .update({ status: 'failed', gateway_note: `AzamPay reported: ${word}` })
        .eq('id', order.id)
        .is('confirmed_at', null);
      if (failErr) {
        console.error('could not record failure', failErr);
        await note('db error recording failure');
        return fault('db');
      }
      await note(`payment did not succeed: ${word}`);
      return ok('recorded failure');
    }

    // A success has to say which transaction it was.
    if (!txnId) {
      const { error: invErr } = await admin.from('subscription_orders')
        .update({
          status: 'invalid',
          gateway_note: 'The payment confirmation had no transaction reference, so your plan ' +
            'was not changed. Contact us with this reference.',
        })
        .eq('id', order.id)
        .is('confirmed_at', null);
      if (invErr) {
        console.error('could not record refusal', invErr);
        await note('db error recording refusal');
        return fault('db');
      }
      await note('REVIEW MANUALLY: success without a transaction reference; not granted');
      return ok('rejected: no transaction reference');
    }

    // --- GATES 2-3 and the grant: one transaction --------------------------
    const { data: result, error: rpcErr } = await admin.rpc('confirm_subscription_order', {
      p_order_id: order.id,
      p_amount: paidAmount,
      p_provider_ref: txnId,
      p_note: 'AzamPay: confirmed by callback',
      p_allow_sandbox: ALLOW_SANDBOX_GRANTS,
    });
    if (rpcErr) {
      // The transaction rolled back: nothing was half-written. A retry may work.
      console.error('confirm_subscription_order failed', { reference, rpcErr });
      await note('db error confirming order; nothing was changed');
      return fault('db');
    }

    const outcome = String(result?.outcome ?? '');
    if (outcome === 'already_confirmed') {
      if (result?.status && result.status !== 'completed') {
        return await paidAfterClose(String(result.status), result.confirmed_at);
      }
      await note('ignored: order already confirmed by a concurrent callback');
      return ok('already applied');
    }
    if (outcome === 'not_found') {
      await note('rejected: the order disappeared before it could be confirmed');
      return ok('rejected: unknown reference');
    }

    // --- the audit record, after the decision ------------------------------
    const inquiry = await inquire(txnId, operator);
    const audit = { verified: inquiry.agreed };

    switch (outcome) {
      case 'granted':
        await note(
          `applied: ${result.plan_type} until ${result.subscription_end_date}; ${inquiry.summary}`,
          { ...audit, applied: true },
        );
        return ok('applied');
      case 'sandbox_not_granted':
        await note(
          `not granted: ${order.environment ?? 'unknown'} order. Sandbox payments never grant a plan ` +
          `unless ALLOW_SANDBOX_GRANTS=true (staging only); ${inquiry.summary}`,
          audit,
        );
        return ok('recorded: test payment, no plan granted');
      case 'amount_missing':
        await note(
          `REVIEW MANUALLY: no usable amount (got ${oneLine(JSON.stringify(payload.amount ?? null), 40)}, ` +
          `expected ${order.amount}); not granted; ${inquiry.summary}`,
          audit,
        );
        return ok('rejected: no amount');
      case 'amount_mismatch':
        await note(
          `REVIEW MANUALLY: amount mismatch (paid ${paidAmount}, expected ${order.amount}); ` +
          `not granted; ${inquiry.summary}`,
          audit,
        );
        return ok('rejected: amount mismatch');
      case 'duplicate_reference':
        await note(
          `REVIEW MANUALLY: transaction ${txnId} already confirmed another order; not granted; ${inquiry.summary}`,
          audit,
        );
        return ok('rejected: duplicate transaction');
      default:
        console.error('unexpected outcome from confirm_subscription_order', result);
        await note(`REVIEW MANUALLY: unexpected outcome "${oneLine(outcome, 40)}"; ${inquiry.summary}`, audit);
        return ok('recorded');
    }
  } catch (err) {
    console.error('azampay-callback', err);
    await note(`unhandled: ${String((err as Error)?.message ?? err)}`.slice(0, 500));
    return fault('unhandled');
  }
});
