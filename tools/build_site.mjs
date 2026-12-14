// Builds the static site that Cloudflare Pages serves, into dist/.
//
//   node tools/build_site.mjs --site=https://your-domain.co.tz
//   node tools/build_site.mjs                  (PRODUCTION_SITE_URL from .env)
//   node tools/build_site.mjs --keep           keep dist/ even if a check fails
//   node tools/build_site.mjs --allow-placeholders
//                                              preview build: unfilled [[…]] placeholders
//                                              in the legal pages warn instead of failing
//
// Then upload dist/ -- drag it into the Pages dashboard, or
//   npx wrangler pages deploy dist --project-name tenant-vision --branch main
// DEPLOY.md walks through both.
//
// In order:
//   1. empty dist/
//   2. copy landing/*.html and landing/assets/** -- never landing/_react-reference/,
//      landing/components/, *.tsx / *.ts or *.md (DESIGN_SYSTEM.md), all of which
//      used to be served to anyone who guessed the URL
//   3. dist/404.html from error.html, with <base href="/"> injected so its CSS,
//      logo and links still resolve when Pages serves it for /a/b/c
//   4. __SITE_URL__ -> the real origin in every .html / .xml / .txt
//   5. robots.txt and sitemap.xml for the real domain
//   6. dist/_headers from deploy/_headers.template: a Content-Security-Policy
//      that allows each inline <script> by its sha256 hash and nothing else
//      inline, plus HSTS, framing, referrer, permissions and nosniff headers,
//      noindex on app/auth pages and a week's caching for /assets/*
//   7. link check: every local href / src / srcset / url() in dist/ must exist
//
// If a check fails the build exits 1 and removes dist/, so a broken build can
// never be the one that gets dragged into the dashboard (--keep to inspect it).
//
// Zero dependencies, like everything else in tools/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ENV_PATH, head, ok, bad, warn, info, fail, BOLD, RESET, DIM } from './_env.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'landing');
const DIST = path.join(ROOT, 'dist');
const TEMPLATE = path.join(ROOT, 'deploy', '_headers.template');

const args = process.argv.slice(2);
const KEEP_ON_ERROR = args.includes('--keep');
/* The legal pages ship with [[LEGAL NAME]]-style blanks for the owner to fill.
   A public build must not publish them; a pages.dev preview may. */
const ALLOW_PLACEHOLDERS = args.includes('--allow-placeholders');

/** Public marketing pages: indexed, and listed in sitemap.xml in this order.
    Every other page gets X-Robots-Tag: noindex and a robots.txt Disallow. */
const PUBLIC_PAGES = ['index.html', 'signup.html', 'login.html', 'privacy.html', 'terms.html', 'refund.html'];

/** Never published, wherever they sit under landing/. */
const EXCLUDED_DIRS = new Set(['_react-reference', 'components', 'node_modules']);
const EXCLUDED_FILE = /\.(tsx|ts|md)$/i;
const OS_CRUFT = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

/** Top-level files outside assets/ that ship even if nothing links to them. */
const ALWAYS_TOP_LEVEL = new Set(['favicon.ico', 'apple-touch-icon.png', '_redirects']);

/** The build writes these itself; a copy in landing/ is ignored. */
const GENERATED = new Set(['404.html', '_headers', 'robots.txt', 'sitemap.xml']);

const TEXT_EXT = new Set(['.html', '.css', '.js', '.mjs', '.json', '.webmanifest', '.svg', '.xml', '.txt']);
const TOKEN_EXT = new Set(['.html', '.xml', '.txt']);

/** Cloudflare Pages Free-plan limits (developers.cloudflare.com/pages/platform/limits). */
const PAGES_MAX_FILE = 25 * 1024 * 1024;
const PAGES_MAX_FILES = 20000;
const PAGES_DRAG_DROP_FILES = 1000;
const HEADERS_MAX_RULES = 100;
const HEADERS_MAX_LINE = 2000;

const errors = [];
const warnings = [];
const error = (m) => errors.push(m);
const warning = (m) => warnings.push(m);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const toPosix = (p) => p.split(path.sep).join('/');
const ext = (p) => path.posix.extname(p).toLowerCase();
const distPath = (rel) => path.join(DIST, ...rel.split('/'));
const srcPath = (rel) => path.join(SRC, ...rel.split('/'));
const read = (abs) => fs.readFileSync(abs, 'utf8');
const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha256b64 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('base64');

function argValue(name) {
  const prefix = `--${name}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  if (hit) return hit.slice(prefix.length);
  const i = args.indexOf(`--${name}`);
  if (i !== -1 && args[i + 1] && !args[i + 1].startsWith('--')) return args[i + 1];
  return '';
}

/** One value from the environment or .env, without requiring .env to exist:
    the build needs no secrets, so it must also run on a machine without one. */
function envValue(name) {
  if (process.env[name]) return process.env[name].trim();
  if (!fs.existsSync(ENV_PATH)) return '';
  for (const line of read(ENV_PATH).split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i !== -1 && t.slice(0, i).trim() === name) {
      return t.slice(i + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return '';
}

function resolveSite() {
  const raw = argValue('site') || envValue('PRODUCTION_SITE_URL');
  if (!raw) {
    fail(
      'No site URL. Either:\n' +
        '    node tools/build_site.mjs --site=https://your-domain.co.tz\n' +
        '  or set PRODUCTION_SITE_URL=https://your-domain.co.tz in .env'
    );
  }
  let u;
  try {
    u = new URL(raw);
  } catch {
    fail(`Not a URL: ${raw}`);
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) {
    fail(`The site must start with https:// (got ${raw}). Pages serves custom domains over HTTPS only.`);
  }
  if ((u.pathname && u.pathname !== '/') || u.search || u.hash) {
    fail(`Give the bare origin, without a path: --site=${u.origin}`);
  }
  if (local) warning(`${u.origin} is a local address -- fine for a preview, not for the upload.`);
  return u.origin;
}

/** 1-based line number of an offset, for error messages. */
function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

// ---------------------------------------------------------------------------
// A deliberately small HTML scanner.
//
// It understands exactly what the checks below need: comments are skipped (a
// commented-out <script> is not a script), and <script>/<style> bodies are raw
// text that ends at the first </script or </style -- the same rule a browser's
// tokenizer applies, which is what makes the CSP hashes line up.
// ---------------------------------------------------------------------------
const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', '#39': "'", '#x27': "'" };

function decodeEntities(s) {
  return s.replace(/&(amp|quot|apos|lt|gt|#39|#x27);/gi, (_, e) => ENTITIES[e.toLowerCase()]);
}

function parseAttrs(s) {
  const attrs = new Map();
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(s))) {
    const name = m[1].toLowerCase();
    if (!attrs.has(name)) attrs.set(name, decodeEntities(m[2] ?? m[3] ?? m[4] ?? ''));
  }
  return attrs;
}

function scanHtml(html) {
  const lineOf = lineIndex(html);
  const tags = [];
  const scripts = [];
  const styles = [];
  const n = html.length;
  let i = 0;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    const m = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(lt, lt + 40));
    if (!m) {
      i = lt + 1;
      continue;
    }
    let j = lt + m[0].length;
    let quote = '';
    for (; j < n; j++) {
      const c = html[j];
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    const name = m[1].toLowerCase();
    const attrs = parseAttrs(html.slice(lt + m[0].length, j));
    const line = lineOf(lt);
    tags.push({ name, attrs, line, start: lt, end: Math.min(j + 1, n) });
    i = j + 1;
    if (name === 'script' || name === 'style') {
      const close = new RegExp(`</${name}[\\s/>]`, 'ig');
      close.lastIndex = i;
      const c = close.exec(html);
      const end = c ? c.index : n;
      (name === 'script' ? scripts : styles).push({ attrs, content: html.slice(i, end), line });
      if (!c) break;
      const gt = html.indexOf('>', c.index);
      i = gt === -1 ? n : gt + 1;
    }
  }
  return { tags, scripts, styles };
}

/** url(...) and @import targets in a stylesheet or a style="" value. */
function cssRefs(css) {
  const out = [];
  const urlRe = /url\(\s*(['"]?)([^'")]+?)\1\s*\)/gi;
  const importRe = /@import\s+(['"])([^'"]+)\1/gi;
  let m;
  while ((m = urlRe.exec(css))) out.push(m[2]);
  while ((m = importRe.exec(css))) out.push(m[2]);
  return out;
}

/** Best effort only -- used to look for API calls, never to rewrite code. */
function stripJsComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\'"`])\/\/[^\n]*/g, '$1');
}

// ---------------------------------------------------------------------------
// 1-2. Select and copy
// ---------------------------------------------------------------------------
const leftOut = []; // never-published paths, for the summary

function walk(dir, rel = '') {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      if (EXCLUDED_DIRS.has(ent.name) || (ent.name.startsWith('.') && ent.name !== '.well-known')) {
        leftOut.push(`${relPath}/`);
        continue;
      }
      out.push(...walk(path.join(dir, ent.name), relPath));
    } else if (ent.isFile()) {
      if (OS_CRUFT.has(ent.name)) continue;
      if (EXCLUDED_FILE.test(ent.name)) {
        leftOut.push(relPath);
        continue;
      }
      out.push(relPath);
    }
  }
  return out;
}

/** A file "is referenced" when its name appears in a page, or in a stylesheet
    or script that a page (transitively) references. Matching the bare file
    name, with word boundaries, also catches paths built in JS such as
    tv-actions.js's 'assets/real_house.jpg' list. */
function referencedFrom(roots, candidates) {
  const reached = new Set(roots);
  const queue = [...roots];
  const pending = new Map();
  for (const c of candidates) {
    if (reached.has(c)) continue;
    const base = path.posix.basename(c);
    pending.set(c, new RegExp(`(^|[^A-Za-z0-9_.-])${escapeRe(base)}(?![A-Za-z0-9_-])`));
  }
  while (queue.length && pending.size) {
    const f = queue.shift();
    if (!TEXT_EXT.has(ext(f))) continue;
    const text = read(srcPath(f));
    for (const [c, re] of pending) {
      if (re.test(text)) {
        pending.delete(c);
        reached.add(c);
        queue.push(c);
      }
    }
  }
  return reached;
}

function selectFiles() {
  const all = walk(SRC);
  const pages = all.filter((f) => !f.includes('/') && ext(f) === '.html' && !GENERATED.has(f));
  const assets = all.filter((f) => f.startsWith('assets/'));
  const topOther = all.filter((f) => !f.includes('/') && ext(f) !== '.html');
  const wellKnown = all.filter((f) => f.startsWith('.well-known/'));

  for (const f of all) {
    if (!f.includes('/') && GENERATED.has(f)) {
      warning(`landing/${f} is ignored -- the build generates its own ${f}.`);
    }
  }
  if (!pages.includes('error.html')) error('landing/error.html is missing -- 404.html is built from it.');
  if (!pages.includes('index.html')) error('landing/index.html is missing.');

  // Everything under assets/ ships (an image only a database row points at
  // must still load); the reference walk only decides what to REPORT as
  // unreferenced, and which loose top-level files to take along.
  const reached = referencedFrom(pages, [...assets, ...topOther]);
  const unreferenced = assets.filter((f) => !reached.has(f));
  const extras = topOther.filter((f) => !GENERATED.has(f) && (reached.has(f) || ALWAYS_TOP_LEVEL.has(f)));
  for (const f of topOther) {
    if (!extras.includes(f) && !GENERATED.has(f)) leftOut.push(`${f} (nothing links to it)`);
  }

  return { pages, files: [...pages, ...assets, ...extras, ...wellKnown], unreferenced };
}

function cleanDist() {
  if (path.basename(DIST) !== 'dist' || path.dirname(DIST) !== ROOT) {
    fail(`Refusing to delete ${DIST}: not <project>/dist.`);
  }
  try {
    fs.rmSync(DIST, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) {
    fail(`Could not empty dist/ (${e.code || e.message}). Stop anything serving it -- e.g. serve_web.mjs --dist -- and run again.`);
  }
  fs.mkdirSync(DIST, { recursive: true });
}

function copyAll(files) {
  let bytes = 0;
  for (const rel of files) {
    const to = distPath(rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(srcPath(rel), to);
    bytes += fs.statSync(to).size;
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// 3-4. 404.html and __SITE_URL__
// ---------------------------------------------------------------------------
function replaceTokens(files, site) {
  const touched = [];
  for (const rel of files) {
    if (!TOKEN_EXT.has(ext(rel))) continue;
    const abs = distPath(rel);
    const text = read(abs);
    const count = text.split('__SITE_URL__').length - 1;
    if (count) {
      fs.writeFileSync(abs, text.split('__SITE_URL__').join(site));
      touched.push(`${rel} (${count})`);
    }
  }
  for (const rel of files) {
    if (!TEXT_EXT.has(ext(rel)) || TOKEN_EXT.has(ext(rel))) continue;
    if (read(distPath(rel)).includes('__SITE_URL__')) {
      warning(`${rel} contains __SITE_URL__, which is only replaced in .html/.xml/.txt files.`);
    }
  }
  return touched;
}

function build404() {
  let html = read(distPath('error.html'));
  // Real tags only: the scanner skips comments, and error.html's own comments
  // talk about <base href="/">.
  const { tags } = scanHtml(html);
  if (tags.some((t) => t.name === 'base')) {
    warning('error.html already has a <base> tag; 404.html keeps it as it is.');
  } else {
    const anchor =
      tags.find((t) => t.name === 'meta' && t.attrs.has('charset')) ||
      tags.find((t) => t.name === 'head');
    if (anchor) html = `${html.slice(0, anchor.end)}\n<base href="/">${html.slice(anchor.end)}`;
    else error('error.html has no <head>, so 404.html could not get its <base href="/">.');
  }
  if (tags.some((t) => t.name === 'a' && (t.attrs.get('href') || '').startsWith('#'))) {
    warning('404.html has href="#..." links; with <base href="/"> they jump to the home page.');
  }
  fs.writeFileSync(distPath('404.html'), html);
}

// ---------------------------------------------------------------------------
// 5. robots.txt and sitemap.xml
// ---------------------------------------------------------------------------
function cleanPath(page) {
  return page === 'index.html' ? '/' : `/${page.replace(/\.html$/, '')}`;
}

function writeRobots(site, hiddenPages, publicPages) {
  const publicPaths = publicPages.map(cleanPath).filter((p) => p !== '/');
  const lines = [
    '# Generated by tools/build_site.mjs -- edit the script, not this file.',
    '# App, sign-in recovery and error pages are not for search engines. They',
    '# also send X-Robots-Tag: noindex (see _headers).',
    'User-agent: *',
  ];
  for (const page of hiddenPages) {
    const p = cleanPath(page);
    // robots.txt rules are prefixes: "/sms" would also hide "/sms-guide".
    // Use exact forms if a hidden prefix would swallow a public page.
    if (publicPaths.some((pub) => pub !== p && pub.startsWith(p))) {
      lines.push(`Disallow: ${p}$`, `Disallow: /${page}$`);
    } else {
      lines.push(`Disallow: ${p}`);
    }
  }
  lines.push('', `Sitemap: ${site}/sitemap.xml`, '');
  fs.writeFileSync(distPath('robots.txt'), lines.join('\n'));
}

function writeSitemap(site, publicPages) {
  const xmlEscape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const urls = publicPages.map((page) => {
    const day = fs.statSync(srcPath(page)).mtime.toISOString().slice(0, 10);
    const loc = page === 'index.html' ? `${site}/` : `${site}${cleanPath(page)}`;
    return `  <url>\n    <loc>${xmlEscape(loc)}</loc>\n    <lastmod>${day}</lastmod>\n  </url>`;
  });
  fs.writeFileSync(
    distPath('sitemap.xml'),
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      urls.join('\n') +
      '\n</urlset>\n'
  );
  return urls.length;
}

// ---------------------------------------------------------------------------
// 6. Analyse the built pages, then write _headers
// ---------------------------------------------------------------------------
function supabaseOrigin() {
  const cfg = distPath('assets/tv-config.js');
  if (!fs.existsSync(cfg)) {
    error('assets/tv-config.js is missing, so the Supabase origin for the CSP is unknown.');
    return null;
  }
  const m = /SUPABASE_URL\s*:\s*['"]([^'"]+)['"]/.exec(read(cfg));
  if (!m) {
    error('Could not find SUPABASE_URL in assets/tv-config.js.');
    return null;
  }
  try {
    const u = new URL(m[1]);
    if (u.protocol !== 'https:') error(`SUPABASE_URL in tv-config.js must be https:// (got ${m[1]}).`);
    return u.origin;
  } catch {
    error(`SUPABASE_URL in tv-config.js is not a URL: ${m[1]}`);
    return null;
  }
}

const SUPABASE_CDN = /^https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@[^/]+\//;

function analysePages(htmlFiles, supabase) {
  const hashes = new Set();
  const cdnScripts = new Set();
  const refs = []; // { from, ref, kind, line }
  const inlineJs = []; // { from, content }
  let vendored = false;

  for (const rel of htmlFiles) {
    const { tags, scripts, styles } = scanHtml(read(distPath(rel)));

    const base = tags.find((t) => t.name === 'base' && t.attrs.has('href'));
    const baseDir = base ? path.posix.dirname(new URL(base.attrs.get('href'), 'https://x/a/').pathname + 'x').replace(/^\//, '') : null;

    for (const s of scripts) {
      if (s.attrs.has('src')) continue;
      // Browsers normalise CRLF/CR to LF while parsing, then hash the UTF-8
      // text, so hash exactly that -- a CRLF checkout would otherwise produce
      // hashes no browser ever matches.
      hashes.add(`'sha256-${sha256b64(s.content.replace(/\r\n?/g, '\n'))}'`);
      inlineJs.push({ from: rel, content: s.content });
    }

    for (const t of tags) {
      for (const [name, value] of t.attrs) {
        if (/^on[a-z]+$/.test(name)) {
          error(`${rel}:${t.line} <${t.name} ${name}="..."> -- inline event handlers are blocked by the CSP. Use addEventListener in a script file.`);
        }
        if (['href', 'src', 'action', 'formaction'].includes(name) && /^\s*javascript:/i.test(value)) {
          error(`${rel}:${t.line} <${t.name} ${name}="javascript:..."> is blocked by the CSP.`);
        }
      }

      const src = t.attrs.get('src');
      if (t.name === 'script' && src) {
        const abs = /^(https?:)?\/\//i.test(src) ? new URL(src, 'https://local.invalid/') : null;
        if (abs && abs.hostname !== 'local.invalid') {
          const clean = `${abs.origin}${abs.pathname}`;
          if (SUPABASE_CDN.test(clean)) cdnScripts.add(clean);
          else if (abs.hostname !== 'challenges.cloudflare.com') {
            error(`${rel}:${t.line} loads a script from ${abs.hostname}, which the CSP does not allow. Vendor it under assets/vendor/ or add the host to deploy/_headers.template.`);
          }
        } else if (/(^|\/)assets\/vendor\/supabase-js-[\w.-]+\.js$/.test(src.split('?')[0])) {
          vendored = true;
        }
      }
      if (t.name === 'link' && /\bstylesheet\b/i.test(t.attrs.get('rel') || '')) {
        const href = t.attrs.get('href') || '';
        if (/^(https?:)?\/\//i.test(href) && !/^(https?:)?\/\/fonts\.googleapis\.com\//i.test(href)) {
          warning(`${rel}:${t.line} stylesheet from ${href} is not allowed by style-src.`);
        }
      }
      if (t.name === 'img' && src && /^(https?:)?\/\//i.test(src) && supabase && !src.startsWith(supabase)) {
        warning(`${rel}:${t.line} image from ${src} is not allowed by img-src.`);
      }
      if (t.name === 'iframe' && src && /^(https?:)?\/\//i.test(src) && !/challenges\.cloudflare\.com/.test(src)) {
        warning(`${rel}:${t.line} iframe from ${src} is not allowed by frame-src.`);
      }

      const urlAttrs = ['href', 'src', 'poster', 'action', 'formaction', 'data'];
      for (const a of urlAttrs) {
        if (!t.attrs.has(a)) continue;
        if (a === 'data' && t.name !== 'object') continue;
        refs.push({ from: rel, ref: t.attrs.get(a), line: t.line, baseDir });
      }
      for (const a of ['srcset', 'imagesrcset']) {
        if (!t.attrs.has(a)) continue;
        for (const part of t.attrs.get(a).split(',')) {
          const u = part.trim().split(/\s+/)[0];
          if (u) refs.push({ from: rel, ref: u, line: t.line, baseDir });
        }
      }
      if (t.name === 'meta' && /^(og:image|og:image:secure_url|og:url|twitter:image)$/i.test(t.attrs.get('property') || t.attrs.get('name') || '')) {
        refs.push({ from: rel, ref: t.attrs.get('content') || '', line: t.line, baseDir });
      }
      if (t.attrs.has('style')) {
        for (const u of cssRefs(t.attrs.get('style'))) refs.push({ from: rel, ref: u, line: t.line, baseDir });
      }
    }
    for (const s of styles) {
      for (const u of cssRefs(s.content)) refs.push({ from: rel, ref: u, line: s.line, baseDir });
    }
  }
  return { hashes: [...hashes].sort(), cdnScripts: [...cdnScripts].sort(), refs, inlineJs, vendored };
}

/** Does the app's own code use Supabase Realtime? (The library itself is
    full of the word, so assets/vendor/ is not consulted.) */
function usesRealtime(jsFiles, inlineJs) {
  const re = /\.channel\s*\(|\.realtime\b|removeChannel\s*\(|postgres_changes/;
  const sources = [
    ...jsFiles.filter((f) => !f.startsWith('assets/vendor/')).map((f) => ({ from: f, content: read(distPath(f)) })),
    ...inlineJs,
  ];
  const hit = sources.find((s) => re.test(stripJsComments(s.content)));
  return hit ? hit.from : null;
}

function noindexRules(hiddenPages) {
  return hiddenPages
    .map((page) => `${cleanPath(page)}\n  X-Robots-Tag: noindex\n\n/${page}\n  X-Robots-Tag: noindex`)
    .join('\n\n');
}

function writeHeaders(values) {
  if (!fs.existsSync(TEMPLATE)) {
    error(`deploy/_headers.template is missing.`);
    return null;
  }
  // Comments go first, so a placeholder named in a comment is never filled in
  // (a multi-line one would otherwise spill out of the comment as live rules).
  const unknown = new Set();
  const filled = read(TEMPLATE)
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n')
    .replace(/\{\{\s*([A-Z_]+)\s*\}\}/g, (all, key) => {
      if (key in values) return values[key];
      unknown.add(key);
      return all;
    });
  for (const k of unknown) error(`deploy/_headers.template uses {{${k}}}, which the build does not know.`);

  const out = [
    `# Generated by tools/build_site.mjs on ${new Date().toISOString().slice(0, 10)} for ${values.SITE_URL}.`,
    '# Do not edit: change deploy/_headers.template and rebuild.',
    '',
  ];
  for (const raw of filled.split(/\r?\n/)) {
    if (raw.trim().startsWith('#')) continue;
    if (!raw.trim()) {
      if (out[out.length - 1] !== '') out.push('');
      continue;
    }
    if (/^\s/.test(raw)) {
      // A header line: tidy the gaps an empty placeholder leaves behind.
      const i = raw.indexOf(':');
      if (i === -1) {
        error(`_headers: "${raw.trim()}" is indented like a header but has no "Name: value".`);
        continue;
      }
      const value = raw.slice(i + 1).replace(/\s+/g, ' ').replace(/ ;/g, ';').trim();
      out.push(`  ${raw.slice(0, i).trim()}: ${value}`);
    } else {
      out.push(raw.trim());
    }
  }
  while (out[out.length - 1] === '') out.pop();
  const text = out.join('\n') + '\n';

  const lines = text.split('\n');
  const rules = lines.filter((l) => l && !l.startsWith('#') && !/^\s/.test(l)).length;
  const longest = Math.max(...lines.map((l) => l.length));
  if (rules > HEADERS_MAX_RULES) error(`_headers has ${rules} rules; Pages reads at most ${HEADERS_MAX_RULES}.`);
  if (longest > HEADERS_MAX_LINE) error(`_headers has a ${longest}-character line; Pages allows ${HEADERS_MAX_LINE}.`);
  fs.writeFileSync(distPath('_headers'), text);
  const csp = lines.find((l) => l.startsWith('  Content-Security-Policy:')) || '';
  return { rules, longest, csp: csp.replace(/^\s*Content-Security-Policy:\s*/, '') };
}

// ---------------------------------------------------------------------------
// 7. Link check
// ---------------------------------------------------------------------------
function existsInDist(rel) {
  // How Pages resolves a path: /x -> x.html, /x/ -> x/index.html, / -> index.html.
  const tries = rel === '' || rel.endsWith('/')
    ? [`${rel}index.html`]
    : [rel, `${rel}.html`, `${rel}/index.html`];
  return tries.some((t) => {
    const p = distPath(t);
    return fs.existsSync(p) && fs.statSync(p).isFile();
  });
}

/** null when the reference is fine or not ours to check; otherwise why not. */
function checkRef(fromRel, ref, site, baseDir) {
  let r = String(ref || '').trim();
  if (!r || r.startsWith('#')) return null;
  if (/[{}]|\$\{|\s\+\s/.test(r)) return null; // a template, not a URL
  if (/^(https?:)?\/\//i.test(r)) {
    let u;
    try {
      u = new URL(r, `${site}/`);
    } catch {
      return null;
    }
    if (u.origin !== site) return null; // external
    r = u.pathname;
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(r)) {
    return null; // mailto:, tel:, sms:, data:, blob:, https://wa.me ...
  }
  r = r.split('#')[0].split('?')[0];
  if (!r) return null;
  let decoded = r;
  try {
    decoded = decodeURIComponent(r);
  } catch {}
  let joined;
  if (decoded.startsWith('/')) {
    joined = path.posix.normalize(decoded.slice(1) || './');
  } else {
    const dir = baseDir ?? path.posix.dirname(fromRel);
    joined = path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, decoded));
  }
  if (joined === '.' || joined === './') joined = '';
  if (joined.startsWith('..')) return 'points outside the site';
  return existsInDist(joined) ? null : 'not in dist/';
}

function linkCheck(refs, cssFiles, site) {
  const broken = [];
  let checked = 0;
  for (const { from, ref, line, baseDir } of refs) {
    checked++;
    const why = checkRef(from, ref, site, baseDir);
    if (why) broken.push(`${from}:${line}  ${ref}  (${why})`);
  }
  for (const rel of cssFiles) {
    const css = read(distPath(rel));
    const lineOf = lineIndex(css);
    const re = /url\(\s*(['"]?)([^'")]+?)\1\s*\)|@import\s+(['"])([^'"]+)\3/gi;
    let m;
    while ((m = re.exec(css))) {
      checked++;
      const ref = m[2] || m[4];
      const why = checkRef(rel, ref, site, null);
      if (why) broken.push(`${rel}:${lineOf(m.index)}  ${ref}  (${why})`);
    }
  }
  return { broken, checked };
}

/** Paths that scripts mention as plain strings. They are built at runtime,
    so this is a warning, not a failure. */
function jsPathWarnings(jsFiles, inlineJs, distFiles) {
  const names = new Set(distFiles.map((f) => path.posix.basename(f)));
  const re = /(['"`])((?:\.\/)?(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:html|png|jpe?g|gif|svg|webp|ico|css|js))(?:[?#][^'"`\s]*)?\1/g;
  const seen = new Set();
  const sources = [
    ...jsFiles.filter((f) => !f.startsWith('assets/vendor/')).map((f) => ({ from: f, content: read(distPath(f)) })),
    ...inlineJs,
  ];
  for (const { from, content } of sources) {
    let m;
    while ((m = re.exec(content))) {
      const p = m[2].replace(/^\.\//, '');
      const key = `${from}|${p}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (existsInDist(p) || names.has(path.posix.basename(p))) continue;
      warning(`${from} mentions '${p}', which is not in dist/.`);
    }
  }
}

function jsCspWarnings(jsFiles) {
  for (const f of jsFiles.filter((x) => !x.startsWith('assets/vendor/'))) {
    const code = stripJsComments(read(distPath(f)));
    if (/\beval\s*\(|new\s+Function\s*\(/.test(code)) {
      warning(`${f} uses eval/new Function, which the CSP blocks (no 'unsafe-eval').`);
    }
    if (/\son[a-z]+\s*=\s*\\?["']/.test(code) || /setAttribute\(\s*['"]on[a-z]+['"]/.test(code)) {
      warning(`${f} appears to build an inline on...= handler, which the CSP blocks.`);
    }
    if (/createElement\(\s*['"]script['"]\s*\)[\s\S]{0,200}?\.(text|textContent|innerHTML)\s*=/.test(code)) {
      warning(`${f} appears to create an inline <script>, which the CSP blocks.`);
    }
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
function listDist(dir = DIST, rel = '') {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...listDist(path.join(dir, ent.name), r));
    else out.push(r);
  }
  return out;
}

function finish() {
  if (warnings.length) {
    head(`Warnings (${warnings.length})`);
    warnings.forEach((w) => warn(w));
  }
  if (errors.length) {
    head(`Build failed (${errors.length})`);
    errors.forEach((e) => bad(e));
    if (KEEP_ON_ERROR) {
      console.log(`\n${DIM}dist/ kept for inspection (--keep). Do not upload it.${RESET}\n`);
    } else {
      try {
        fs.rmSync(DIST, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      } catch {}
      console.log(`\n${DIM}dist/ removed so this build cannot be uploaded by mistake. --keep keeps it.${RESET}\n`);
    }
    process.exit(1);
  }
}

function main() {
  const site = resolveSite();
  console.log(`${BOLD}Tenant Vision -- build site${RESET}`);
  info(`site    ${site}`);
  info(`source  ${toPosix(path.relative(ROOT, SRC))}/`);
  info(`output  ${toPosix(path.relative(ROOT, DIST))}/`);

  if (!fs.existsSync(SRC)) fail(`No landing/ directory at ${SRC}`);

  const { pages, files, unreferenced } = selectFiles();
  if (errors.length) finish();

  cleanDist();
  const bytes = copyAll(files);

  head('Copied');
  ok(`${pages.length} pages, ${files.length - pages.length} other files (${kb(bytes)})`);
  if (leftOut.length) info(`never published: ${leftOut.join(', ')}`);
  if (unreferenced.length) {
    info(`shipped but nothing links to them (safe to delete from landing/ if unused):`);
    info(`  ${unreferenced.join(', ')}`);
  }

  head('Generated');
  const tokens = replaceTokens(files, site);
  ok(tokens.length ? `__SITE_URL__ -> ${site} in ${tokens.join(', ')}` : '__SITE_URL__ -> (no tokens found)');

  build404();
  ok('404.html  (error.html + <base href="/">)');

  const publicPages = PUBLIC_PAGES.filter((p) => pages.includes(p));
  for (const p of PUBLIC_PAGES) if (!pages.includes(p)) warning(`landing/${p} does not exist yet, so it is not in sitemap.xml.`);
  const htmlFiles = [...pages, '404.html'];
  const hiddenPages = htmlFiles.filter((p) => !publicPages.includes(p)).sort();

  writeRobots(site, hiddenPages, publicPages);
  ok(`robots.txt  (${hiddenPages.length} pages disallowed)`);
  const urlCount = writeSitemap(site, publicPages);
  ok(`sitemap.xml  (${urlCount} URLs)`);

  const supabase = supabaseOrigin();
  const analysis = analysePages(htmlFiles, supabase);
  const distFiles = listDist();
  const jsFiles = distFiles.filter((f) => ['.js', '.mjs'].includes(ext(f)));
  const realtimeIn = usesRealtime(jsFiles, analysis.inlineJs);

  const headers = writeHeaders({
    SCRIPT_HASHES: analysis.hashes.join(' '),
    SCRIPT_CDN: analysis.cdnScripts.join(' '),
    SUPABASE_ORIGIN: supabase || '',
    SUPABASE_REALTIME: realtimeIn && supabase ? supabase.replace(/^https:/, 'wss:') : '',
    NOINDEX_RULES: noindexRules(hiddenPages),
    SITE_URL: site,
  });
  if (headers) {
    ok(`_headers  (${headers.rules} rules, longest line ${headers.longest}/${HEADERS_MAX_LINE})`);
    info(`  inline scripts allowed by hash: ${analysis.hashes.length}`);
    info(`  supabase-js: ${
      analysis.cdnScripts.length
        ? `loaded from jsDelivr on some pages -- allowed in script-src${analysis.vendored ? ' (vendored on others)' : ''}`
        : analysis.vendored ? 'vendored (assets/vendor/), jsDelivr not allowed' : 'not referenced by any page'
    }`);
    info(`  realtime: ${realtimeIn ? `used (${realtimeIn}) -- wss:// allowed` : 'not used -- no wss://'}`);
  }

  head('Checks');
  const cssFiles = distFiles.filter((f) => ext(f) === '.css');
  const { broken, checked } = linkCheck(analysis.refs, cssFiles, site);
  if (broken.length) {
    broken.forEach((b) => error(`broken link: ${b}`));
    bad(`${broken.length} broken of ${checked} local links`);
  } else {
    ok(`${checked} links checked, none broken`);
  }
  jsPathWarnings(jsFiles, analysis.inlineJs, distFiles);
  jsCspWarnings(jsFiles);

  // Owner-supplied blanks such as [[LEGAL NAME]] or [[TIN]] left in any page.
  const blanks = [];
  for (const p of htmlFiles) {
    const found = read(distPath(p)).match(/\[\[[A-Z0-9][A-Z0-9 _\-]*\]\]/g);
    if (!found) continue;
    const counts = {};
    found.forEach((t) => { counts[t] = (counts[t] || 0) + 1; });
    blanks.push(`${p}: ${found.length} unfilled (${Object.entries(counts).map(([t, n]) => `${t}×${n}`).join(', ')})`);
  }
  if (!blanks.length) {
    ok('no unfilled [[…]] placeholders');
  } else if (ALLOW_PLACEHOLDERS) {
    blanks.forEach((b) => warning(`placeholder: ${b} -- fill these in landing/ before the public build`));
  } else {
    blanks.forEach((b) => error(`placeholder: ${b}. Fill them in landing/ (or pass --allow-placeholders for a preview build).`));
  }

  let total = 0;
  let biggest = { rel: '', size: 0 };
  const finalFiles = listDist();
  for (const rel of finalFiles) {
    const size = fs.statSync(distPath(rel)).size;
    total += size;
    if (size > biggest.size) biggest = { rel, size };
    if (size > PAGES_MAX_FILE) error(`${rel} is ${kb(size)}; Pages refuses files over 25 MiB.`);
  }
  if (finalFiles.length > PAGES_MAX_FILES) error(`${finalFiles.length} files; Pages allows ${PAGES_MAX_FILES}.`);
  if (finalFiles.length > PAGES_DRAG_DROP_FILES) {
    warning(`${finalFiles.length} files: too many for drag-and-drop (${PAGES_DRAG_DROP_FILES}); use wrangler.`);
  }
  ok(`${finalFiles.length} files, ${kb(total)} total, largest ${biggest.rel} (${kb(biggest.size)})`);

  finish();

  head('Ready');
  info(`Preview:  node tools/serve_web.mjs --dist --port=8090`);
  info(`Upload:   npx wrangler pages deploy dist --project-name tenant-vision --branch main`);
  info(`          (or drag the dist folder into the Pages dashboard -- DEPLOY.md)`);
  console.log();
}

main();
