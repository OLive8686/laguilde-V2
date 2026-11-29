// =============================================================================
// Test : la migration 021 ne retire QUE les écritures à « anon », et son retour arrière rend exactement l'état relevé
// =============================================================================
// Lancer :   node --test "tests/*.test.js"

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const racine = path.join(__dirname, '..');
const code = (f) => fs.readFileSync(path.join(racine, f), 'utf8').replace(/\r\n/g, '\n')
  .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const tables = (s) => [...s.matchAll(/public\.(\w+)/g)].map((m) => m[1]).sort();

const m021 = code('migrations/021_revoke_anon_ecritures.sql');
const rb = code('migrations/rollback/021_revoke_anon_ecritures_rollback.sql');

test('021 : un seul REVOKE INSERT, UPDATE, DELETE depuis anon, sur 12 tables, rien d\'autre', () => {
  assert.match(m021, /REVOKE INSERT, UPDATE, DELETE ON TABLE[\s\S]*FROM anon;/);
  assert.equal((m021.match(/;/g) || []).length, 1);
  assert.doesNotMatch(m021, /SELECT|authenticated|DROP|ALTER|POLICY/i);
  assert.equal(tables(m021).length, 12);
});

test('021 : le retour arrière rend les mêmes tables (profiles sans UPDATE, comme avant)', () => {
  assert.deepEqual([...new Set(tables(rb))], [...new Set(tables(m021))]);
  assert.match(rb, /GRANT INSERT, DELETE ON TABLE public\.profiles TO anon;/);
  const premier = rb.split('GRANT INSERT, DELETE')[0];
  assert.doesNotMatch(premier, /public\.profiles/);
});
