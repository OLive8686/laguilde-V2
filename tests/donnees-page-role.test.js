// =============================================================================
// Tests : le rôle arrive avec les données de la page (migration 016), sans requête séparée
// =============================================================================
// Statiques (migration) + exécution de la vraie fonction fetchRole de app.supabase.js avec un faux client.
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const sql = lire('migrations/016_donnees_page_role.sql').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const js = lire('app.supabase.js');

// ── SQL ─────────────────────────────────────────────────────────────────────────
test('016 : même fonction que la 015 (droits de l\'appelant, lecture seule, sans paramètre) + clé « role »', () => {
  assert.doesNotMatch(sql, /SECURITY DEFINER/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.get_donnees_page\(\)/);
  assert.match(sql, /\bSTABLE\b/);
  assert.match(sql, /SET search_path = public, pg_temp/);
  assert.match(sql, /'connecte', v_connecte, 'role', v_role, 'erreurs', v_erreurs/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_donnees_page\(\) FROM PUBLIC;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_donnees_page\(\) TO anon, authenticated;/);
  assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/i);
});

test('016 : le rôle est lu seulement pour un compte connecté, sur l\'e-mail du jeton', () => {
  assert.match(sql, /IF v_connecte THEN[\s\S]*FROM public\.profiles p WHERE lower\(trim\(p\.email\)\) = v_email LIMIT 1/);
});

test('016 : le retour arrière remet la fonction de la 015 (sans la clé « role »)', () => {
  const rb = lire('migrations/rollback/016_donnees_page_role_rollback.sql');
  assert.match(rb, /CREATE OR REPLACE FUNCTION public\.get_donnees_page\(\)/);
  assert.doesNotMatch(rb, /'role', v_role/);
});

// ── JS : fetchRole ────────────────────────────────────────────────────────────────
function preparer(contexte) {
  const debut = js.indexOf('async function fetchRole()');
  const fin = js.indexOf('/**\n * Met à jour la navigation selon l\'état de connexion.');
  assert.ok(debut > -1 && fin > debut);
  const requetes = [];
  const bac = Object.assign({
    currentUser: { email: 'a@exemple.org', nom: 'A' }, currentRole: 'joueur', _allDataCachePromise: null, _roleDonneesPage: null, console: { error() {} },
    supabase: { from(t) { requetes.push(t); const chaine = { select() { return chaine; }, eq() { return chaine; }, maybeSingle: async () => ({ data: { role: 'mj' }, error: null }), insert: async () => ({}) }; return chaine; } },
  }, contexte || {});
  vm.createContext(bac);
  vm.runInContext(js.slice(debut, fin) + '\nthis.fetchRole = fetchRole;', bac);
  return { bac, requetes };
}

test('rôle reçu pour ce compte : aucune requête, rôle appliqué, valeur consommée une seule fois', async () => {
  const { bac, requetes } = preparer({ _roleDonneesPage: { email: 'a@exemple.org', role: 'admin' } });
  assert.equal(await bac.fetchRole(), 'admin');
  assert.equal(requetes.length, 0, 'aucune requête séparée');
  assert.equal(await bac.fetchRole(), 'mj', 'le 2e appel relit la base');
  assert.deepEqual(requetes, ['profiles']);
});

test('rôle reçu pour un AUTRE compte : ignoré, la base est lue', async () => {
  const { bac, requetes } = preparer({ _roleDonneesPage: { email: 'autre@exemple.org', role: 'admin' } });
  assert.equal(await bac.fetchRole(), 'mj');
  assert.deepEqual(requetes, ['profiles']);
});

test('aucun rôle reçu : comportement d\'avant (requête sur profiles)', async () => {
  const { bac, requetes } = preparer();
  assert.equal(await bac.fetchRole(), 'mj');
  assert.deepEqual(requetes, ['profiles']);
});

test('fetchRole attend le chargement des données en route (qui porte le rôle) avant de décider', async () => {
  let ordre = [];
  const { bac, requetes } = preparer();
  bac._allDataCachePromise = new Promise((ok) => setTimeout(() => { bac._roleDonneesPage = { email: 'a@exemple.org', role: 'admin' }; ordre.push('donnees'); ok(); }, 20));
  const role = await bac.fetchRole();
  assert.equal(role, 'admin');
  assert.equal(requetes.length, 0, 'pas de requête séparée : le rôle est arrivé pendant l\'attente');
  assert.deepEqual(ordre, ['donnees']);
});

test('un chargement de données en échec ne bloque pas fetchRole : repli sur la requête séparée', async () => {
  const { bac, requetes } = preparer();
  bac._allDataCachePromise = Promise.reject(new Error('réseau'));
  assert.equal(await bac.fetchRole(), 'mj');
  assert.deepEqual(requetes, ['profiles']);
});

test('chargerViaDonneesPage mémorise le rôle seulement pour un compte connecté cohérent, et invalidateCache l\'efface', () => {
  assert.match(js, /_roleDonneesPage = \{ email: currentUser\.email, role: donnees\.role \};/);
  assert.match(js, /function invalidateCache\(\) \{\s*_generationCache\+\+;\s*_roleDonneesPage = null;/);
});
