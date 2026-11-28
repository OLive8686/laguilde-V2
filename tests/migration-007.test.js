// =============================================================================
// Tests STATIQUES de la migration 007 (inscriptions, repas, programme) : lecture des fichiers, aucune base
// =============================================================================
// Ne valident pas le SQL (aucun moteur PostgreSQL ici) : ils empêchent de défaire par erreur les garde-fous
// (e-mail dans une vue publique, droits d'écriture sur une vue, propositions auto-validables, ordre des règles).
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sansCommentaires = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const m = sansCommentaires(lire('migrations/007_inscriptions_repas_programme_rls.sql'));
const retour = sansCommentaires(lire('migrations/rollback/007_inscriptions_repas_programme_rls_rollback.sql'));
const js = lire('app.supabase.js');
const pageProgramme = lire('programme.html');

const TABLES = ['inscriptions', 'repas', 'programme'];
const VUES = ['inscriptions_publiques', 'repas_publics', 'programme_public'];

test('les vues à colonnes fixes n\'exposent ni e-mail ni téléphone', () => {
  const insc = m.match(/CREATE OR REPLACE VIEW public\.inscriptions_publiques AS\s+SELECT ([^;]*?)\s+FROM/s);
  assert.ok(insc);
  assert.deepEqual(insc[1].split(',').map((c) => c.trim()).sort(), ['creneau', 'jeu', 'nom', 'nom_accompagnant', 'statut', 'type_inscrit']);
  const repas = m.match(/CREATE OR REPLACE VIEW public\.repas_publics AS\s+SELECT ([^;]*?)\s+FROM/s);
  assert.ok(repas);
  assert.deepEqual(repas[1].split(',').map((c) => c.trim()), ['statut']);
});

test('programme_public exclut par motif les colonnes d\'e-mail, de mail et de téléphone', () => {
  const motifMigration = /column_name !~\* '([^']+)'/.exec(m);
  assert.ok(motifMigration, 'filtre de colonnes introuvable dans la migration');
  const motifTest = /column_name ~\* '([^']+)'/.exec(lire('tests/007_inscriptions_repas_programme_rls_test.sql'));
  assert.ok(motifTest, 'filtre de colonnes introuvable dans le test SQL');
  assert.equal(motifMigration[1], motifTest[1], 'la migration et le test SQL doivent utiliser le MÊME motif');
  // Comportement : ces noms de colonnes doivent être exclus de la vue
  const regle = new RegExp(motifMigration[1], 'i');
  for (const sensible of ['email_mj', 'contact_email', 'discord_mail', 'mj_phone', 'telephone', 'mail']) {
    assert.ok(regle.test(sensible), sensible + ' doit être exclue');
  }
  for (const publique of ['jeu', 'mj', 'systeme', 'description', 'content_warning', 'creneau', 'places', 'places_web', 'statut_table']) {
    assert.ok(!regle.test(publique), publique + ' ne doit pas être exclue (le site en a besoin)');
  }
  assert.match(m, /est_ma_table/);
});

test('programme_public ne montre que les tables validées', () => {
  assert.match(m, /WHERE statut_table = ''validé'' OR statut_table IS NULL OR statut_table = ''''/);
});

test('tous les droits sont retirés de chaque vue AVANT de ne donner que SELECT', () => {
  for (const v of VUES) {
    const revoke = m.indexOf('REVOKE ALL ON public.' + v + ' ');
    const grant = m.indexOf('GRANT SELECT ON public.' + v + ' ');
    assert.ok(revoke > -1 && grant > revoke, v);
  }
  assert.doesNotMatch(m, /GRANT\s+(ALL|INSERT|UPDATE|DELETE)/i);
});

test('lecture et insertion sont réservées à authenticated et liées à l\'e-mail du jeton, pour chaque table', () => {
  for (const t of TABLES) {
    assert.match(m, new RegExp('CREATE POLICY ' + t + '_select_own_or_admin ON public\\.' + t + '\\s+FOR SELECT TO authenticated'));
    assert.match(m, new RegExp('CREATE POLICY ' + t + '_insert_own ON public\\.' + t + '\\s+FOR INSERT TO authenticated'));
  }
  assert.doesNotMatch(m, /USING\s*\(\s*true\s*\)/i);
});

test('une proposition de table ne peut être insérée qu\'en attente (sauf admin)', () => {
  const regle = m.match(/CREATE POLICY programme_insert_own[\s\S]*?\);\r?\n/);   // \r? : fins de ligne Windows tolérées
  assert.ok(regle);
  assert.match(regle[0], /public\.is_admin\(\)/);
  assert.match(regle[0], /statut_table = 'en_attente'/);
});

test('les nouvelles règles sont créées AVANT la suppression des anciennes', () => {
  const dernierCreate = m.lastIndexOf('CREATE POLICY');
  const premierDropAncien = Math.min(...['inscriptions_select_public', 'inscriptions_insert_auth', 'repas_select_public', 'repas_insert_auth', 'programme_select_public', 'programme_insert_auth']
    .map((p) => m.indexOf('DROP POLICY IF EXISTS ' + p)));
  assert.ok(premierDropAncien > dernierCreate, 'une ancienne règle est supprimée avant la création des nouvelles');
});

test('le site lit les vues publiques (et plus les tables) pour les listes publiques', () => {
  assert.match(js, /\/\* 1 \*\/ supabase\.from\('programme_public'\)/);
  assert.match(js, /supabase\.from\('inscriptions_publiques'\)\.select\('nom, creneau/);   // connecté : pseudos (visiteur : voir migration-009.test.js)
  assert.match(js, /\/\* 7 \*\/ supabase\.from\('repas_publics'\)/);
  assert.doesNotMatch(js, /\/\* [127] \*\/ supabase\.from\('(programme|inscriptions|repas)'\)/);
});

test('la page Programme n\'utilise plus email_mj (la vue publique ne le donne plus) et signale une erreur de lecture', () => {
  assert.doesNotMatch(pageProgramme, /email_mj/);
  assert.match(pageProgramme, /est_ma_table/);
  assert.match(js, /programme: programmeErreur \? null : programmeRows/);
  assert.match(pageProgramme, /Impossible de charger le programme/);
});

test('le retour arrière rétablit les 6 anciennes règles et supprime les 3 vues', () => {
  for (const r of ['inscriptions_select_public', 'inscriptions_insert_auth', 'repas_select_public', 'repas_insert_auth', 'programme_select_public', 'programme_insert_auth']) {
    assert.match(retour, new RegExp('CREATE POLICY ' + r + ' '));
  }
  for (const v of VUES) assert.match(retour, new RegExp('DROP VIEW IF EXISTS public\\.' + v));
});
