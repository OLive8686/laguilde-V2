// =============================================================================
// Tests : un MJ peut annuler sa table (migration 017 + bouton de l'Espace MJ et de Mes inscriptions)
// =============================================================================
// Statiques (migration) + exécution de la vraie fonction annulerTableMJ de app.supabase.js avec un faux navigateur.
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const sql = lire('migrations/017_mj_annuler_ma_table.sql').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const app = lire('app.supabase.js');
const pageMj = lire('espace-mj.html');
const pageInscriptions = lire('mes-inscriptions.html');

// ── SQL ─────────────────────────────────────────────────────────────────────────
test('017 : la fonction vérifie l\'identité (jeton) et le droit sur CETTE table, avec search_path figé', () => {
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /SET search_path = public, pg_temp/);
  assert.match(sql, /auth\.jwt\(\) ->> 'email'/);
  assert.match(sql, /lower\(trim\(coalesce\(v_table\.email_mj, ''\)\)\) = v_email OR public\.is_admin\(\)/);
  assert.match(sql, /RETURN jsonb_build_object\('error', 'Table introuvable, ou vous n''en êtes pas le MJ'\)/, 'message identique : table absente ou pas la sienne');
  assert.doesNotMatch(sql, /\bEXECUTE\s+format\b|EXECUTE '/i, 'aucun SQL dynamique');
});

test('017 : droits d\'exécution réservés aux comptes connectés', () => {
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.mj_annuler_ma_table\(text\) FROM PUBLIC, anon;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.mj_annuler_ma_table\(text\) TO authenticated;/);
});

test('017 : la liste d\'attente est annulée AVANT les inscrits, puis la table est retirée ; le nombre de places n\'est pas touché', () => {
  const iAttente = sql.indexOf("statut = 'attente';");
  const iInscrit = sql.indexOf("statut = 'inscrit';");
  const iDelete = sql.indexOf('DELETE FROM public.programme');
  assert.ok(iAttente > -1 && iInscrit > iAttente && iDelete > iInscrit);
  assert.doesNotMatch(sql, /places/i);
});

test('017 : retour arrière = suppression de la fonction', () => {
  assert.match(lire('migrations/rollback/017_mj_annuler_ma_table_rollback.sql'), /DROP FUNCTION IF EXISTS public\.mj_annuler_ma_table\(text\);/);
});

// ── Page ────────────────────────────────────────────────────────────────────────
function preparer(options) {
  const debut = app.indexOf('async function annulerTableMJ(bouton)');
  const fin = app.indexOf('/**\n * Implémentation réelle de fetchAllData');
  assert.ok(debut > -1 && fin > debut);
  const journal = { toasts: [], questions: [], appels: [], recharge: 0, invalide: 0 };
  const attributs = options.attributs;
  const bouton = { disabled: false, textContent: 'Annuler la table', getAttribute: (n) => attributs[n] };
  const bac = {
    currentUser: { email: 'mj@exemple.org' },
    supabase: {
      from: () => { const c = { select: () => c, eq: () => c, then: (r) => r({ data: options.inscrits, error: null }) }; return c; },
      rpc: async (nom, params) => { journal.appels.push([nom, params]); return options.rpc; },
    },
    window: { confirm: (q) => { journal.questions.push(q); return options.confirme; }, apresAnnulationTable: async () => { journal.recharge++; } },
    invalidateCache: () => { journal.invalide++; },
    toast: (m, t) => journal.toasts.push([t, m]),
  };
  vm.createContext(bac);
  vm.runInContext(app.slice(debut, fin) + '\nthis.annuler = annulerTableMJ;', bac);
  return { bac, bouton, journal };
}
const validee = { 'data-id': '12', 'data-jeu': 'Cthulhu', 'data-creneau': 'Samedi 10h', 'data-statut': 'validé' };

test('table validée avec 3 joueurs : la confirmation annonce le nombre, puis l\'annulation passe par la fonction SQL', async () => {
  const { bac, bouton, journal } = preparer({ attributs: validee, confirme: true, inscrits: [{ jeu: 'Cthulhu', creneau: 'Samedi 10h', statut: 'inscrit' }, { jeu: 'Cthulhu', creneau: 'Samedi 10h', statut: 'inscrit' }, { jeu: 'Cthulhu', creneau: 'Samedi 10h', statut: 'attente' }, { jeu: 'Cthulhu', creneau: 'Samedi 10h', statut: 'annulé' }], rpc: { data: { ok: true, inscrits_annules: 2, attente_annules: 1 }, error: null } });
  await bac.annuler(bouton);
  assert.match(journal.questions[0], /3 joueur\(s\)/, 'les annulés ne comptent pas');
  assert.match(journal.questions[0], /définitive/);
  assert.equal(JSON.stringify(journal.appels), JSON.stringify([['mj_annuler_ma_table', { p_id: '12' }]]));
  assert.equal(journal.recharge, 1);
  assert.ok(journal.invalide >= 1, 'le cache est invalidé');
  assert.equal(journal.toasts[0][0], 'success');
});

test('confirmation refusée : aucun appel', async () => {
  const { bac, bouton, journal } = preparer({ attributs: validee, confirme: false, inscrits: [], rpc: { data: { ok: true }, error: null } });
  await bac.annuler(bouton);
  assert.equal(journal.appels.length, 0);
});

test('proposition en attente : « retirer », pas de nombre de joueurs demandé', async () => {
  const { bac, bouton, journal } = preparer({ attributs: Object.assign({}, validee, { 'data-statut': 'en_attente' }), confirme: true, inscrits: [], rpc: { data: { ok: true, inscrits_annules: 0, attente_annules: 0 }, error: null } });
  await bac.annuler(bouton);
  assert.match(journal.questions[0], /Retirer votre proposition/);
  assert.equal(journal.appels.length, 1);
});

test('refus de la base : message d\'erreur, bouton réactivé, rien n\'est rechargé', async () => {
  const { bac, bouton, journal } = preparer({ attributs: validee, confirme: true, inscrits: [], rpc: { data: { error: 'Table introuvable, ou vous n\'en êtes pas le MJ' }, error: null } });
  await bac.annuler(bouton);
  assert.equal(journal.toasts[0][0], 'error');
  assert.equal(bouton.disabled, false);
  assert.equal(bouton.textContent, 'Annuler la table');
  assert.equal(journal.recharge, 0);
});

test('les deux pages utilisent la même fonction partagée, avec des attributs data-* échappés (pas de JavaScript en ligne avec des valeurs)', () => {
  assert.match(pageMj, /data-id="\$\{escHtml\(String\(p\.id\)\)\}"/);
  assert.match(pageMj, /onclick="annulerTableMJ\(this\)"/);
  assert.match(pageMj, /window\.apresAnnulationTable = loadMesPropositions;/);
  assert.match(pageInscriptions, /data-id="' \+ escHtml\(String\(p\.id\)\) \+ '"/);
  assert.match(pageInscriptions, /onclick=\\"annulerTableMJ\(this\)\\"|onclick=\\"annulerTableMJ\(this\)\\">'|annulerTableMJ\(this\)/);
  assert.match(pageInscriptions, /window\.apresAnnulationTable = function\(\) \{ return loadMesPropositionsMj\(\); \};/);
  assert.match(app, /window\.annulerTableMJ = annulerTableMJ;/);
});

// ── Mes inscriptions : ordre des sections ─────────────────────────────────────────
test('Mes inscriptions : les tables de MJ viennent en premier, puis la présence, puis joueur, accompagnants, bénévolat, repas', () => {
  const ordre = ['sectionPropositionsMj', 'sectionPresence', 'sectionMesJdr', 'sectionAccompagnants', 'sectionBenevoles', 'sectionRepas'];
  const positions = ordre.map((id) => pageInscriptions.indexOf('<section class="section section-dark" id="' + id + '"'));
  positions.forEach((p, i) => assert.ok(p > -1, ordre[i] + ' présente'));
  for (let i = 1; i < positions.length; i++) assert.ok(positions[i] > positions[i - 1], ordre[i] + ' doit venir après ' + ordre[i - 1]);
});

test('Mes inscriptions : intitulés précis des sections', () => {
  assert.match(pageInscriptions, /Mes tables de MJ/);
  assert.match(pageInscriptions, /Mes inscriptions en tant que joueur/);
  assert.match(pageInscriptions, /Mes accompagnants/);
  assert.match(pageInscriptions, /Mes cr&eacute;neaux b&eacute;n&eacute;voles/);
  assert.match(pageInscriptions, /Mon inscription au repas du soir/);
});

test('Mes inscriptions : les tables de MJ s\'affichent dès que le compte en a, même avec le rôle « joueur »', () => {
  assert.match(pageInscriptions, /var aDesTables = !!\(allData && allData\.mes_propositions && allData\.mes_propositions\.length > 0\);/);
  assert.match(pageInscriptions, /if \(role === 'mj' \|\| role === 'admin' \|\| aDesTables\) \{\s+loadMesPropositionsMj\(allData\);/);
});
