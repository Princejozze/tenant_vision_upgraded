import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const landingDir = path.resolve(__dirname, '../landing');
const flutterDir = path.resolve(__dirname, '../build/web');
const apkDir = path.resolve(__dirname, '../build/app/outputs/flutter-apk');
const PORT = 8085; 

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.apk': 'application/vnd.android.package-archive'
};

const server = http.createServer((req, res) => {
  let reqPath = req.url.split('?')[0];

  // Route APK download
  if (reqPath.includes('app-release.apk') || reqPath.includes('app-debug.apk')) {
    const apkPath = path.join(apkDir, 'app-release.apk');
    if (fs.existsSync(apkPath)) {
      res.writeHead(200, {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Disposition': 'attachment; filename="app-release.apk"'
      });
      fs.createReadStream(apkPath).pipe(res);
      return;
    }
  }

  // Route Flutter web build
  if (reqPath.startsWith('/flutter/')) {
    const subPath = reqPath.replace(/^\/flutter\//, '') || 'index.html';
    const flFile = path.join(flutterDir, subPath);
    if (fs.existsSync(flFile) && !fs.statSync(flFile).isDirectory()) {
      const ext = path.extname(flFile).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(flFile).pipe(res);
      return;
    }
  }

  // Default: Landing Page & SaaS Web App
  if (reqPath === '/' || reqPath === '') reqPath = '/index.html';
  
  let filePath = path.join(landingDir, reqPath);
  
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    // Serve the real error page with a real 404.
    //
    // This used to answer every unknown path with index.html and a 200, which
    // made a missing page look like the home page. It also silently broke
    // testing: the smoke test checked `res.ok` to decide whether a page had
    // been built, so pages that did not exist yet reported as passing.
    const notFound = path.join(landingDir, 'error.html');
    const wantsHtml = (req.headers.accept || '').includes('text/html');

    if (wantsHtml && fs.existsSync(notFound)) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(notFound).pipe(res);
    } else {
      // A missing asset should fail as an asset, not hand back a web page.
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found: ' + req.url);
    }
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*'
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Landing Page & Web App live at: http://localhost:${PORT}`);
  console.log(`👉 Landing Page: http://localhost:${PORT}/index.html`);
  console.log(`👉 Dashboard:    http://localhost:${PORT}/dashboard.html`);
});
