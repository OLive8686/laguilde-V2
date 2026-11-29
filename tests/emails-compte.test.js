// =============================================================================
// Tests des modèles d'e-mails de compte Supabase (docs/emails-compte/*.html) : lecture de fichiers
// =============================================================================
// Ces modèles sont collés à la main dans Supabase (Authentication → Emails → Templates). Les tests
// vérifient qu'ils contiennent bien la variable que Supabase doit remplir et qu'il ne reste pas
// de texte anglais d'origine. Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dossier = path.join(__dirname, '..', 'docs', 'emails-compte');
const modeles = fs.readdirSync(dossier).filter((f) => f.endsWith('.html'));

test('les 6 modèles attendus existent', () => {
  assert.deepEqual(modeles.sort(), [
    'changement-adresse.html', 'confirmation-inscription.html', 'invitation.html',
    'lien-de-connexion.html', 'mot-de-passe-oublie.html', 'reauthentification.html',
  ]);
});

test('chaque modèle contient la variable que Supabase doit remplir (lien ou code)', () => {
  for (const f of modeles) {
    const html = fs.readFileSync(path.join(dossier, f), 'utf8');
    const attendu = f === 'reauthentification.html' ? '{{ .Token }}' : '{{ .ConfirmationURL }}';
    assert.ok(html.includes(attendu), f + ' doit contenir ' + attendu);
  }
});

test('aucun texte anglais d\'origine ne subsiste', () => {
  for (const f of modeles) {
    const html = fs.readFileSync(path.join(dossier, f), 'utf8');
    for (const anglais of ['Confirm your', 'Follow this link', 'Reset Password', 'Magic Link', 'Click here', 'Change Email']) {
      assert.ok(!html.includes(anglais), f + ' contient « ' + anglais + ' »');
    }
    assert.match(html, /Sous l'Œil de Mélusine/, f + ' doit porter le nom de la convention');
  }
});

test('aucun secret ni adresse personnelle dans les modèles', () => {
  for (const f of modeles) {
    const html = fs.readFileSync(path.join(dossier, f), 'utf8');
    assert.doesNotMatch(html, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/, f + ' ne doit contenir aucune adresse e-mail en dur');
  }
});
