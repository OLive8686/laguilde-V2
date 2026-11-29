// =============================================================================
// Test : les créneaux bénévoles sont toujours triés par identifiant côté site
// =============================================================================
// Pourquoi : sans « order by », PostgreSQL renvoie les lignes dans l'ordre physique ; une ligne modifiée
// (ex. migration 013, 4 → 6 places) revient en DERNIER. Le site doit donc trier lui-même.
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('app.supabase.js trie les créneaux bénévoles par identifiant avant de les exposer', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'app.supabase.js'), 'utf8');
  assert.match(js, /creneauxBen = creneauxBen\.slice\(\)\.sort\(function\(a, b\) \{ return \(a\.id \|\| 0\) - \(b\.id \|\| 0\); \}\);/);
  // Le tri doit se faire AVANT l'ajout des places restantes et l'export dans allData
  assert.ok(js.indexOf('creneauxBen.slice().sort') < js.indexOf('creneaux_benevoles: creneauxBen,'));
});
