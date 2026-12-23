'use strict';

// Dashboard: password login, clients and logs API, static files.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SESSION_MS = 7 * 24 * 3600 * 1000;
const FILES = {
  '/admin': ['admin.html', 'text/html; charset=utf-8'],
  '/admin/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/admin/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/admin/logo.svg': ['logo.svg', 'image/svg+xml'],
  '/admin/mark.svg': ['mark.svg', 'image/svg+xml'],
};
const HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
  'Cache-Control': 'no-store',
};

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

function validateClient(b) {
  const name = String(b.name || '').trim();
  const domain = String(b.domain || '').trim().toLowerCase();
  const setupId = String(b.setupId || '').trim();
  const events = [...new Set((Array.isArray(b.events) ? b.events : []).map((e) => String(e).trim()).filter(Boolean))];
  if (!name || name.length > 80) return { error: 'ჩაწერე კლიენტის სახელი (მაქს. 80 სიმბოლო)' };
  if (!/^\d{1,15}$/.test(setupId)) return { error: 'Setup ID მხოლოდ ციფრებისგან უნდა შედგებოდეს' };
  // Only Adform hosts, so the relay can't be pointed at anything else.
  if (!/^([a-z0-9-]+\.)+adform\.net$/.test(domain)) return { error: 'Tracking domain უნდა მთავრდებოდეს .adform.net-ით, მაგ. asia.adform.net' };
  if (!events.length || events.length > 20 || events.some((e) => !/^[\w .-]{1,100}$/.test(e))) {
    return { error: 'ჩაწერე მინიმუმ ერთი event. დაშვებულია ლათინური ასოები, ციფრები, _ - . და ჰარი' };
  }
  if (!['live', 'test', 'off'].includes(b.mode)) return { error: 'აირჩიე რეჟიმი' };
  return { client: { name, domain, setupId, events, mode: b.mode } };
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

function createAdmin({ password, store }) {
  const secret = sha(`session:${password}`);
  const sign = (exp) => crypto.createHmac('sha256', secret).update(String(exp)).digest('base64url');
  const failures = new Map(); // ip -> { n, until }

  function loggedIn(req) {
    const m = /(?:^|;\s*)relay_admin=(\d+)\.([\w-]+)/.exec(req.headers.cookie || '');
    return Boolean(m && Number(m[1]) > Date.now() && same(m[2], sign(m[1])));
  }

  return async function handle(req, res, url) {
    const send = (status, obj, extra = {}) => {
      res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extra });
      res.end(JSON.stringify(obj));
    };
    const p = url.pathname.replace(/\/$/, '');

    if (req.method === 'GET' && FILES[p]) {
      const [file, type] = FILES[p];
      res.writeHead(200, { ...HEADERS, 'Content-Type': type });
      return res.end(fs.readFileSync(path.join(__dirname, 'public', file)));
    }
    if (!p.startsWith('/admin/api/')) return send(404, { error: 'not found' });
    if (!password) return send(503, { error: 'ADMIN_PASSWORD არ არის დაყენებული' });

    // JSON-only writes plus the SameSite=Strict cookie block cross-site requests.
    const write = req.method !== 'GET';
    if (write && !/^application\/json/.test(req.headers['content-type'] || '')) return send(415, { error: 'json only' });
    const cookie = (v, age) =>
      `relay_admin=${v}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${age}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

    if (p === '/admin/api/login' && req.method === 'POST') {
      const ip = req.headers['x-real-ip'] || req.socket.remoteAddress;
      const now = Date.now();
      for (const [k, v] of failures) if (v.until < now) failures.delete(k);
      const f = failures.get(ip) || { n: 0, until: now + 15 * 60000 };
      if (f.n >= 10) return send(429, { error: 'ბევრი მცდელობა იყო. სცადე 15 წუთში' });
      let body;
      try { body = await readJson(req); } catch (_) { return send(400, { error: 'bad json' }); }
      if (!same(body.password || '', password)) {
        f.n += 1;
        failures.set(ip, f);
        return send(401, { error: 'პაროლი არასწორია' });
      }
      failures.delete(ip);
      const exp = now + SESSION_MS;
      return send(200, { ok: true }, { 'Set-Cookie': cookie(`${exp}.${sign(exp)}`, SESSION_MS / 1000) });
    }
    if (!loggedIn(req)) return send(401, { error: 'login' });
    if (p === '/admin/api/logout' && req.method === 'POST') return send(200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    if (!store.isReady()) return send(503, { error: 'ბაზა დროებით მიუწვდომელია' });

    if (p === '/admin/api/clients' && req.method === 'GET') return send(200, { clients: await store.listClients() });

    const idMatch = /^\/admin\/api\/clients\/(\d{1,9})$/.exec(p);
    if ((p === '/admin/api/clients' && req.method === 'POST') || (idMatch && req.method === 'PUT')) {
      let body;
      try { body = await readJson(req); } catch (_) { return send(400, { error: 'bad json' }); }
      const { client, error } = validateClient(body);
      if (error) return send(400, { error });
      try {
        if (!idMatch) await store.createClient(client);
        else if (!(await store.updateClient(Number(idMatch[1]), client))) return send(404, { error: 'კლიენტი ვერ მოიძებნა' });
      } catch (e) {
        if (e.code === '23505') return send(409, { error: 'ასეთი სახელით კლიენტი უკვე არსებობს' });
        throw e;
      }
      return send(200, { ok: true });
    }
    if (p === '/admin/api/logs' && req.method === 'GET') {
      const g = (k) => url.searchParams.get(k) || '';
      const num = (v) => (/^\d{1,15}$/.test(v) ? v : '');
      const client = g('client') === 'unknown' ? 'unknown' : num(g('client'));
      return send(200, await store.listLogs({ client, status: g('status'), before: num(g('before')) }));
    }
    return send(404, { error: 'not found' });
  };
}

module.exports = { createAdmin, validateClient };
