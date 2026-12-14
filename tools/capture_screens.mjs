// Captures screenshots of every page running against the live database.
//
//   node tools/serve_web.mjs &
//   node tools/capture_screens.mjs            desktop (1440px)
//   node tools/capture_screens.mjs --mobile   phone (390px, device metrics)
//   node tools/capture_screens.mjs --keep     leave the seeded account's data
//
// Output lands in tools/screenshots/.
//
// It signs up a throwaway landlord and seeds the demo data first, so the pages
// show realistic content rather than empty states — then deletes the data again
// with reset_my_data(), even if a capture failed part-way.
//
// The sample data is loaded past the Free plan's limits (migration 0023), so
// the screenshots show an account that is over its plan until it is cleared.
// That is what a landlord who loads the sample sees too.
//
// A note on width: Chrome refuses --window-size below roughly 500px, so a
// "390px" screenshot taken that way is a lie. This uses
// Emulation.setDeviceMetricsOverride instead, which really does render at the
// requested width.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, head, ok, bad, info, fail, GREEN, RED, YELLOW, RESET, BOLD, DIM } from './_env.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, 'screenshots');

const env = loadEnv();
const BASE = env.SITE_URL || 'http://localhost:8085';
const MOBILE = process.argv.includes('--mobile');
const KEEP = process.argv.includes('--keep');

const WIDTH = MOBILE ? 390 : 1440;
const HEIGHT = MOBILE ? 844 : 900;
const SCALE = MOBILE ? 2 : 1;

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

// [file, label, data-page marker]. The dev server answers unknown paths with
// index.html, so an app page counts as built only when its own marker is in it.
const PAGES = [
  ['index.html', 'marketing home', null],
  ['login.html', 'sign in', null],
  ['signup.html', 'create account', null],
  ['dashboard.html', 'dashboard', 'dashboard'],
  ['properties.html', 'properties', 'properties'],
  ['rooms.html', 'rooms', 'rooms'],
  ['tenants.html', 'tenants', 'tenants'],
  ['payments.html', 'payments', 'payments'],
  ['overdue.html', 'overdue', 'overdue'],
  ['utilities.html', 'utilities', 'utilities'],
  ['reports.html', 'reports', 'reports'],
  ['tenant-history.html', 'tenant history', 'history'],
  ['settings.html', 'settings', 'settings'],
  ['plans.html', 'plans', 'plans'],
  ['sms.html', 'sms', 'sms'],
  ['support.html', 'support', 'support'],
];

let passed = 0;
let failed = 0;
let skipped = 0;
const skippedWhy = [];
const pass = (m) => { ok(m); passed++; };
const fail_ = (m) => { bad(m); failed++; };
const skip = (m) => { console.log(`  ${YELLOW}○ SKIP${RESET} ${m}`); skipped++; skippedWhy.push(m); };

class CDP {
  constructor(ws, sessionId) {
    this.ws = ws;
    this.sessionId = sessionId;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId: this.sessionId }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`${method} timed out`));
        }
      }, 90000);
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression: `(async()=>{${expression}})()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
    }
    return r.result.value;
  }
}

function findChrome() {
  for (const c of CHROME_CANDIDATES) if (fs.existsSync(c)) return c;
  fail('Could not find Chrome or Edge.');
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

async function main() {
  console.log(`${BOLD}Tenant Vision — screenshots${RESET}`);
  info(`${MOBILE ? 'phone' : 'desktop'} · ${WIDTH}x${HEIGHT} @${SCALE}x`);

  try {
    const probe = await fetch(`${BASE}/login.html`);
    if (!probe.ok) throw new Error(`HTTP ${probe.status}`);
  } catch (e) {
    fail(`Dev server not answering at ${BASE} (${e.message}).\nStart it: node tools/serve_web.mjs`);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const port = 9800 + Math.floor(Math.random() * 400);
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-shot-'));
  const chrome = spawn(
    findChrome(),
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--hide-scrollbars',
      '--force-color-profile=srgb',
      `--window-size=${Math.max(WIDTH, 600)},${HEIGHT}`,
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  const cleanup = () => {
    try { chrome.kill('SIGKILL'); } catch {}
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(130); });

  const written = [];
  let tidy = null;   // clears the demo account's data; set once it exists

  try {
    const wsUrl = await waitForEndpoint(port);
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res);
      ws.addEventListener('error', () => rej(new Error('CDP socket failed')));
    });

    const browser = new CDP(ws, undefined);
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await browser.send('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const cdp = new CDP(ws, sessionId);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: SCALE,
      mobile: MOBILE,
    });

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
      await cdp.send('Page.navigate', { url });
      await settle(8000);
      await new Promise((r) => setTimeout(r, 1400));
      await settle(4000);
    };

    // --- seed an account so the app pages have something to show -------------
    head('Seeding a demo landlord');
    const email = `preview-${Date.now()}@tenantvision.test`;
    const password = `Preview-${randomBytes(12).toString('base64url')}-9A!`;

    tidy = async () => {
      head('Cleanup');
      if (KEEP) {
        info(`--keep: the demo data of ${email} was left in place`);
        return;
      }
      await goto(`${BASE}/dashboard.html`);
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
        return { houses: (h.data || []).length };
      `);
      if (left.noAccount) {
        info(`nothing to clear: could not sign in as ${email} (${left.noAccount})`);
        return;
      }
      left.houses === 0
        ? pass('demo data removed with reset_my_data()')
        : fail_(`clean-up left ${left.houses} propert${left.houses === 1 ? 'y' : 'ies'} behind`);
      info(`account ${email} remains — delete in Authentication -> Users`);
    };

    await goto(`${BASE}/signup.html`);
    await cdp.eval(`
      document.getElementById('fullName').value = 'Asha Mwinyi';
      document.getElementById('email').value = ${JSON.stringify(email)};
      document.getElementById('phone').value = '0754118220';
      document.getElementById('password').value = ${JSON.stringify(password)};
      document.getElementById('confirm').value = ${JSON.stringify(password)};
      document.getElementById('terms').checked = true;
      document.getElementById('signupForm').dispatchEvent(new Event('submit', {cancelable:true}));
      return true;
    `);

    // Wait for the redirect into the app.
    for (let i = 0; i < 40; i++) {
      try {
        const where = await cdp.eval('return location.pathname;');
        if (/dashboard/.test(where)) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 400));
    }
    await settle(8000);
    await new Promise((r) => setTimeout(r, 1200));

    const seeded = await cdp.eval(`
      const r = await TVDB.rpc('seed_demo_data');
      if (r.error) throw new Error(r.error.message);
      return r.data;
    `);
    if (/seeded/i.test(String(seeded))) pass(String(seeded));
    else fail_(`the sample data did not load: ${seeded}`);

    // --- capture -------------------------------------------------------------
    head('Capturing');
    const suffix = MOBILE ? '-mobile' : '';

    for (const [page, label, marker] of PAGES) {
      if (marker) {
        const html = await fetch(`${BASE}/${page}`).then((r) => (r.ok ? r.text() : '')).catch(() => '');
        if (!html.includes(`data-page="${marker}"`)) {
          skip(`${page} — not built yet`);
          continue;
        }
      }
      await goto(`${BASE}/${page}`);

      // Full-page height, so nothing below the fold is cut off.
      const metrics = await cdp.send('Page.getLayoutMetrics');
      const full = Math.min(Math.ceil(metrics.cssContentSize.height), 3200);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: WIDTH,
        height: full,
        deviceScaleFactor: SCALE,
        mobile: MOBILE,
      });
      await new Promise((r) => setTimeout(r, 450));

      const shot = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        optimizeForSpeed: true,
      });

      const name = `${String(written.length + 1).padStart(2, '0')}-${page.replace('.html', '')}${suffix}.png`;
      const file = path.join(OUT_DIR, name);
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
      written.push(file);
      pass(`${name.padEnd(34)} ${label} · ${WIDTH}x${full}`);

      // Restore for the next navigation.
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: WIDTH,
        height: HEIGHT,
        deviceScaleFactor: SCALE,
        mobile: MOBILE,
      });
    }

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
  console.log(`  ${written.length} image(s) in ${OUT_DIR}\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
