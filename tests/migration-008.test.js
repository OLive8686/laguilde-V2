// =============================================================================
// Tests STATIQUES de la migration 008 (interrupteurs d'ouverture) et de leur branchement dans le site
// =============================================================================
// Ne valident pas le SQL (aucun moteur PostgreSQL ici) : ils vérifient que les noms de lignes de config,
// les règles d'insertion, le panneau Admin et le code du site restent d'accord entre eux.
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sansCommentaires = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const m = sansCommentaires(lire('migrations/008_ouvertures.sql'));
const retour = sansCommentaires(lire('migrations/rollback/008_ouvertures_rollback.sql'));
const js = lire('app.supabase.js');
const admin = lire('admin.html');

const CLES = {
  benevoles: 'ouverture_benevoles',
  propositionsTables: 'ouverture_propositions_tables',
  inscriptionsTables: 'ouverture_inscriptions_tables',
  repas: 'ouverture_repas',
};
const REGLES = { benevoles: 'benevoles', inscriptions: 'ouverture_inscriptions_tables', repas: 'ouverture_repas', programme: 'ouverture_propositions_tables' };

test('les 4 lignes de config sont créées, sans écraser une valeur existante, avec les bons défauts', () => {
  assert.match(m, /WHERE NOT EXISTS \(SELECT 1 FROM public\.config c WHERE c\.cle = v\.cle\)/);
  assert.match(m, /\('ouverture_benevoles',\s+'oui'\)/);
  for (const k of ['ouverture_propositions_tables', 'ouverture_inscriptions_tables', 'ouverture_repas']) {
    assert.match(m, new RegExp("\\('" + k + "',\\s+'non'\\)"), k + ' doit être fermé par défaut');
  }
});

test('ouverture_active est SECURITY DEFINER avec search_path, et seule la valeur « oui » ouvre', () => {
  assert.match(m, /CREATE OR REPLACE FUNCTION public\.ouverture_active\(p_cle TEXT\)/);
  assert.match(m, /SECURITY DEFINER/);
  assert.match(m, /SET search_path = public, pg_temp/);
  assert.match(m, /lower\(trim\(valeur\)\) = 'oui'/);
  assert.match(m, /REVOKE ALL ON FUNCTION public\.ouverture_active\(TEXT\) FROM PUBLIC;/);
  assert.match(m, /GRANT EXECUTE ON FUNCTION public\.ouverture_active\(TEXT\) TO anon, authenticated;/);
});

test('chaque règle d\'insertion exige son interrupteur ET l\'e-mail du jeton, avec exception admin', () => {
  const blocs = { benevoles: 'benevoles_insert_own', inscriptions: 'inscriptions_insert_own', repas: 'repas_insert_own', programme: 'programme_insert_own' };
  for (const [table, regle] of Object.entries(blocs)) {
    const b = m.match(new RegExp('CREATE POLICY ' + regle + '[\\s\\S]*?\\n  \\);'));
    assert.ok(b, regle + ' introuvable');
    assert.match(b[0], /public\.is_admin\(\)/, regle + ' : exception admin');
    assert.match(b[0], /auth\.jwt\(\) ->> 'email'/, regle + ' : e-mail du jeton');
    assert.match(b[0], new RegExp("ouverture_active\\('" + REGLES[table].replace('benevoles', 'ouverture_benevoles') + "'\\)"), regle + ' : interrupteur');
    assert.match(b[0], /FOR INSERT TO authenticated/);
  }
  assert.match(m.match(/CREATE POLICY programme_insert_own[\s\S]*?\n  \);/)[0], /statut_table = 'en_attente'/, 'une proposition reste « en attente »');
});

test('les noms des interrupteurs sont identiques dans la migration, le site et le panneau Admin', () => {
  const dansJs = /var CLES_OUVERTURE = \{([^}]*)\}/.exec(js);
  assert.ok(dansJs, 'CLES_OUVERTURE introuvable dans app.supabase.js');
  for (const [nom, cle] of Object.entries(CLES)) {
    assert.match(dansJs[1], new RegExp(nom + ": '" + cle + "'"), nom + ' → ' + cle + ' dans app.supabase.js');
    assert.ok(m.includes("'" + cle + "'"), cle + ' dans la migration');
    assert.ok(admin.includes("nom: '" + nom + "'"), nom + ' dans le panneau Admin');
  }
});

test('le site lit les interrupteurs dans la config (données fraîches et copie du cache), avec repli sur edition.js', () => {
  assert.match(js, /appliquerOuvertures\(config\);/);
  assert.match(js, /appliquerOuvertures\(brut\.d\.config\);/);
  assert.match(js, /var defauts = \(window\.EDITION && window\.EDITION\.ouvertures\) \|\| \{\};/);
  assert.match(lire('edition.js'), /ouvertures: \{\s+benevoles: true,\s+propositionsTables: false,\s+inscriptionsTables: false,\s+repas: false/);
});

// Exécute les vraies fonctions du site (extraites du fichier) avec une configuration simulée
function charge() {
  const debut = js.indexOf('var CLES_OUVERTURE = {');
  const fin = js.indexOf("// Pages dont l'accès dépend du rôle");
  assert.ok(debut > -1 && fin > debut);
  const bac = { window: { EDITION: { ouvertures: { benevoles: true, propositionsTables: false, inscriptionsTables: false, repas: false } } } };
  vm.createContext(bac);
  vm.runInContext(js.slice(debut, fin) + '\nthis.appliquerOuvertures = appliquerOuvertures; this.ouvert = ouvert; this.actuelles = ouverturesActuelles;', bac);
  return bac;
}

test('ouvert() : « oui » ouvre, tout le reste ferme, la base prime sur edition.js, valeurs par défaut sans ligne', () => {
  const s = charge();
  // Sans configuration : valeurs de edition.js
  assert.equal(s.ouvert('benevoles'), true);
  assert.equal(s.ouvert('repas'), false);
  assert.equal(s.ouvert('inconnu'), false, 'un nom inconnu est fermé');
  // Avec la base : « oui » (espaces et majuscules tolérés) ouvre, tout autre texte ferme
  s.appliquerOuvertures({ ouverture_benevoles: 'non', ouverture_repas: ' OUI ', ouverture_inscriptions_tables: '', ouverture_propositions_tables: 'peut-être' });
  assert.equal(s.ouvert('benevoles'), false, 'la base peut fermer les bénévoles');
  assert.equal(s.ouvert('repas'), true);
  assert.equal(s.ouvert('inscriptionsTables'), false);
  assert.equal(s.ouvert('propositionsTables'), false);
  // Une ligne manquante retombe sur edition.js
  s.appliquerOuvertures({ ouverture_repas: 'oui' });
  assert.equal(s.ouvert('benevoles'), true);
  assert.deepEqual(JSON.parse(JSON.stringify(s.actuelles())), { benevoles: true, propositionsTables: false, inscriptionsTables: false, repas: true });
});

test('le panneau Admin lit l\'état réel, demande confirmation, signale une ligne absente', () => {
  assert.match(admin, /async function loadOuverturesAdmin\(\)/);
  assert.match(admin, /from\('config'\)\.select\('cle, valeur'\)\.in\('cle', cles\)/);
  assert.match(admin, /window\.changerOuverture = async function\(nom, ouvrir\)/);
  assert.match(admin, /if \(!confirm\(question\)\) return;/);
  assert.match(admin, /\.update\(\{ valeur: ouvrir \? 'oui' : 'non' \}\)/);
  assert.match(admin, /data\.length === 0\) throw new Error\('Modification non enregistrée : interrupteur absent/);
  assert.match(admin, /loadOuverturesAdmin\(\);\s+loadPropositionsAdmin\(\);/);
});

test('la page Bénévoles n\'affiche plus de bouton d\'inscription quand c\'est fermé', () => {
  const b = lire('benevoles.html');
  assert.match(b, /var ferme = !ouvert\('benevoles'\);/);
  assert.match(b, /Les inscriptions des bénévoles sont momentanément fermées\./);
  assert.match(b, /if \(ferme && !full\) \{/);
});

test('le retour arrière rétablit les règles des migrations 006 et 007 et supprime les interrupteurs', () => {
  for (const regle of ['benevoles_insert_own', 'inscriptions_insert_own', 'repas_insert_own', 'programme_insert_own']) {
    assert.match(retour, new RegExp('CREATE POLICY ' + regle));
  }
  assert.doesNotMatch(retour, /ouverture_active\('/, 'les règles de retour ne dépendent plus des interrupteurs');
  assert.match(retour, /DROP FUNCTION IF EXISTS public\.ouverture_active\(TEXT\)/);
  assert.match(retour, /DELETE FROM public\.config/);
});
