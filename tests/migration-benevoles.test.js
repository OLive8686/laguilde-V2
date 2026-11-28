// =============================================================================
// Tests STATIQUES de la migration 006 (benevoles) : lecture des fichiers, aucune base
// =============================================================================
// Ne valident pas le SQL (aucun moteur PostgreSQL ici) : ils empêchent de défaire par erreur les
// garde-fous (e-mail dans la vue publique, droits d'écriture sur la vue, ordre des règles).
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sansCommentaires = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const m = sansCommentaires(lire('migrations/006_benevoles_rls.sql'));
const retour = sansCommentaires(lire('migrations/rollback/006_benevoles_rls_rollback.sql'));
const js = lire('app.supabase.js');

test('la vue publique n\'expose que 4 colonnes, jamais d\'e-mail', () => {
  const vue = m.match(/CREATE OR REPLACE VIEW public\.benevoles_publics AS\s+SELECT ([^;]*?)\s+FROM/s);
  assert.ok(vue, 'vue introuvable');
  const colonnes = vue[1].split(',').map((c) => c.trim()).sort();
  assert.deepEqual(colonnes, ['creneau', 'nom', 'nom_accompagnant', 'statut']);
});

test('tous les droits sont retirés de la vue AVANT de ne donner que SELECT (une vue simple est modifiable)', () => {
  const revoke = m.indexOf('REVOKE ALL ON public.benevoles_publics FROM PUBLIC, anon, authenticated;');
  const grant = m.indexOf('GRANT SELECT ON public.benevoles_publics TO anon, authenticated;');
  assert.ok(revoke > -1 && grant > revoke);
  assert.doesNotMatch(m, /GRANT\s+(ALL|INSERT|UPDATE|DELETE)[^;]*benevoles_publics/i);
});

test('les nouvelles règles sont créées AVANT la suppression des anciennes', () => {
  const dernierCreate = Math.max(m.lastIndexOf('CREATE POLICY benevoles_select_own_or_admin'), m.lastIndexOf('CREATE POLICY benevoles_insert_own'));
  const premierDrop = Math.min(m.indexOf('DROP POLICY IF EXISTS benevoles_select_public'), m.indexOf('DROP POLICY IF EXISTS benevoles_insert_auth'));
  assert.ok(dernierCreate > -1 && premierDrop > dernierCreate);
});

test('lecture et insertion sont réservées à authenticated et liées à l\'e-mail du jeton', () => {
  assert.match(m, /FOR SELECT TO authenticated/);
  assert.match(m, /FOR INSERT TO authenticated/);
  assert.equal((m.match(/auth\.jwt\(\) ->> 'email'/g) || []).length, 2);
  assert.doesNotMatch(m, /USING\s*\(\s*true\s*\)/i);
});

test('le site lit la vue (et plus la table) pour la liste publique des bénévoles', () => {
  assert.match(js, /supabase\.from\('benevoles_publics'\)\.select\('\*'\)/);   // connecté : pseudos (voir migration-009.test.js pour le visiteur)
  assert.doesNotMatch(js, /\/\* 4 \*\/ supabase\.from\('benevoles'\)/);
});

test('le retour arrière rétablit les anciennes règles et supprime la vue', () => {
  assert.match(retour, /CREATE POLICY benevoles_select_public/);
  assert.match(retour, /CREATE POLICY benevoles_insert_auth/);
  assert.match(retour, /DROP VIEW IF EXISTS public\.benevoles_publics/);
});
