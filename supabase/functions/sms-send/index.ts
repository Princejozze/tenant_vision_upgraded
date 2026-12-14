// =========================================================================
// sms-send — what the landlord presses.
//
//   kind: 'rent_overdue' | 'rent_due' | 'payment_received' | 'welcome'
//         | 'utility_bill'
//       → that landlord's message for the event, with the figures worked out
//         server-side (the rent balance and days late the sweep would use;
//         the newest unpaid utility share, or the one in `bill_id`)
//
//   kind: 'announcement' with `message` (paid plans)
//       → exactly what they typed, to one tenant, at most 2 SMS
//
// The caller never supplies the phone number, the figures or, on the Free
// plan, the wording. All of it comes from the database, keyed off a tenant the
// caller must own, through public.sms_request() (migration 0024), which also
// applies the plan, the number rules and the quotas. A client that could
// name the recipient or the text could use us to text anyone in the country.
//
// Errors are `{error: '<CODE>: <sentence>'}` with a 4xx status:
//   SMS_OFF 409 · SMS_PLAN 403 · SMS_NUMBER 422 · SMS_QUOTA 429 ·
//   TOO_MANY 429 · INVALID 400/403/404
// Nothing from the database or the gateway is passed through raw.
//
// Queue first, then dispatch, so a send that fails is a row in the log
// rather than a lost intention.
// =========================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2';

const cors = (req: Request) => ({
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    req.headers.get('access-control-request-headers') ??
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
});

const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), 'Content-Type': 'application/json' },
  });

const fail = (req: Request, code: string, message: string, status: number) =>
  json(req, { error: `${code}: ${message}` }, status);

const KINDS = new Set([
  'rent_due', 'rent_overdue', 'payment_received', 'welcome', 'announcement',
  'utility_bill',
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The 2-SMS rule is enforced in sms_request() after the text is cleaned;
 *  this only stops an absurd payload before it reaches the database. */
const MAX_MESSAGE_CHARS = 1000;

const STATUS_FOR_CODE: Record<string, number> = {
  SMS_OFF: 409,
  SMS_PLAN: 403,
  SMS_NUMBER: 422,
  SMS_QUOTA: 429,
  TOO_MANY: 429,
  INVALID: 400,
};

const STATUS_FOR_OUTCOME: Record<string, number> = {
  not_found: 404,
  forbidden: 403,
};

interface Outcome {
  id?: string | null;
  outcome?: string;
  code?: string | null;
  reason?: string;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) });
  if (req.method !== 'POST') return fail(req, 'INVALID', 'Use POST.', 405);

  const auth = req.headers.get('Authorization') ?? '';
  if (!/^Bearer\s+\S+/i.test(auth)) {
    return fail(req, 'INVALID', 'Sign in again and try once more.', 401);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail(req, 'INVALID', 'Malformed request.', 400);
  }
  if (!body || typeof body !== 'object') return fail(req, 'INVALID', 'Malformed request.', 400);

  const tenantId = String(body.tenant_id ?? '').trim();
  const kind = String(body.kind ?? '').trim();
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const billId = typeof body.bill_id === 'string' ? body.bill_id.trim() : '';

  if (!UUID.test(tenantId)) return fail(req, 'INVALID', 'No tenant given.', 400);
  if (!KINDS.has(kind)) return fail(req, 'INVALID', 'Unknown message kind.', 400);
  if (billId && !UUID.test(billId)) return fail(req, 'INVALID', 'That bill is not valid.', 400);
  if (kind === 'announcement') {
    if (!message) return fail(req, 'INVALID', 'Write the message first.', 400);
    if (message.length > MAX_MESSAGE_CHARS) {
      return fail(req, 'INVALID', 'Keep the message to 2 SMS: 306 characters, or 134 if ' +
        'it has emoji or letters outside the basic alphabet.', 400);
    }
  }

  const url = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !anonKey || !serviceKey) {
    console.error('sms-send: SUPABASE_URL / keys missing from the function environment');
    return json(req, { error: 'SMS is not available right now. Try again later.' }, 503);
  }

  // Who the caller is comes from their token, never from the body.
  const asUser = createClient(url, anonKey, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await asUser.auth.getUser();
  if (userErr || !userData?.user) {
    return fail(req, 'INVALID', 'Sign in again and try once more.', 401);
  }
  const uid = userData.user.id;

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Ownership, plan, number, quota and the figures: all in one place, in SQL.
  const { data, error: rpcErr } = await admin.rpc('sms_request', {
    p_landlord: uid,
    p_tenant_id: tenantId,
    p_kind: kind,
    p_message: kind === 'announcement' ? message : null,
    p_bill_id: billId || null,
  });
  if (rpcErr || !data) {
    console.error('sms-send: sms_request failed:', rpcErr?.message ?? 'no result');
    return json(req, { error: 'Could not send right now. Try again in a minute.' }, 500);
  }

  const outcome = data as Outcome;
  if (!outcome.id) {
    const code = outcome.code || 'INVALID';
    const status = STATUS_FOR_OUTCOME[outcome.outcome ?? ''] ?? STATUS_FOR_CODE[code] ?? 409;
    return fail(req, code, outcome.reason || 'Nothing was sent.', status);
  }
  const messageId = outcome.id;

  // Send it now rather than at the next 5-minute run: a landlord who pressed
  // a button is standing there watching.
  try {
    const res = await fetch(`${url}/functions/v1/sms-dispatch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({ message_id: messageId }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) console.error(`sms-send: dispatch answered HTTP ${res.status}`);
    await res.body?.cancel();
  } catch (e) {
    console.error('sms-send: dispatch call failed:', String(e).slice(0, 200));
  }

  const { data: row, error: rowErr } = await admin
    .from('sms_messages')
    .select('status, body, error, skip_code')
    .eq('id', messageId)
    .maybeSingle();
  if (rowErr) console.error('sms-send: could not read the row back:', rowErr.message);

  const status = row?.status ?? 'queued';

  if (status === 'sent' || status === 'delivered') {
    return json(req, { ok: true, message_id: messageId, body: row?.body });
  }

  if (status === 'queued' || status === 'sending') {
    // Accepted, not yet handed over: the gateway was slow, down, or is not
    // configured yet. The 5-minute run retries it; the log shows when it goes.
    return json(req, {
      ok: true,
      queued: true,
      message_id: messageId,
      body: row?.body,
      notice: 'Queued. It will go out within a few minutes.',
    }, 202);
  }

  if (status === 'skipped') {
    const code = row?.skip_code && STATUS_FOR_CODE[row.skip_code] ? row.skip_code : 'INVALID';
    const reason = String(row?.error ?? 'Nothing was sent.').replace(/^Not sent:\s*/i, '');
    return fail(req, code, reason.charAt(0).toUpperCase() + reason.slice(1), 409);
  }

  // failed / undelivered: the row's error is our own wording (sms-dispatch).
  return json(req, {
    ok: false,
    message_id: messageId,
    error: row?.error || 'The SMS gateway did not accept this message.',
  }, 502);
});
