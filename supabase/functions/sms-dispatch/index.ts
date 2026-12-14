// =========================================================================
// sms-dispatch — drain the SMS queue through Mmoja Africa.
//
// Every path that wants to text a tenant — the manual button, the hourly
// sweep, the payment-received and welcome triggers — writes a row to
// public.sms_messages through sms_queue_internal() (migration 0024), which is
// where the plan, quota and number rules live. This is the only thing that
// reads the queue, and the only thing that holds the gateway password.
//
// WHO MAY CALL IT
//
//   pg_cron, through kick_sms_dispatch(), and sms-send straight after it
//   queues a manual message. Both send `Authorization: Bearer <key>`, where
//   the key is the project's service role key (what tools/_sms_vault.mjs puts
//   in the vault as sms_dispatch_key) or SMS_DISPATCH_SECRET when that is set.
//   The gateway's JWT check is off for this function (deploy_functions.mjs),
//   so this comparison IS the lock: constant-time, and closed when no key is
//   configured. A wrong key gets a 401 that says nothing else.
//
// HOW A ROW MOVES
//
//   claim_sms_batch() takes queued rows oldest first (FOR UPDATE SKIP LOCKED),
//   marks them 'sending', and before that puts back rows a dead dispatcher
//   left in 'sending' and drops rows that have waited more than a day. Each
//   claimed row then becomes 'sent', goes back to 'queued' for another try,
//   or 'failed' after three. Mmoja's "S" means SUBMITTED, not delivered; the
//   delivery report arrives later on sms-dlr.
//
//   One run stops claiming work it cannot finish: rows it has not reached when
//   the time budget runs out are handed back to the queue untouched.
// =========================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2';

/** Rows per claim. A run claims again while it has time, up to MAX_ROUNDS,
 *  so the morning sweep's burst drains in minutes rather than an hour. */
const BATCH = 25;
const MAX_ROUNDS = 6;

/** claim_sms_batch() uses the same number. Mmoja charges for submissions, so
 *  a message that keeps failing is stopped rather than retried for ever. */
const MAX_ATTEMPTS = 3;

/** Per request to Mmoja. A hung connection must not hold the whole batch. */
const FETCH_TIMEOUT_MS = 15_000;

/** Stay well inside the edge function's 150 s wall clock. */
const TIME_BUDGET_MS = 100_000;

/** Nothing the queue produces is longer (0024: announcements 2, templates 3). */
const MAX_SEGMENTS = 3;

/** Mmoja's own expiry, in line with the queue's 24-hour one. */
const VALIDITY_SECONDS = 86_400;

const TZ_MOBILE = /^255[67][0-9]{8}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GSM 03.38. Kept identical to sms_shape() in 0024 and the counter in
// landing/assets/pages/sms.js, so the page, the queue and the gateway agree on
// what a message costs.
const GSM7_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' +
  '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM7_EXT = '\f^{}\\[~]|€';

/** 'T' (GSM-7: 160, then 153 a part) or 'U' (UCS-2: 70, then 67). An escape
 *  pair or a surrogate pair is never split across parts. */
export function smsShape(text: string): { encoding: 'T' | 'U'; units: number; segments: number } {
  const chars = Array.from(text ?? '');
  const gsm = chars.every((c) => GSM7_BASIC.includes(c) || GSM7_EXT.includes(c));
  const cap = gsm ? 153 : 67;
  let units = 0;
  let used = 0;
  let segments = chars.length ? 1 : 0;
  for (const c of chars) {
    const w = gsm ? (GSM7_EXT.includes(c) ? 2 : 1) : ((c.codePointAt(0) ?? 0) > 0xffff ? 2 : 1);
    units += w;
    if (used + w > cap) {
      segments++;
      used = 0;
    }
    used += w;
  }
  if (units <= (gsm ? 160 : 70)) segments = Math.min(segments, 1);
  return { encoding: gsm ? 'T' : 'U', units, segments };
}

interface Row {
  id: string;
  phone: string;
  body: string;
  attempts: number;
  queued_at: string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}

/** Constant-time: both sides are hashed to 32 bytes, every candidate is
 *  compared in full, and nothing exits early. */
async function matchesAny(given: string, candidates: string[]): Promise<boolean> {
  const g = await sha256(given);
  let ok = false;
  for (const candidate of candidates) {
    const c = await sha256(candidate);
    let diff = 0;
    for (let i = 0; i < g.length; i++) diff |= g[i] ^ c[i];
    ok = (diff === 0) || ok;
  }
  return ok;
}

/** The keys a caller may present. SUPABASE_SECRET_KEYS is how newer projects
 *  expose their sb_secret_ keys to functions; read it if it is there. */
function acceptedKeys(): string[] {
  const keys = [
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    Deno.env.get('SMS_DISPATCH_SECRET') ?? '',
  ];
  const extra = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (extra) {
    try {
      const parsed = JSON.parse(extra);
      if (parsed && typeof parsed === 'object') {
        for (const v of Object.values(parsed)) if (typeof v === 'string') keys.push(v);
      }
    } catch { /* not JSON: ignore it */ }
  }
  // A short secret is a guessable one; it is not accepted at all.
  return keys.filter((k) => k.length >= 20);
}

/** Gateway text is logged for the operator, never shown raw to a landlord. */
function scrub(text: string, secret: string): string {
  let out = String(text ?? '');
  if (secret) out = out.split(secret).join('***');
  return out.replace(/\s+/g, ' ').slice(0, 200);
}

/** What the landlord reads in the log. A remark like "insufficient balance"
 *  is about our account, not theirs, so only number problems are named. */
function landlordError(remark: string, attempts: number, permanent: boolean): string {
  let why = 'The SMS gateway did not accept this message.';
  if (/invalid.{0,20}(number|mobile|msisdn|destination)|(number|mobile|msisdn).{0,20}invalid/i.test(remark)) {
    why = 'The SMS gateway says this number is not valid.';
  } else if (/\bdnd\b|do not disturb|blacklist|opted out/i.test(remark)) {
    why = 'This number does not accept these messages.';
  }
  if (permanent) return why;
  return attempts >= MAX_ATTEMPTS
    ? `${why} Gave up after ${MAX_ATTEMPTS} attempts.`
    : `${why} It will be retried (attempt ${attempts} of ${MAX_ATTEMPTS}).`;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  // --- who is asking -------------------------------------------------------
  const keys = acceptedKeys();
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.get('Authorization') ?? '')?.[1] ?? '';
  if (!keys.length) {
    console.error('sms-dispatch: no service key in the environment; refusing every call');
    return json({ error: 'Unauthorized.' }, 401);
  }
  if (!bearer || !(await matchesAny(bearer, keys))) {
    // If the cron's calls land here, the vault's sms_dispatch_key is not this
    // project's service role key (re-run tools/_sms_vault.mjs).
    console.warn(`sms-dispatch: refused a call (${bearer ? 'unknown key' : 'no bearer'})`);
    return json({ error: 'Unauthorized.' }, 401);
  }

  // --- the gateway ---------------------------------------------------------
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const base = (Deno.env.get('MMOJA_API_URL') ?? '').replace(/\/+$/, '');
  const apiId = Deno.env.get('MMOJA_API_ID') ?? '';
  const apiPassword = Deno.env.get('MMOJA_API_PASSWORD') ?? '';
  const senderId = Deno.env.get('MMOJA_SENDER_ID') || 'TENANCY';

  // Only an authenticated caller (cron, sms-send) gets this far, so naming the
  // missing settings tells nobody anything they could not already read.
  const missing: string[] = [];
  if (!base) missing.push('MMOJA_API_URL');
  if (!apiId) missing.push('MMOJA_API_ID');
  if (!apiPassword) missing.push('MMOJA_API_PASSWORD');
  if (!supabaseUrl || !serviceKey) missing.push('SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY');
  if (missing.length) {
    console.error(`sms-dispatch: not configured, missing ${missing.join(', ')}`);
    return json({ error: 'SMS gateway is not configured. Messages stay queued.', missing }, 503);
  }

  let only: string | null = null;
  try {
    const body = await req.json();
    if (typeof body?.message_id === 'string' && UUID.test(body.message_id)) only = body.message_id;
  } catch { /* the cron posts {} or nothing */ }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  /** Oldest first; also reaps and expires (see claim_sms_batch in 0024). */
  async function claimBatch(): Promise<Row[] | null> {
    const { data, error } = await supabase.rpc('claim_sms_batch', {
      p_limit: only ? 1 : BATCH,
      p_message_id: only,
    });
    if (error) {
      console.error('sms-dispatch: claim_sms_batch failed:', error.message);
      return null;
    }
    return ((data ?? []) as Row[])
      .slice()
      .sort((a, b) => String(a.queued_at).localeCompare(String(b.queued_at)));
  }

  // Where the carrier reports delivery. Without a secret there is no point:
  // sms-dlr ignores every report it cannot authenticate.
  const dlrSecret = Deno.env.get('MMOJA_DLR_SECRET') ?? '';
  const callbackUrl = dlrSecret.length >= 16
    ? `${supabaseUrl}/functions/v1/sms-dlr?k=${encodeURIComponent(dlrSecret)}`
    : null;

  /** Finish a row this run claimed. Guarded on 'sending' so a delivery report
   *  that already landed is not overwritten by our own older news. */
  async function finish(id: string, patch: Record<string, unknown>) {
    const { data, error } = await supabase
      .from('sms_messages')
      .update(patch)
      .eq('id', id)
      .eq('status', 'sending')
      .select('id');
    if (error) {
      console.error(`sms-dispatch: could not update ${id}:`, error.message);
      return;
    }
    if ((!data || data.length === 0) && patch.status === 'sent') {
      // The report beat us here: keep its status, record the rest.
      const { status: _drop, ...rest } = patch;
      await supabase.from('sms_messages').update(rest).eq('id', id);
    }
  }

  const started = Date.now();
  let claimedTotal = 0;
  let sent = 0;
  let failed = 0;
  let released = 0;
  /** Failures worth another try. One is enough to stop claiming more this
   *  run: the gateway is struggling, and the next 5-minute run will retry. */
  let retryable = 0;

  /** Send one claimed row and record what happened. */
  async function sendOne(row: Row): Promise<void> {
    const attempts = Number(row.attempts ?? 0) + 1;

    // The queue checked both already; a row from before 0024 might not have.
    if (!TZ_MOBILE.test(String(row.phone ?? ''))) {
      await finish(row.id, {
        status: 'skipped', skip_code: 'SMS_NUMBER', claimed_at: null,
        error: 'Not sent: not a Tanzanian mobile number.',
      });
      failed++;
      return;
    }
    const shape = smsShape(String(row.body ?? ''));
    if (shape.segments === 0 || shape.segments > MAX_SEGMENTS) {
      await finish(row.id, {
        status: 'skipped', skip_code: 'INVALID', claimed_at: null,
        error: 'Not sent: the message was empty or too long.',
      });
      failed++;
      return;
    }

    try {
      const res = await fetch(`${base}/api/SendSMS`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_id: apiId,
          api_password: apiPassword,
          // Transactional, not promotional: rent notices to a person with a
          // contract with the sender. Carriers route and filter them apart.
          sms_type: 'T',
          // 'T' = GSM-7 text, 'U' = Unicode. Sending Unicode as 'T' garbles
          // it; sending text as 'U' halves what each SMS holds.
          encoding: shape.encoding,
          sender_id: senderId,
          phonenumber: row.phone,
          textmessage: row.body,
          uid: row.id,
          ValidityPeriodInSeconds: VALIDITY_SECONDS,
          ...(callbackUrl ? { callback_url: callbackUrl } : {}),
        }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      const text = await res.text();
      let parsed: Record<string, unknown> = {};
      try { parsed = JSON.parse(text); } catch { /* keep the raw text for the log */ }

      if (res.ok && String(parsed.status ?? '').toUpperCase() === 'S') {
        await finish(row.id, {
          status: 'sent',
          attempts,
          provider_message_id: parsed.message_id == null ? null : String(parsed.message_id),
          sent_at: new Date().toISOString(),
          segments: shape.segments,
          claimed_at: null,
          error: null,
        });
        sent++;
      } else {
        const remark = scrub(String(parsed.remarks ?? text), apiPassword);
        // A number the gateway calls invalid will be invalid next time too.
        const permanent =
          /invalid.{0,20}(number|mobile|msisdn|destination)|(number|mobile|msisdn).{0,20}invalid|\bdnd\b|blacklist/i
            .test(remark);
        console.error(`sms-dispatch: ${row.id} refused (HTTP ${res.status}): ${remark}`);
        await finish(row.id, {
          status: permanent || attempts >= MAX_ATTEMPTS ? 'failed' : 'queued',
          attempts,
          claimed_at: null,
          error: landlordError(remark, attempts, permanent),
        });
        failed++;
        if (!permanent) retryable++;
      }
    } catch (e) {
      const timedOut = e instanceof DOMException &&
        (e.name === 'TimeoutError' || e.name === 'AbortError');
      console.error(
        `sms-dispatch: ${row.id} ${timedOut ? 'timed out' : 'could not reach the gateway'}: ` +
        scrub(String(e), apiPassword),
      );
      await finish(row.id, {
        status: attempts >= MAX_ATTEMPTS ? 'failed' : 'queued',
        attempts,
        claimed_at: null,
        error: attempts >= MAX_ATTEMPTS
          ? `Could not reach the SMS gateway. Gave up after ${MAX_ATTEMPTS} attempts.`
          : `Could not reach the SMS gateway. It will be retried (attempt ${attempts} of ${MAX_ATTEMPTS}).`,
      });
      failed++;
      retryable++;
    }
  }

  for (let round = 0; round < (only ? 1 : MAX_ROUNDS); round++) {
    const rows = await claimBatch();
    if (rows === null) {
      if (round === 0) return json({ error: 'Could not read the queue.' }, 500);
      break;
    }
    if (rows.length === 0) break;
    claimedTotal += rows.length;

    for (let i = 0; i < rows.length; i++) {
      if (Date.now() - started > TIME_BUDGET_MS) {
        // Out of time: hand the rest back untouched, attempts unchanged.
        const rest = rows.slice(i).map((r) => r.id);
        const { error } = await supabase
          .from('sms_messages')
          .update({ status: 'queued', claimed_at: null })
          .in('id', rest)
          .eq('status', 'sending');
        if (error) console.error('sms-dispatch: could not release rows:', error.message);
        released += rest.length;
        break;
      }
      await sendOne(rows[i]);
    }

    // Claim again only while the batch came back full, nothing needs a
    // retry, and at least half the time budget is left.
    if (rows.length < BATCH || retryable > 0 || released > 0 ||
        Date.now() - started > TIME_BUDGET_MS / 2) break;
  }

  return json({ claimed: claimedTotal, sent, failed, released });
});
