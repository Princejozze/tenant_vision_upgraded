// Exercises the Pesapal payment path.
//
//   node tools/verify_payments.mjs              safe anywhere, production included
//   node tools/verify_payments.mjs --staging    also opens real sandbox orders
//
// It signs up a throwaway landlord and checks the things that decide whether
// payment is safe: that a stranger cannot start one, that nothing but the
// payment functions can write an order or a plan, and that a forged IPN
// grants nothing.
//
// ONLINE PAYMENT IS OFF AT LAUNCH. Migration 0023 makes every paid plan
// unpurchasable, and pesapal-checkout answers 403 PAYMENTS_OFF before it talks
// to Pesapal. This script reads public.plans first: while nothing is for sale
// it asserts that refusal, and reports the purchase sections as SKIPPED.
//
// THE PURCHASE SECTIONS (--staging) open real Pesapal orders: the price comes
// from the database, a sandbox order is created and priced, yearly is priced
// separately, the fourth pending order is refused (TOO_MANY), and an IPN for
// an unpaid order is checked with Pesapal rather than believed. They run only
// when plans are purchasable AND --staging is passed, and never against the
// production project. Nothing here needs production to allow sandbox grants.
//
// Without --staging it needs only the public key. --staging also needs
// SUPABASE_ACCESS_TOKEN (to read the IPN cache and remove its test orders).
import { randomBytes, randomUUID } from 'node:crypto';
import {
  loadEnv, head, ok, bad, info, warn, fail, runSql,
  BOLD, RESET, DIM, GREEN, RED, YELLOW,
} from './_env.mjs';

const env = loadEnv();
const BASE = env.SUPABASE_URL.replace(/\/$/, '');
const FUNCTIONS = `${BASE}/functions/v1`;
const ANON = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY;
const STAGING = process.argv.includes('--staging');

// The project production runs on (DEPLOY.md, section l). --staging refuses to
// run against it. PRODUCTION_PROJECT_REF in .env (comma-separated) adds more.
const PRODUCTION_REFS = new Set([
  'egilvyktiymceducwfzl',
  ...String(env.PRODUCTION_PROJECT_REF || '').split(',').map((s) => s.trim()).filter(Boolean),
]);
const ON_PRODUCTION = PRODUCTION_REFS.has(env.SUPABASE_PROJECT_REF);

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
  console.log(`${BOLD}Tenant Vision — payment path check (Pesapal)${RESET}`);
  info(`project ${env.SUPABASE_PROJECT_REF}${STAGING ? ' · --staging' : ''}`);

  const email = `pay-${Date.now()}@tenantvision.test`;
  const password = `Pay-${randomBytes(12).toString('base64url')}-9a!`;

  head('Signing in a throwaway landlord');
  const signUp = await post(`${BASE}/auth/v1/signup`, {
    body: { email, password }, apikey: true,
  });
  const token = signUp.json?.access_token;
  if (!token) fail(`Could not sign up: ${brief(signUp.json)}`);
  const userId = signUp.json.user.id;
  pass(`signed in as ${email}`);

  const createdOrders = [];   // merchant references opened by --staging
  const cleanup = { staging: false, probeOrder: false };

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
    head('2. What every checkout refuses before it looks at a price');
    // -----------------------------------------------------------------------
    // All of these are answered before an order is written or Pesapal is
    // called, so they are safe against any project.
    const anon = await post(`${FUNCTIONS}/pesapal-checkout`, {
      body: { plan_type: 'pro', billing_period: 'monthly' },
    });
    anon.status === 401
      ? pass('a caller with no session is refused (401)')
      : fail_(`anonymous checkout returned ${anon.status}`);

    const freePlan = await post(`${FUNCTIONS}/pesapal-checkout`, {
      token, body: { plan_type: 'free', billing_period: 'monthly' },
    });
    refusedWith(freePlan, 400, 'INVALID')
      ? pass(`the Free plan cannot be purchased — "${freePlan.json.error}"`)
      : fail_(`buying Free returned ${freePlan.status} ${brief(freePlan.json)}`);

    const nonsense = await post(`${FUNCTIONS}/pesapal-checkout`, {
      token, body: { plan_type: 'platinum', billing_period: 'monthly' },
    });
    refusedWith(nonsense, 400, 'INVALID')
      ? pass('an unknown plan is refused')
      : fail_(`unknown plan returned ${nonsense.status} ${brief(nonsense.json)}`);

    const weekly = await post(`${FUNCTIONS}/pesapal-checkout`, {
      token, body: { plan_type: 'pro', billing_period: 'weekly' },
    });
    refusedWith(weekly, 400, 'INVALID')
      ? pass('a billing period other than monthly or yearly is refused')
      : fail_(`billing_period 'weekly' returned ${weekly.status} ${brief(weekly.json)}`);

    // -----------------------------------------------------------------------
    head('3. While a plan is not purchasable, checkout says PAYMENTS_OFF  (0023)');
    // -----------------------------------------------------------------------
    // A purchasable plan is never sent here: for it, checkout would open a
    // real order with Pesapal. That belongs to --staging.
    for (const p of paid) {
      if (p.is_purchasable) {
        skip(`PAYMENTS_OFF for ${p.name} — it is purchasable on this project`);
        continue;
      }
      const r = await post(`${FUNCTIONS}/pesapal-checkout`, {
        token, body: { plan_type: p.key, billing_period: 'monthly' },
      });
      refusedWith(r, 403, 'PAYMENTS_OFF')
        ? pass(`${p.name}: 403 "${r.json.error}"`)
        : fail_(`${p.name}: expected 403 PAYMENTS_OFF, got ${r.status} ${brief(r.json)}`);
    }
    const ordersSoFar = await rest(token, '/subscription_orders?select=id');
    if (ordersSoFar.ok && rows(ordersSoFar).length === 0) {
      pass('no order was written for any of these');
    } else {
      fail_(`orders for this account: ${ordersSoFar.status} ${brief(ordersSoFar.body)}`);
    }

    // -----------------------------------------------------------------------
    head('4. Nothing but the payment functions writes an order or a plan');
    // -----------------------------------------------------------------------
    // 0023 took the insert grant away: an order a client filed itself would sit
    // in the one table that records money, looking like a sale.
    const forged = await rest(token, '/subscription_orders', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        user_id: userId, plan_type: 'enterprise', billing_period: 'monthly', amount: 1,
        merchant_reference: `VERIFY-PROBE-${Date.now()}`, status: 'failed', provider: 'pesapal',
      }),
    });
    if (forged.status === 401 || forged.status === 403) {
      pass(`a landlord cannot file an order themselves (${forged.status})`);
    } else {
      fail_(`${RED}a landlord INSERT into subscription_orders answered ${forged.status}${RESET}`);
      if (forged.ok) cleanup.probeOrder = true;
    }

    // Asked with GET: a read-only transaction, so even a grant that should be
    // gone could change nothing. The arguments name nothing real.
    const locked = [
      ['confirm_subscription_order', { p_order_id: randomUUID(), p_amount: '1', p_provider_ref: 'probe' }],
      ['open_subscription_order', {
        p_user_id: userId, p_plan_type: 'basic', p_billing_period: 'monthly', p_amount: '1',
        p_merchant_reference: `VERIFY-PROBE-${Date.now()}`, p_provider: 'pesapal', p_environment: 'sandbox',
      }],
      ['admin_grant_plan', { p_email: `nobody-${Date.now()}@tenantvision.test`, p_plan: 'basic', p_months: '1' }],
    ];
    for (const [fn, params] of locked) {
      const r = await rest(token, `/rpc/${fn}?${new URLSearchParams(params)}`, { method: 'GET' });
      if (r.status === 401 || r.status === 403) pass(`${fn}() is refused to a landlord (${r.status})`);
      else if (r.status === 404) fail_(`${fn}() not found — are migrations 0023 and 0025 applied?`);
      else fail_(`${RED}${fn}() answered ${r.status} to a landlord${RESET}: ${brief(r.body)}`);
    }

    // Until migration 0015 this was the whole attack: profiles_update_own let a
    // landlord write ANY column of their own row, and plan_type lives there. One
    // PATCH with an ordinary user token was a free Enterprise plan, with Pesapal
    // never called. Column-level GRANTs closed it; this keeps it closed.
    const patchProfile = async (body) =>
      (await rest(token, `/profiles?id=eq.${userId}`, { method: 'PATCH', body: JSON.stringify(body) })).status;

    const grab = await patchProfile({
      plan_type: 'enterprise',
      subscription_status: 'active',
      subscription_end_date: '2099-12-31T00:00:00Z',
    });
    grab === 403
      ? pass('writing plan_type directly is refused (403)')
      : fail_(`a landlord set their own plan_type — HTTP ${grab}`);

    for (const col of ['subscription_status', 'subscription_end_date', 'billing_period']) {
      const value = col === 'subscription_status' ? 'active'
        : col === 'billing_period' ? 'yearly' : '2099-01-01T00:00:00Z';
      const s = await patchProfile({ [col]: value });
      s === 403
        ? pass(`${col} is refused too`)
        : fail_(`${col} was writable by the landlord — HTTP ${s}`);
    }

    const prof = await rest(token, `/profiles?id=eq.${userId}&select=plan_type`);
    const eff = await rest(token, '/rpc/effective_plan', { method: 'POST', body: JSON.stringify({ p_uid: userId }) });
    rows(prof)[0]?.plan_type === 'free' && eff.body === 'free'
      ? pass('and the landlord is still on Free (plan_type and effective_plan agree)')
      : fail_(`after the attempts: plan_type ${rows(prof)[0]?.plan_type}, effective_plan ${brief(eff.body)}`);

    // The lock must not have taken the Settings screen with it.
    const edit = await patchProfile({
      full_name: 'Asha Mwinyi', phone: '0754118220', region: 'Dar es Salaam', language: 'sw',
    });
    edit < 300
      ? pass('while name, phone, region and language are still editable')
      : fail_(`editing an ordinary profile field broke — HTTP ${edit}`);

    // -----------------------------------------------------------------------
    head('5. A forged IPN grants nothing');
    // -----------------------------------------------------------------------
    // The whole risk of a public endpoint: someone posts a notification claiming
    // an order was paid. An order that does not exist is thrown out before
    // Pesapal is even asked.
    const madeUp = await post(
      `${FUNCTIONS}/pesapal-ipn?OrderTrackingId=probe-${randomUUID()}&OrderMerchantReference=VERIFY-PROBE-${Date.now()}`,
      { apikey: false },
    );
    madeUp.status === 200 && /unknown order/i.test(madeUp.json?.message ?? '')
      ? pass('an IPN naming an order we never created is ignored (200, so Pesapal stops retrying)')
      : fail_(`made-up IPN: ${madeUp.status} ${brief(madeUp.json)}`);

    const empty = await post(`${FUNCTIONS}/pesapal-ipn`, { apikey: false });
    empty.status === 400
      ? pass('an IPN that names no order is refused (400)')
      : fail_(`IPN with no identifiers returned ${empty.status} ${brief(empty.json)}`);

    // -----------------------------------------------------------------------
    head('6. Buying a plan  (staging only)');
    // -----------------------------------------------------------------------
    if (forSale.length === 0) {
      skip('purchase checks — online payment is off on this project, so there is nothing to buy. ' +
           'They run with --staging on a staging project where plans are purchasable.');
    } else if (!STAGING) {
      skip('purchase checks — plans are purchasable here, and these open real Pesapal orders. ' +
           'Run with --staging against a staging project.');
    } else if (ON_PRODUCTION) {
      fail_('--staging refused: .env points at the production project. The purchase checks open real ' +
            'orders; run them against a staging project.');
    } else if (!env.SUPABASE_ACCESS_TOKEN) {
      fail_('--staging needs SUPABASE_ACCESS_TOKEN in .env (to read the IPN cache and remove its test orders)');
    } else {
      cleanup.staging = true;
      await purchaseChecks({ token, userId, forSale, createdOrders });
    }
  } catch (err) {
    fail_(err.message ?? String(err));
  } finally {
    head('Cleanup');
    // Orders can only be removed as the owner. Without --staging none were
    // opened, so the access token is needed only if a probe got through.
    if (cleanup.staging || cleanup.probeOrder) {
      if (!env.SUPABASE_ACCESS_TOKEN) {
        warn(`SUPABASE_ACCESS_TOKEN is not set — delete the subscription_orders of ${email} by hand`);
      } else {
        try {
          await runSql(env, `delete from public.subscription_orders where user_id = '${userId}';`);
          pass(`test orders removed (${createdOrders.length} opened through checkout)`);
        } catch (e) {
          fail_(`could not remove the test orders: ${e.message}`);
        }
      }
    }
    await rest(token, '/rpc/reset_my_data', { method: 'POST', body: '{}' });
    info(`account ${email} remains in Authentication -> Users`);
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

/** The --staging sections: real sandbox orders, then refusals around them. */
async function purchaseChecks({ token, userId, forSale, createdOrders }) {
  const byKey = Object.fromEntries(forSale.map((p) => [p.key, p]));
  const dearest = byKey.enterprise ??
    [...forSale].sort((a, b) => Number(b.price_monthly) - Number(a.price_monthly))[0];
  const plan = byKey.pro ?? forSale[0];

  const ipnCount = async () => Number((await runSql(env,
    `select count(*)::int as n from public.gateway_ipn where provider = 'pesapal';`))?.[0]?.n ?? 0);
  const ipnBefore = await ipnCount();

  /** One checkout; stops the staging run if it is anything but sandbox. */
  const checkout = async (body) => {
    const r = await post(`${FUNCTIONS}/pesapal-checkout`, { token, body });
    if (r.json?.merchant_reference) createdOrders.push(r.json.merchant_reference);
    if (r.status === 200 && r.json.environment !== 'sandbox') {
      throw new Error(`pesapal-checkout answered environment "${r.json.environment}" — this is not a ` +
                      'sandbox deployment. Stopping before another order is opened.');
    }
    return r;
  };

  head('   the price comes from the database, not the caller');
  // A shilling for the dearest plan — the hole the old landing-next route had open.
  const cheeky = await checkout({ plan_type: dearest.key, billing_period: 'monthly', amount: 1 });
  if (cheeky.status !== 200) {
    fail_(`checkout failed: ${brief(cheeky.json)}`);
  } else if (Number(cheeky.json.amount) === Number(dearest.price_monthly)) {
    pass(`asked to pay 1, charged ${money(cheeky.json.amount)} — the client's amount was ignored`);
  } else {
    fail_(`charged ${cheeky.json.amount}, expected ${dearest.price_monthly}`);
  }

  head('   a real sandbox order is created');
  const order = await checkout({ plan_type: plan.key, billing_period: 'monthly' });
  if (order.status !== 200) {
    fail_(`checkout failed: ${brief(order.json)}`);
  } else {
    Number(order.json.amount) === Number(plan.price_monthly)
      ? pass(`${plan.name} monthly priced at ${money(plan.price_monthly)} from public.plans`)
      : fail_(`${plan.name} priced at ${order.json.amount}`);
    /^https:\/\//.test(order.json.redirect_url || '')
      ? pass(`Pesapal returned a checkout URL: ${String(order.json.redirect_url).slice(0, 58)}…`)
      : fail_(`no redirect_url: ${brief(order.json)}`);
    order.json.order_tracking_id
      ? pass(`tracking id ${order.json.order_tracking_id}`)
      : fail_('no order_tracking_id');
    order.json.environment === 'sandbox'
      ? pass('recorded as sandbox')
      : fail_(`environment is ${order.json.environment}`);
  }

  head('   yearly is priced separately');
  const yearly = await checkout({ plan_type: plan.key, billing_period: 'yearly' });
  Number(yearly.json?.amount) === Number(plan.price_yearly)
    ? pass(`${plan.name} yearly is ${money(plan.price_yearly)}`)
    : fail_(`${plan.name} yearly priced at ${yearly.json?.amount} (${yearly.status})`);

  head('   a fourth pending order in 30 minutes is refused  (0025)');
  const fourth = await checkout({ plan_type: plan.key, billing_period: 'monthly' });
  refusedWith(fourth, 429, 'TOO_MANY')
    ? pass(`429 "${fourth.json.error}"`)
    : fail_(`the fourth checkout returned ${fourth.status} ${brief(fourth.json)}`);

  head('   an IPN for the unpaid order is verified, not believed');
  if (order.status === 200) {
    const forged = await post(
      `${FUNCTIONS}/pesapal-ipn?OrderTrackingId=${encodeURIComponent(order.json.order_tracking_id)}` +
      `&OrderMerchantReference=${encodeURIComponent(order.json.merchant_reference)}`,
      { apikey: false },
    );
    forged.status === 200
      ? pass('the IPN answers 200 so Pesapal stops retrying')
      : fail_(`IPN returned ${forged.status}: ${brief(forged.json)}`);

    const mine = await rest(token,
      `/subscription_orders?merchant_reference=eq.${encodeURIComponent(order.json.merchant_reference)}&select=status,confirmed_at`);
    const row = rows(mine)[0];
    row && row.status === 'pending' && !row.confirmed_at
      ? pass(`the unpaid order is still "${row.status}" — Pesapal was asked, and said it was not paid`)
      : fail_(`order state after the IPN: ${brief(row)}`);

    const eff = await rest(token, '/rpc/effective_plan', { method: 'POST', body: JSON.stringify({ p_uid: userId }) });
    eff.body === 'free'
      ? pass('and the landlord is still on Free')
      : fail_(`effective plan after the IPN: ${brief(eff.body)}`);
  } else {
    skip('IPN verification — no sandbox order was created to notify about');
  }

  head('   the IPN was registered once, not per order');
  const ipnAfter = await ipnCount();
  ipnAfter === Math.max(ipnBefore, 1)
    ? pass(`${ipnAfter} cached IPN registration(s) before and after — not one per checkout`)
    : fail_(`IPN registrations went from ${ipnBefore} to ${ipnAfter}`);
}

main().catch((e) => fail(e.message ?? String(e)));
