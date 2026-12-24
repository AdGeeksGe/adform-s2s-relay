'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { I18N } = require('../public/i18n.js');

const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && v.constructor === Object ? keys(v, `${p}${k}.`) : [p + k])).sort();

test('both languages define the same text, and the page uses only defined keys', () => {
  assert.deepEqual(keys(I18N.ka), keys(I18N.en));
  const read = (f) => fs.readFileSync(`${__dirname}/../${f}`, 'utf8');
  for (const [, k] of read('public/admin.html').matchAll(/data-t(?:-label)?="(\w+)"/g)) assert.ok(k in I18N.en, k);
  for (const [, k] of read('public/app.js').matchAll(/\bt\('(\w+)'\)/g)) assert.ok(k in I18N.en, k);
  for (const [, k] of read('admin.js').matchAll(/error: '(bad_(?!json)\w+|\w+_\w+)'/g)) assert.ok(k in I18N.en.errors, k);
  const at = (path) => path.split('.').reduce((o, k) => o && o[k], I18N.en);
  for (const [, k] of read('public/tester.html').matchAll(/data-t="([\w.]+)"/g)) assert.ok(at(k), k);
  for (const [, k] of read('public/tester.js').matchAll(/\bt\('([\w.]+)'\)/g)) assert.ok(at(k), k);
  for (const [, k] of read('tester.js').matchAll(/\['(?:ok|warn|bad)', '(\w+)'\]/g)) assert.ok(at(`tester.codes.${k}`), k);
});
