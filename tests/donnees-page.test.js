// =============================================================================
// Tests de get_donnees_page (migration 015) et de son utilisation par le site
// =============================================================================
// Statiques (lecture de la migration) + exécution des vraies fonctions de app.supabase.js (extraites, sans navigateur).
// Ils ne valident pas le SQL lui-même (aucun moteur PostgreSQL ici) : le test SQL en lecture seule est
// tests/015_donnees_page_test.sql, à lancer dans Supabase après la migration.
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const sqlBrut = lire('migrations/015_donnees_page.sql');
const sql = sqlBrut.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const js = lire('app.supabase.js');

// ── SQL : sécurité et fidélité aux anciennes requêtes ──────────────────────────
test('015 : la fonction s\'exécute avec les droits de l\'appelant (pas de SECURITY DEFINER), en lecture seule, sans paramètre', () => {
  assert.doesNotMatch(sql, /SECURITY DEFINER/i, 'SECURITY DEFINER contournerait la RLS');
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.get_donnees_page\(\)/, 'aucun paramètre : l\'e-mail vient du jeton');
  assert.match(sql, /\bSTABLE\b/);
  assert.match(sql, /SET search_path = public, pg_temp/);
  assert.match(sql, /auth\.jwt\(\) ->> 'email'/);
  assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP TABLE)\b/i, 'la fonction ne modifie rien');
});

test('015 : droits d\'exécution : retirés à PUBLIC, donnés à anon et authenticated seulement', () => {
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_donnees_page\(\) FROM PUBLIC;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_donnees_page\(\) TO anon, authenticated;/);
});

test('015 : les sections reprennent les vues sûres : les vues avec pseudos seulement pour un compte connecté', () => {
  // Visiteur : comptages sans nom. Connecté : vues avec pseudos (réservées aux connectés par la migration 009b).
  assert.match(sql, /FROM public\.inscriptions_publiques WHERE statut IN/);
  assert.match(sql, /ELSE 'SELECT creneau, jeu, inscrits FROM public\.inscriptions_comptes' END/);
  assert.match(sql, /THEN 'SELECT \* FROM public\.benevoles_publics'\s+ELSE 'SELECT creneau, inscrits FROM public\.benevoles_comptes' END/);
  assert.match(sql, /FROM public\.programme_public WHERE statut_table = ''validé''/);
  // Les sections publiques ne lisent jamais les tables brutes de données personnelles
  const partiePublique = sql.slice(sql.indexOf("('config'"), sql.indexOf("('mes_inscriptions'"));
  assert.doesNotMatch(partiePublique, /FROM public\.(inscriptions|benevoles|repas|profiles)\b/);
});

test('015 : les sections personnelles sont filtrées sur l\'e-mail du jeton, et ignorées pour un visiteur', () => {
  const perso = sql.slice(sql.indexOf("('mes_inscriptions'"));
  const lignes = perso.split('\n').filter((l) => l.includes("('mes_"));
  assert.equal(lignes.length, 6);
  lignes.forEach((l) => assert.match(l, /lower\(trim\(email(?:_parent|_mj)?\)\) = \$1/, l.trim()));
  assert.match(sql, /CONTINUE WHEN v_section\.perso AND NOT v_connecte;/);
  assert.match(sql, /USING v_email/);
});

test('015 : une section en erreur est signalée sans faire échouer les autres', () => {
  assert.match(sql, /EXCEPTION WHEN OTHERS THEN/);
  assert.match(sql, /v_erreurs := v_erreurs \|\| to_jsonb\(v_section\.cle\);/);
  assert.match(sql, /'connecte', v_connecte, 'erreurs', v_erreurs/);
});

test('015 : le retour arrière supprime simplement la fonction', () => {
  assert.match(lire('migrations/rollback/015_donnees_page_rollback.sql'), /DROP FUNCTION IF EXISTS public\.get_donnees_page\(\);/);
});

// ── JS : conversion de la réponse au format des anciennes requêtes ────────────────
function chargerConversion() {
  const debut = js.indexOf('function resultatsDepuisDonneesPage(donnees, connecte)');
  const fin = js.indexOf('/**\n * Charge toutes les données de la page en UN SEUL appel');
  assert.ok(debut > -1 && fin > debut);
  const bac = {};
  vm.createContext(bac);
  vm.runInContext(js.slice(debut, fin) + '\nthis.convertir = resultatsDepuisDonneesPage;', bac);
  return bac.convertir;
}

const reponseVisiteur = () => ({ connecte: false, erreurs: [], config: [{ cle: 'a', valeur: 'b' }], programme: [{ jeu: 'X' }], inscriptions: [{ creneau: 'c', jeu: 'X', inscrits: 2 }],
  creneaux: [{ id: 1 }], benevoles: [{ creneau: 'c', inscrits: 1 }], restauration: [], animations: [], repas: [] });

test('conversion visiteur : 8 résultats dans l\'ordre des anciennes requêtes, sans erreur', () => {
  const r = chargerConversion()(reponseVisiteur(), false);
  assert.equal(r.length, 8);
  assert.equal(r[0].data[0].cle, 'a');          // 0 config
  assert.equal(r[1].data[0].jeu, 'X');          // 1 programme
  assert.equal(r[2].data[0].inscrits, 2);       // 2 inscriptions (comptages pour un visiteur)
  assert.equal(r[3].data[0].id, 1);             // 3 créneaux
  assert.equal(r[4].data[0].inscrits, 1);       // 4 bénévoles
  r.forEach((x) => assert.equal(x.error, null));
});

test('conversion connecté : 14 résultats, les 6 personnels en positions 8 à 13', () => {
  const rep = Object.assign(reponseVisiteur(), { connecte: true, mes_inscriptions: [{ i: 1 }], mes_accompagnants: [{ a: 1 }], mes_benevoles: [{ b: 1 }], mes_propositions: [{ p: 1 }], mes_repas: [{ r: 1 }], mes_presences: [{ s: 1 }] });
  const r = chargerConversion()(rep, true);
  assert.equal(r.length, 14);
  assert.deepEqual(Array.from([r[8], r[9], r[10], r[11], r[12], r[13]].map((x) => Object.keys(x.data[0])[0])), ['i', 'a', 'b', 'p', 'r', 's']);
});

test('conversion : une section en erreur porte une erreur (les pages affichent alors leur message) sans toucher aux autres', () => {
  const rep = reponseVisiteur(); rep.erreurs = ['benevoles'];
  const r = chargerConversion()(rep, false);
  assert.ok(r[4].error, 'bénévoles en erreur');
  assert.equal(r[1].error, null);
  assert.equal(r[4].data.length, 0);
});

test('conversion : réponse incohérente ou incomplète → null (le site retombe sur les anciennes requêtes)', () => {
  const convertir = chargerConversion();
  assert.equal(convertir(null, false), null);
  assert.equal(convertir(reponseVisiteur(), true), null, 'le site se croit connecté, la base a vu un visiteur (jeton expiré)');
  const incomplete = reponseVisiteur(); delete incomplete.creneaux;
  assert.equal(convertir(incomplete, false), null);
  const sansPerso = Object.assign(reponseVisiteur(), { connecte: true });
  assert.equal(convertir(sansPerso, true), null, 'connecté mais sections personnelles absentes');
});

// ── JS : branchement ──────────────────────────────────────────────────────────────
test('le site essaie la fonction d\'abord et retombe sur les anciennes requêtes (jamais de panne si la migration manque)', () => {
  assert.match(js, /var results = \(await chargerViaDonneesPage\(connecte\)\) \|\| \(await Promise\.all\(queries\)\);/);
  const f = js.slice(js.indexOf('async function chargerViaDonneesPage'), js.indexOf('async function _fetchAllDataImpl'));
  assert.match(f, /if \(!r\.ok\) return null;/);
  assert.match(f, /catch \(e\) \{\s*return null;/);
  // Visiteur : GET avec la clé dans l'URL (pas de requête préalable) ; aucune écriture
  assert.match(f, /fetch\(url \+ '\?apikey=' \+ encodeURIComponent\(SUPABASE_ANON_KEY\)\)/);
  assert.doesNotMatch(f, /method: 'POST'/);
});

test('les anciennes requêtes ne partent pas quand la fonction répond (constructeur paresseux : elles ne partent qu\'à l\'« await »)', () => {
  // Le test porte sur la structure : « chain.then » déclenche sbQuery, pas « select() »
  assert.match(js, /chain\.then = function\(resolve, reject\) \{\s*var fullQuery[\s\S]{0,200}return sbQuery\(table, fullQuery\)/);
});
