// Local static server for the web app.
//
//   node tools/serve_web.mjs                   landing/ on :8085 (development)
//   node tools/serve_web.mjs --dist            dist/ as Cloudflare Pages serves it
//   node tools/serve_web.mjs --dist --port=8090
//   node tools/serve_web.mjs --lan             also answer other devices on the network
//
// --dist previews the output of tools/build_site.mjs the way Pages will serve
// it, so surprises show up here instead of in production:
//   * /dashboard serves dashboard.html, and /dashboard.html answers 308 -> /dashboard
//     with the query string kept (password-reset links depend on that)
//   * an unknown path gets 404.html with status 404
//   * the headers from dist/_headers are applied -- including the
//     Content-Security-Policy, so a blocked inline script or a missing host
//     shows up in the browser console here. HSTS and upgrade-insecure-requests
//     are left out: both would break plain http://localhost.
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const landingDir = path.resolve(__dirname, '../landing');
const distDir = path.resolve(__dirname, '../dist');
const flutterDir = path.resolve(__dirname, '../build/web');

const args = process.argv.slice(2);
const DIST = args.includes('--dist');
const portArg = args.find((a) => a.startsWith('--port='));
const PORT = Number(portArg ? portArg.slice('--port='.length) : process.env.PORT) || 8085;
const ROOT = DIST ? distDir : landingDir;
// Loopback only by default: a dev server has no business answering the rest of
// the network (the project root next door holds .env). --lan opts back in, e.g.
// to open the site from a phone on the same Wi-Fi.
const HOST = args.includes('--lan') ? '0.0.0.0' : '127.0.0.1';

if (DIST && !fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('dist/ has not been built. Run: node tools/build_site.mjs --site=https://your-domain');
  process.exit(1);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

// No caching directives at all used to go out with these responses, which
// does NOT mean "do not cache" — with no Cache-Control, no ETag and no
// Last-Modified, a browser falls back to heuristic caching and may hold a
// page for as long as it likes. That is what kept serving stale screens after
// an edit: the cached HTML still carried the OLD ?v= asset strings, so the
// browser never requested the new CSS or JS and the version bump that was
// supposed to defeat the cache never reached it.
//
// This is a local preview server, so correctness beats bandwidth: nothing it
// serves is cacheable, in --dist mode too (dist/_headers' one-week asset cache
// is left out here). The ?v= strings still matter for anywhere this is
// deployed for real.
const NO_STORE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  'Pragma': 'no-cache',
  'Expires': '0',
};

/* -------------------------------------------------------------------------
   dist/_headers, applied the way Pages applies it: every rule whose path
   pattern matches contributes its headers; the same header from two rules is
   joined with a comma. `*` matches anything, `:name` one path segment.
   Rules for a host (https://:project.pages.dev/*) never match localhost.
   ------------------------------------------------------------------------- */
function loadHeaderRules() {
  const file = path.join(distDir, '_headers');
  if (!DIST || !fs.existsSync(file)) return [];
  const rules = [];
  let current = null;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    if (/^\s/.test(line)) {
      const i = t.indexOf(':');
      if (current && i > 0 && !t.startsWith('!')) {
        current.headers.push([t.slice(0, i).trim(), t.slice(i + 1).trim()]);
      }
      continue;
    }
    let re = null;
    if (!/^https?:\/\//i.test(t)) {
      let src = '';
      for (let k = 0; k < t.length; k++) {
        const c = t[k];
        if (c === '*') src += '.*';
        else if (c === ':' && /[A-Za-z]/.test(t[k + 1] || '')) {
          while (/\w/.test(t[k + 1] || '')) k++;
          src += '[^/]+';
        } else src += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
      }
      re = new RegExp(`^${src}$`);
    }
    current = { re, headers: [] };
    rules.push(current);
  }
  return rules;
}

const HEADER_RULES = loadHeaderRules();

function headersFor(urlPath) {
  const merged = new Map();
  for (const rule of HEADER_RULES) {
    if (!rule.re || !rule.re.test(urlPath)) continue;
    for (const [name, value] of rule.headers) {
      const key = name.toLowerCase();
      merged.set(key, merged.has(key) ? [merged.get(key)[0], `${merged.get(key)[1]}, ${value}`] : [name, value]);
    }
  }
  const out = {};
  for (const [key, [name, value]] of merged) {
    if (key === 'strict-transport-security' || key === 'cache-control') continue;
    out[name] = key === 'content-security-policy'
      ? value.replace(/;\s*upgrade-insecure-requests\b/i, '').replace(/^upgrade-insecure-requests;\s*/i, '')
      : value;
  }
  return out;
}

/** Resolve a URL path inside `root`, or null if it would step outside it. */
function inside(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const file = path.resolve(root, '.' + path.posix.normalize('/' + decoded));
  return file === root || file.startsWith(root + path.sep) ? file : null;
}

const isFile = (p) => !!p && fs.existsSync(p) && fs.statSync(p).isFile();

function send(res, status, filePath, extra = {}) {
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(status, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    ...extra,
    ...NO_STORE,
  });
  fs.createReadStream(filePath).pipe(res);
}

/* ---- --dist: Cloudflare Pages behaviour -------------------------------- */
function serveDist(req, res, urlPath, search) {
  const hdrs = headersFor(urlPath);

  // Pages never serves its config files.
  if (/^\/(_headers|_redirects|_routes\.json)$/.test(urlPath)) return notFoundDist(res, hdrs);

  // /page.html -> 308 /page, /index.html -> 308 /, query string kept.
  if (/\.html$/i.test(urlPath) && isFile(inside(ROOT, urlPath))) {
    const target = urlPath.replace(/(^|\/)index\.html$/i, '$1').replace(/\.html$/i, '');
    res.writeHead(308, { Location: (target || '/') + search, ...hdrs, ...NO_STORE });
    return res.end();
  }

  let file = null;
  if (urlPath.endsWith('/')) {
    file = inside(ROOT, urlPath + 'index.html');
    if (!isFile(file) && urlPath !== '/') {
      const asPage = inside(ROOT, urlPath.slice(0, -1) + '.html');
      if (isFile(asPage)) {
        res.writeHead(308, { Location: urlPath.slice(0, -1) + search, ...hdrs, ...NO_STORE });
        return res.end();
      }
    }
  } else {
    file = inside(ROOT, urlPath);
    if (!isFile(file)) file = inside(ROOT, urlPath + '.html');
  }

  if (!isFile(file)) return notFoundDist(res, hdrs);
  send(res, 200, file, hdrs);
}

function notFoundDist(res, hdrs) {
  const page = path.join(ROOT, '404.html');
  if (isFile(page)) return send(res, 404, page, hdrs);
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...NO_STORE });
  res.end('404 Not Found');
}

/* ---- default: landing/ for development --------------------------------- */
function serveLanding(req, res, urlPath) {
  // Route Flutter web build
  if (urlPath.startsWith('/flutter/')) {
    const sub = urlPath.replace(/^\/flutter\//, '/');
    const flFile = inside(flutterDir, sub === '/' ? '/index.html' : sub);
    if (isFile(flFile)) return send(res, 200, flFile);
  }

  // Default: Landing Page & SaaS Web App
  let filePath = inside(ROOT, urlPath === '/' || urlPath === '' ? '/index.html' : urlPath);
  if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }

  if (!isFile(filePath)) {
    // Serve the real error page with a real 404.
    //
    // This used to answer every unknown path with index.html and a 200, which
    // made a missing page look like the home page. It also silently broke
    // testing: the smoke test checked `res.ok` to decide whether a page had
    // been built, so pages that did not exist yet reported as passing.
    const notFound = path.join(ROOT, 'error.html');
    const wantsHtml = (req.headers.accept || '').includes('text/html');

    if (wantsHtml && fs.existsSync(notFound)) {
      send(res, 404, notFound);
    } else {
      // A missing asset should fail as an asset, not hand back a web page.
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...NO_STORE });
      res.end('404 Not Found: ' + req.url);
    }
    return;
  }

  send(res, 200, filePath, { 'Access-Control-Allow-Origin': '*' });
}

const server = http.createServer((req, res) => {
  const q = req.url.indexOf('?');
  const urlPath = (q === -1 ? req.url : req.url.slice(0, q)) || '/';
  const search = q === -1 ? '' : req.url.slice(q);

  // Anything that resolves outside the served folder (/../.env and friends)
  // is a 404, never a file -- whichever interface the server listens on.
  if (inside(ROOT, urlPath) === null) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...NO_STORE });
    return res.end('404 Not Found');
  }

  if (DIST) serveDist(req, res, urlPath, search);
  else serveLanding(req, res, urlPath);
});

server.listen(PORT, HOST, () => {
  if (HOST !== '127.0.0.1') console.log(`⚠  --lan: listening on every network interface (${HOST}:${PORT})`);
  if (DIST) {
    console.log(`🚀 dist/ (as Cloudflare Pages serves it) at: http://localhost:${PORT}`);
    console.log(`👉 Home:      http://localhost:${PORT}/`);
    console.log(`👉 Dashboard: http://localhost:${PORT}/dashboard`);
    console.log(`   Headers from dist/_headers: ${HEADER_RULES.length} rules (HSTS and upgrade-insecure-requests skipped on http)`);
  } else {
    console.log(`🚀 Landing Page & Web App live at: http://localhost:${PORT}`);
    console.log(`👉 Landing Page: http://localhost:${PORT}/index.html`);
    console.log(`👉 Dashboard:    http://localhost:${PORT}/dashboard.html`);
  }
});
