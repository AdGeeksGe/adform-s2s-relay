'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { relayPostback, isPreviewBot } = require('../relay');
const { validateClient } = require('../admin');

const client = { id: 1, name: 'A', key: 'k', domain: 'asia.adform.net', setupId: '123', events: ['Reg_S2S'], mode: 'live' };
const store = (c = client) => ({ findByKey: (k) => (k === c.key ? c : undefined) });
const CID = '1234567890123456789';
const run = (qs, c, status = 200) => {
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push([url, JSON.parse(o.body)]); return new Response('{"statusCode":1}', { status }); };
  return relayPostback(new URLSearchParams(qs), store(c), { fetchImpl }).then((r) => ({ ...r, calls }));
};

test('sends the documented payload to the client endpoint', async () => {
  const r = await run(`key=k&event=Reg_S2S&cid=${CID}&ip=1.2.3.4&ua=Moz&payout=5&txid=t1`);
  assert.equal(r.status, 200);
  assert.equal(r.log.result, 'sent');
  assert.deepEqual(r.calls, [['https://asia.adform.net/v2/sitetracking/123/trackingpoints/', [{
    name: 'Reg_S2S', identity: { cookieId: CID }, userContext: { userAgent: 'Moz', userIp: '1.2.3.4' }, variables: { sales: 5, orderid: 't1' },
  }]]]);
});

test('rejects without calling Adform and says why', async () => {
  for (const [qs, status, result, cidState, c] of [
    ['key=bad&event=Reg_S2S&cid=1', 403, 'wrong_key', 'ok'],
    ['key=k&event=Nope&cid=1', 400, 'bad_event', 'ok'],
    ['key=k&event=Reg_S2S&cid=', 400, 'no_id', 'empty'],
    ['key=k&event=Reg_S2S&cid={externalid}', 400, 'no_id', 'token'],
    ['key=k&event=Reg_S2S&cid=__ADFUID__', 400, 'no_id', 'macro'],
    ['key=k&event=Reg_S2S&cid=1', 403, 'disabled', 'ok', { ...client, mode: 'off' }],
    ['key=k&event=Reg_S2S&cid=1', 200, 'test', 'ok', { ...client, mode: 'test' }],
  ]) {
    const r = await run(qs, c);
    assert.deepEqual([r.status, r.log.result, r.log.cidState, r.calls.length], [status, result, cidState, 0], qs);
  }
});

test('reports Adform errors and never logs the key', async () => {
  const r = await run('key=k&event=Reg_S2S&cid=abc', undefined, 415);
  assert.deepEqual([r.status, r.log.result, r.log.adformStatus, r.log.cidState], [502, 'adform_error', 415, 'not_numeric']);
  assert.ok(!('key' in r.log));
});

test('client validation only accepts Adform hosts', () => {
  const ok = { name: 'A', domain: 'asia.adform.net', setupId: '1', events: ['X'], mode: 'live' };
  assert.ok(validateClient(ok).client);
  for (const bad of [{ domain: 'evil.com' }, { domain: 'evil.com/.adform.net' }, { domain: 'eviladform.net' }, { setupId: 'x' }, { events: [] }, { mode: 'x' }]) {
    assert.ok(validateClient({ ...ok, ...bad }).error, JSON.stringify(bad));
  }
});

test('recognises chat link previews but not trackers or browsers', () => {
  for (const ua of ['Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)', 'WhatsApp/2.23.20.0', 'TelegramBot (like TwitterBot)', 'facebookexternalhit/1.1']) assert.ok(isPreviewBot(ua), ua);
  for (const ua of [undefined, '', 'Voluum', 'Java/17', 'Apache-HttpClient/4.5', 'okhttp/4.9', 'Go-http-client/1.1', 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36']) assert.ok(!isPreviewBot(ua), String(ua));
});
