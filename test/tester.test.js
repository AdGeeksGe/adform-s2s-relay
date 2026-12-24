'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkUrl, testerToken } = require('../tester');
const { postbackPaths } = require('../relay');

const HOST = 's2s.example.com';
const client = { key: 'secretkey', events: ['Reg_S2S'] };
const good = `https://${HOST}${postbackPaths(client)[0].path}`;
const codes = (r) => Object.fromEntries(r.checks.map((c) => [c.id, `${c.status}:${c.code}`]));

test('the URL we hand out passes every check', () => {
  const r = checkUrl(`  ${good}\n`, client, HOST);
  assert.ok(r.ok);
  assert.ok(r.checks.every((c) => c.status === 'ok'));
  assert.equal(r.payload[0].identity.cookieId, '2375332706306330000');
});

test('names each mistake', () => {
  const cases = [
    ['hello', 'address', 'bad:not_a_url'],
    [good.replace(HOST, 'other.com'), 'address', 'bad:wrong_address'],
    [good.replace('https', 'http'), 'address', 'bad:not_https'],
    [good.replace('secretkey', 'secretkeY'), 'key', 'bad:key_wrong'],
    [good.replace('Reg_S2S', 'reg_s2s'), 'event', 'bad:event_wrong'],
    [good.replace('{externalid}', '{external_id}'), 'cid', 'bad:cid_wrong_token'],
    [good.replace('{externalid}', '__ADFUID__'), 'cid', 'bad:cid_macro'],
    [good.replace('{externalid}', ''), 'cid', 'bad:cid_missing'],
  ];
  for (const [url, id, want] of cases) {
    const r = checkUrl(url, client, HOST);
    assert.equal(codes(r)[id], want, url);
    assert.ok(!r.ok && !r.payload);
  }
  const placeholder = checkUrl(good.replace('{ip}', '<VOLUUM_IP_TOKEN>'), client, HOST);
  assert.ok(placeholder.ok);
  assert.equal(codes(placeholder).ip, 'warn:context_wrong_token');
});

test('the check never echoes a key, and the link token does not contain it', () => {
  assert.ok(!JSON.stringify(checkUrl(good, client, HOST)).includes('secretkey'));
  assert.match(testerToken(client), /^[\w-]{24}$/);
  assert.ok(!testerToken(client).includes('secretkey'));
});
