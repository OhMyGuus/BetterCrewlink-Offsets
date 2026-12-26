import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const architectures = ['x86', 'x64'];
const version = /^V\d+(?:\.\d+){1,4}[ms]?$/;
const positive = value => Number.isSafeInteger(value) && value > 0;
const archOf = row => row.x64 ? 'x64' : 'x86';

function read(root, name) {
  const file = join(root, name);
  assert(lstatSync(file).isFile(), `Expected a regular file: ${name}`);
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), (key, value, context) => {
    if (key !== 'ManifestId') return value;
    // Decimal IDs can exceed Number.MAX_SAFE_INTEGER.
    assert(/^[1-9]\d{0,19}$/.test(context.source) && BigInt(context.source) <= 0xffffffffffffffffn,
      `Invalid manifest ID in ${name}`);
    return context.source;
  });
}

function entries(root, name, allowed, directories) {
  const path = join(root, name);
  assert(lstatSync(path).isDirectory(), `Expected a directory: ${name}`);
  const list = readdirSync(path, { withFileTypes: true });
  assert(list.length, `Empty directory: ${name}`);
  for (const entry of list) {
    assert(allowed.test(entry.name) && (directories ? entry.isDirectory() : entry.isFile()),
      `Unexpected output in ${name}: ${entry.name}`);
  }
  return list.map(entry => entry.name);
}

function manifests(root, name) {
  const records = read(root, name);
  assert(Array.isArray(records) && records.length, `Empty manifest: ${name}`);
  const result = new Map();
  for (const row of records) {
    const id = row?.ManifestId;
    assert(id && !result.has(id), `Missing or duplicate ID in ${name}`);
    assert(typeof row.Version === 'string' && version.test(row.Version) &&
      typeof row.Date === 'string' && Number.isFinite(Date.parse(row.Date)) &&
      positive(row.BroadcastVersion) && positive(row.InnerNetClient) &&
      typeof row.Obfucated === 'boolean' && (row.x64 === undefined || typeof row.x64 === 'boolean'),
      `Incomplete manifest ${id} in ${name}`);
    result.set(id, row);
  }
  return result;
}

function checkShape(actual, template, field) {
  if (Array.isArray(template)) {
    assert(Array.isArray(actual) && actual.length, `Missing array: ${field}`);
    if (typeof template[0] === 'number') {
      assert(actual.every(Number.isSafeInteger), `Invalid values in ${field}`);
    } else {
      for (const item of actual) {
        assert(typeof item?.name === 'string' && item.name && typeof item.type === 'string' &&
          item.type && (item.type !== 'SKIP' || positive(item.skip)), `Invalid field in ${field}`);
      }
      for (const { name } of template) {
        if (name !== 'unused') assert(actual.some(item => item.name === name), `Missing ${name} in ${field}`);
      }
    }
  } else if (template && typeof template === 'object') {
    assert(actual && typeof actual === 'object' && !Array.isArray(actual), `Missing object: ${field}`);
    for (const [key, child] of Object.entries(template)) checkShape(actual[key], child, `${field}.${key}`);
  } else {
    assert(typeof actual === typeof template &&
      (typeof template !== 'number' || Number.isSafeInteger(actual)) &&
      (typeof template !== 'string' || actual.trim()), `Missing or invalid field: ${field}`);
  }
}

const submergedFields = ['tabCount', 'selectedCam', 'lowerRecordingActive', 'upperRecordingActive'];
const maxPathDepth = 32;
const maxOffset = 0xffffffff;

function checkSubmergedSurveillance(fields, file) {
  if (fields === undefined) return;
  for (const key of submergedFields) {
    const path = fields?.[key];
    assert(Array.isArray(path) && path.length && path.length <= maxPathDepth &&
      path.every(part => Number.isSafeInteger(part) && part >= 0 && part <= maxOffset),
      `Invalid submergedSurveillance.${key} in ${file}`);
  }
}

function checkLookup(current, baseline, profiles) {
  checkShape(current.patterns, baseline.patterns, 'patterns');
  for (const key of Object.keys(baseline.versions)) {
    assert(Object.hasOwn(current.versions, key), `Dropped lookup: ${key}`);
  }
  for (const [key, record] of Object.entries(current.versions)) {
    const old = baseline.versions[key];
    assert((key === 'default' || /^[1-9]\d*$/.test(key)) &&
      typeof record.version === 'string' && version.test(record.version) &&
      positive(record.offsetsVersion) && typeof record.file === 'string', `Invalid lookup: ${key}`);
    const required = architectures.filter(arch => !old || key === 'default' || profiles.old.has(`${arch}/${old.file}`));
    assert(required.length, `Unresolved baseline: ${key}`);
    for (const arch of required) {
      assert(profiles.next.has(`${arch}/${record.file}`), `Missing ${arch} profile for ${key}`);
    }
    if (old) assert(record.offsetsVersion >= old.offsetsVersion, `Profile revision decreased: ${key}`);
  }
  const fallback = current.versions.default;
  assert(Object.entries(current.versions).some(([key, row]) =>
    key !== 'default' && row.file === fallback.file && row.offsetsVersion === fallback.offsetsVersion &&
    row.version === fallback.version), 'Default profile must match a versioned lookup');
}

function inventory(root) {
  const profiles = new Set();
  const groups = new Map();
  for (const arch of entries(root, 'offsets', /^(x86|x64)$/, true)) {
    for (const folder of entries(root, `offsets/${arch}`, version, true)) {
      const path = `${arch}/${folder}`;
      const files = entries(root, `offsets/${path}`, /^(offsets|manifests)\.json$/, false);
      assert(files.includes('offsets.json'), `Missing offsets in ${path}`);
      profiles.add(`${path}/offsets.json`);
      if (files.includes('manifests.json')) groups.set(path, manifests(root, `offsets/${path}/manifests.json`));
    }
  }
  return { profiles, groups };
}

export function validateOffsets(root, baseline) {
  assert.deepEqual(readdirSync(root).sort(), ['lookup.json', 'manifest.json', 'offsets']);
  const old = inventory(baseline);
  const next = inventory(root);
  const original = read(baseline, 'lookup.json');
  const lookup = read(root, 'lookup.json');
  checkLookup(lookup, original, { old: old.profiles, next: next.profiles });
  const prior = manifests(baseline, 'manifest.json');
  const rows = manifests(root, 'manifest.json');
  for (const [id, row] of prior) {
    assert(rows.has(id) && archOf(rows.get(id)) === archOf(row) &&
      rows.get(id).BroadcastVersion === row.BroadcastVersion, `Missing or reassigned manifest: ${id}`);
  }
  for (const file of old.profiles) assert(next.profiles.has(file), `Dropped profile: ${file}`);
  for (const file of next.profiles) {
    const arch = file.split('/')[0];
    const template = old.profiles.has(file) ? file : `${arch}/${original.versions.default.file}`;
    const profile = read(root, 'offsets/' + file);
    const expected = read(baseline, 'offsets/' + template);
    if (template !== file) delete expected.submergedSurveillance;
    checkShape(profile, expected, file);
    checkSubmergedSurveillance(profile.submergedSurveillance, file);
    if (!old.profiles.has(file)) {
      assert(next.groups.has(file.slice(0, file.lastIndexOf('/'))), `Missing group for ${file}`);
      assert(Object.values(lookup.versions).some(row => arch + '/' + row.file === file), `Unused profile: ${file}`);
    }
  }
  for (const [path, group] of old.groups) {
    for (const id of group.keys()) assert(next.groups.get(path)?.has(id), `Dropped manifest ${id} from ${path}`);
  }
  for (const [path, group] of next.groups) {
    for (const [id, row] of group) {
      assert.deepEqual(row, rows.get(id), `Unknown or inconsistent manifest ${id} in ${path}`);
      assert(path.startsWith(archOf(row) + '/'), `Wrong architecture for manifest ${id}`);
    }
  }
  for (const [id, row] of rows) {
    if (row.Obfucated && prior.get(id)?.Obfucated) continue;
    const record = lookup.versions[row.BroadcastVersion];
    const file = `${archOf(row)}/${record?.file}`;
    assert(next.profiles.has(file), `Unresolved manifest: ${id}`);
    if (!prior.has(id)) {
      assert(next.groups.get(file.slice(0, file.lastIndexOf('/')))?.has(id), `Ungrouped manifest: ${id}`);
    }
  }
  return { manifests: rows.size, profiles: next.profiles.size, versions: Object.keys(lookup.versions).length };
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert(process.argv.length === 4, 'Expected generated directory and reference checkout');
  console.log(validateOffsets(resolve(process.argv[2]), resolve(process.argv[3])));
}
