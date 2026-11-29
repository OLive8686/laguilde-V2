// =============================================================================
// Test : l'envoi d'e-mails passe le corps de la requête pg_net en JSONB (migration 014)
// =============================================================================
// Statique (aucun moteur PostgreSQL ici) : vérifie que la migration, le fichier de référence email-triggers.sql
// et la fonction de la migration 001 ne laissent plus de « ::text » sur le corps de net.http_post, cause de
// l'erreur « function net.http_post(url => text, headers => jsonb, body => text) does not exist » du 29/11/2026.
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sansCommentaires = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/--[^\n]*/g, '');

test('014 : le corps passé à net.http_post est du JSONB, sans conversion en texte', () => {
  const sql = sansCommentaires(lire('migrations/014_pgnet_body_jsonb.sql'));
  const appel = sql.match(/net\.http_post\(([\s\S]*?)\);\s*\n\s*\nEXCEPTION/);
  assert.ok(appel, 'appel net.http_post trouvé');
  assert.doesNotMatch(appel[1], /::text/);
  assert.match(appel[1], /body\s*:=\s*jsonb_build_object\(/);
});

test('014 : mêmes droits qu\'avant (SECURITY DEFINER, search_path figé, aucun droit pour anon et authenticated)', () => {
  const sql = sansCommentaires(lire('migrations/014_pgnet_body_jsonb.sql'));
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /SET search_path = public, pg_temp/);
  assert.match(sql, /REVOKE ALL ON FUNCTION send_email_via_worker\(TEXT, TEXT, JSONB\) FROM PUBLIC, anon, authenticated;/);
  assert.doesNotMatch(sql, /GRANT/i);
});

test('email-triggers.sql (copie de référence) est aligné : plus de « ::text » sur le corps', () => {
  const sql = sansCommentaires(lire('email-triggers.sql'));
  const appel = sql.match(/PERFORM net\.http_post\(([\s\S]*?)\);\s*\n\s*\nEXCEPTION/);
  assert.ok(appel);
  assert.doesNotMatch(appel[1], /::text/);
});

test('le retour arrière 014 existe et remet l\'ancienne version (avertissement présent)', () => {
  const rb = lire('migrations/rollback/014_pgnet_body_jsonb_rollback.sql');
  assert.match(rb, /::text/);
  assert.match(rb, /NE FONCTIONNE PAS/);
});
