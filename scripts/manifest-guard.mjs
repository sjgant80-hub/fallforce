#!/usr/bin/env node
// manifest-guard: a published project manifest keeps to its plain public fields.
//
// It is an allowlist, so this file never has to name what must stay out. Every key in a published
// manifest must be on the list below, and every value must be words: a string, true or false, null,
// or a list of strings. A whole number is allowed only where the list says so. An unlisted key, a
// decimal, a nested object (unless listed), or a number written as a string fails the check.
// A new field is added to the list on purpose, in review.
//
//   node scripts/manifest-guard.mjs        check the published manifest(s) in this repo
//   node --test scripts/manifest-guard.test.mjs   prove the check still fails on bad input
//
// CI: .github/workflows/manifest-guard.yml runs both on every push.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The published manifest(s) and the fields each may carry.
//   file    the file name
//   where   'root' = only the repo root, 'anywhere' = every copy in the tree
//   plain   every key the manifest may have (a manifest need not carry them all)
//   whole   keys whose value may also be a whole number
//   nested  keys whose value is an object, with the sub-keys that object may have
export const RULES = [
  {
    "file": "kcc-project.json",
    "where": "anywhere",
    "plain": [
      "_udt",
      "name",
      "slug",
      "domain",
      "token",
      "api",
      "mining",
      "bsv_anchor",
      "mesh_channels",
      "hf_dataset",
      "operator",
      "ecosystem",
      "konomi_pubkey_b64"
    ],
    "whole": [],
    "nested": {}
  }
];

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['.git', 'node_modules']);
const NUMBERISH = /^\s*[-+]?(\d[\d_,]*\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/;

const isWord = (v) => (typeof v === 'string' ? !NUMBERISH.test(v) : typeof v === 'boolean' || v === null);
const isWords = (v) => isWord(v) || (Array.isArray(v) && v.every(isWord));

// The problems with one manifest's text under one rule; an empty list means it is plain.
export function check(text, rule) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    return ['is not valid JSON: ' + e.message];
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return ['must be one JSON object'];
  const problems = [];
  for (const [key, value] of Object.entries(doc)) {
    if (!rule.plain.includes(key)) {
      problems.push('"' + key + '" is not on the plain list');
    } else if (rule.whole.includes(key) && Number.isInteger(value)) {
      continue;
    } else if (key in rule.nested) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        problems.push('"' + key + '" must be an object');
        continue;
      }
      for (const [sub, subValue] of Object.entries(value)) {
        if (!rule.nested[key].includes(sub)) problems.push('"' + key + '.' + sub + '" is not on the plain list');
        else if (!isWords(subValue)) problems.push('"' + key + '.' + sub + '" must be words');
      }
    } else if (!isWords(value)) {
      problems.push('"' + key + '" must be words: a string, true/false, null, or a list of strings');
    }
  }
  return problems;
}

function find(dir, rule) {
  const found = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (rule.where === 'anywhere') found.push(...find(p, rule));
    } else if (e.name === rule.file) {
      found.push(p);
    }
  }
  return found;
}

// Every published manifest under root, with its problems.
export function checkRepo(root, rules = RULES) {
  const results = [];
  for (const rule of rules) {
    for (const file of find(root, rule)) {
      results.push({
        file: path.relative(root, file).split(path.sep).join('/'),
        problems: check(fs.readFileSync(file, 'utf8'), rule),
      });
    }
  }
  return results;
}

export function main(root = ROOT) {
  const results = checkRepo(root);
  let failed = 0;
  for (const r of results) {
    if (r.problems.length) {
      failed++;
      console.error('FAIL ' + r.file);
      for (const p of r.problems) console.error('  - ' + p);
    } else {
      console.log('ok   ' + r.file);
    }
  }
  console.log('manifest-guard: ' + results.length + ' published manifest(s) checked, ' + failed + ' failed');
  return failed ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main();
}
