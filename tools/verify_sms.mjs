// =========================================================================
// verify_sms.mjs — does the SMS chain hold, without texting anyone?
//
//   node tools/verify_sms.mjs               DRY RUN (the default): nothing is sent
//   node tools/verify_sms.mjs --live-send   also sends ONE real SMS, to TEST_PHONE
//
// DRY RUN
//   Two throwaway landlords. Every tenant created is one the SMS gates must
//   refuse — one of the twelve sample-data numbers, a sample-data
//   @example.co.tz address, a Kenyan number — so even with SMS switched on,
//   nothing this creates can be queued for a real person. Each refusal is
//   checked: status 'skipped', with the right code and reason.
//
//   What needs a textable number (a message that is actually queued, the Free
//   plan's standard wording, the daily cap, the hourly sweep) runs inside ONE
//   database transaction that always ends by raising an error, so all of it
//   is rolled back. The dispatcher only ever reads committed rows and never
//   sees it; the results come back in the error message.
//
//   It never calls the dispatcher with a key, and never runs the sweep outside
//   such a transaction: the sweep is service-wide and would act for every
//   landlord, not just the test account.
//
// LIVE SEND
//   Only with --live-send AND TEST_PHONE in .env — your own Tanzanian mobile,
//   2557XXXXXXXX or 2556XXXXXXXX. Without both it stays a dry run. After every
//   dry-run check has passed, it adds one tenant with that number and presses
//   Send on a welcome message through sms-send, exactly as a landlord does: one
//   SMS, to that phone, and nowhere else.
//
// Needs SUPABASE_ACCESS_TOKEN: it arranges and reads rows as the owner.
// =========================================================================
import { randomBytes, randomUUID } from 'node:crypto';
import {
  loadEnv, runSql, requireAccessToken, head, ok, bad, warn, info, fail,
  GREEN, RED, YELLOW, RESET, BOLD, DIM,
} from './_env.mjs';

const env = loadEnv();
requireAccessToken(env);
const BASE = env.SUPABASE_URL.replace(/\/$/, '');
const FUNCTIONS = `${BASE}/functions/v1`;
const ANON = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY;

const TZ_MOBILE = /^255[67]\d{8}$/;
/** The sample tenants' numbers (seed_demo_data, 0024 sms_is_demo_tenant). */
const DEMO_NUMBERS = new Set([
  '255754118220', '255762441018', '255655380177', '255713884512',
  '255784110945', '255768223410', '255715903447', '255688274552',
  '255719660813', '255745009238', '255692117740', '255773512904',
]);

/** normalise_msisdn() from 0024, in JS. */
function msisdn(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('00')) d = d.slice(2);
  if (/^2550\d{9}$/.test(d)) d = '255' + d.slice(4);
  if (d.startsWith('0')) return '255' + d.slice(1);
  if (d.startsWith('255')) return d;
  if (d.length === 9) return '255' + d;
  return d;
}

// --live-send is honoured only with a usable TEST_PHONE. Its value is never
// printed.
const LIVE_ASKED = process.argv.includes('--live-send');
const testPhone = env.TEST_PHONE ? msisdn(env.TEST_PHONE) : null;
let liveBlocked = null;
if (!env.TEST_PHONE) liveBlocked = 'TEST_PHONE is not set in .env';
else if (!TZ_MOBILE.test(testPhone || '')) liveBlocked = 'TEST_PHONE in .env is not a Tanzanian mobile number (2557XXXXXXXX or 2556XXXXXXXX)';
else if (DEMO_NUMBERS.has(testPhone)) liveBlocked = 'TEST_PHONE is one of the sample-data numbers, which are never texted';
const LIVE = LIVE_ASKED && !liveBlocked;

let passed = 0;
let failed = 0;
let skipped = 0;
const skippedWhy = [];
const pass = (m) => { ok(m); passed++; };
const fail_ = (m) => { bad(m); failed++; };
const skip = (m) => { console.log(`  ${YELLOW}○ SKIP${RESET} ${m}`); skipped++; skippedWhy.push(m); };
const check = (cond, m, detail) => (cond ? pass(m) : fail_(detail ? `${m} — ${detail}` : m));

const q = (s) => String(s).replace(/'/g, "''");
const sql = (text) => runSql(env, text);
const one = async (text) => (await sql(text))?.[0] ?? {};

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

async function signUp(tag) {
  const email = `sms-${tag}-${Date.now()}@tenantvision.test`;
  const r = await fetch(`${BASE}/auth/v1/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON },
    body: JSON.stringify({ email, password: `Sms-${randomBytes(12).toString('base64url')}-9a!` }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) {
    throw new Error(`sign-up failed (${r.status}): ${String(j.msg || j.error_description || j.message || '').slice(0, 160)}`);
  }
  return { email, uid: j.user.id, token: j.access_token };
}

/** PostgREST as a user, or with the public key alone when `user` is null. */
async function rest(user, path, init = {}) {
  const res = await fetch(`${BASE}/rest/v1${path}`, {
    ...init,
    headers: {
      apikey: ANON,
      Authorization: `Bearer ${user ? user.token : ANON}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, ok: res.ok, body };
}
const rows = (r) => (Array.isArray(r.body) ? r.body : []);
const rpc = (user, fn, params) => rest(user, `/rpc/${fn}`, { method: 'POST', body: JSON.stringify(params) });

/** POST to an edge function. */
async function fn(slug, { auth = null, body = {}, query = '' } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) { headers.Authorization = `Bearer ${auth}`; headers.apikey = ANON; }
  const res = await fetch(`${FUNCTIONS}/${slug}${query}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 160) }; }
  return { status: res.status, json };
}
const sendAs = (user, body) => fn('sms-send', { auth: user.token, body });
const codeOf = (r) => /^([A-Z_]{3,}):\s*([\s\S]*)$/.exec(String(r.json?.error ?? '')) ?? [];

// ---------------------------------------------------------------------------
// The rolled-back transaction.
//
// One DO block: whatever it does, its last statement raises, so the whole
// statement — and every row it wrote — is rolled back. Its findings travel
// out in the error message as JSON after TAG.
// ---------------------------------------------------------------------------
const TAG = 'TV_ROLLED_BACK';

/** The first complete JSON object in `s`, read with strings respected. */
function firstJsonObject(s) {
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return s.slice(start, i + 1);
  }
  return null;
}

/** The JSON a block raised after TAG, wherever the API put the message. */
function extractTagged(raw) {
  const texts = [String(raw ?? '')];
  try {
    const j = JSON.parse(texts[0]);
    if (j && typeof j === 'object') texts.unshift(String(j.message ?? ''), String(j.error ?? ''));
  } catch { /* not JSON: search the text as it is */ }
  for (const t of texts) {
    const at = t.indexOf(`${TAG} `);
    if (at < 0) continue;
    const rest = t.slice(at + TAG.length + 1);
    // As sent, or still JSON-escaped inside a body that was not parsed.
    for (const candidate of [rest, rest.replace(/\\\\/g, '\u0000').replace(/\\"/g, '"').replace(/\u0000/g, '\\')]) {
      const json = firstJsonObject(candidate);
      if (!json) continue;
      try { return JSON.parse(json); } catch { /* try the next */ }
    }
  }
  return null;
}

async function rolledBack(declare, body) {
  const block = `do $tv$
declare
  v_out jsonb := '{}'::jsonb;
${declare}
begin
${body}
  raise exception '${TAG} %', v_out::text;
end
$tv$;`;
  let result;
  try {
    result = await sql(block);
  } catch (e) {
    const found = extractTagged(e.body ?? e.message);
    if (found) return found;
    throw new Error(`the rolled-back block failed before it finished (nothing was kept): ` +
                    String(e.body ?? e.message).replace(/\s+/g, ' ').slice(0, 300));
  }
  const found = extractTagged(JSON.stringify(result));
  if (found) return found;
  throw new Error('the rolled-back block did not report back');
}

async function main() {
  console.log(`\n${BOLD}Tenant Vision — SMS gateway${RESET}`);
  info(`project ${env.SUPABASE_PROJECT_REF}`);
  if (LIVE) {
    console.log(`  ${YELLOW}${BOLD}LIVE SEND${RESET} — after every dry-run check passes, ONE SMS goes to your TEST_PHONE.`);
  } else {
    console.log(`  ${GREEN}${BOLD}DRY RUN${RESET} — no SMS will be sent to anyone.`);
    if (LIVE_ASKED) warn(`--live-send ignored: ${liveBlocked}. Running as a dry run.`);
    else if (!liveBlocked) info('TEST_PHONE is set; add --live-send to text it once.');
  }

  let A = null;
  let B = null;
  let H = null;
  const T = {};
  let rooms = [];
  let probeId = null;

  try {
    A = await signUp('a');
    B = await signUp('b');
    pass(`two throwaway landlords: ${A.email}, ${B.email}`);

    // -------------------------------------------------------------------------
    head('1. Every landlord starts with templates, and with SMS OFF');
    // -------------------------------------------------------------------------
    const tpl = await sql(`select kind, enabled from public.sms_templates
                            where landlord_id = '${q(A.uid)}' order by kind`);
    const kinds = tpl.map((r) => r.kind);
    check(kinds.length === 6 && kinds.includes('utility_bill'),
      `all six messages seeded, utility_bill included (${kinds.join(', ')})`);

    const set = await sql(`select enabled from public.sms_settings where landlord_id = '${q(A.uid)}'`);
    check(set.length === 1, 'settings row created');
    check(set[0]?.enabled === false,
      'SMS is OFF until the landlord turns it on',
      'an app that texts tenants at the landlord\'s cost without being asked is a bug');

    const free = rows(await rest(A, '/plans?key=eq.free&select=name,sms_monthly_quota,sms_daily_cap'))[0] ?? {};
    const dailyCap = Number(free.sms_daily_cap);
    info(`Free plan: ${free.sms_monthly_quota} SMS a month, ${free.sms_daily_cap} in 24 hours; standard wording, no announcements`);

    const switches = Object.fromEntries((await sql(
      `select key, value from public.app_settings where key in ('sms_enabled', 'sms_global_daily_cap')`))
      .map((r) => [r.key, r.value]));
    const smsOn = !/^(false|off|0|no)$/i.test(String(switches.sms_enabled ?? 'true').trim());
    info(`service-wide: sms_enabled=${switches.sms_enabled ?? '(unset)'}, sms_global_daily_cap=${switches.sms_global_daily_cap ?? '(unset)'}`);
    if (!smsOn) warn('SMS is paused service-wide — every message is skipped with SMS_OFF before the number checks.');

    // -------------------------------------------------------------------------
    head('2. The doors that must stay shut  (0024)');
    // -------------------------------------------------------------------------
    for (const table of ['sms_messages', 'sms_settings', 'sms_templates', 'app_settings']) {
      const r = await rest(null, `/${table}?select=*&limit=1`);
      check(r.status === 401 || r.status === 403 || (table === 'app_settings' && r.status === 404),
        `the public key is refused on ${table} (${r.status})`,
        r.status === 200 ? `answered 200 with ${rows(r).length} row(s)` : JSON.stringify(r.body).slice(0, 100));
    }
    const appAsUser = await rest(A, '/app_settings?select=*');
    check(appAsUser.status === 401 || appAsUser.status === 403 || appAsUser.status === 404,
      `a signed-in landlord cannot read app_settings (${appAsUser.status})`,
      appAsUser.status === 200 ? `answered 200 with ${rows(appAsUser).length} row(s)` : '');

    // GET: read-only, so a grant that should be gone could change nothing; and
    // the arguments name a tenant and a message that do not exist.
    for (const [name, params] of [
      ['queue_sms', { p_tenant_id: randomUUID(), p_kind: 'welcome' }],
      ['claim_sms_batch', { p_limit: '1', p_message_id: randomUUID() }],
      ['seed_sms_defaults', { p_landlord: A.uid }],
    ]) {
      const r = await rest(A, `/rpc/${name}?${new URLSearchParams(params)}`, { method: 'GET' });
      check(r.status === 401 || r.status === 403, `${name}() is refused to a signed-in landlord (${r.status})`,
        JSON.stringify(r.body).slice(0, 100));
    }

    // Asked for one message that does not exist, so even an open door could
    // send nothing. Stops knocking at the first door that is not shut.
    const dispatchBody = { message_id: randomUUID() };
    for (const [label, auth] of [
      ['without a key', null],
      ['with the public key', ANON],
      ["with a landlord's sign-in token", A.token],
    ]) {
      const r = await fn('sms-dispatch', { auth, body: dispatchBody });
      if (r.status === 401) { pass(`sms-dispatch ${label} — 401`); continue; }
      fail_(r.status === 404
        ? 'sms-dispatch is not deployed (404) — run node tools/deploy_functions.mjs'
        : `${RED}sms-dispatch ${label} answered ${r.status}${RESET}: ${JSON.stringify(r.json).slice(0, 100)}`);
      break;
    }

    // -------------------------------------------------------------------------
    head('3. A property, and tenants nobody can text');
    // -------------------------------------------------------------------------
    const house = await rpc(A, 'create_property_with_rooms', {
      p_name: 'SMS Test House', p_location: 'Dar', p_address: 'Plot 1',
      p_property_type: 'single', p_units_per_floor: [4],
      p_description: null, p_has_utilities: false,
    });
    if (!house.ok) throw new Error(`could not create the property: ${house.status} ${JSON.stringify(house.body).slice(0, 160)}`);
    H = house.body.id;
    pass('property created (4 rooms, inside the Free plan)');
    rooms = rows(await rest(A, `/rooms?house_id=eq.${H}&select=id,room_number&order=room_number`));

    const today = new Date();
    const todayStr = ymd(today);
    // Two months behind, on a day that is not today, so the sweep finds it
    // overdue rather than due.
    const behind = ymd(new Date(today.getFullYear(), today.getMonth() - 2, (today.getDate() % 28) + 1));
    const tenants = [
      ['T1', 'Asha', 'Mwinyi', '0754118220', null, todayStr],                        // sample-data number
      ['T2', 'Juma', 'Kileo', '+254 712 345 678', null, behind],                     // Kenyan number
      ['T3', 'Neema', 'Shirima', '+254 700 000 001', 'neema.shirima@example.co.tz', todayStr], // sample-data address
    ];
    for (let i = 0; i < tenants.length; i++) {
      const [tag, first, last, phone, mail, start] = tenants[i];
      const r = await rpc(A, 'assign_tenant', {
        p_house_id: H, p_room_id: rooms[i].id,
        p_first_name: first, p_last_name: last,
        p_monthly_rent: 100000, p_start_date: start,
        p_email: mail, p_phone: phone,
        p_national_id: null, p_emergency_contact: null,
      });
      if (!r.ok) throw new Error(`could not assign ${first}: ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
      T[tag] = r.body.id;
    }
    pass('three tenants: a sample-data number, a Kenyan number, a sample-data address');

    const whileOff = await one(`select count(*)::int as n from public.sms_messages where landlord_id = '${q(A.uid)}'`);
    check(whileOff.n === 0, 'nothing was queued while SMS is off — not even the welcome texts',
      `found ${whileOff.n} — the master switch is not being honoured`);

    // -------------------------------------------------------------------------
    head('4. With SMS on, every gate holds  (0024)');
    // -------------------------------------------------------------------------
    // Belt and braces before the switch goes on: no tenant of this landlord
    // may be textable. If one ever is, stop here.
    const reachable = await one(`
      select count(*)::int as n
        from public.tenants t join public.houses h on h.id = t.house_id
       where h.landlord_id = '${q(A.uid)}'
         and coalesce(public.normalise_msisdn(t.phone), '') ~ '^255[67][0-9]{8}$'
         and not public.sms_is_demo_tenant(t.email, t.phone)`);
    if (reachable.n !== 0) throw new Error(`refusing to switch SMS on: ${reachable.n} test tenant(s) could be texted`);

    // On, and the landlord's sending hour moved twelve hours away, so the real
    // hourly sweep does not visit this account while the test runs.
    await sql(`update public.sms_settings
                  set enabled = true,
                      send_hour = (extract(hour from now() at time zone 'Africa/Dar_es_Salaam')::int + 12) % 24
                where landlord_id = '${q(A.uid)}'`);

    const expectCode = smsOn ? 'SMS_NUMBER' : 'SMS_OFF';
    for (const [tag, label, reason] of [
      ['T1', 'a sample-data number', /sample tenant/i],
      ['T3', 'a sample-data @example.co.tz address', /sample tenant/i],
      ['T2', 'a Kenyan number', /not a Tanzanian mobile/i],
    ]) {
      const queued = await one(`select public.queue_sms('${q(T[tag])}', 'welcome') as id`);
      const row = await one(`select status, skip_code, error from public.sms_messages
                              where tenant_id = '${q(T[tag])}' and kind = 'welcome'
                              order by queued_at desc limit 1`);
      check(queued.id === null && row.status === 'skipped' && row.skip_code === expectCode &&
            (!smsOn || reason.test(row.error || '')),
        `${label}: skipped, ${row.skip_code} — "${row.error}"`,
        `queue_sms returned ${queued.id}, row ${JSON.stringify(row)}`);
    }
    const waiting = await one(`select count(*)::int as n from public.sms_messages
                                where landlord_id = '${q(A.uid)}'
                                  and status in ('queued', 'sending', 'sent', 'delivered')`);
    check(waiting.n === 0, 'nothing for this landlord is waiting to be sent, or claims to have been');

    // -------------------------------------------------------------------------
    head('5. What the Send button gets back  (sms-send, Free plan)');
    // -------------------------------------------------------------------------
    const type = await rest(A, '/utility_types', {
      method: 'POST', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ house_id: H, name: 'Water', icon: 'droplet', billing_type: 'customPerTenant' }),
    });
    const bill = type.ok ? await rest(A, '/utility_bills', {
      method: 'POST', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        house_id: H, utility_type_id: rows(type)[0].id, utility_type_name: 'Water',
        month: `${todayStr.slice(0, 7)}-01`, total_amount: 15000,
        tenant_amounts: { [T.T1]: 10000, [T.T2]: 5000 },
      }),
    }) : type;
    const billId = rows(bill)[0]?.id ?? null;
    if (!billId) fail_(`could not raise a utility bill to test with: ${bill.status} ${JSON.stringify(bill.body).slice(0, 120)}`);

    const before = await one(`select count(*)::int as n from public.sms_messages where landlord_id = '${q(A.uid)}'`);

    const ann = await sendAs(A, { tenant_id: T.T1, kind: 'announcement', message: 'The water will be off tomorrow.' });
    check(ann.status === 403 && codeOf(ann)[1] === 'SMS_PLAN',
      `an announcement on the Free plan is refused — "${ann.json?.error}"`,
      `HTTP ${ann.status} ${JSON.stringify(ann.json).slice(0, 120)}`);

    const welcome = await sendAs(A, { tenant_id: T.T1, kind: 'welcome' });
    const wantStatus = smsOn ? 422 : 409;
    check(welcome.status === wantStatus && codeOf(welcome)[1] === expectCode,
      `a manual send to a sample tenant is refused — "${welcome.json?.error}"`,
      `HTTP ${welcome.status} ${JSON.stringify(welcome.json).slice(0, 120)}`);

    if (billId) {
      const util = await sendAs(A, { tenant_id: T.T1, kind: 'utility_bill', bill_id: billId });
      check(util.status === wantStatus && codeOf(util)[1] === expectCode,
        `utility_bill (new kind) is worked out from the bill and meets the same gates — "${util.json?.error}"`,
        `HTTP ${util.status} ${JSON.stringify(util.json).slice(0, 120)}`);
    }

    const stolen = await sendAs(B, { tenant_id: T.T1, kind: 'rent_overdue' });
    check(stolen.status === 403 || stolen.status === 404,
      `another landlord cannot text this landlord's tenant (HTTP ${stolen.status})`,
      JSON.stringify(stolen.json).slice(0, 140));

    const afterSend = await one(`select count(*)::int as n from public.sms_messages where landlord_id = '${q(A.uid)}'`);
    check(afterSend.n === before.n, 'refused manual sends are answered, not logged — no row was added',
      `${afterSend.n - before.n} row(s) appeared`);

    // -------------------------------------------------------------------------
    head('6. A textable number, inside a transaction that is rolled back');
    // -------------------------------------------------------------------------
    if (!smsOn) {
      skip('the queued path — SMS is paused service-wide (app_settings.sms_enabled), so nothing would queue');
    } else if (!(dailyCap !== 0 && Number(free.sms_monthly_quota) !== 0)) {
      skip('the queued path — the Free plan includes no SMS');
    } else if (!billId) {
      skip('the queued path — needs the utility bill above');
    } else {
      const cap = dailyCap > 0 ? dailyCap : 0;
      // A block that errors is rolled back just the same; report it and go on.
      const r = await rolledBack(`
  v_r     jsonb;
  v_body  text;
  v_phone text;`, `
  -- Juma gets a well-formed Tanzanian number, and the landlord's welcome a
  -- wording of their own. Both are undone by the raise at the end.
  update public.tenants set phone = '0712 000 000', email = null where id = '${q(T.T2)}';
  update public.sms_templates set body = 'CUSTOM WORDING for {tenant}'
   where landlord_id = '${q(A.uid)}' and kind = 'welcome';

  v_r := public.sms_queue_internal('${q(T.T2)}'::uuid, 'welcome', '{}'::jsonb, null, false);
  select m.body, m.phone into v_body, v_phone
    from public.sms_messages m where m.id = nullif(v_r ->> 'id', '')::uuid;
  v_out := v_out || jsonb_build_object('welcome', v_r, 'welcome_body', v_body, 'welcome_phone', v_phone);

  v_r := public.sms_request('${q(A.uid)}'::uuid, '${q(T.T2)}'::uuid, 'utility_bill', null, '${q(billId)}'::uuid);
  select m.body into v_body from public.sms_messages m where m.id = nullif(v_r ->> 'id', '')::uuid;
  v_out := v_out || jsonb_build_object('utility', v_r, 'utility_body', v_body);

  update public.tenants set phone = '0222 123 456' where id = '${q(T.T2)}';
  v_out := v_out || jsonb_build_object('landline',
    public.sms_queue_internal('${q(T.T2)}'::uuid, 'welcome', '{}'::jsonb, null, false));

  update public.tenants set phone = '0712 000 000' where id = '${q(T.T2)}';
  insert into public.sms_messages (landlord_id, tenant_id, house_id, kind, phone, body, status)
  select '${q(A.uid)}'::uuid, '${q(T.T2)}'::uuid, '${q(H)}'::uuid, 'rent_due', '255712000000', 'verify_sms cap filler', 'sent'
    from generate_series(1, ${cap});
  v_out := v_out || jsonb_build_object('over_cap',
    public.sms_queue_internal('${q(T.T2)}'::uuid, 'rent_overdue', '{}'::jsonb, null, false));`)
        .catch((e) => { fail_(`the queued-path checks could not run — ${e.message}`); return null; });

      if (r) {
        check(r.welcome?.outcome === 'queued',
          'a well-formed Tanzanian mobile is accepted: the welcome was queued (then rolled back, never sent)',
          JSON.stringify(r.welcome));
        check(r.welcome_phone === '255712000000', 'the number was normalised to 255…', `got ${r.welcome_phone}`);
        const body = String(r.welcome_body ?? '');
        check(body.includes('Juma'), "the tenant's name is filled in", body.slice(0, 90));
        check(!body.includes('{'), 'no placeholder is left unreplaced', body.slice(0, 90));
        check(body !== '' && !body.includes('CUSTOM WORDING'),
          "Free plan: the standard wording is sent, not the landlord's own template", body.slice(0, 90));
        check(r.utility?.outcome === 'queued' && /Water/.test(r.utility_body ?? '') && /5,000/.test(r.utility_body ?? ''),
          `utility_bill renders the tenant's share: "${String(r.utility_body ?? '').slice(0, 80)}"`,
          JSON.stringify(r.utility));
        check(r.landline?.code === 'SMS_NUMBER',
          'a landline (022…) is refused: only 2556…/2557… mobiles are texted', JSON.stringify(r.landline));
        if (cap > 0) {
          check(r.over_cap?.code === 'SMS_QUOTA',
            `past ${cap} messages in 24 hours the Free plan's cap refuses the next — "${r.over_cap?.reason}"`,
            JSON.stringify(r.over_cap));
        } else {
          skip('the daily cap — the Free plan has no daily cap');
        }
      }

      const leaked = await one(`select count(*)::int as n from public.sms_messages
                                 where landlord_id = '${q(A.uid)}' and status in ('queued', 'sending', 'sent')`);
      const phone = await one(`select phone from public.tenants where id = '${q(T.T2)}'`);
      check(leaked.n === 0 && phone.phone === '+254 712 345 678',
        "and all of it was rolled back: nothing queued, Juma's number as it was",
        `queued/sent rows: ${leaked.n}, phone: ${phone.phone}`);
    }

    // -------------------------------------------------------------------------
    head('7. The sweep does not text twice  (inside a rolled-back transaction)');
    // -------------------------------------------------------------------------
    if (!smsOn) {
      skip('the sweep — SMS is paused service-wide, so it does nothing');
    } else {
      // The sweep is service-wide. Run here, inside the block, whatever it
      // would have queued for anyone is undone with everything else.
      const s = await rolledBack(`
  v_first  integer;
  v_second integer;
  v_m1     integer;
  v_m2     integer;`, `
  update public.sms_settings
     set send_hour = extract(hour from now() at time zone 'Africa/Dar_es_Salaam')::int
   where landlord_id = '${q(A.uid)}';
  v_first := public.sweep_rent_sms();
  select count(*) into v_m1 from public.sms_messages
   where landlord_id = '${q(A.uid)}' and kind in ('rent_due', 'rent_overdue');
  v_second := public.sweep_rent_sms();
  select count(*) into v_m2 from public.sms_messages
   where landlord_id = '${q(A.uid)}' and kind in ('rent_due', 'rent_overdue');
  v_out := jsonb_build_object('first', v_first, 'second', v_second, 'mine_first', v_m1, 'mine_second', v_m2);`)
        .catch((e) => { fail_(`the sweep check could not run — ${e.message}`); return null; });

      if (s) {
        check(Number(s.mine_first) >= 1,
          "the sweep found the tenant two months behind (and skipped them: it isn't a Tanzanian number)",
          JSON.stringify(s));
        check(Number(s.mine_second) === Number(s.mine_first),
          'running it again added nothing for them — a skipped tenant is not retried every hour',
          JSON.stringify(s));
        check(Number(s.second) === 0,
          'and the second run queued nothing service-wide — a cron that fires twice does not text twice',
          `the second run queued ${s.second}`);
        info(`  (the first run would have queued ${s.first} message(s) service-wide; rolled back, none sent)`);
      }
      const after = await one(`select count(*)::int as n from public.sms_messages
                                where landlord_id = '${q(A.uid)}' and kind in ('rent_due', 'rent_overdue')`);
      check(after.n === 0, 'and the sweep left nothing behind once rolled back', `${after.n} row(s) remain`);
    }

    // -------------------------------------------------------------------------
    head('8. Delivery reports, and the log');
    // -------------------------------------------------------------------------
    // A row that claims it was sent — status 'sent', which no dispatcher ever
    // claims again — and a "phone number" that is not one.
    probeId = (await one(`
      insert into public.sms_messages
        (landlord_id, tenant_id, house_id, kind, phone, body, status, sent_at, provider_message_id)
      values ('${q(A.uid)}', '${q(T.T1)}', '${q(H)}', 'welcome', '000000000000',
              'verify_sms delivery-report probe: never sent', 'sent', now(), 'verify-probe')
      returning id`)).id;

    const report = { uid: probeId, DLRStatus: 'Delivered', ErrorDescription: '000', MessageParts: 1, ClientCost: 0 };
    const dlr1 = await fn('sms-dlr', { body: report });
    const dlr2 = await fn('sms-dlr', { body: report, query: `?k=wrong-${randomBytes(16).toString('hex')}` });
    if (dlr1.status !== 200 || dlr2.status !== 200) {
      warn(`sms-dlr answered ${dlr1.status} / ${dlr2.status}, not 200 — Mmoja's real reports may be refused too`);
    }
    const afterDlr = await one(`select status, dlr_status from public.sms_messages where id = '${q(probeId)}'`);
    check(afterDlr.status === 'sent' && afterDlr.dlr_status === null,
      'a delivery report without the secret, or with a wrong one, changed nothing',
      JSON.stringify(afterDlr));

    const tamper = await rest(A, `/sms_messages?id=eq.${probeId}`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ status: 'delivered' }),
    });
    const stillSent = await one(`select status from public.sms_messages where id = '${q(probeId)}'`);
    check((tamper.status === 401 || tamper.status === 403 || rows(tamper).length === 0) && stillSent.status === 'sent',
      `the send log cannot be edited by the landlord (HTTP ${tamper.status})`,
      'a log the client can rewrite is worth nothing');

    const mine = await rest(A, '/sms_messages?select=id');
    const theirs = await rest(B, '/sms_messages?select=id');
    check(rows(mine).some((m) => m.id === probeId) && rows(theirs).length === 0,
      'the landlord reads their own log; another landlord reads none of it',
      `own ${rows(mine).length}, other ${rows(theirs).length}`);

    // -------------------------------------------------------------------------
    head('9. One real SMS, to your TEST_PHONE  (--live-send)');
    // -------------------------------------------------------------------------
    if (!LIVE) {
      skip(LIVE_ASKED
        ? `live send — ${liveBlocked}`
        : 'live send — this was a dry run (add --live-send, with TEST_PHONE in .env, to text your own phone once)');
    } else if (failed > 0) {
      skip('live send — not attempted, because a check above failed');
    } else if (!smsOn) {
      skip('live send — SMS is paused service-wide (app_settings.sms_enabled)');
    } else {
      // Added with this landlord's SMS off, so the welcome trigger stays quiet;
      // then switched on and sent once by hand, the way the Send button does.
      await sql(`update public.sms_settings set enabled = false where landlord_id = '${q(A.uid)}'`);
      const tl = await rpc(A, 'assign_tenant', {
        p_house_id: H, p_room_id: rooms[3].id,
        p_first_name: 'Test', p_last_name: 'Owner',
        p_monthly_rent: 100000, p_start_date: todayStr,
        p_email: null, p_phone: testPhone,
        p_national_id: null, p_emergency_contact: null,
      });
      if (!tl.ok) {
        fail_(`could not add the TEST_PHONE tenant: ${tl.status} ${JSON.stringify(tl.body).slice(0, 120)}`);
      } else {
        const textable = await sql(`
          select t.id, public.normalise_msisdn(t.phone) as phone
            from public.tenants t join public.houses h on h.id = t.house_id
           where h.landlord_id = '${q(A.uid)}'
             and coalesce(public.normalise_msisdn(t.phone), '') ~ '^255[67][0-9]{8}$'
             and not public.sms_is_demo_tenant(t.email, t.phone)`);
        if (textable.length !== 1 || textable[0].id !== tl.body.id || textable[0].phone !== testPhone) {
          throw new Error('refusing to send: the only textable tenant must be the TEST_PHONE one');
        }
        await sql(`update public.sms_settings set enabled = true where landlord_id = '${q(A.uid)}'`);
        const sent = await sendAs(A, { tenant_id: tl.body.id, kind: 'welcome' });
        if (sent.status === 200 && sent.json?.ok) {
          pass(`one SMS handed to Mmoja for your TEST_PHONE — check your phone: "${String(sent.json.body ?? '').slice(0, 90)}"`);
          for (let i = 0; i < 10; i++) {
            const st = await one(`select status, dlr_status from public.sms_messages where id = '${q(sent.json.message_id)}'`);
            if (st.dlr_status || st.status === 'delivered' || st.status === 'undelivered') {
              info(`  delivery report: ${st.status}${st.dlr_status ? ` (${st.dlr_status})` : ''}`);
              break;
            }
            if (i === 9) info('  no delivery report within 30 s — Mmoja reports later; the phone is the real check');
            await new Promise((r) => setTimeout(r, 3000));
          }
        } else if (sent.status === 202) {
          fail_('queued but not handed over — sms-dispatch could not reach Mmoja (not configured, or slow). ' +
                'The row is deleted at clean-up, so it will not go out later.');
        } else {
          fail_(`sms-send answered ${sent.status}: ${JSON.stringify(sent.json).slice(0, 160)}`);
        }
        await sql(`update public.sms_settings set enabled = false where landlord_id = '${q(A.uid)}'`);
      }
    }
  } catch (e) {
    fail_(e.message ?? String(e));
  } finally {
    head('Cleanup');
    const users = [A, B].filter(Boolean);
    if (users.length) {
      const ids = users.map((u) => `'${q(u.uid)}'`).join(',');
      try {
        // Off first, so a row still queued would be dropped by the dispatcher
        // (SMS_OFF) even before it is deleted.
        await sql(`update public.sms_settings set enabled = false where landlord_id in (${ids})`);
        await sql(`delete from public.sms_messages where landlord_id in (${ids})`);
        for (const u of users) await rpc(u, 'reset_my_data', {});
        const left = await one(`select
            (select count(*) from public.houses where landlord_id in (${ids}))::int as houses,
            (select count(*) from public.sms_messages where landlord_id in (${ids}))::int as sms`);
        check(left.houses === 0 && left.sms === 0,
          'test data removed: properties, tenants, bills and every SMS row',
          JSON.stringify(left));
      } catch (e) {
        fail_(`clean-up failed: ${e.message}`);
      }
      info(`accounts ${users.map((u) => u.email).join(' and ')} remain — delete in Authentication -> Users`);
    }
  }

  head('Result');
  const colour = failed === 0 ? GREEN : RED;
  console.log(`  ${colour}${BOLD}${failed === 0 ? 'PASS' : 'FAIL'}${RESET}${colour}  ` +
              `${passed} passed, ${failed} failed, ${skipped} skipped${RESET}`);
  for (const why of skippedWhy) console.log(`  ${DIM}  skipped: ${why}${RESET}`);
  console.log(`  ${DIM}${LIVE ? 'live send requested' : 'dry run — no SMS was sent'}${RESET}\n`);
  // exitCode, not process.exit(): exiting with fetch sockets still open trips a
  // libuv assertion on Windows (Node 24) and turns a pass into exit code 127.
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((e) => fail(e.message ?? String(e)));
