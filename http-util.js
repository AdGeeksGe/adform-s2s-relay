'use strict';

// Shared by the dashboard and the advertiser test page.

const fs = require('fs');
const path = require('path');

const FILES = {
  '/admin': ['admin.html', 'text/html; charset=utf-8'],
  '/admin/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/admin/i18n.js': ['i18n.js', 'text/javascript; charset=utf-8'],
  '/admin/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/admin/logo.svg': ['logo.svg', 'image/svg+xml'],
  '/admin/mark.svg': ['mark.svg', 'image/svg+xml'],
  '/test': ['tester.html', 'text/html; charset=utf-8'],
  '/test/tester.js': ['tester.js', 'text/javascript; charset=utf-8'],
  '/test/tester.css': ['tester.css', 'text/css; charset=utf-8'],
};
const HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
  'Cache-Control': 'no-store',
};

// Sends one of the known static files; returns false if the path is not one.
function sendFile(res, urlPath) {
  if (!Object.hasOwn(FILES, urlPath)) return false;
  const [file, type] = FILES[urlPath];
  res.writeHead(200, { ...HEADERS, 'Content-Type': type });
  res.end(fs.readFileSync(path.join(__dirname, 'public', file)));
  return true;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.setEncoding('utf8');
    req.on('data', (d) => {
      s += d;
      if (s.length > 20000) { reject(new Error('too large')); req.destroy(); }
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(s);
        if (!v || typeof v !== 'object') throw new Error('not an object');
        resolve(v);
      } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

module.exports = { sendFile, readJson, HEADERS };
