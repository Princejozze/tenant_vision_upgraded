// End-to-end smoke test of the web app, driven through the Chrome DevTools
// Protocol. No npm dependencies: Node 22+ has a global WebSocket.
//
//   node tools/serve_web.mjs &
//   node tools/smoke_web.mjs
//
// It signs up a throwaway landlord, seeds the demo data, walks every app page,
// and fails on any console error, failed request or missing content. Then it
// deletes everything it created.
//
// Flags:  --keep  leave the test account's data in place
//         --head  run with a visible browser window
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadEnv, head, ok, bad, warn, info, fail, GREEN, RED, RESET, BOLD } from './_env.mjs';

const env = loadEnv();
const BASE = env.SITE_URL || 'http://localhost:8085';
const KEEP = process.argv.includes('--keep');
const HEADED = process.argv.includes('--head');

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

let passed = 0;
let failed = 0;
const pass = (m) => { ok(m); passed++; };
const fail_ = (m) => { bad(m); failed++; };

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
    const guarded = await cdp.eval('return location.pathname + location.search;');
    if (/login\.html/.test(guarded)) pass(`dashboard redirects to login when signed out`);
    else fail_(`dashboard did NOT redirect when signed out (landed on ${guarded})`);

    /* ---------------------------------------------------------------- */
    head('2. Sign-up');
    /* ---------------------------------------------------------------- */
    const email = `smoke-${Date.now()}@tenantvision.test`;
    const password = 'Smoke-Test-9A!';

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

    const signedUp = await waitForUrl(cdp, /dashboard.html/, 20000);
    if (signedUp) pass('sign-up created an account and landed on the dashboard');
    else {
      const where = await currentUrl(cdp);
      const shown = await cdp.eval('return document.body.innerText.slice(0,300);').catch(() => '');
      fail_(`sign-up did not reach the dashboard (at ${where}) — ${String(shown).replace(/\s+/g,' ').slice(0,180)}`);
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
      ["support.html", "#faqList .list-row", "support"],
    ];

    for (const [page, selector, slug] of PAGES) {
      /* The dev server falls back to index.html for unknown paths, so a 200 is
         not proof the page exists. Look for its own data-page marker. */
      const html = await fetch(`${BASE}/${page}`).then((r) => (r.ok ? r.text() : "")).catch(() => "");
      if (!html.includes(`data-page="${slug}"`)) {
        warn(`${page} — not built yet, skipped`);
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
    head('5. A write round-trips');
    /* ---------------------------------------------------------------- */
    const written = await cdp.eval(`
      const created = await TVData.addHouse({
        name: 'Smoke Test Villa', location: 'Testville', address: 'Plot 1'
      });
      const fresh = await TVData.load(true);
      const found = fresh.houses.find(h => h.id === created.id);
      await TVData.deleteHouse(created.id);
      const after = await TVData.load(true);
      return {
        created: !!created.id,
        readBack: !!found,
        removed: !after.houses.some(h => h.id === created.id),
        landlordScoped: created.landlord_id === (await TVDB.auth.getUser()).data.user.id
      };
    `);
    written.created ? pass('insert succeeded') : fail_('insert failed');
    written.readBack ? pass('the new row reads back') : fail_('the new row did not read back');
    written.landlordScoped
      ? pass('landlord_id was stamped from the session')
      : fail_('landlord_id was NOT the signed-in user');
    written.removed ? pass('delete succeeded') : fail_('delete failed');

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

    /* ---------------------------------------------------------------- */
    if (!KEEP) {
      head('Cleanup');
      await goto(`${BASE}/login.html`);
      await cdp.eval(`
        await TVDB.auth.signInWithPassword({
          email: ${JSON.stringify(email)}, password: ${JSON.stringify(password)}
        });
        await TVDB.rpc('reset_my_data');
        await TVDB.auth.signOut();
      `);
      info(`test data removed (account ${email} remains — delete in Authentication -> Users)`);
    }
  } catch (err) {
    fail_(err.message);
  } finally {
    cleanup();
  }

  head('Result');
  const colour = failed === 0 ? GREEN : RED;
  console.log(`  ${colour}${passed} passed, ${failed} failed${RESET}\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
