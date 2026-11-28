// =============================================================================
// Tests de la règle « les noms des inscrits ne sont visibles que des comptes connectés » (migrations 009a et 009b)
// =============================================================================
// Statiques (lecture de fichiers) + exécution de la vraie fonction de comptage du site. Ne valident pas le SQL
// (aucun moteur PostgreSQL ici) : ils vérifient que le site, les migrations et les pages restent d'accord.
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sansCommentaires = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const a = sansCommentaires(lire('migrations/009a_comptes_sans_noms.sql'));
const b = sansCommentaires(lire('migrations/009b_noms_reserves_aux_connectes.sql'));
const js = lire('app.supabase.js');

test('009a : deux vues de comptage, sans aucune colonne de nom, lisibles par tous en lecture seule', () => {
  const benevoles = a.match(/CREATE OR REPLACE VIEW public\.benevoles_comptes AS\s+SELECT ([^;]*?)\s+FROM/s);
  const inscriptions = a.match(/CREATE OR REPLACE VIEW public\.inscriptions_comptes AS\s+SELECT ([^;]*?)\s+FROM/s);
  assert.ok(benevoles && inscriptions);
  for (const colonnes of [benevoles[1], inscriptions[1]]) {
    assert.doesNotMatch(colonnes, /\bnom\b|nom_accompagnant|email|mail/i, 'aucune colonne de nom ou d\'e-mail dans un comptage');
  }
  assert.match(a, /REVOKE ALL ON public\.benevoles_comptes\s+FROM PUBLIC, anon, authenticated;/);
  assert.match(a, /GRANT SELECT ON public\.benevoles_comptes\s+TO anon, authenticated;/);
  assert.match(a, /GRANT SELECT ON public\.inscriptions_comptes\s+TO anon, authenticated;/);
  assert.doesNotMatch(a, /GRANT\s+(ALL|INSERT|UPDATE|DELETE)/i);
});

test('009b : les vues avec pseudos sont retirées à anon et gardées pour authenticated', () => {
  assert.match(b, /REVOKE ALL ON public\.benevoles_publics\s+FROM anon;/);
  assert.match(b, /REVOKE ALL ON public\.inscriptions_publiques FROM anon;/);
  assert.match(b, /GRANT SELECT ON public\.benevoles_publics\s+TO authenticated;/);
  assert.doesNotMatch(b, /programme_public/, 'le programme (tables et MJ) reste public');
});

test('le site choisit les vues selon la connexion : comptages pour un visiteur, pseudos pour un connecté', () => {
  assert.match(js, /var connecte = !!\(currentUser && currentUser\.email\);/);
  assert.match(js, /connecte\s+\? supabase\.from\('inscriptions_publiques'\)/);
  assert.match(js, /: supabase\.from\('inscriptions_comptes'\)\.select\('creneau, jeu, inscrits'\)/);
  assert.match(js, /connecte\s+\? supabase\.from\('benevoles_publics'\)\.select\('\*'\)/);
  assert.match(js, /: supabase\.from\('benevoles_comptes'\)\.select\('creneau, inscrits'\)/);
});

test('developperComptes : n lignes SANS nom par ligne de comptage, bornées', () => {
  const src = js.replace(/\r\n/g, '\n');   // fins de ligne Windows normalisées pour repérer les bornes
  const debut = src.indexOf('function developperComptes(lignes, fabrique)');
  const fin = src.indexOf('/**\n * Implémentation réelle de fetchAllData');
  assert.ok(debut > -1 && fin > debut);
  const bac = {};
  vm.createContext(bac);
  vm.runInContext(src.slice(debut, fin) + '\nthis.developperComptes = developperComptes;', bac);
  const lignes = bac.developperComptes(
    [{ creneau: 'Samedi 9h', jeu: 'Cthulhu', inscrits: 3 }, { creneau: 'Samedi 14h', jeu: 'D&D', inscrits: 0 }, { creneau: 'x', jeu: 'y', inscrits: 'abc' }, { creneau: 'z', jeu: 'w', inscrits: 9999 }],
    (l) => ({ creneau: l.creneau, jeu: l.jeu, nom: '', nom_accompagnant: '' }));
  assert.equal(lignes.filter((l) => l.creneau === 'Samedi 9h').length, 3);
  assert.equal(lignes.filter((l) => l.creneau === 'Samedi 14h').length, 0);
  assert.equal(lignes.filter((l) => l.creneau === 'x').length, 0, 'valeur non numérique = 0');
  assert.equal(lignes.filter((l) => l.creneau === 'z').length, 500, 'borné à 500');
  assert.ok(lignes.every((l) => l.nom === '' && l.nom_accompagnant === ''), 'jamais de nom');
  assert.equal(bac.developperComptes(null, () => ({})).length, 0, 'entrée absente = aucune ligne');   // .length : le tableau vient d'un autre contexte d'exécution
});

test('un visiteur n\'a aucun nom dans les listes : bénévoles et tables', () => {
  assert.match(js, /c\.noms_inscrits = connecte \? \(benNoms\[c\.creneau\] \|\| \[\]\)\.filter\(function\(nom\) \{ return nom; \}\) : \[\];/);   // visiteur = aucun nom, règle explicite
  assert.match(lire('programme.html'), /i\.statut === 'inscrit' && APP\.currentUser;/);   // liste des inscrits : compte connecté seulement
  assert.match(lire('benevoles.html'), /Connectez-vous pour voir les personnes inscrites sur chaque créneau\./);
});

test('la page Bénévoles relit les données à la connexion et à la déconnexion (sinon la liste resterait celle du visiteur)', () => {
  const b2 = lire('benevoles.html');
  assert.match(b2, /async function rafraichirBenevoles\(\)/);
  assert.match(b2, /window\.onUserLogin = rafraichirBenevoles;/);
  assert.match(b2, /window\.onUserLogout = rafraichirBenevoles;/);
});
