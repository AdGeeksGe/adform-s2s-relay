'use strict';
const $ = (s, r = document) => r.querySelector(s);

// Values come from outside, so everything is inserted as text, never as HTML.
function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null));
  return n;
}

const RESULTS = {
  sent: ['good', 'გაიგზავნა', 'Adform-მა მიიღო'],
  test: ['warn', 'ტესტი', 'Adform-ში არ გაგზავნილა'],
  no_id: ['bad', 'არ გაიგზავნა: ID არ არის', ''],
  wrong_key: ['bad', 'არასწორი key', 'URL თავიდან დააკოპირე კლიენტის ბარათიდან'],
  bad_event: ['bad', 'უცნობი event', 'ასეთი event ამ კლიენტს არ აქვს'],
  disabled: ['warn', 'კლიენტი გამორთულია', ''],
  adform_error: ['bad', 'Adform-მა უარყო', ''],
  timeout: ['bad', 'Adform-მა არ უპასუხა', '10 წამში პასუხი არ მოვიდა'],
  network_error: ['bad', 'Adform-თან კავშირი ვერ მოხერხდა', ''],
  not_configured: ['bad', 'პარამეტრები აკლია', 'შეავსე setup ID და domain'],
};
const CID = {
  empty: ['bad', 'ცარიელია', 'Tracker-ს ID არ აქვს შენახული. შეამოწმე, External ID იჭერს თუ არა adfcookieid-ს და მიდის თუ არა კლიკი tracker-ის ლინკით'],
  token: ['bad', 'token არ შეიცვალა', 'Tracker-მა მნიშვნელობა ვერ ჩასვა, token-ის სახელი გადასამოწმებელია'],
  macro: ['bad', '__ADFUID__ არ შეიცვალა', 'Adform-მა ნამდვილი ID არ ჩასვა. ტესტი ნამდვილი ბანერიდან გააკეთე, არა preview-დან'],
  not_numeric: ['warn', 'რიცხვი არ არის', 'Adform მხოლოდ რიცხვით ID-ს იღებს'],
  ok: ['good', 'მოვიდა', ''],
};
const FIELD = { ok: ['good', 'მოვიდა'], empty: ['', 'არ მოვიდა'], token: ['bad', 'token არ შეიცვალა'], macro: ['bad', 'token არ შეიცვალა'] };
const MODES = { live: ['good', 'ჩართული'], test: ['warn', 'ტესტი'], off: ['', 'გამორთული'] };
const tag = ([cls, text]) => el('span', { className: `tag ${cls}`, textContent: text });
const sub = (t) => (t ? el('span', { className: 'sub', textContent: t }) : null);
const time = (t) => {
  const d = new Date(t);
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
  try { r = await fetch(`/admin/api/${path}`, init); } catch (_) { throw new Error('სერვერთან კავშირი ვერ მოხერხდა'); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') showLogin();
  if (!r.ok) throw new Error(data.error || 'რაღაც შეფერხდა, სცადე თავიდან');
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

const postbackUrl = (c, event) =>
  `${location.origin}/postback?key=${c.key}&event=${encodeURIComponent(event)}&cid={externalid}&ip={ip}&ua={useragent}&campaign={campaign.id}`;

function clientCard(c) {
  const fact = (k, v) => el('div', {}, el('dt', { textContent: k }), el('dd', {}, v));
  const edit = el('button', { textContent: 'შეცვლა', onclick: () => openEdit(c) });
  edit.setAttribute('aria-label', `${c.name}: შეცვლა`);
  const urls = c.events.map((ev) => {
    const text = postbackUrl(c, ev);
    const copy = el('button', { textContent: 'კოპირება' });
    copy.setAttribute('aria-label', `${ev}: URL-ის კოპირება`);
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(text); copy.textContent = 'დაკოპირდა'; } catch (_) { copy.textContent = 'ვერ დაკოპირდა'; }
      setTimeout(() => { copy.textContent = 'კოპირება'; }, 1500);
    };
    return el('div', { className: 'url' }, el('b', { textContent: ev }), el('code', { textContent: text, title: text }), copy);
  });
  return el('article', { className: 'client' },
    el('div', { className: 'client-top' }, el('h3', { textContent: c.name }), tag(MODES[c.mode]), edit),
    el('dl', {},
      fact('Setup ID', c.setupId), fact('Tracking domain', c.domain),
      fact('ბოლო 7 დღე', `${c.total} მოვიდა, ${c.sent} გაიგზავნა`),
      fact('ბოლო postback', c.lastAt ? time(c.lastAt) : 'ჯერ არ ყოფილა'),
      c.lastResult ? fact('ბოლო შედეგი', tag(RESULTS[c.lastResult])) : null),
    ...urls);
}

async function loadClients() {
  const next = (await api('clients')).clients;
  if (JSON.stringify(next) === JSON.stringify(clients)) return;
  clients = next;
  $('#clients').replaceChildren(...clients.map(clientCard));
  const f = $('#f-client');
  const old = f.value;
  f.replaceChildren(new Option('ყველა კლიენტი', ''), ...clients.map((c) => new Option(c.name, c.id)), new Option('უცნობი (არასწორი key)', 'unknown'));
  f.value = old;
}

function logRow(l) {
  const [cls, text, hint] = RESULTS[l.result] || ['', l.result, ''];
  const detail = l.result === 'adform_error' ? `სტატუსი ${l.adformStatus}. ${l.adformBody || ''}` : l.result === 'network_error' ? l.adformBody : hint;
  const cid = CID[l.cidState];
  const td = (...k) => el('td', {}, ...k);
  return el('tr', {},
    td(time(l.at)), td(l.client || 'უცნობი'), td(l.event || '-'),
    td(tag([cls, text]), sub(detail)),
    td(tag(cid), l.cidRaw ? el('span', { className: 'sub' }, el('code', { textContent: l.cidRaw })) : null, sub(cid[2])),
    td(tag(FIELD[l.ipState])), td(tag(FIELD[l.uaState])), td(l.campaign || '-'));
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
  $('#edit-title').textContent = c ? `${c.name}: პარამეტრები` : 'ახალი კლიენტი';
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

// Live refresh; paused while older pages are open so the list doesn't jump.
setInterval(() => {
  if ($('#app').hidden || document.hidden) return;
  run(async () => { await loadClients(); if (!extraPages) await loadLogs(); });
}, 10000);
start();
