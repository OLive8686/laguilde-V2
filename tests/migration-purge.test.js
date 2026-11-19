// =============================================================================
// Tests STATIQUES de la migration de purge 011 (lecture des fichiers SQL, aucune base)
// =============================================================================
// Lancer :   node --test "tests/*.test.js"
//
// La migration ne peut pas être exécutée ici (pas d'accès à Supabase, pas de moteur PostgreSQL). Ces tests
// ne valident donc PAS le SQL ; ils protègent contre les erreurs de rédaction les plus graves :
//   - une table à GARDER (créneaux, config, profils…) ajoutée par erreur à la liste purgée ;
//   - une liste de tables différente entre la purge, le retour arrière et la documentation ;
//   - un garde-fou retiré, ou un DELETE (qui déclencherait des triggers) à la place de TRUNCATE.
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const purge = lire('migrations/011_purge_nominatif_2026.sql');
const retour = lire('migrations/rollback/011_purge_nominatif_2026_rollback.sql');
const nettoyage = lire('migrations/011_purge_nominatif_2026_nettoyage.sql');
const doc = lire('docs/PURGE_2026.md');

const sansCommentaires = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

/** Extrait la liste « ARRAY['a', 'b', …] » d'une variable PL/pgSQL (première occurrence). */
function liste(sql, variable) {
  const m = sansCommentaires(sql).match(new RegExp(variable + "\\s+TEXT\\[\\]\\s*:=\\s*ARRAY\\[([^\\]]+)\\]"));
  assert.ok(m, 'liste « ' + variable + ' » introuvable');
  return [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
}

const A_PURGER = ['inscriptions', 'accompagnants', 'benevoles', 'programme', 'presences', 'repas', 'audit_log', 'recap_email_log'];
const A_GARDER = ['creneaux_benevoles', 'restauration', 'animations', 'config', 'profiles'];

test('la liste purgée est exactement celle décidée par l\'association', () => {
  assert.deepEqual(liste(purge, 'purgees').sort(), [...A_PURGER].sort());
});

test('aucune table à garder (créneaux, config, profils) n\'est dans la liste purgée', () => {
  const purgees = liste(purge, 'purgees');
  for (const t of A_GARDER) assert.ok(!purgees.includes(t), t + ' ne doit JAMAIS être purgée');
});

test('les tables gardées sont bien celles annoncées, et contrôlées « inchangées »', () => {
  assert.deepEqual(liste(purge, 'gardees').sort(), [...A_GARDER].sort());
  assert.match(sansCommentaires(purge), /role = 'gardée' AND apres <> avant/);
});

test('le retour arrière restaure exactement les mêmes tables que la purge sauvegarde', () => {
  assert.deepEqual(liste(retour, 'tables'), liste(purge, 'purgees'));
});

test('la purge vide avec TRUNCATE et n\'utilise aucun DELETE ni UPDATE de données', () => {
  const sql = sansCommentaires(purge);
  assert.match(sql, /TRUNCATE TABLE/);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i, 'DELETE déclencherait les triggers d\'e-mail et d\'audit');
  assert.doesNotMatch(sql, /\bUPDATE\s+public\./i);
});

test('profiles n\'est supprimé nulle part en dehors de l\'option commentée', () => {
  for (const [nom, sql] of [['purge', purge], ['retour', retour], ['nettoyage', nettoyage]]) {
    assert.doesNotMatch(sansCommentaires(sql), /\bprofiles\b.*\b(DELETE|TRUNCATE)\b|\b(DELETE\s+FROM|TRUNCATE\s+TABLE)\s+(public\.)?profiles\b/i, nom + ' ne doit pas toucher profiles');
  }
});

test('les garde-fous de confirmation sont présents (purge et nettoyage)', () => {
  assert.match(sansCommentaires(purge), /RAISE EXCEPTION 'Purge non confirmée/);
  assert.match(sansCommentaires(nettoyage), /RAISE EXCEPTION 'Nettoyage non confirmé/);
});

test('tout est dans une transaction, et la sauvegarde refuse d\'écraser une copie existante', () => {
  for (const [nom, sql] of [['purge', purge], ['retour', retour], ['nettoyage', nettoyage]]) {
    const s = sansCommentaires(sql);
    assert.match(s, /^\s*BEGIN;/m, nom + ' : BEGIN manquant');
    assert.match(s, /^\s*COMMIT;/m, nom + ' : COMMIT manquant');
  }
  assert.match(sansCommentaires(purge), /RAISE EXCEPTION 'Une sauvegarde purge_tmp/);
});

test('le schéma de sauvegarde est fermé aux rôles de l\'API', () => {
  assert.match(sansCommentaires(purge), /REVOKE ALL ON SCHEMA purge_tmp FROM PUBLIC, anon, authenticated/);
});

test('le retour arrière refuse de restaurer dans une table non vide et coupe les triggers de ligne', () => {
  const s = sansCommentaires(retour);
  assert.match(s, /restauration refusée pour ne pas créer de doublons/);
  assert.match(s, /DISABLE TRIGGER USER/);
  assert.match(s, /ENABLE TRIGGER USER/);
});

test('la documentation cite chacune des tables purgées', () => {
  for (const t of A_PURGER.filter((x) => x !== 'recap_email_log')) assert.ok(doc.includes('`' + t + '`'), 'docs/PURGE_2026.md ne mentionne pas ' + t);
  assert.ok(doc.includes('`recap_email_log`'));
});
