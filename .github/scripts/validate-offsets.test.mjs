import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { validateOffsets } from './validate-offsets.mjs';

const root = resolve(import.meta.dirname, '../..');

function fixture(t) {
  const dir = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'bcl-offset-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['lookup.json', 'manifest.json', 'offsets']) {
    cpSync(join(root, name), join(dir, name), { recursive: true });
  }
  return dir;
}

function edit(dir, name, change) {
  const path = join(dir, name);
  const source = readFileSync(path, 'utf8');
  const updated = change(source);
  assert.notEqual(updated, source);
  writeFileSync(path, updated);
}

test('preserves historical architecture gaps, aliases and profiles without metadata', t => {
  const dir = fixture(t);
  const result = validateOffsets(dir, root);
  assert(result.manifests >= 82 && result.profiles >= 44 && result.versions >= 50);
});

test('distinguishes adjacent IDs beyond IEEE-754 precision', t => {
  const dir = fixture(t);
  edit(dir, 'manifest.json', s => s.replace('8923786788062189854', '8923786788062189855'));
  assert.throws(() => validateOffsets(dir, root), /Missing or reassigned manifest/);
});

test('allows an additional complete unsigned 64-bit manifest', t => {
  const dir = fixture(t);
  const duplicateWithNewId = s => {
    const record = s.match(/\{[^{}]*"ManifestId": 8923786788062189854[^{}]*\}/)[0];
    return s.replace(record, record + ',' + record.replace('8923786788062189854', '18446744073709551615'));
  };
  edit(dir, 'manifest.json', duplicateWithNewId);
  edit(dir, 'offsets/x86/V2024.8.13/manifests.json', duplicateWithNewId);
  assert.equal(validateOffsets(dir, root).manifests, JSON.parse(readFileSync(join(root, 'manifest.json'))).length + 1);
});

for (const name of ['offsets/x64/V18.0.0', 'offsets/x86/V2020.9.22', 'offsets/x64/V2022.10.18/manifests.json']) {
  test(`rejects omission of ${name}`, t => {
    const dir = fixture(t);
    rmSync(join(dir, name), { recursive: true });
    assert.throws(() => validateOffsets(dir, root));
  });
}

for (const [label, name, change] of [
  ['empty inventory', 'manifest.json', () => '[]'],
  ['duplicate ID', 'manifest.json', s => s.replace('8923786788062189854', '13')],
  ['oversized ID', 'manifest.json', s => s.replace('8923786788062189854', '18446744073709551616')],
  ['broken lookup', 'lookup.json', s => s.replace('V18.0.0/offsets.json', 'V99.0.0/offsets.json')],
  ['lost revision', 'lookup.json', s => s.replace(/"offsetsVersion":\s*\d+/, '"offsetsVersion": 0')],
  ['lost lookup', 'lookup.json', s => s.replace('"50663350"', '"99999999"')],
  ['partial profile', 'offsets/x64/V18.0.0/offsets.json', s => s.replace('"localX"', '"missing"')],
  ['incomplete player structure', 'offsets/x64/V18.0.0/offsets.json', s => s.replace('"objectPtr"', '"unused"')],
  ['malformed JSON', 'offsets/x86/V18.0.0/offsets.json', () => '{'],
]) {
  test(`rejects ${label}`, t => {
    const dir = fixture(t);
    edit(dir, name, change);
    assert.throws(() => validateOffsets(dir, root));
  });
}

test('requires complete resolved paths when a profile supplies Submerged camera data', t => {
  const dir = fixture(t);
  const file = join(dir, 'offsets/x64/V18.0.0/offsets.json');
  const profile = JSON.parse(readFileSync(file, 'utf8'));
  const fields = { tabCount: [1], selectedCam: [2], lowerRecordingActive: [3, 0], upperRecordingActive: [4, 0] };
  const save = data => writeFileSync(file, JSON.stringify({ ...profile, submergedSurveillance: data }));
  save(fields);
  validateOffsets(dir, root);
  for (const invalid of [null, {}, ...[[], [-1], [1.5], [2 ** 32], Array(33).fill(0)].map(tabCount => ({ ...fields, tabCount }))]) {
    save(invalid);
    assert.throws(() => validateOffsets(dir, root), /submergedSurveillance/);
  }
});

test('refuses unrelated files in the artifact', t => {
  const dir = fixture(t);
  writeFileSync(join(dir, 'config.json'), '{}');
  assert.throws(() => validateOffsets(dir, root));
});
