// =============================================================================
// Tests : e-mails d'annulation explicites (Worker + migration 019)
// =============================================================================
// Un joueur dont la TABLE est annulée ne doit pas recevoir le message « votre inscription a bien été annulée »
// (qui laisse croire qu'il l'a annulée lui-même). Statique (migration) + exécution du vrai Worker (aucun réseau).
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const source = lire('worker-email.js');
const loader = new Function(source.replace('export default {', 'const __worker = {') + '\nreturn { buildEmail, validateRequest, ALLOWED_EMAIL_TYPES };');
const { buildEmail, validateRequest, ALLOWED_EMAIL_TYPES } = loader();
const sansCommentaires = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const sql = sansCommentaires(lire('migrations/019_emails_annulation_motif.sql'));

// ── Worker ──────────────────────────────────────────────────────────────────────
test('Worker : les deux nouveaux types sont autorisés et exigent jeu et créneau', () => {
  assert.ok(ALLOWED_EMAIL_TYPES.includes('table_annulee'));
  assert.ok(ALLOWED_EMAIL_TYPES.includes('annulation_organisation'));
  for (const type of ['table_annulee', 'annulation_organisation']) {
    assert.match(validateRequest({ type, to: 'a@exemple.org', data: { nom: 'A' } }), /jeu, creneau requis/);
    assert.equal(validateRequest({ type, to: 'a@exemple.org', data: { nom: 'A', jeu: 'X', creneau: 'Samedi' } }), null);
  }
});

test('« table annulée » par le MJ : dit que la TABLE est annulée, par qui, et que ce n\'est pas de la faute du joueur', () => {
  const { subject, html } = buildEmail('table_annulee', { nom: 'Éloïse', jeu: 'Cthulhu', creneau: 'Samedi 10h', par: 'mj' });
  assert.match(subject, /Table annulée — Cthulhu/);
  assert.match(html, /Cette table a été annulée/);
  assert.match(html, /Le maître du jeu de cette table l'a annulée/);
  assert.match(html, /Votre inscription est donc annulée automatiquement/);
  assert.match(html, /ce n'est pas de votre fait/);
  assert.doesNotMatch(html, /Votre inscription a bien été annulée/, 'plus le message « vous avez annulé »');
});

test('« table annulée » par l\'organisation : formule adaptée', () => {
  const { html } = buildEmail('table_annulee', { jeu: 'Cthulhu', creneau: 'Samedi 10h', par: 'organisation' });
  assert.match(html, /L'équipe organisatrice a annulé cette table/);
  assert.doesNotMatch(html, /Le maître du jeu de cette table/);
});

test('« inscription annulée par l\'organisation » : précise que ce n\'est pas la personne, avec le contact de l\'association', () => {
  const { subject, html } = buildEmail('annulation_organisation', { jeu: 'Cthulhu', creneau: 'Samedi 10h' });
  assert.match(subject, /Inscription annulée par l'organisation/);
  assert.match(html, /ce n'est pas vous qui l'avez annulée/);
  assert.match(html, /mailto:la-guilde@foyerduporteau\.fr/);
});

test('l\'e-mail « annulation » d\'origine (la personne a annulé elle-même) est inchangé', () => {
  const { html } = buildEmail('annulation', { jeu: 'Cthulhu', creneau: 'Samedi 10h' });
  assert.match(html, /Votre inscription a bien été annulée/);
});

// ── Migration 019 ───────────────────────────────────────────────────────────────
test('019 : le déclencheur choisit le gabarit selon le motif, et l\'ancien comportement reste le défaut', () => {
  assert.match(sql, /v_motif := coalesce\(current_setting\('melusine\.annulation_motif', true\), ''\);/);
  assert.match(sql, /v_motif = 'table_mj' THEN\s+PERFORM send_email_via_worker\('table_annulee', NEW\.email, v_donnees \|\| jsonb_build_object\('par', 'mj'\)\);/);
  assert.match(sql, /v_motif = 'table_organisation' THEN\s+PERFORM send_email_via_worker\('table_annulee', NEW\.email, v_donnees \|\| jsonb_build_object\('par', 'organisation'\)\);/);
  assert.match(sql, /v_motif = 'organisation' THEN\s+PERFORM send_email_via_worker\('annulation_organisation', NEW\.email, v_donnees\);/);
  assert.match(sql, /ELSE\s+PERFORM send_email_via_worker\('annulation', NEW\.email, v_donnees\);/);
});

test('019 : les motifs sont posés pour la transaction seulement (set_config local), par les deux fonctions qui annulent', () => {
  const posages = sql.match(/set_config\('melusine\.annulation_motif'[\s\S]*?, true\);/g) || [];
  assert.equal(posages.length, 2, 'un posage dans mj_annuler_ma_table, un dans admin_annuler_inscription');
  assert.doesNotMatch(sql, /set_config\([^)]*, false\)/);
  assert.match(sql, /CASE WHEN lower\(trim\(coalesce\(v_table\.email_mj, ''\)\)\) = v_email THEN 'table_mj' ELSE 'table_organisation' END/);
  assert.match(sql, /set_config\('melusine\.annulation_motif', 'organisation', true\);/);
});

test('019 : les fonctions conservent leurs contrôles et leurs droits (rien de retiré)', () => {
  const table = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.mj_annuler_ma_table('));
  assert.match(table, /SECURITY DEFINER/);
  assert.match(table, /SET search_path = public, pg_temp/);
  assert.match(table, /OR public\.is_admin\(\)/);
  const inscription = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.admin_annuler_inscription('));
  assert.match(inscription, /IF NOT public\.is_admin\(\) THEN/);
  assert.doesNotMatch(sql, /GRANT|REVOKE/i, 'CREATE OR REPLACE conserve les droits existants : aucun changement de droits ici');
});

test('019 : l\'ordre « Worker d\'abord, migration ensuite » est écrit en tête de la migration ; retour arrière présent', () => {
  assert.match(lire('migrations/019_emails_annulation_motif.sql'), /ORDRE OBLIGATOIRE : 1\. copier le nouveau Worker/);
  const rb = lire('migrations/rollback/019_emails_annulation_motif_rollback.sql');
  assert.doesNotMatch(rb, /annulation_motif/);
  assert.match(rb, /CREATE OR REPLACE FUNCTION trigger_email_inscription\(\)/);
});

test('la copie de référence email-triggers.sql reflète le déclencheur à jour', () => {
  assert.match(lire('email-triggers.sql'), /melusine\.annulation_motif/);
});
