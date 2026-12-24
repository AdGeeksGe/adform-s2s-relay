'use strict';
const $ = (s, r = document) => r.querySelector(s);
const base = location.pathname.replace(/\/$/, '');

// Values come from outside, so everything is inserted as text, never as HTML.
function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null));
  return n;
}

let lang = (navigator.language || '').startsWith('ka') ? 'ka' : 'en';
try { const saved = localStorage.getItem('lang'); if (saved in I18N) lang = saved; } catch (_) { /* storage blocked */ }
const t = (path) => path.split('.').reduce((o, k) => (o ? o[k] : undefined), I18N[lang]);
const time = (at) => new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' });

const ICONS = { ok: 'M5 12l5 5 9-10', bad: 'M6 6l12 12M18 6L6 18', warn: 'M12 5v9M12 19v.01', wait: 'M12 7v5l3 3', skip: 'M7 12h10' };
function dot(state) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[state]);
  svg.append(p);
  const d = el('span', { className: `dot ${state}` }, svg);
  d.setAttribute('role', 'img');
  d.setAttribute('aria-label', t(`tester.states.${state}`));
  return d;
}
const banner = (state, title, text) => el('div', { className: `banner ${state}` }, el('strong', { textContent: title }), text ? el('span', { textContent: text }) : null);

async function api(action, body) {
  let r;
  try {
    r = await fetch(`${base}/${action}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  } catch (_) { throw new Error('offline'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'generic');
  return data;
}

let info = null;
let problem = null; // error code shown in the notice
let checked = null;
let logs = null;
let baseline = null; // newest postback when the page opened; anything later is this test

function renderNotice() {
  let text = '';
  if (problem === 'bad_test_link') text = t('tester.badLink');
  else if (problem) text = t(`errors.${problem}`) || t('errors.generic');
  else if (info && info.mode === 'off') text = t('tester.off');
  else if (info && info.mode === 'test') text = t('tester.testMode');
  $('#notice').textContent = text;
  $('#notice').hidden = !text;
}

function renderUrls() {
  $('#urls').replaceChildren(...info.urls.map(({ event, path }) => {
    const text = location.origin + path;
    const copy = el('button', { type: 'button', textContent: t('copy') });
    copy.setAttribute('aria-label', `${event}: ${t('copyUrl')}`);
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(text); copy.textContent = t('copied'); } catch (_) { copy.textContent = t('copyFailed'); }
      setTimeout(() => { copy.textContent = t('copy'); }, 1500);
    };
    return el('div', { className: 'url' }, el('b', { textContent: event }), el('code', { textContent: text, title: text }), copy);
  }));
}

function renderCheck() {
  if (!checked) return $('#check-result').replaceChildren();
  const list = el('ul', { className: 'checks' }, ...checked.checks.map((c) =>
    el('li', {}, dot(c.status), el('b', { textContent: t(`tester.checks.${c.id}`) }),
      el('span', { textContent: t(`tester.codes.${c.code}`) + (c.code === 'event_wrong' ? `: ${info.events.join(', ')}` : '') }),
      c.value && c.status !== 'ok' ? el('code', { textContent: c.value }) : null)));
  const example = checked.payload
    ? el('details', {}, el('summary', { textContent: t('tester.payload') }), el('pre', { textContent: JSON.stringify(checked.payload, null, 2) }))
    : null;
  return $('#check-result').replaceChildren(
    checked.ok ? banner('ok', t('tester.passed'), t('tester.passedText')) : banner('bad', t('tester.failed')),
    list, ...(example ? [example] : []));
}

const STEPS = ['received', 'event', 'cid', 'context', 'adform'];
function stepsFor(l) {
  const [resultLabel, resultHint] = t('results')[l.result] || [l.result, ''];
  const [cidLabel, cidHint] = t('cid')[l.cidState];
  const s = { received: ['ok', time(l.at)] };
  if (l.result === 'disabled') return { ...s, event: ['skip'], cid: ['skip'], context: ['skip'], adform: ['bad', resultLabel] };
  if (l.result === 'bad_event') return { ...s, event: ['bad', `${l.event || '-'}. ${resultHint}`], cid: ['skip'], context: ['skip'], adform: ['skip'] };
  s.event = ['ok', l.event];
  s.cid = l.cidState === 'ok' ? ['ok', l.cidRaw] : ['bad', cidHint || cidLabel];
  s.context = l.ipState === 'ok' && l.uaState === 'ok' ? ['ok', t('fields.ok')] : ['warn', t('tester.contextPartial')];
  if (l.result === 'no_id') s.adform = ['skip'];
  else if (l.result === 'sent') s.adform = ['ok', `${resultHint} (${l.adformStatus})`];
  else if (l.result === 'test') s.adform = ['warn', resultHint];
  else s.adform = ['bad', l.adformStatus ? `${resultLabel} (${l.adformStatus})` : resultLabel];
  return s;
}

function renderLive() {
  if (!logs) return;
  const latest = logs.find((l) => Number(l.id) > baseline);
  const steps = latest ? stepsFor(latest) : { received: ['wait'], event: ['skip'], cid: ['skip'], context: ['skip'], adform: ['skip'] };
  let head = banner('', t('tester.waiting'), t('tester.waitingText'));
  if (latest && latest.result === 'sent') head = banner('ok', t('tester.success'), t('tester.successText'));
  else if (latest && latest.result === 'test') head = banner('warn', t('tester.received'), t('tester.testMode'));
  else if (latest) head = banner('bad', t('tester.problem'));
  $('#live').replaceChildren(head, el('ol', { className: `steps${latest ? '' : ' waiting'}` }, ...STEPS.map((k) => {
    const [state, text] = steps[k];
    const note = text || (latest && state === 'skip' ? t('tester.states.skip') : '');
    return el('li', { className: state }, dot(state), el('b', { textContent: t(`tester.steps.${k}`) }), el('span', { textContent: note }));
  })));
  $('#history').replaceChildren(...(logs.length ? logs.map((l) =>
    el('li', {}, el('time', { textContent: time(l.at) }), el('span', { textContent: l.event || '-' }),
      el('span', { className: `tag ${{ sent: 'good', test: 'warn' }[l.result] || 'bad'}`, textContent: (t('results')[l.result] || [l.result])[0] })))
    : [el('li', { className: 'muted', textContent: t('tester.noHistory') })]));
}

function render() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-t]').forEach((n) => { n.textContent = t(n.dataset.t); });
  $('.lang').textContent = lang === 'ka' ? 'English' : 'ქართული';
  $('.lang').lang = lang === 'ka' ? 'en' : 'ka';
  renderNotice();
  if (!info) return;
  $('#client').textContent = info.name;
  $('#content').hidden = false;
  renderUrls();
  renderCheck();
  renderLive();
}

async function poll() {
  try {
    const next = (await api('live')).logs;
    if (baseline === null) baseline = next.length ? Number(next[0].id) : 0;
    const changed = !logs || (next[0] || {}).id !== (logs[0] || {}).id;
    logs = next;
    problem = null;
    if (changed) renderLive();
  } catch (e) { problem = e.message; }
  renderNotice();
}

$('.lang').onclick = () => {
  lang = lang === 'ka' ? 'en' : 'ka';
  try { localStorage.setItem('lang', lang); } catch (_) { /* storage blocked */ }
  render();
};
$('#check').onsubmit = async (ev) => {
  ev.preventDefault();
  try { checked = await api('check', { url: ev.target.elements.url.value }); problem = null; } catch (e) { problem = e.message; }
  renderCheck();
  renderNotice();
};

(async () => {
  render();
  try { info = await api('info'); } catch (e) { problem = e.message; }
  render();
  if (!info) return;
  await poll();
  setInterval(() => { if (!document.hidden) poll(); }, 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
})();
