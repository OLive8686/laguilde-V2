// =============================================================================
// Test : « Mes inscriptions » montre les zones de chargement tout de suite quand une session est mémorisée
// =============================================================================
// Pourquoi : sinon l'écran reste vide pendant le rafraîchissement de la session (constaté le 29/11/2026 : 2,7 s).
// On exécute le vrai petit script de la page avec un faux document, avec et sans session.
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'mes-inscriptions.html'), 'utf8').replace(/\r\n/g, '\n');
const debut = html.indexOf('(function() {\n    try {\n        if (!localStorage.getItem(\'melusine_session\')) return;');
const fin = html.indexOf('})();', debut) + 5;

function executer(session, stockageBloque) {
  const sections = {};
  ['sectionPresence', 'sectionMesJdr', 'sectionBenevoles', 'sectionRepas'].forEach((id) => { sections[id] = { style: { display: 'none' } }; });
  const bac = {
    document: { getElementById: (id) => sections[id] || null },
    localStorage: { getItem: () => { if (stockageBloque) throw new Error('bloqué'); return session; } },
  };
  vm.createContext(bac);
  vm.runInContext(html.slice(debut, fin), bac);
  return sections;
}

test('le script existe et vient AVANT le chargement de app.supabase.js', () => {
  assert.ok(debut > -1 && fin > debut);
  assert.ok(debut < html.indexOf('<script src="app.supabase.js'));
});

test('avec une session mémorisée : présence, tables et bénévolat sont visibles tout de suite, pas le reste', () => {
  const s = executer('{"access_token":"x"}', false);
  assert.equal(s.sectionPresence.style.display, 'block');
  assert.equal(s.sectionMesJdr.style.display, 'block');
  assert.equal(s.sectionBenevoles.style.display, 'block');
  assert.equal(s.sectionRepas.style.display, 'none', 'les sections sans zone de chargement restent cachées');
});

test('visiteur sans session : rien ne change', () => {
  const s = executer(null, false);
  Object.values(s).forEach((x) => assert.equal(x.style.display, 'none'));
});

test('stockage bloqué : aucune erreur, rien ne change', () => {
  const s = executer(null, true);
  Object.values(s).forEach((x) => assert.equal(x.style.display, 'none'));
});
