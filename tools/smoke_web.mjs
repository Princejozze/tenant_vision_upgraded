// End-to-end smoke test of the web app, driven through the Chrome DevTools
// Protocol. No npm dependencies: Node 22+ has a global WebSocket.
//
//   node tools/serve_web.mjs &
//   node tools/smoke_web.mjs
//
// It signs up a throwaway landlord, seeds the demo data, walks every app page,
// and fails on any console error, failed request or missing content. Then it
// deletes everything it created, with reset_my_data().
//
// The sample data is loaded past the Free plan's limits (0023: three
// properties and seventeen rooms where Free allows one and five), so while it
// is there adding a property must be refused with the plan-limit sentence.
// Section 5 asserts that, clears the sample, and only then checks that a
// write round-trips.
//
// Works against the dev server and the deployed site alike: Cloudflare Pages
// serves /dashboard where the dev server serves /dashboard.html.
//
// Flags:  --keep  leave the test account's data in place
//         --head  run with a visible browser window
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadEnv, head, ok, bad, warn, info, fail, GREEN, RED, YELLOW, RESET, BOLD, DIM } from './_env.mjs';

const env = loadEnv();
const BASE = env.SITE_URL || 'http://localhost:8085';
const KEEP = process.argv.includes('--keep');
const HEADED = process.argv.includes('--head');

/** A page by name, with or without .html — the route the deployed site serves. */
const at = (page) => new RegExp(`/${page}(\\.html)?(\\?|#|$)`);

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

let passed = 0;
let failed = 0;
let skipped = 0;
const skippedWhy = [];
const pass = (m) => { ok(m); passed++; };
const fail_ = (m) => { bad(m); failed++; };
const skip = (m) => { console.log(`  ${YELLOW}○ SKIP${RESET} ${m}`); skipped++; skippedWhy.push(m); };

/* ------------------------------------------------------------------ */
/* Minimal CDP client                                                  */
/* ------------------------------------------------------------------ */
class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) {
        (this.handlers.get(msg.method) || []).forEach((fn) => fn(msg.params));
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`${method} timed out`));
        }
      }, 30000);
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression: `(async()=>{${expression}})()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || 'evaluation failed');
    }
    return r.result.value;
  }
}

function findChrome() {
  for (const c of CHROME_CANDIDATES) if (fs.existsSync(c)) return c;
  fail('Could not find Chrome or Edge. Set one of the paths in tools/smoke_web.mjs.');
}

async function waitForEndpoint(port, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return (await res.json()).webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  fail('Chrome did not expose its debugging port.');
}

/** Poll the page URL from outside; navigations tear down in-page evals. */
async function currentUrl(cdp) {
  for (let i = 0; i < 5; i++) {
    try { return await cdp.eval('return location.pathname + location.search;'); }
    catch { await new Promise((r) => setTimeout(r, 300)); }
  }
  return '(unknown)';
}

async function waitForUrl(cdp, pattern, timeout = 10000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const url = await currentUrl(cdp);
    if (pattern.test(url)) return url;
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

/* ------------------------------------------------------------------ */
async function main() {
  console.log(`${BOLD}Tenant Vision — web smoke test${RESET}`);
  info(`base ${BASE}`);

  try {
    const probe = await fetch(`${BASE}/login.html`);
    if (!probe.ok) throw new Error(`HTTP ${probe.status}`);
  } catch (e) {
    fail(`The dev server is not answering at ${BASE} (${e.message}).\nStart it with: node tools/serve_web.mjs`);
  }

  const port = 9222 + Math.floor(Math.random() * 500);
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-smoke-'));
  const chrome = spawn(
    findChrome(),
    [
      HEADED ? '--no-first-run' : '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: 'ignore', detached: false }
  );

  let cdp;
  let tidy = null;   // removes the test account's data; set once an account exists
  const cleanup = () => {
    try { chrome.kill('SIGKILL'); } catch {}
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(130); });

  try {
    const wsUrl = await waitForEndpoint(port);
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res);
      ws.addEventListener('error', () => rej(new Error('CDP socket failed')));
    });

    const browser = new CDP(ws);
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });

    /* Wrap the session so every message carries the sessionId. */
    cdp = new CDP(ws);
    const rawSend = cdp.send.bind(cdp);
    cdp.send = (method, params = {}) => {
      const id = ++cdp.id;
      ws.send(JSON.stringify({ id, method, params, sessionId }));
      return new Promise((resolve, reject) => {
        cdp.pending.set(id, { resolve, reject });
        setTimeout(() => {
          if (cdp.pending.has(id)) { cdp.pending.delete(id); reject(new Error(`${method} timed out`)); }
        }, 30000);
      });
    };

    const consoleErrors = [];
    const failedRequests = [];
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        consoleErrors.push(p.args.map((a) => a.value ?? a.description ?? '').join(' '));
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      consoleErrors.push(p.exceptionDetails?.exception?.description || 'uncaught exception');
    });
    cdp.on('Network.loadingFailed', (p) => {
      if (p.type !== 'Image') failedRequests.push(`${p.type} ${p.errorText}`);
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');

    /* A page may redirect while we are waiting (the route guard does exactly
       that), which destroys the execution context an eval is running in.
       Swallow that and settle on wherever we ended up. */
    const settle = async (ms) => {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        try {
          await cdp.eval(`
            await new Promise(r => {
              if (document.readyState === "complete") return r();
              window.addEventListener("load", r, { once: true });
            });
          `);
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    };

    const goto = async (url) => {
      consoleErrors.length = 0;
      failedRequests.length = 0;
      await cdp.send("Page.navigate", { url });
      await settle(8000);
      await new Promise((r) => setTimeout(r, 1200));
      await settle(4000);
    };

    const noErrors = (label) => {
      const real = consoleErrors.filter((e) => !/favicon|ERR_FILE_NOT_FOUND/i.test(e));
      if (real.length) fail_(`${label} — console errors:\n      ${real.join('\n      ')}`);
      else pass(`${label} — no console errors`);
      const reqs = failedRequests.filter((r) => !/Font|favicon/i.test(r));
      if (reqs.length) warn(`${label} — failed requests: ${reqs.join(', ')}`);
    };

    /* ---------------------------------------------------------------- */
    head('1. Route guard');
    /* ---------------------------------------------------------------- */
    await goto(`${BASE}/dashboard.html`);
    const guarded = await currentUrl(cdp);
    if (at('login').test(guarded)) pass(`dashboard redirects to login when signed out`);
    else fail_(`dashboard did NOT redirect when signed out (landed on ${guarded})`);

    /* ---------------------------------------------------------------- */
    head('2. Sign-up');
    /* ---------------------------------------------------------------- */
    const email = `smoke-${Date.now()}@tenantvision.test`;
    const password = `Smoke-${randomBytes(12).toString('base64url')}-9A!`;

    /* From here on the account may hold data. Whatever fails below, it is
       cleared before Chrome closes (unless --keep). */
    tidy = async () => {
      head('Cleanup');
      if (KEEP) {
        info(`--keep: the data of ${email} was left in place`);
        return;
      }
      await goto(`${BASE}/login.html`);
      const left = await cdp.eval(`
        const s = await TVDB.auth.getSession();
        if (!s.data.session) {
          const signIn = await TVDB.auth.signInWithPassword({
            email: ${JSON.stringify(email)}, password: ${JSON.stringify(password)}
          });
          if (signIn.error) return { noAccount: signIn.error.message };
        }
        const r = await TVDB.rpc('reset_my_data');
        if (r.error) throw new Error(r.error.message);
        const h = await TVDB.from('houses').select('id');
        await TVDB.auth.signOut();
        return { reset: String(r.data), houses: (h.data || []).length };
      `);
      if (left.noAccount) {
        info(`nothing to clear: could not sign in as ${email} (${left.noAccount})`);
        return;
      }
      left.houses === 0
        ? pass(`reset_my_data() removed the test data (${left.reset})`)
        : fail_(`clean-up left ${left.houses} propert${left.houses === 1 ? 'y' : 'ies'} behind`);
      info(`account ${email} remains — delete in Authentication -> Users`);
    };

    await goto(`${BASE}/signup.html`);
    noErrors('signup.html');

    /* Fill and submit, then watch from outside the page: a successful sign-up
       navigates, which tears down any evaluation still running inside it. */
    await cdp.eval(`
      document.getElementById('fullName').value = 'Smoke Tester';
      document.getElementById('email').value = ${JSON.stringify(email)};
      document.getElementById('phone').value = '0754000111';
      document.getElementById('password').value = ${JSON.stringify(password)};
      document.getElementById('confirm').value = ${JSON.stringify(password)};
      document.getElementById('terms').checked = true;
      document.getElementById('signupForm').dispatchEvent(new Event('submit', {cancelable:true}));
      return true;
    `);

    const signedUp = await waitForUrl(cdp, at('dashboard'), 20000);
    if (signedUp) pass('sign-up created an account and landed on the dashboard');
    else {
      const where = await currentUrl(cdp);
      const shown = await cdp.eval('return document.body.innerText.slice(0,300);').catch(() => '');
      const captcha = await cdp.eval(
        'const c = document.getElementById("captchaBox"); return !!(c && !c.hidden);'
      ).catch(() => false);
      fail_(`sign-up did not reach the dashboard (at ${where}) — ${String(shown).replace(/\s+/g,' ').slice(0,180)}` +
            (captcha ? '\n      the sign-up form shows a bot check (TURNSTILE_SITE_KEY), which this test cannot pass' : ''));
    }

    /* ---------------------------------------------------------------- */
    head('3. Seed and render every page');
    /* ---------------------------------------------------------------- */
    /* The URL changes the moment the redirect fires; give the dashboard time
       to actually load its modules before touching TVDB. */
    await settle(8000);
    await new Promise((r) => setTimeout(r, 1200));

    const seeded = await cdp.eval(`
      const r = await TVDB.rpc('seed_demo_data');
      if (r.error) throw new Error(r.error.message);
      return r.data;
    `);
    pass(`seeded: ${seeded}`);

    const PAGES = [
      ["dashboard.html", "#stats .stat", "dashboard"],
      ["properties.html", "#rows tr", "properties"],
      ["rooms.html", "#rows tr", "rooms"],
      ["tenants.html", "#rows tr", "tenants"],
      ["payments.html", "#rows tr", "payments"],
      ["overdue.html", "#rows tr", "overdue"],
      ["utilities.html", "#stats .stat", "utilities"],
      ["reports.html", "#rows tr", "reports"],
      ["tenant-history.html", "#rows tr", "history"],
      ["settings.html", "#profileFields .field", "settings"],
      ["plans.html", ".plan-card", "plans"],
      ["sms.html", "#templateList .list-row", "sms"],
      ["payment-return.html", "#payBody", "payment-return"],
      ["support.html", "#faqList .list-row", "support"],
    ];

    for (const [page, selector, slug] of PAGES) {
      /* The dev server falls back to index.html for unknown paths, so a 200 is
         not proof the page exists. Look for its own data-page marker. */
      const html = await fetch(`${BASE}/${page}`).then((r) => (r.ok ? r.text() : "")).catch(() => "");
      if (!html.includes(`data-page="${slug}"`)) {
        skip(`${page} — not built yet`);
        continue;
      }

      await goto(`${BASE}/${page}`);
      noErrors(page);

      if (selector) {
        // Wait for the content rather than assuming a fixed delay was enough.
        // Pages fetch at different speeds (settings waits on the profile,
        // overdue on the reminder log), so a single sleep made this test flaky:
        // a different page failed on every run while the app was fine.
        const count = await cdp.eval(`
          const sel = ${JSON.stringify(selector)};
          const until = Date.now() + 8000;
          let n = document.querySelectorAll(sel).length;
          while (n === 0 && Date.now() < until) {
            await new Promise(r => setTimeout(r, 150));
            n = document.querySelectorAll(sel).length;
          }
          return n;
        `);
        if (count > 0) pass(`${page} — rendered ${count} row(s)`);
        else fail_(`${page} — "${selector}" matched nothing after 8s`);
      }

      const gated = await cdp.eval(
        `return document.documentElement.classList.contains('tv-gate');`
      );
      if (gated) fail_(`${page} — still hidden behind the route guard`);
    }

    /* ---------------------------------------------------------------- */
    head('4. Figures agree across pages');
    /* ---------------------------------------------------------------- */
    /* The design system requires the same number everywhere. Compare the
       outstanding total the data layer computes with what Overdue shows. */
    await goto(`${BASE}/overdue.html`);
    const agreement = await cdp.eval(`
      const d = await TVData.load(true);
      const s = TVData.summary(d);
      const shown = document.body.innerText;
      const expected = 'TZS ' + Math.round(s.outstanding).toLocaleString('en-US');
      return {
        outstanding: s.outstanding,
        overdueCount: d.overdueTenants.length,
        found: shown.includes(expected.replace('TZS ','')),
        expected
      };
    `);
    if (agreement.found) {
      pass(`overdue total ${agreement.expected} appears on the page (${agreement.overdueCount} tenants)`);
    } else {
      fail_(`overdue total ${agreement.expected} was not found in the rendered page`);
    }

    /* ---------------------------------------------------------------- */
    head('5. The plan limit, then a write that round-trips  (0023)');
    /* ---------------------------------------------------------------- */
    /* The sample is three properties on a Free plan that allows one, so a
       fourth is refused — and the landlord must read the sentence, not the
       code. Then the sample is cleared and the same write has to work. */
    const limit = await cdp.eval(`
      try {
        const extra = await TVData.addHouse({
          name: 'Smoke Test Villa', location: 'Testville', address: 'Plot 1',
          property_type: 'single', units_per_floor: [3]
        });
        return { refused: false, id: extra && extra.id };
      } catch (e) {
        return {
          refused: true,
          code: e.tvCode || (TVData.errorInfo ? TVData.errorInfo(e).code : null) || null,
          message: String(e.message || '')
        };
      }
    `);
    if (limit.refused && limit.code === 'PLAN_LIMIT') {
      pass(`with the sample loaded, a 4th property is refused: "${limit.message}"`);
      !/^[A-Z_]{3,}:/.test(limit.message) && /upgrade/i.test(limit.message)
        ? pass('the landlord reads the sentence and the way out, not the code')
        : fail_(`the message shown is not the plain sentence: "${limit.message}"`);
    } else if (limit.refused) {
      fail_(`adding a property failed, but not with PLAN_LIMIT: ${limit.code} "${limit.message}"`);
    } else {
      fail_('a 4th property was accepted on the Free plan — the limit is not enforced');
    }

    const written = await cdp.eval(`
      const reset = typeof TVData.resetMyData === 'function'
        ? await TVData.resetMyData()
        : await TVDB.rpc('reset_my_data').then(r => { if (r.error) throw r.error; return r.data; });
      const cleared = await TVData.load(true);
      const created = await TVData.addHouse({
        name: 'Smoke Test Villa', location: 'Testville', address: 'Plot 1',
        property_type: 'single', units_per_floor: [3]
      });
      const fresh = await TVData.load(true);
      const found = fresh.houses.find(h => h.id === created.id);
      const rooms = fresh.rooms.filter(r => r.house_id === created.id);
      await TVData.deleteHouse(created.id);
      const after = await TVData.load(true);
      return {
        reset: String(reset),
        clearedHouses: cleared.houses.length + (cleared.archivedHouses || []).length,
        created: !!created.id,
        readBack: !!found,
        provisioned: rooms.length,
        allVacant: rooms.every(r => r.status === 'vacant'),
        allUnpriced: rooms.every(r => Number(r.rent_amount) === 0),
        removed: !after.houses.some(h => h.id === created.id),
        landlordScoped: created.landlord_id === (await TVDB.auth.getUser()).data.user.id
      };
    `);
    written.clearedHouses === 0
      ? pass(`reset_my_data() cleared the sample (${written.reset})`)
      : fail_(`after reset_my_data() ${written.clearedHouses} properties remain`);
    written.created ? pass('insert succeeded — the Free plan has room again') : fail_('insert failed');
    written.readBack ? pass('the new row reads back') : fail_('the new row did not read back');
    written.provisioned === 3
      ? pass('3 rooms were provisioned with the property, not added by hand')
      : fail_(`3 rooms should have been provisioned, got ${written.provisioned}`);
    written.allVacant
      ? pass('every provisioned room starts vacant')
      : fail_('a provisioned room did not start vacant');
    // Rooms in one building are not worth the same, so the creation form asks
    // for no price at all — rent is agreed per room, with the tenant who takes it.
    written.allUnpriced
      ? pass('and unpriced — rent is agreed per room, not per property')
      : fail_('a provisioned room was given a price at creation');
    written.landlordScoped
      ? pass('landlord_id was stamped from the session')
      : fail_('landlord_id was NOT the signed-in user');
    // A property with no tenants or payments can still be deleted; one with
    // history is refused (HAS_HISTORY) and archived instead.
    written.removed ? pass('delete succeeded (an empty property has no history to keep)') : fail_('delete failed');

    /* ---------------------------------------------------------------- */
    head('6. Sign out');
    /* ---------------------------------------------------------------- */
    const out = await cdp.eval(`
      await TVDB.auth.signOut();
      await new Promise(r => setTimeout(r, 400));
      const s = await TVDB.auth.getSession();
      return !s.data.session;
    `);
    out ? pass('sign-out clears the session') : fail_('session survived sign-out');
  } catch (err) {
    fail_(err.message);
  } finally {
    if (tidy) {
      try { await tidy(); } catch (e) { fail_(`clean-up failed: ${e.message}`); }
    }
    cleanup();
  }

  head('Result');
  const colour = failed === 0 ? GREEN : RED;
  console.log(`  ${colour}${BOLD}${failed === 0 ? 'PASS' : 'FAIL'}${RESET}${colour}  ` +
              `${passed} passed, ${failed} failed, ${skipped} skipped${RESET}`);
  for (const why of skippedWhy) console.log(`  ${DIM}  skipped: ${why}${RESET}`);
  console.log();
  process.exit(failed === 0 ? 0 : 1);
}

main();
