// =========================================================================
// sms-dlr — where Mmoja reports whether a message actually arrived.
//
// Submitting an SMS and delivering one are different events, sometimes days
// apart and sometimes never. sms-dispatch records the first; this records the
// second, which is the one that answers "did the tenant get told?".
//
// Public by necessity — the carrier posts here with no token of ours. So the
// callback URL sms-dispatch hands Mmoja carries a shared secret (?k=), and
// this function FAILS CLOSED: with MMOJA_DLR_SECRET unset (or shorter than 16
// characters) every report is ignored, and the comparison is constant-time.
// Even an authenticated report can only label a row we already sent, matched
// on the uid we generated ourselves: it can never create a row, bill
// anything, or reach a tenant.
//
// Always answers 200: a carrier that gets an error retries for days.
// =========================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2';

const received = () =>
  new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Mmoja's DLRStatus values, mapped onto ours. Anything unrecognised
 *  (including "Unknown") is recorded in dlr_status but not guessed at. */
function statusFor(dlr: string): 'delivered' | 'undelivered' | 'sent' | null {
  switch (dlr.toLowerCase()) {
    case 'delivered':
    case 'acknowledged':
      return 'delivered';
    case 'undeliverable':
    case 'rejected':
    case 'expired':
    case 'failed':
    case 'dnd':
      return 'undelivered';
    case 'pending':
    case 'accepted':
      return 'sent';
    default:
      return null;
  }
}

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}

async function sameSecret(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  // Mmoja POSTs JSON (API documentation 1.2.4). Nothing else is a report.
  if (req.method !== 'POST') return received();

  const want = Deno.env.get('MMOJA_DLR_SECRET') ?? '';
  if (want.length < 16) {
    console.error('sms-dlr: MMOJA_DLR_SECRET is unset or too short; ignoring the report');
    return received();
  }
  const got = new URL(req.url).searchParams.get('k') ?? '';
  if (!(await sameSecret(got, want))) return received();

  let payload: Record<string, unknown> = {};
  const raw = await req.text().catch(() => '');
  try {
    payload = JSON.parse(raw);
  } catch {
    // A form-encoded report, should the gateway ever send one.
    payload = Object.fromEntries(new URLSearchParams(raw).entries());
  }
  if (!payload || typeof payload !== 'object') return received();

  const uid = String(payload.uid ?? '').trim();
  const dlr = String(payload.DLRStatus ?? payload.dlrstatus ?? '').trim().slice(0, 40);
  if (!UUID.test(uid)) return received();

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !key) {
    console.error('sms-dlr: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing');
    return received();
  }
  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const mapped = statusFor(dlr);
  const patch: Record<string, unknown> = { dlr_status: dlr || null };

  const cost = Number(payload.ClientCost ?? payload.clientcost);
  if (Number.isFinite(cost) && cost >= 0) patch.cost = cost;

  const parts = Number(payload.MessageParts ?? payload.messageparts);
  if (Number.isInteger(parts) && parts > 0 && parts < 20) patch.segments = parts;

  // Pending/Accepted say nothing new: the row is already 'sent'.
  if (mapped === 'delivered' || mapped === 'undelivered') patch.status = mapped;
  if (mapped === 'delivered') patch.delivered_at = new Date().toISOString();

  const err = String(payload.ErrorDescription ?? '').trim();
  if (mapped === 'undelivered' && err && err !== '000') {
    patch.error = `Not delivered: ${err.slice(0, 120)}`;
  }

  // Only a row that was handed to the gateway. 'sending' is included because
  // a fast report can arrive before sms-dispatch has written 'sent'.
  const { error } = await supabase
    .from('sms_messages')
    .update(patch)
    .eq('id', uid)
    .in('status', ['sending', 'sent', 'delivered', 'undelivered']);
  if (error) console.error('sms-dlr: update failed:', error.message);

  return received();
});
