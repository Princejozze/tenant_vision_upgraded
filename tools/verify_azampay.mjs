// Exercises the AzamPay payment path.
//
//   node tools/verify_azampay.mjs              safe anywhere, production included
//   node tools/verify_azampay.mjs --staging    also pushes real SANDBOX payments
//
// It signs up a throwaway landlord and attacks the payment path the way a
// stranger would. What it checks, in order of how much it would cost to get
// wrong:
//
//   * a forged callback — no secret, or the wrong one — grants nothing, and is
//     refused before anything is read or logged (the callback fails closed)
//   * nothing but the payment functions can write an order or a plan
//   * an anonymous stranger cannot start a payment at all
//   * while no plan is purchasable, checkout answers 403 PAYMENTS_OFF
//
// ONLINE PAYMENT IS OFF AT LAUNCH (migration 0023). This script reads
// public.plans first, asserts PAYMENTS_OFF while nothing is for sale, and
// reports the purchase sections as SKIPPED. Every probe above names a mobile
// network AzamPay does not have, so even a plan that turned purchasable halfway
// through could not make a handset ring.
//
// THE PURCHASE SECTIONS (--staging) push real sandbox payments to a handset
// (AZAMPAY_TEST_PHONE, default AzamPay's sandbox number 0748100100): the price
// comes from the database, a successful push is recorded as PENDING, a fourth
// order in 30 minutes is refused (TOO_MANY), a short payment grants nothing,
// and a genuine callback grants exactly once. They run only when plans are
// purchasable AND --staging is passed, never against the production project,
// and stop at once if checkout reports anything but a sandbox deployment.
//
// Sandbox payments grant a plan only where ALLOW_SANDBOX_GRANTS=true (a staging
// setting). Where it is off — as on production — the genuine callback is
// expected to be recorded as a test payment that grants nothing, and the
// grant-once checks are reported as SKIPPED rather than failed.
//
// Needs the public key. The callback checks that use the shared secret need
// AZAMPAY_CALLBACK_SECRET; --staging also needs SUPABASE_ACCESS_TOKEN.
import { randomBytes, randomUUID } from 'node:crypto';
import {
  loadEnv, head, ok, bad, info, warn, fail, runSql,
  BOLD, RESET, DIM, GREEN, RED, YELLOW,
} from './_env.mjs';

const env = loadEnv();
const BASE = env.SUPABASE_URL.replace(/\/$/, '');
const FUNCTIONS = `${BASE}/functions/v1`;
const ANON = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY;
const CB_SECRET = env.AZAMPAY_CALLBACK_SECRET || '';
const STAGING = process.argv.includes('--staging');
const SANDBOX_PHONE = env.AZAMPAY_TEST_PHONE || '0748100100';

// The project production runs on (DEPLOY.md, section l). --staging refuses to
// run against it. PRODUCTION_PROJECT_REF in .env (comma-separated) adds more.
const PRODUCTION_REFS = new Set([
  'egilvyktiymceducwfzl',
  ...String(env.PRODUCTION_PROJECT_REF || '').split(',').map((s) => s.trim()).filter(Boolean),
]);
const ON_PRODUCTION = PRODUCTION_REFS.has(env.SUPABASE_PROJECT_REF);

// A network AzamPay does not have and a number that is not one: checkout
// refuses both before it writes an order, let alone pushes to a phone.
const NO_PUSH = { provider: 'NotANetwork', phone: '12345' };

let passed = 0;
let failed = 0;
let skipped = 0;
const skippedWhy = [];
const pass = (m) => { ok(m); passed++; };
const fail_ = (m) => { bad(m); failed++; };
const skip = (m) => { console.log(`  ${YELLOW}○ SKIP${RESET} ${m}`); skipped++; skippedWhy.push(m); };

async function post(url, { token, body, apikey = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (apikey) headers.apikey = ANON;
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body ?? {}) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
  return { status: res.status, json };
}

/** PostgREST as the signed-in landlord. */
async function rest(token, path, init = {}) {
  const res = await fetch(`${BASE}/rest/v1${path}`, {
    ...init,
    headers: {
      apikey: ANON,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, ok: res.ok, body };
}

/** Post a callback exactly as AzamPay would, with an optional secret. */
function callback(payload, { secret = CB_SECRET } = {}) {
  const url = `${FUNCTIONS}/azampay-callback` + (secret ? `?k=${encodeURIComponent(secret)}` : '');
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).then(async (r) => ({ status: r.status, text: (await r.text()).slice(0, 300) }));
}

const q = async (sql) => (await runSql(env, sql));
const rows = (r) => (Array.isArray(r.body) ? r.body : []);
const brief = (j) => JSON.stringify(j).slice(0, 200);
const money = (n) => Number(n).toLocaleString('en-US');

/** A '<CODE>: <sentence>' refusal in the shape both clients read. */
function refusedWith(r, status, code) {
  const j = r.json || {};
  return r.status === status && j.code === code &&
    typeof j.message === 'string' && j.error === `${code}: ${j.message}`;
}

async function main() {
  console.log(`${BOLD}Tenant Vision — AzamPay payment path check${RESET}`);
  info(`project ${env.SUPABASE_PROJECT_REF}${STAGING ? ' · --staging' : ''}`);
  if (!CB_SECRET) {
    warn('AZAMPAY_CALLBACK_SECRET is not in .env — the checks that act as AzamPay itself are skipped.');
  }

  const email = `azam-${Date.now()}@tenantvision.test`;
  const password = `Azam-${randomBytes(12).toString('base64url')}-9a!`;

  head('Signing in a throwaway landlord');
  const signUp = await post(`${BASE}/auth/v1/signup`, { body: { email, password } });
  const token = signUp.json?.access_token;
  if (!token) fail(`Could not sign up: ${brief(signUp.json)}`);
  const userId = signUp.json.user.id;
  pass(`signed in as ${email}`);

  const effectivePlan = async () =>
    (await rest(token, '/rpc/effective_plan', { method: 'POST', body: JSON.stringify({ p_uid: userId }) })).body;

  const tidy = { refs: [], probeRefs: [], staging: false, granted: false };

  try {
    // -----------------------------------------------------------------------
    head('1. Is anything for sale?  (public.plans)');
    // -----------------------------------------------------------------------
    const planRes = await rest(token, '/plans?select=key,name,price_monthly,price_yearly,is_purchasable&order=sort_order');
    const plans = rows(planRes);
    if (!plans.length) throw new Error(`could not read public.plans (${planRes.status})`);
    const paid = plans.filter((p) => p.key !== 'free');
    const forSale = paid.filter((p) => p.is_purchasable);
    if (forSale.length === 0) {
      pass(`online payment is OFF: none of ${paid.map((p) => p.name).join(', ')} is purchasable (0023)`);
    } else {
      warn(`online payment is ON for ${forSale.map((p) => p.name).join(', ')}`);
    }

    // -----------------------------------------------------------------------
    head('2. A stranger cannot start a payment');
    // -----------------------------------------------------------------------
    const anon = await post(`${FUNCTIONS}/azampay-checkout`, {
      body: { plan_type: 'pro', ...NO_PUSH },
    });
    if (anon.status === 401) pass('anonymous checkout refused with 401');
    else fail_(`anonymous checkout got ${anon.status}, expected 401`);

    // -----------------------------------------------------------------------
    head('3. What checkout refuses before it looks at a price');
    // -----------------------------------------------------------------------
    const freePlan = await post(`${FUNCTIONS}/azampay-checkout`, {
      token, body: { plan_type: 'free', billing_period: 'monthly', ...NO_PUSH },
    });
    refusedWith(freePlan, 400, 'INVALID')
      ? pass(`the Free plan cannot be bought — "${freePlan.json.error}"`)
      : fail_(`buying Free returned ${freePlan.status} ${brief(freePlan.json)}`);

    const unknown = await post(`${FUNCTIONS}/azampay-checkout`, {
      token, body: { plan_type: 'platinum', billing_period: 'monthly', ...NO_PUSH },
    });
    refusedWith(unknown, 400, 'INVALID')
      ? pass('an unknown plan is refused')
      : fail_(`unknown plan returned ${unknown.status} ${brief(unknown.json)}`);

    const weekly = await post(`${FUNCTIONS}/azampay-checkout`, {
      token, body: { plan_type: 'pro', billing_period: 'weekly', ...NO_PUSH },
    });
    refusedWith(weekly, 400, 'INVALID')
      ? pass('a billing period other than monthly or yearly is refused')
      : fail_(`billing_period 'weekly' returned ${weekly.status} ${brief(weekly.json)}`);

    // -----------------------------------------------------------------------
    head('4. While a plan is not purchasable, checkout says PAYMENTS_OFF  (0023)');
    // -----------------------------------------------------------------------
    for (const p of paid) {
      if (p.is_purchasable) {
        skip(`PAYMENTS_OFF for ${p.name} — it is purchasable on this project`);
        continue;
      }
      const r = await post(`${FUNCTIONS}/azampay-checkout`, {
        token, body: { plan_type: p.key, billing_period: 'monthly', ...NO_PUSH },
      });
      refusedWith(r, 403, 'PAYMENTS_OFF')
        ? pass(`${p.name}: 403 "${r.json.error}"`)
        : fail_(`${p.name}: expected 403 PAYMENTS_OFF, got ${r.status} ${brief(r.json)}`);
    }
    const ordersSoFar = await rest(token, '/subscription_orders?select=id');
    if (ordersSoFar.ok && rows(ordersSoFar).length === 0) pass('no order was written, and no phone was asked to pay');
    else fail_(`orders for this account: ${ordersSoFar.status} ${brief(ordersSoFar.body)}`);

    // -----------------------------------------------------------------------
    head('5. Input the gateway would reject is refused here first');
    // -----------------------------------------------------------------------
    // Checked only after the PAYMENTS_OFF switch, and before an order exists,
    // so with a purchasable plan these are still safe on any project.
    if (forSale.length === 0) {
      skip('phone and network validation — checkout refuses with PAYMENTS_OFF before it reads them');
    } else {
      const target = forSale[0];
      const badPhone = await post(`${FUNCTIONS}/azampay-checkout`, {
        token, body: { plan_type: target.key, provider: 'Azampesa', phone: '12345' },
      });
      const badNet = await post(`${FUNCTIONS}/azampay-checkout`, {
        token, body: { plan_type: target.key, provider: 'Vodacom', phone: '0748100100' },
      });
      if (badPhone.status === 503 || badNet.status === 503) {
        skip(`phone and network validation — AzamPay is not configured on this deployment (503 ${badPhone.json?.code ?? ''})`);
      } else {
        refusedWith(badPhone, 400, 'INVALID')
          ? pass(`bad phone refused — "${badPhone.json.error}"`)
          : fail_(`bad phone got ${badPhone.status}, expected 400 INVALID`);
        refusedWith(badNet, 400, 'INVALID')
          ? pass(`unknown network refused — "${badNet.json.error}"`)
          : fail_(`unknown network got ${badNet.status}, expected 400 INVALID`);
      }
    }

    // -----------------------------------------------------------------------
    head('6. Nothing but the payment functions writes an order');
    // -----------------------------------------------------------------------
    const forged = await rest(token, '/subscription_orders', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        user_id: userId, plan_type: 'enterprise', billing_period: 'monthly', amount: 1,
        merchant_reference: `VERIFY-PROBE-${Date.now()}`, status: 'failed', provider: 'azampay',
      }),
    });
    if (forged.status === 401 || forged.status === 403) {
      pass(`a landlord cannot file an order themselves (${forged.status})`);
    } else {
      fail_(`${RED}a landlord INSERT into subscription_orders answered ${forged.status}${RESET}`);
      if (forged.ok) tidy.staging = true;   // so clean-up removes it
    }

    // GET: a read-only transaction, and arguments that name nothing real.
    for (const [fn, params] of [
      ['open_subscription_order', {
        p_user_id: userId, p_plan_type: 'basic', p_billing_period: 'monthly', p_amount: '1',
        p_merchant_reference: `VERIFY-PROBE-${Date.now()}`, p_provider: 'azampay', p_environment: 'sandbox',
        p_payer_msisdn: '0700000000',
      }],
      ['confirm_subscription_order', { p_order_id: randomUUID(), p_amount: '1', p_provider_ref: 'probe' }],
    ]) {
      const r = await rest(token, `/rpc/${fn}?${new URLSearchParams(params)}`, { method: 'GET' });
      if (r.status === 401 || r.status === 403) pass(`${fn}() is refused to a landlord (${r.status})`);
      else if (r.status === 404) fail_(`${fn}() not found — is migration 0025 applied?`);
      else fail_(`${RED}${fn}() answered ${r.status} to a landlord${RESET}: ${brief(r.body)}`);
    }

    // -----------------------------------------------------------------------
    head('7. A forged callback grants nothing  (the callback fails closed)');
    // -----------------------------------------------------------------------
    // The secret is checked before the body is read, so these name an order
    // that was never created and nothing is looked up, written or logged.
    const forgedPayload = {
      utilityref: `TV-PROBE-${Date.now()}`, reference: 'forged-txn', transactionstatus: 'success',
      amount: '50000', operator: 'Azampesa', msisdn: '0700000000',
    };
    const noSecret = await callback(forgedPayload, { secret: '' });
    if (noSecret.status === 401) {
      pass('a callback without the secret is refused (401)');
    } else if (noSecret.status === 503) {
      pass('a callback without the secret is refused (503: the callback is not configured — no secret, or an invalid AZAMPAY_ENV — so it refuses every callback)');
      warn('set AZAMPAY_CALLBACK_SECRET and run tools/deploy_functions.mjs before payments are switched on');
    } else {
      fail_(`${RED}a callback without the secret answered ${noSecret.status}${RESET}: ${noSecret.text.slice(0, 120)}`);
    }

    const wrongSecret = await callback(forgedPayload, { secret: `wrong-${randomBytes(16).toString('hex')}` });
    if (wrongSecret.status === 401 || wrongSecret.status === 503) {
      pass(`a callback with the wrong secret is refused (${wrongSecret.status})`);
    } else {
      fail_(`${RED}a callback with a wrong secret answered ${wrongSecret.status}${RESET}: ${wrongSecret.text.slice(0, 120)}`);
    }

    const eff = await effectivePlan();
    eff === 'free'
      ? pass('and the landlord is still on Free')
      : fail_(`effective plan after the forged callbacks: ${brief(eff)}`);

    // With the real secret, an unknown order is still refused — and this
    // proves the secret in .env is the one deployed, before anyone relies on
    // it. An authenticated callback is logged, so it is removed afterwards.
    if (!CB_SECRET) {
      skip('callback with the real secret — AZAMPAY_CALLBACK_SECRET is not in .env');
    } else if (!env.SUPABASE_ACCESS_TOKEN) {
      skip('callback with the real secret — needs SUPABASE_ACCESS_TOKEN to remove the log row it leaves');
    } else {
      const probeRef = `TV-PROBE-${Date.now()}-${randomBytes(3).toString('hex')}`;
      tidy.probeRefs.push(probeRef);
      const real = await callback({ ...forgedPayload, utilityref: probeRef });
      if (real.status === 200 && /unknown reference/i.test(real.text)) {
        pass('with the secret from .env, a callback for an unknown order is still refused — and the secret matches the deployed one');
      } else if (real.status === 401) {
        fail_('the AZAMPAY_CALLBACK_SECRET in .env is not the one deployed — run node tools/deploy_functions.mjs');
      } else if (real.status === 503) {
        fail_('azampay-callback answered 503 "not configured": its secret or AZAMPAY_ENV is not set — run node tools/deploy_functions.mjs');
      } else {
        fail_(`an authenticated callback for an unknown order answered ${real.status}: ${real.text.slice(0, 120)}`);
      }
    }

    // -----------------------------------------------------------------------
    head('8. Buying a plan  (staging only)');
    // -----------------------------------------------------------------------
    if (forSale.length === 0) {
      skip('purchase checks — online payment is off on this project, so there is nothing to buy. ' +
           'They run with --staging on a staging project where plans are purchasable.');
    } else if (!STAGING) {
      skip('purchase checks — plans are purchasable here, and these push real payments to a phone. ' +
           'Run with --staging against a staging project.');
    } else if (ON_PRODUCTION) {
      fail_('--staging refused: .env points at the production project. The purchase checks push real ' +
            'payments to a phone; run them against a staging project.');
    } else if (!env.SUPABASE_ACCESS_TOKEN) {
      fail_('--staging needs SUPABASE_ACCESS_TOKEN in .env (to read the callback log and remove its test orders)');
    } else {
      tidy.staging = true;
      await purchaseChecks({ token, userId, forSale, effectivePlan, tidy });
    }
  } catch (e) {
    fail_(e.message ?? String(e));
  } finally {
    head('Cleaning up');
    const refs = [...tidy.refs, ...tidy.probeRefs].map((r) => `'${String(r).replace(/'/g, "''")}'`);
    if ((tidy.staging || refs.length) && !env.SUPABASE_ACCESS_TOKEN) {
      warn(`SUPABASE_ACCESS_TOKEN is not set — remove the test orders and callback logs of ${email} by hand`);
    } else if (tidy.staging || refs.length) {
      try {
        if (refs.length) await q(`delete from public.gateway_callbacks where reference in (${refs.join(',')})`);
        if (tidy.staging) await q(`delete from public.subscription_orders where user_id = '${userId}'`);
        if (tidy.granted) {
          // A sandbox grant on staging: put the throwaway account back on Free.
          await q(`update public.profiles set plan_type = 'free', subscription_status = 'inactive',
                     billing_period = null, subscription_end_date = null where id = '${userId}'`);
        }
        pass('test orders and callback logs removed');
      } catch (e) {
        fail_(`clean-up failed: ${e.message}`);
      }
    }
    await rest(token, '/rpc/reset_my_data', { method: 'POST', body: '{}' });
    info(`account ${email} remains in Authentication → Users`);
  }

  head('Result');
  const colour = failed === 0 ? GREEN : RED;
  console.log(`  ${colour}${BOLD}${failed === 0 ? 'PASS' : 'FAIL'}${RESET}${colour}  ` +
              `${passed} passed, ${failed} failed, ${skipped} skipped${RESET}`);
  for (const why of skippedWhy) console.log(`  ${DIM}  skipped: ${why}${RESET}`);
  console.log();
  // exitCode, not process.exit(): exiting with fetch sockets still open trips a
  // libuv assertion on Windows (Node 24) and turns a pass into exit code 127.
  process.exitCode = failed === 0 ? 0 : 1;
}

/** The --staging sections: real sandbox pushes, and the callbacks around them. */
async function purchaseChecks({ token, userId, forSale, effectivePlan, tidy }) {
  const byKey = Object.fromEntries(forSale.map((p) => [p.key, p]));
  const dearest = byKey.enterprise ??
    [...forSale].sort((a, b) => Number(b.price_monthly) - Number(a.price_monthly))[0];
  const plan = byKey.pro ?? forSale[0];
  const other = byKey.basic ?? forSale[forSale.length - 1];

  const orderOf = async (ref) => rows(await rest(token,
    `/subscription_orders?merchant_reference=eq.${encodeURIComponent(ref)}` +
    '&select=status,provider,payer_msisdn,confirmed_at,gateway_note'))[0] ?? null;
  const profile = async () => rows(await rest(token,
    `/profiles?id=eq.${userId}&select=plan_type,subscription_status,subscription_end_date`))[0] ?? {};

  /** One push; stops the staging run if it is anything but sandbox. */
  const checkout = async (body) => {
    const r = await post(`${FUNCTIONS}/azampay-checkout`, {
      token, body: { provider: 'Azampesa', phone: SANDBOX_PHONE, ...body },
    });
    if (r.json?.merchant_reference) tidy.refs.push(r.json.merchant_reference);
    if (r.status === 200 && r.json.environment !== 'sandbox') {
      throw new Error(`azampay-checkout answered environment "${r.json.environment}" — this is not a ` +
                      'sandbox deployment. Stopping before another phone is asked to pay.');
    }
    return r;
  };

  head('   the price comes from the database, not the caller');
  const cheeky = await checkout({ plan_type: dearest.key, billing_period: 'monthly', amount: 1 });
  if (cheeky.status === 429) {
    skip('purchase checks — this phone already had 3 payment requests in the last 30 minutes ' +
         '(the TOO_MANY limit). Wait, or set AZAMPAY_TEST_PHONE to another sandbox number.');
    return;
  }
  if (cheeky.status !== 200) {
    fail_(`checkout failed: ${brief(cheeky.json)}`);
  } else if (Number(cheeky.json.amount) === Number(dearest.price_monthly)) {
    pass(`asked to pay 1, charged ${money(cheeky.json.amount)} — the caller's amount was ignored`);
  } else {
    fail_(`charged ${cheeky.json.amount}, expected ${dearest.price_monthly}`);
  }

  head('   a successful push is recorded as PENDING, not as money received');
  const started = await checkout({ plan_type: plan.key, billing_period: 'monthly' });
  if (started.status !== 200 || !started.json.merchant_reference) {
    fail_(`could not start a checkout: ${brief(started.json)}`);
    return;
  }
  const ref = started.json.merchant_reference;
  const amount = Number(started.json.amount);
  pass(`push accepted — ${ref}, TZS ${money(amount)}, txn ${started.json.transaction_id ?? '—'}`);

  const row0 = await orderOf(ref);
  row0?.status === 'pending' && row0?.provider === 'azampay'
    ? pass('order is pending — the push response was not mistaken for payment')
    : fail_(`order should be pending, got ${brief(row0)}`);
  (await effectivePlan()) === 'free'
    ? pass('no plan granted yet, as it should be')
    : fail_('a plan was granted before any payment');

  const second = await checkout({ plan_type: other.key, billing_period: 'monthly' });
  const ref2 = second.json?.merchant_reference ?? null;
  if (!ref2) fail_(`the third checkout failed: ${second.status} ${brief(second.json)}`);

  head('   a fourth payment request in 30 minutes is refused  (0025)');
  const fourth = await checkout({ plan_type: plan.key, billing_period: 'yearly' });
  refusedWith(fourth, 429, 'TOO_MANY')
    ? pass(`429 "${fourth.json.error}"`)
    : fail_(`the fourth checkout returned ${fourth.status} ${brief(fourth.json)}`);

  head('   a forged callback grants nothing');
  const forged = await callback({
    utilityref: ref, reference: 'forged-txn', transactionstatus: 'success',
    amount: String(amount), operator: 'Azampesa', msisdn: '0700000000',
  }, { secret: '' });
  const afterForged = await orderOf(ref);
  afterForged?.status === 'pending' && !afterForged?.confirmed_at
    ? pass(`forged callback rejected (HTTP ${forged.status}) — order still pending`)
    : fail_(`FORGED CALLBACK CHANGED THE ORDER: ${brief(afterForged)}`);
  const forgedLogged = Number((await q(`select count(*)::int as n from public.gateway_callbacks
    where reference = '${ref}' and txn_id = 'forged-txn'`))?.[0]?.n ?? 0);
  forgedLogged === 0
    ? pass('and it was not even logged — the secret is checked before anything is written')
    : fail_(`the forged callback was logged ${forgedLogged} time(s)`);

  if (!CB_SECRET) {
    skip('genuine and short callbacks — AZAMPAY_CALLBACK_SECRET is not in .env, so this script cannot act as AzamPay');
    return;
  }

  head('   a callback whose amount does not match grants nothing');
  if (ref2) {
    await callback({
      utilityref: ref2, reference: `txn-${Date.now()}`, transactionstatus: 'success',
      amount: '1',                                 // one shilling for a paid plan
      operator: 'Azampesa', msisdn: '0748100100',
    });
    const short = await orderOf(ref2);
    if (short?.status === 'invalid' && (await effectivePlan()) === 'free') {
      pass('short payment marked invalid, plan not granted');
      if (/test mode/i.test(short.gateway_note || '')) {
        info('  (refused first as a test payment: sandbox grants are off here, so the amount was never compared)');
      }
    } else {
      fail_(`short payment should be invalid with no plan granted, got ${brief(short)}`);
    }
  } else {
    skip('short-payment callback — the order for it could not be created');
  }

  head('   a genuine callback grants the plan exactly once — where sandbox grants are allowed');
  const good = {
    utilityref: ref, reference: `txn-${Date.now()}`, transactionstatus: 'success',
    amount: String(amount), operator: 'Azampesa', msisdn: '0748100100',
  };
  const first = await callback(good);
  info(`  first callback  → HTTP ${first.status} ${first.text.slice(0, 90)}`);
  let sent = 1 + (ref2 ? 1 : 0);   // authenticated callbacks, each of which is logged

  const afterGood = await orderOf(ref);
  if (afterGood?.status === 'invalid' && /test mode/i.test(afterGood.gateway_note || '')) {
    (await effectivePlan()) === 'free'
      ? pass('the sandbox payment was recorded as a test and granted nothing — ALLOW_SANDBOX_GRANTS is off here (the production setting)')
      : fail_('a sandbox payment granted a plan although it was recorded as a test');
    skip('grant-once and replay checks — this deployment does not grant sandbox payments; ' +
         'set ALLOW_SANDBOX_GRANTS=true on the staging project to exercise them');
  } else if (afterGood?.status === 'completed') {
    tidy.granted = true;
    pass('order completed');
    const after = await profile();
    after.plan_type === plan.key && after.subscription_status === 'active'
      ? pass(`plan granted — ${plan.key}, active`)
      : fail_(`plan not granted: ${brief(after)}`);

    const endBefore = after.subscription_end_date ?? null;
    if (!endBefore) fail_('no subscription_end_date was written');

    // The replay. A gateway retries; one payment must never buy two months.
    // Compared as exact strings, so it fails loudly if a replay moves the date.
    const replay = await callback(good);
    sent += 1;
    info(`  replayed        → HTTP ${replay.status} ${replay.text.slice(0, 90)}`);
    const endAfter = (await profile()).subscription_end_date ?? null;
    endBefore && endAfter && endBefore === endAfter
      ? pass(`replay added no second month — end date unchanged at ${endAfter}`)
      : fail_(`REPLAY EXTENDED THE SUBSCRIPTION\n     before ${endBefore}\n     after  ${endAfter}`);
  } else {
    fail_(`after a genuine callback the order is ${brief(afterGood)}`);
  }

  head('   the raw callbacks were kept');
  const refList = [ref, ref2].filter(Boolean).map((r) => `'${r}'`).join(',');
  const logs = Number((await q(`select count(*)::int as n from public.gateway_callbacks
                                 where reference in (${refList})`))?.[0]?.n ?? 0);
  logs === sent
    ? pass(`all ${logs} authenticated callbacks logged for replay and audit (the forged one was not)`)
    : fail_(`expected ${sent} logged callbacks, found ${logs}`);
}

main().catch((e) => fail(e.message ?? String(e)));
