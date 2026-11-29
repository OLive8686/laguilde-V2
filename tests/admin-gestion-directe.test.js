// =============================================================================
// Tests : gestion en direct par les admins (migration 018 + panneau Admin)
// =============================================================================
// Statiques (migration) + exécution des vraies fonctions de admin.html avec un faux navigateur.
// Ils ne valident pas le SQL lui-même (aucun moteur PostgreSQL ici) : le contrôle en base est
// tests/018_admin_gestion_directe_test.sql (lecture seule), et le parcours réel passe par la recette.
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const brut = lire('migrations/018_admin_gestion_directe.sql');
const sql = brut.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const page = lire('admin.html');

const FONCTIONS = ['admin_inscrire_joueur', 'admin_deplacer_inscription', 'admin_annuler_inscription', 'admin_modifier_table'];

// ── SQL ─────────────────────────────────────────────────────────────────────────
test('018 : chaque fonction admin vérifie le rôle admin, fige search_path et n\'utilise aucun SQL dynamique', () => {
  FONCTIONS.forEach((nom) => {
    const debut = sql.indexOf('CREATE OR REPLACE FUNCTION public.' + nom + '(');
    assert.ok(debut > -1, nom + ' présente');
    const fin = sql.indexOf('$$;', sql.indexOf('AS $$', debut));
    const corps = sql.slice(debut, fin);
    assert.match(corps, /SECURITY DEFINER/, nom);
    assert.match(corps, /SET search_path = public, pg_temp/, nom);
    assert.match(corps, /IF NOT public\.is_admin\(\) THEN\s+RETURN jsonb_build_object\('error', 'Action réservée aux administrateurs'\);/, nom + ' : refus pour un non-admin');
    assert.doesNotMatch(corps, /\bEXECUTE\b\s+(format|')/i, nom + ' : pas de SQL dynamique');
  });
});

test('018 : droits d\'exécution retirés à PUBLIC et anon, donnés aux comptes connectés (la fonction décide du rôle)', () => {
  assert.equal((sql.match(/REVOKE ALL ON FUNCTION public\.admin_[a-z_]+\([^)]*\)\s+FROM PUBLIC, anon;/g) || []).length, 4);
  assert.equal((sql.match(/GRANT EXECUTE ON FUNCTION public\.admin_[a-z_]+\([^)]*\)\s+TO authenticated;/g) || []).length, 4);
  assert.doesNotMatch(sql, /GRANT[^;]*\banon\b/i);
});

test('018 : le nombre de places du MJ reste souverain (jamais modifié, jamais dépassé)', () => {
  // admin_modifier_table ne touche ni places ni places_web
  const modif = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.admin_modifier_table('));
  const maj = modif.slice(modif.indexOf('UPDATE public.programme'), modif.indexOf('WHERE id::text = p_id;', modif.indexOf('UPDATE public.programme')));
  assert.doesNotMatch(maj, /places/i);
  // inscription et déplacement refusent quand la table est pleine
  assert.match(sql, /IF p_attente THEN\s+v_statut := 'attente';\s+ELSIF v_inscrits >= v_places THEN\s+RETURN jsonb_build_object\('error', 'Table complète/);
  assert.match(sql, /IF v_inscrits >= v_places THEN\s+RETURN jsonb_build_object\('error', 'Table cible complète/);
});

test('018 : joueur sans compte = adresse factice en .invalid, et les e-mails vers ce domaine sont ignorés', () => {
  assert.match(sql, /'invite-' \|\| substr\(md5\(random\(\)::text \|\| clock_timestamp\(\)::text\), 1, 8\) \|\| '@sans-compte\.invalid'/);
  assert.match(sql, /IF lower\(recipient\) LIKE '%@sans-compte\.invalid' THEN\s+RETURN;/);
  // le corps de l'appel pg_net reste en JSONB (migration 014)
  const envoi = sql.slice(sql.indexOf('PERFORM net.http_post('), sql.indexOf('EXCEPTION WHEN OTHERS THEN'));
  assert.doesNotMatch(envoi, /::text\s*\n\s*\)/);
});

test('018 : déplacement : une place libérée est proposée au premier de la liste d\'attente, et le joueur est prévenu', () => {
  const dep = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.admin_deplacer_inscription('), sql.indexOf('CREATE OR REPLACE FUNCTION public.admin_annuler_inscription('));
  assert.match(dep, /UPDATE public\.inscriptions SET jeu = p_jeu, creneau = p_creneau WHERE id = p_id;/);
  assert.match(dep, /ORDER BY id ASC LIMIT 1;/);
  assert.match(dep, /PERFORM send_email_via_worker\('confirmation', v_ins\.email,/);
  // les contrôles d'un autre créneau reprennent les règles anti-doublon
  assert.match(dep, /FROM public\.benevoles WHERE email = v_ins\.email AND creneau = p_creneau/);
});

test('018 : retour arrière présent (suppression des 4 fonctions et retour de send_email_via_worker à la 014)', () => {
  const rb = lire('migrations/rollback/018_admin_gestion_directe_rollback.sql');
  FONCTIONS.forEach((nom) => assert.match(rb, new RegExp('DROP FUNCTION IF EXISTS public\\.' + nom)));
  assert.doesNotMatch(rb.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n'), /sans-compte\.invalid/);
});

// ── Page admin ──────────────────────────────────────────────────────────────────
function preparer(options) {
  const debut = page.indexOf('async function adminRpc(nom, parametres)');
  const fin = page.indexOf('/**\n * Ouvre un formulaire modal.');
  assert.ok(debut > -1 && fin > debut);
  const appels = [];
  const bac = {
    APP: { supabase: { rpc: async (nom, params) => { appels.push([nom, params]); return options.reponses.shift(); } } },
    window: { confirm: () => options.confirme },
  };
  vm.createContext(bac);
  vm.runInContext(page.slice(debut, fin) + '\nthis.adminRpc = adminRpc; this.adminInscrireAvecRepli = adminInscrireAvecRepli;', bac);
  return { bac, appels };
}
const table = { jeu: 'Cthulhu', creneau: 'Samedi 10h' };

test('inscription : succès direct', async () => {
  const { bac, appels } = preparer({ reponses: [{ data: { ok: true }, error: null }], confirme: true });
  assert.match(await bac.adminInscrireAvecRepli(table, 'Éloïse', ''), /est inscrit·e/);
  assert.equal(appels.length, 1);
  assert.equal(appels[0][1].p_attente, false);
  assert.equal(appels[0][1].p_email, '', 'adresse vide transmise telle quelle : la base fabrique l\'adresse factice');
});

test('table complète : propose la liste d\'attente, et n\'ajoute en attente que si l\'admin accepte', async () => {
  const pleine = { data: { error: 'Table complète (5/5)', complete: true }, error: null };
  const accepte = preparer({ reponses: [pleine, { data: { ok: true }, error: null }], confirme: true });
  assert.match(await accepte.bac.adminInscrireAvecRepli(table, 'Éloïse', 'e@exemple.org'), /liste d'attente/);
  assert.equal(accepte.appels.length, 2);
  assert.equal(accepte.appels[1][1].p_attente, true);

  const refuse = preparer({ reponses: [pleine], confirme: false });
  await assert.rejects(() => refuse.bac.adminInscrireAvecRepli(table, 'Éloïse', ''), /personne n'a été ajouté/);
  assert.equal(refuse.appels.length, 1, 'aucun second appel : jamais de dépassement');
});

test('une autre erreur (doublon sur le créneau, par exemple) est affichée telle quelle, sans liste d\'attente proposée', async () => {
  const { bac, appels } = preparer({ reponses: [{ data: { error: 'Déjà inscrit·e sur ce créneau' }, error: null }], confirme: true });
  await assert.rejects(() => bac.adminInscrireAvecRepli(table, 'Éloïse', ''), /Déjà inscrit/);
  assert.equal(appels.length, 1);
});

test('refus de la base (rôle non admin) : l\'erreur remonte', async () => {
  const { bac } = preparer({ reponses: [{ data: null, error: { message: 'permission denied' } }], confirme: true });
  await assert.rejects(() => bac.adminRpc('admin_annuler_inscription', { p_id: 1 }), /permission denied/);
});

test('le panneau n\'a que des numéros dans ses onclick, et ses formulaires sont construits sans innerHTML', () => {
  assert.match(page, /onclick="adminDeplacer\(' \+ Number\(i\.id\) \+ '\)"/);
  assert.match(page, /onclick="adminAjouterJoueur\(' \+ indexTable \+ '\)"/);
  const formulaire = page.slice(page.indexOf('function adminOuvrirFormulaire('), page.indexOf('window.adminAjouterJoueur'));
  assert.doesNotMatch(formulaire, /innerHTML/);
  // les 5 actions et l'annulation d'inscription passent par les fonctions SQL
  ['admin_inscrire_joueur', 'admin_deplacer_inscription', 'admin_modifier_table', 'mj_annuler_ma_table', 'admin_annuler_inscription'].forEach((nom) => assert.ok(page.includes("'" + nom + "'"), nom));
});
