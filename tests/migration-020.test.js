// =============================================================================
// Test : toute fonction SECURITY DEFINER du dépôt a un search_path figé, soit dans sa définition, soit par la migration 020
// =============================================================================
// Garde-fou pour l'avenir : si quelqu'un ajoute une fonction SECURITY DEFINER sans « SET search_path », ce test
// échoue tant qu'elle n'est pas corrigée (règle du projet : CLAUDE.md, section sécurité).
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const racine = path.join(__dirname, '..');
const lire = (f) => fs.readFileSync(path.join(racine, f), 'utf8').replace(/\r\n/g, '\n');
const m020 = lire('migrations/020_search_path_fonctions.sql');
const liste020 = [...m020.slice(m020.indexOf('ARRAY[')).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);

const fichiers = [
  ...fs.readdirSync(racine).filter((f) => f.endsWith('.sql')),
  ...fs.readdirSync(path.join(racine, 'migrations')).filter((f) => f.endsWith('.sql')).map((f) => 'migrations/' + f),
];

test('020 : la migration et son retour arrière couvrent la même liste de 13 fonctions', () => {
  assert.equal(liste020.length, 13);
  const rb = lire('migrations/rollback/020_search_path_fonctions_rollback.sql');
  const listeRb = [...rb.slice(rb.indexOf('ARRAY[')).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual(listeRb, liste020);
});

test('020 : ne modifie que le search_path (ALTER FUNCTION … SET search_path), aucune définition de fonction', () => {
  const code = m020.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  assert.match(code, /ALTER FUNCTION %s SET search_path = public, pg_temp/);
  assert.doesNotMatch(code, /CREATE OR REPLACE FUNCTION|DROP |DELETE |INSERT |UPDATE /i);
});

test('toute fonction SECURITY DEFINER du dépôt a un search_path, ou figure dans la liste de la migration 020', () => {
  const sansSearchPath = [];
  for (const f of fichiers) {
    for (const m of lire(f).matchAll(/CREATE OR REPLACE FUNCTION\s+(?:public\.)?(\w+)\s*\([^)]*\)[\s\S]*?\$\$;/gi)) {
      if (/SECURITY DEFINER/i.test(m[0]) && !/SET search_path/i.test(m[0])) sansSearchPath.push(m[1] + ' (' + f + ')');
    }
  }
  const oublies = sansSearchPath.filter((x) => !liste020.includes(x.split(' ')[0]));
  assert.deepEqual(oublies, [], 'fonction(s) SECURITY DEFINER sans search_path et absentes de la migration 020 : ' + oublies.join(', '));
});
