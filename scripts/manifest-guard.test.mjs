// Proves manifest-guard still fails on bad input. Every case is derived from the guard's own list,
// so it holds for whatever manifest(s) this repo publishes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RULES, check, checkRepo } from './manifest-guard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GUARD = path.join(HERE, 'manifest-guard.mjs');

// A rule that uses every kind of field, so every branch of the check is exercised whatever this repo's own rule is.
const SYNTH = { file: 'synth.json', where: 'root', plain: ['w1', 'w2', 'n1', 'o1'], whole: ['n1'], nested: { o1: ['s1', 's2'] } };
const ALL = [...RULES, SYNTH];

// A manifest that uses every listed field in the plainest way.
function plain(rule) {
  const o = {};
  for (const k of rule.plain) o[k] = k in rule.nested ? Object.fromEntries(rule.nested[k].map((s) => [s, 'word'])) : rule.whole.includes(k) ? 0 : 'word';
  return o;
}
const passes = (rule, o) => check(JSON.stringify(o), rule).length === 0;
const wordKeys = (rule) => rule.plain.filter((k) => !(k in rule.nested) && !rule.whole.includes(k));

test('the rules list at least one published manifest, each with a plain list', () => {
  assert.ok(RULES.length >= 1);
  for (const rule of RULES) {
    assert.ok(typeof rule.file === 'string' && rule.file.endsWith('.json'));
    assert.ok(rule.where === 'root' || rule.where === 'anywhere');
    assert.ok(Array.isArray(rule.plain) && rule.plain.length >= 1);
    assert.ok(Array.isArray(rule.whole) && Array.isArray(rule.plain));
    for (const k of rule.whole) assert.ok(rule.plain.includes(k), k + ' (whole) must be on the plain list');
    for (const k of Object.keys(rule.nested)) assert.ok(rule.plain.includes(k), k + ' (nested) must be on the plain list');
  }
});

test('a manifest of plain fields passes, and so does an empty one', () => {
  for (const rule of ALL) {
    assert.deepEqual(check(JSON.stringify(plain(rule)), rule), []);
    assert.deepEqual(check('{}', rule), []);
  }
});

test('words pass in every word field', () => {
  for (const rule of ALL) {
    for (const k of wordKeys(rule)) {
      for (const v of ['two words', 'https://example.org/x', true, false, null, [], ['a', 'b'], 'bQWcb/SgeWVIEa0H+YYGhzohMfo9zcDysqZEvzYtXTw=']) {
        assert.ok(passes(rule, { ...plain(rule), [k]: v }), rule.file + '.' + k + ' should take ' + JSON.stringify(v));
      }
    }
  }
});

test('a field that is not on the list fails, whatever it holds', () => {
  for (const rule of ALL) {
    for (const v of ['word', true, null, ['a'], 'x y z']) {
      assert.equal(passes(rule, { ...plain(rule), zz_unlisted: v }), false, JSON.stringify(v));
    }
    const out = check(JSON.stringify({ zz_unlisted: 'word' }), rule);
    assert.equal(out.length, 1);
    assert.match(out[0], /zz_unlisted/);
    assert.match(out[0], /not on the plain list/);
  }
});

test('a number fails in every word field, however it is written', () => {
  for (const rule of ALL) {
    for (const k of wordKeys(rule)) {
      const bad = [7, 0, 0.5, -3, [1, 2, 3], ['a', 1], { a: 'b' }, [['a']], '7', '0.5', ' 12 ', '-3', '1e5', '.5', '1,000'];
      for (const v of bad) assert.equal(passes(rule, { ...plain(rule), [k]: v }), false, rule.file + '.' + k + ' must refuse ' + JSON.stringify(v));
      const out = check(JSON.stringify({ [k]: 7 }), rule);
      assert.equal(out.length, 1);
      assert.match(out[0], /must be words/);
    }
  }
});

test('a whole-number field takes whole numbers and nothing else numeric', () => {
  for (const rule of ALL) {
    for (const k of rule.whole) {
      for (const v of [0, 1, 7, -2]) assert.ok(passes(rule, { ...plain(rule), [k]: v }), k + ' should take ' + v);
      for (const v of [0.5, 1.25, '7', [1], { a: 1 }]) assert.equal(passes(rule, { ...plain(rule), [k]: v }), false, k + ' must refuse ' + JSON.stringify(v));
    }
  }
});

test('a nested field takes only its listed sub-fields, as words', () => {
  for (const rule of ALL) {
    for (const k of Object.keys(rule.nested)) {
      assert.ok(passes(rule, { ...plain(rule), [k]: {} }));
      assert.equal(passes(rule, { ...plain(rule), [k]: { ...plain(rule)[k], zz_unlisted: 'word' } }), false);
      for (const sub of rule.nested[k]) {
        assert.ok(passes(rule, { ...plain(rule), [k]: { [sub]: null } }));
        for (const v of [7, 0.5, '7', [1], { a: 'b' }]) assert.equal(passes(rule, { ...plain(rule), [k]: { [sub]: v } }), false, k + '.' + sub + ' must refuse ' + JSON.stringify(v));
      }
      for (const v of ['word', 7, null, ['a'], true]) assert.equal(passes(rule, { ...plain(rule), [k]: v }), false, k + ' must be an object');
      const out = check(JSON.stringify({ [k]: 'word' }), rule);
      assert.match(out[0], /must be an object/);
    }
  }
});

test('text that is not one JSON object fails', () => {
  for (const rule of ALL) {
    for (const text of ['{', '', 'nope', '[]', '[{}]', 'null', '7', '"word"', 'true']) {
      const out = check(text, rule);
      assert.ok(out.length >= 1, JSON.stringify(text));
    }
    assert.match(check('{', rule)[0], /not valid JSON/);
    assert.match(check('[]', rule)[0], /one JSON object/);
  }
});

function tree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-guard-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
const GOOD = (rule) => JSON.stringify(plain(rule), null, 2);
const BAD = (rule) => JSON.stringify({ ...plain(rule), zz_unlisted: 7 }, null, 2);

test('the published manifest in this repo is plain', () => {
  const results = checkRepo(path.resolve(HERE, '..'));
  for (const r of results) assert.deepEqual(r.problems, [], r.file);
});

test('a bad manifest at the root is found; a good one is not flagged', () => {
  for (const rule of RULES) {
    const bad = tree({ [rule.file]: BAD(rule) });
    const good = tree({ [rule.file]: GOOD(rule) });
    const rb = checkRepo(bad);
    const rg = checkRepo(good);
    assert.equal(rb.length, 1);
    assert.equal(rb[0].file, rule.file);
    assert.ok(rb[0].problems.length >= 1);
    assert.equal(rg.length, 1);
    assert.deepEqual(rg[0].problems, []);
  }
});

test('a copy deeper in the tree is checked only where the rule says so', () => {
  for (const rule of RULES) {
    const dir = tree({ ['docs/site/' + rule.file]: BAD(rule) });
    const found = checkRepo(dir);
    if (rule.where === 'anywhere') {
      assert.equal(found.length, 1);
      assert.equal(found[0].file, 'docs/site/' + rule.file);
      assert.ok(found[0].problems.length >= 1);
    } else {
      assert.equal(found.length, 0);
    }
  }
});

test('.git and node_modules are not searched', () => {
  for (const rule of RULES) {
    const dir = tree({ ['.git/' + rule.file]: BAD(rule), ['node_modules/pkg/' + rule.file]: BAD(rule), ['.git/hooks/' + rule.file]: BAD(rule) });
    assert.equal(checkRepo(dir).length, 0);
  }
});

test('files with other names are left alone', () => {
  for (const rule of RULES) {
    const dir = tree({ ['other-' + rule.file]: BAD(rule), [rule.file + '.txt']: BAD(rule), 'README.md': 'words' });
    assert.equal(checkRepo(dir).length, 0);
  }
});

test('the command exits 0 on plain manifests and 1 on a bad one, and says which', () => {
  const rule = RULES[0];
  for (const [text, code] of [[GOOD(rule), 0], [BAD(rule), 1]]) {
    const dir = tree({ [rule.file]: text });
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.copyFileSync(GUARD, path.join(dir, 'scripts', 'manifest-guard.mjs'));
    const r = spawnSync(process.execPath, [path.join(dir, 'scripts', 'manifest-guard.mjs')], { encoding: 'utf8' });
    assert.equal(r.status, code);
    if (code === 0) {
      assert.match(r.stdout, /ok {3}/);
      assert.match(r.stdout, /1 published manifest\(s\) checked, 0 failed/);
    } else {
      assert.match(r.stderr, /FAIL /);
      assert.match(r.stderr, /zz_unlisted/);
      assert.match(r.stdout, /1 published manifest\(s\) checked, 1 failed/);
    }
  }
});

test('importing the guard runs nothing and prints nothing', () => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', 'await import(' + JSON.stringify(pathToFileURL(GUARD).href) + ')'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
});
