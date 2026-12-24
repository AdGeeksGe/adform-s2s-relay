'use strict';
const $ = (s, r = document) => r.querySelector(s);

// Values come from outside, so everything is inserted as text, never as HTML.
function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null));
  return n;
}

const RESULT_COLORS = { sent: 'good', test: 'warn', disabled: 'warn' };
const CID_COLORS = { ok: 'good', not_numeric: 'warn' };
const MODE_COLORS = { live: 'good', test: 'warn', off: '' };
const FIELD_COLORS = { ok: 'good', empty: '' };

let lang = 'ka';
try { if (localStorage.getItem('lang') === 'en') lang = 'en'; } catch (_) { /* storage blocked */ }
const t = (key) => I18N[lang][key];
const resultText = (r) => t('results')[r] || [r, ''];
const resultTag = (r) => tag([RESULT_COLORS[r] ?? 'bad', resultText(r)[0]]);
const errorText = (code) => t('errors')[code] || t('errors').generic;

function applyLang() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-t]').forEach((n) => { n.textContent = t(n.dataset.t); });
  document.querySelectorAll('[data-t-label]').forEach((n) => n.setAttribute('aria-label', t(n.dataset.tLabel)));
  document.querySelectorAll('.lang').forEach((n) => { n.textContent = lang === 'ka' ? 'English' : 'ქართული'; n.lang = lang === 'ka' ? 'en' : 'ka'; });
}
const tag = ([cls, text]) => el('span', { className: `tag ${cls}`, textContent: text });
const sub = (text) => (text ? el('span', { className: 'sub', textContent: text }) : null);
const time = (at) => {
  const d = new Date(at);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET' };
  if (init.method !== 'GET') {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(opts.body || {});
  }
  let r;
  try { r = await fetch(`/admin/api/${path}`, init); } catch (_) { throw new Error(errorText('offline')); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') showLogin();
  if (!r.ok) throw new Error(errorText(data.error));
  return data;
}

let clients = [];
let extraPages = false;

function showLogin() {
  $('#app').hidden = true;
  if ($('#edit').open) $('#edit').close();
  $('#login').hidden = false;
  $('#login input').focus();
}

function copyButton(text, label, ariaLabel) {
  const b = el('button', { textContent: label });
  b.setAttribute('aria-label', ariaLabel);
  b.onclick = async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = t('copied'); } catch (_) { b.textContent = t('copyFailed'); }
    setTimeout(() => { b.textContent = label; }, 1500);
  };
  return b;
}

function clientCard(c) {
  const fact = (k, v) => el('div', {}, el('dt', { textContent: k }), el('dd', {}, v));
  const edit = el('button', { textContent: t('edit'), onclick: () => openEdit(c) });
  edit.setAttribute('aria-label', `${c.name}: ${t('edit')}`);
  const urls = c.urls.map(({ event, path }) => {
    const text = location.origin + path;
    return el('div', { className: 'url' }, el('b', { textContent: event }), el('code', { textContent: text, title: text }),
      copyButton(text, t('copy'), `${event}: ${t('copyUrl')}`));
  });
  const testUrl = location.origin + c.testPath;
  const tester = el('div', { className: 'url tester' }, el('b', { textContent: t('testPage') }),
    el('a', { href: c.testPath, target: '_blank', rel: 'noopener', textContent: testUrl }),
    copyButton(testUrl, t('copy'), `${c.name}: ${t('copyTestPage')}`));
  return el('article', { className: 'client' },
    el('div', { className: 'client-top' }, el('h3', { textContent: c.name }), tag([MODE_COLORS[c.mode], t('modes')[c.mode]]), edit),
    el('dl', {},
      fact('Setup ID', c.setupId), fact('Tracking domain', c.domain),
      fact(t('last7'), t('counts')(c.total, c.sent)),
      fact(t('lastPostback'), c.lastAt ? time(c.lastAt) : t('never')),
      c.lastResult ? fact(t('lastResult'), resultTag(c.lastResult)) : null),
    ...urls, tester);
}

async function loadClients() {
  const next = (await api('clients')).clients;
  if (JSON.stringify(next) === JSON.stringify(clients)) return;
  clients = next;
  renderClients();
}

function renderClients() {
  $('#clients').replaceChildren(...clients.map(clientCard));
  const f = $('#f-client');
  const old = f.value;
  f.replaceChildren(new Option(t('allClients'), ''), ...clients.map((c) => new Option(c.name, c.id)), new Option(t('unknownClient'), 'unknown'));
  f.value = old;
}

const fieldTag = (state) => tag([FIELD_COLORS[state] ?? 'bad', t('fields')[state]]);

function logRow(l) {
  const detail = l.result === 'adform_error' ? `${t('status')} ${l.adformStatus}. ${l.adformBody || ''}` : l.result === 'network_error' ? l.adformBody : resultText(l.result)[1];
  const [cidText, cidHint] = t('cid')[l.cidState];
  const td = (...k) => el('td', {}, ...k);
  return el('tr', {},
    td(time(l.at)), td(l.client || t('unknown')), td(l.event || '-'),
    td(resultTag(l.result), sub(detail)),
    td(tag([CID_COLORS[l.cidState] ?? 'bad', cidText]), l.cidRaw ? el('span', { className: 'sub' }, el('code', { textContent: l.cidRaw })) : null, sub(cidHint)),
    td(fieldTag(l.ipState)), td(fieldTag(l.uaState)), td(l.campaign || '-'));
}

let logRequest = 0;
async function loadLogs(before) {
  const mine = ++logRequest;
  const q = new URLSearchParams({ client: $('#f-client').value, status: $('#f-status').value, before: before || '' });
  const { logs, more } = await api(`logs?${q}`);
  if (mine !== logRequest) return; // a newer filter won
  const rows = logs.map(logRow);
  if (before) $('#logs').append(...rows); else $('#logs').replaceChildren(...rows);
  extraPages = Boolean(before);
  $('#more').hidden = !more;
  $('#more').dataset.before = logs.length ? logs[logs.length - 1].id : '';
  $('#empty').hidden = $('#logs').children.length > 0;
}

async function run(fn) {
  try { await fn(); $('#offline').hidden = true; } catch (e) {
    $('#offline').textContent = e.message;
    $('#offline').hidden = false;
  }
}

async function start() {
  try { await loadClients(); } catch (e) {
    if (!$('#login').hidden) return;
    $('#offline').textContent = e.message;
    $('#offline').hidden = false;
  }
  $('#login').hidden = true;
  $('#app').hidden = false;
  await run(() => loadLogs());
}

let editing = null;
function openEdit(c) {
  editing = c;
  const f = $('#edit form');
  $('#edit-title').textContent = c ? `${c.name}: ${t('settings')}` : t('newClient');
  $('.error', f).textContent = '';
  const e = f.elements;
  e.name.value = c ? c.name : '';
  e.setupId.value = c ? c.setupId : '';
  e.domain.value = c ? c.domain : 'asia.adform.net';
  e.events.value = (c ? c.events : ['Registration_S2S', 'FTD_S2S']).join('\n');
  e.mode.value = c ? c.mode : 'test';
  $('#edit').showModal();
}

$('#edit form').onsubmit = async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const e = f.elements;
  const btn = $('.primary', f);
  btn.disabled = true;
  try {
    await api(editing ? `clients/${editing.id}` : 'clients', {
      method: editing ? 'PUT' : 'POST',
      body: { name: e.name.value, setupId: e.setupId.value, domain: e.domain.value, events: e.events.value.split('\n'), mode: e.mode.value },
    });
    $('#edit').close();
    await run(loadClients);
  } catch (err) { $('.error', f).textContent = err.message; }
  btn.disabled = false;
};
$('#cancel').onclick = () => $('#edit').close();
$('#add').onclick = () => openEdit(null);
$('#more').onclick = () => run(() => loadLogs($('#more').dataset.before));
$('#f-client').onchange = $('#f-status').onchange = () => run(() => loadLogs());
$('#logout').onclick = () => run(async () => { await api('logout', { method: 'POST' }); clients = []; showLogin(); });
$('#login').onsubmit = async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  try {
    await api('login', { method: 'POST', body: { password: f.elements.password.value } });
    f.reset();
    $('.error', f).textContent = '';
    $('#login').hidden = true;
    await start();
  } catch (err) { $('.error', f).textContent = err.message; }
};

document.querySelectorAll('.lang').forEach((b) => {
  b.onclick = () => {
    lang = lang === 'ka' ? 'en' : 'ka';
    try { localStorage.setItem('lang', lang); } catch (_) { /* storage blocked */ }
    applyLang();
    $('#login .error').textContent = '';
    if ($('#app').hidden) return;
    renderClients();
    run(() => loadLogs());
  };
});

// Live refresh; paused while older pages are open so the list doesn't jump.
setInterval(() => {
  if ($('#app').hidden || document.hidden) return;
  run(async () => { await loadClients(); if (!extraPages) await loadLogs(); });
}, 10000);
applyLang();
start();
