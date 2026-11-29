// =============================================================================
// Test : les créneaux bénévoles sont affichés dans l'ordre chronologique
// =============================================================================
// Pourquoi : sans « order by », PostgreSQL renvoie les lignes dans l'ordre physique ; une ligne modifiée
// (ex. migration 013, 4 → 6 places) revient en DERNIER. Le site trie donc lui-même, par jour puis heure de début.
// On exécute les vraies fonctions de app.supabase.js (extraites, sans navigateur).
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = fs.readFileSync(path.join(__dirname, '..', 'app.supabase.js'), 'utf8').replace(/\r\n/g, '\n');

// Extrait positionCreneau + trierCreneaux (de « function positionCreneau » jusqu'au commentaire de developperComptes)
function charger() {
  const debut = js.indexOf('function positionCreneau(libelle)');
  const fin = js.lastIndexOf('/**', js.indexOf('function developperComptes(lignes, fabrique)'));
  assert.ok(debut > -1 && fin > debut);
  const bac = {};
  vm.createContext(bac);
  vm.runInContext(js.slice(debut, fin) + '\nthis.trierCreneaux = trierCreneaux; this.positionCreneau = positionCreneau;', bac);
  return bac;
}

test('un créneau modifié et revenu en dernier est remis à sa place chronologique', () => {
  const { trierCreneaux } = charger();
  // Ordre « physique » réel constaté le 29/11/2026 : le 19h15-21h30 (id 62) est en dernier
  const brut = [
    { id: 59, creneau: 'Samedi 9h-10h15' }, { id: 60, creneau: 'Samedi 10h15-13h45' }, { id: 61, creneau: 'Samedi 13h45-19h15' },
    { id: 63, creneau: 'Samedi 21h30-3h' }, { id: 65, creneau: 'Dimanche 10h-12h30' }, { id: 66, creneau: 'Dimanche 12h30-16h' },
    { id: 67, creneau: 'Dimanche 16h-17h' }, { id: 62, creneau: 'Samedi 19h15-21h30' },
  ];
  const noms = trierCreneaux(brut).map((c) => c.creneau);
  assert.equal(noms.length, 8);
  assert.deepEqual(Array.from(noms), [
    'Samedi 9h-10h15', 'Samedi 10h15-13h45', 'Samedi 13h45-19h15', 'Samedi 19h15-21h30', 'Samedi 21h30-3h',
    'Dimanche 10h-12h30', 'Dimanche 12h30-16h', 'Dimanche 16h-17h']);
});

test('un créneau ajouté plus tard (grand identifiant) se place selon son heure, pas selon son identifiant', () => {
  const { trierCreneaux } = charger();
  const noms = trierCreneaux([{ id: 10, creneau: 'Dimanche 10h-12h' }, { id: 99, creneau: 'Samedi 8h-9h' }, { id: 11, creneau: 'Samedi 14h-15h' }]).map((c) => c.creneau);
  assert.deepEqual(Array.from(noms), ['Samedi 8h-9h', 'Samedi 14h-15h', 'Dimanche 10h-12h']);
});

test('un libellé non reconnu ne casse pas le tri : il passe en fin de liste', () => {
  const { trierCreneaux } = charger();
  const noms = trierCreneaux([{ id: 1, creneau: 'Lundi matin' }, { id: 2, creneau: 'Samedi 9h-10h' }, { id: 3, creneau: null }]).map((c) => c.creneau);
  assert.equal(noms[0], 'Samedi 9h-10h');
  assert.equal(noms.length, 3);
});

test('le site applique le tri avant d\'exposer les créneaux', () => {
  assert.match(js, /creneauxBen = trierCreneaux\(creneauxBen\);/);
  assert.ok(js.indexOf('creneauxBen = trierCreneaux(creneauxBen)') < js.indexOf('creneaux_benevoles: creneauxBen,'));
});
