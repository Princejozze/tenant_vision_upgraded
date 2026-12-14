// Shows what the payment system has actually done, and follows it live.
//
//   node tools/watch_payments.mjs           the last 10 orders and who is on what
//   node tools/watch_payments.mjs --follow  keep watching, print each change
//   node tools/watch_payments.mjs --follow --limit 3
//
// This is the "did it land?" tool. A plan is granted out of sight of both
// apps: by azampay-callback or pesapal-ipn, through confirm_subscription_order
// (migration 0025), when a gateway confirms a payment — or by
// admin_grant_plan() in the SQL editor after an offline payment, which files a
// completed 'manual' order (0023). Without something like this the only way to
// know whether a grant arrived is to stare at a screen and hope.
//
// At launch online payment is off (no plan is purchasable), so the orders you
// will see are manual grants. A plan that has since run out, or been replaced
// by a later order, is shown as such rather than as a missing grant: plans now
// expire (billing_housekeeping, 0023).
//
// Read-only. It never writes, so it is safe to leave running during a real test.
// Needs SUPABASE_ACCESS_TOKEN.
import {
  loadEnv, runSql, head, ok, bad, warn, info, fail,
  BOLD, RESET, DIM, GREEN, RED, YELLOW,
} from './_env.mjs';

const env = loadEnv();
const args = process.argv.slice(2);
const FOLLOW = args.includes('--follow');
const LIMIT = args.includes('--limit') ? Math.max(1, Number(args[args.indexOf('--limit') + 1]) || 10) : 10;

const TONE = {
  completed: GREEN,
  pending: YELLOW,
  failed: RED,
  invalid: RED,
  cancelled: DIM,
};

/** A note a person has to act on (the callbacks write these). */
const NEEDS_REVIEW = /REVIEW MANUALLY|PAID AFTER CLOSE|REVERSED|FAILED AFTER COMPLETION/i;

function money(n) {
  return 'TZS ' + Number(n || 0).toLocaleString('en-US');
}

function when(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const secs = Math.round((Date.now() - d.getTime()) / 1000);
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.round(secs / 3600)}h ago`;
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

async function orders() {
  const rows = await runSql(env, `
    select o.merchant_reference, o.plan_type, o.billing_period, o.amount, o.provider,
           o.status, o.environment, o.created_at, o.confirmed_at, o.gateway_note,
           p.email, p.plan_type as profile_plan, p.subscription_end_date,
           public.effective_plan(o.user_id) as effective_plan,
           exists (select 1 from public.subscription_orders later
                    where later.user_id = o.user_id
                      and later.status = 'completed'
                      and later.confirmed_at > o.confirmed_at) as superseded
      from public.subscription_orders o
      left join public.profiles p on p.id = o.user_id
     order by o.created_at desc
     limit ${LIMIT};`);
  return Array.isArray(rows) ? rows : [];
}

async function switches() {
  const rows = await runSql(env,
    `select name, is_purchasable from public.plans where key <> 'free' order by sort_order;`);
  return Array.isArray(rows) ? rows : [];
}

async function callbacksToReview() {
  const rows = await runSql(env, `
    select created_at, provider, reference, left(note, 160) as note
      from public.gateway_callbacks
     where note ilike 'REVIEW MANUALLY%'
       and created_at > now() - interval '30 days'
     order by created_at desc
     limit 5;`);
  return Array.isArray(rows) ? rows : [];
}

/** What a completed order did to its landlord's plan, and whether that is a problem. */
function outcome(r) {
  if (r.status !== 'completed') return null;
  if (r.profile_plan === r.plan_type && r.effective_plan === r.plan_type) {
    const until = r.subscription_end_date ? `, until ${String(r.subscription_end_date).slice(0, 10)}` : '';
    return { problem: false, line: `${GREEN}plan granted${RESET} — profile is on ${r.profile_plan}${until}` };
  }
  if (r.superseded) {
    return { problem: false, line: `${DIM}since replaced by a later order — profile is on ${r.profile_plan}${RESET}` };
  }
  if (r.subscription_end_date && new Date(r.subscription_end_date) <= new Date()) {
    return {
      problem: false,
      line: `${DIM}granted, and has since run out (${String(r.subscription_end_date).slice(0, 10)}) — profile is on ${r.profile_plan}${RESET}`,
    };
  }
  return {
    problem: true,
    line: `${RED}PAID BUT PROFILE NOT UPDATED${RESET} — profile is on ${r.profile_plan ?? 'unknown'}` +
          `, effective plan ${r.effective_plan ?? 'unknown'}`,
  };
}

function render(rows) {
  if (!rows.length) {
    info('No orders yet. A plan granted with admin_grant_plan(), or a payment once online payment is on, appears here.');
    return { problems: 0, reviews: 0, completed: 0 };
  }
  let problems = 0;
  let reviews = 0;
  let completed = 0;
  rows.forEach((r) => {
    const tone = TONE[r.status] ?? '';
    const stamp = r.status === 'completed' ? ` · confirmed ${when(r.confirmed_at)}` : '';
    const where = r.provider === 'manual'
      ? 'manual · offline payment'
      : `${r.provider ?? '?'} · ${r.environment ?? '?'}`;
    console.log(
      `  ${tone}${String(r.status).padEnd(9)}${RESET} ` +
      `${String(r.plan_type).padEnd(11)} ${String(r.billing_period).padEnd(8)} ` +
      `${money(r.amount).padStart(13)}  ` +
      `${DIM}${where}${RESET}  ` +
      `${when(r.created_at)}${stamp}`
    );
    console.log(`  ${DIM}  ${r.merchant_reference}  ${r.email ?? 'unknown account'}${RESET}`);

    // The point of the whole exercise: did the PROFILE actually change?
    const o = outcome(r);
    if (o) {
      completed++;
      if (o.problem) problems++;
      console.log(`  ${DIM}  →${RESET} ${o.line}`);
    }
    if (r.status === 'invalid' && /test mode/i.test(r.gateway_note || '')) {
      console.log(`  ${DIM}  → test payment: sandbox orders never grant a plan${RESET}`);
    }
    if (r.gateway_note) {
      const flagged = NEEDS_REVIEW.test(r.gateway_note);
      if (flagged) reviews++;
      console.log(`  ${flagged ? `${YELLOW}  ⚑ needs review:${RESET} ` : `${DIM}     `}` +
                  `${String(r.gateway_note).slice(0, 110)}${RESET}`);
    }
    console.log();
  });
  return { problems, reviews, completed };
}

function fingerprint(rows) {
  return rows.map((r) => `${r.merchant_reference}:${r.status}:${r.confirmed_at ?? ''}:${r.profile_plan ?? ''}`).join('|');
}

async function main() {
  console.log(`${BOLD}Tenant Vision — payments${RESET}`);
  info(`project ${env.SUPABASE_PROJECT_REF}`);

  const plans = await switches();
  const forSale = plans.filter((p) => p.is_purchasable);
  if (forSale.length === 0) {
    info('Online payment is OFF: no plan is purchasable, so only manual grants (admin_grant_plan) can appear.');
  } else {
    warn(`Online payment is ON for ${forSale.map((p) => p.name).join(', ')}.`);
  }

  const first = await orders();
  head(`Last ${Math.min(LIMIT, first.length)} order${first.length === 1 ? '' : 's'}`);
  const seen = render(first);

  const gatewayLive = first.some((r) => r.environment === 'live' && r.provider !== 'manual');
  const sandbox = first.some((r) => r.environment === 'sandbox');
  if (gatewayLive) warn('Some of these are LIVE gateway orders — real money.');
  else if (sandbox) info('Every gateway order shown is sandbox — no real money moved through a gateway.');

  const flagged = await callbacksToReview();
  if (flagged.length) {
    head('Callbacks flagged for a person (last 30 days)');
    for (const c of flagged) {
      console.log(`  ${YELLOW}⚑${RESET} ${when(c.created_at)}  ${c.provider}  ${c.reference ?? '—'}`);
      console.log(`  ${DIM}  ${c.note}${RESET}`);
    }
  }

  if (!FOLLOW) {
    head('Summary');
    let failedChecks = 0;
    if (seen.completed === 0) {
      console.log(`  ${YELLOW}○ SKIP${RESET} no completed order among these to check against a profile`);
    } else if (seen.problems === 0) {
      ok(`all ${seen.completed} completed order(s) reached the landlord's profile (or have since run out or been replaced)`);
    } else {
      bad(`${seen.problems} paid order(s) never reached the landlord's profile — grant by hand with admin_grant_plan()`);
      failedChecks++;
    }
    const toReview = seen.reviews + flagged.length;
    if (toReview) warn(`${toReview} order note(s) or callback(s) are waiting for a manual review`);
    else ok('nothing is waiting for a manual review');

    const colour = failedChecks ? RED : GREEN;
    console.log(`\n  ${colour}${BOLD}${failedChecks ? 'FAIL' : 'PASS'}${RESET}  ` +
                `${first.length} order(s) shown${toReview ? `, ${toReview} to review` : ''}`);
    console.log();
    info('Add --follow to watch new payments and grants land as they happen.');
    // exitCode, not process.exit(): exiting with fetch sockets open trips a
    // libuv assertion on Windows (Node 24) and turns a pass into exit code 127.
    process.exitCode = failedChecks ? 1 : 0;
    return;
  }

  head('Following — a payment or a manual grant will appear here when it lands');
  info('Ctrl+C to stop');
  console.log();

  let last = fingerprint(first);
  for (;;) {
    await new Promise((r) => setTimeout(r, 3000));
    let rows;
    try {
      rows = await orders();
    } catch {
      continue; // a dropped request is not a change
    }
    const now = fingerprint(rows);
    if (now !== last) {
      console.log(`${DIM}── ${new Date().toTimeString().slice(0, 8)} ──${RESET}`);
      render(rows);
      last = now;
    }
  }
}

main().catch((e) => fail(e.message ?? String(e)));
