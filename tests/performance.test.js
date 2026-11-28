// =============================================================================
// Tests STATIQUES des garde-fous de la branche « chargement plus rapide » (lecture de fichiers)
// =============================================================================
// Ne lancent pas le site : ils vérifient que les règles de sécurité et de cohérence ajoutées avec les
// optimisations ne sont pas défaites par une modification ultérieure.
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const racine = path.join(__dirname, '..');
const lire = (f) => fs.readFileSync(path.join(racine, f), 'utf8');
const js = lire('app.supabase.js');

/** Extrait le contenu d'un tableau « var NOM = [ ... ];  » du fichier JS partagé. */
function tableau(nom) {
  const m = js.match(new RegExp('var ' + nom + " = \\[([^\\]]*)\\]"));
  assert.ok(m, nom + ' introuvable');
  return [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
}

test('la copie publique en liste blanche ne contient aucune colonne d\'e-mail ni de nom d\'inscrit', () => {
  for (const nom of ['COLONNES_CACHE_PROGRAMME', 'COLONNES_CACHE_CRENEAUX']) {
    for (const colonne of tableau(nom)) {
      assert.doesNotMatch(colonne, /email|mail|tel|phone|noms_inscrits/i, nom + ' : colonne sensible « ' + colonne + ' »');
    }
  }
});

test('la copie publique n\'est sauvegardée que si toutes les requêtes publiques ont réussi', () => {
  assert.match(js, /var publicOk = results\.slice\(0, privateStart\)\.every\(/);
  assert.match(js, /if \(publicOk\) savePublicCache\(allData\)/);
});

test('la copie publique n\'est jamais lue pour un utilisateur connecté', () => {
  assert.match(js, /function readPublicCache\(\) \{\s*if \(currentUser \|\| _accessToken\) return null;/);
});

test('les pages dont l\'accès dépend du rôle attendent la vérification de session', () => {
  const m = js.match(/var PAGES_SELON_ROLE = \[([^\]]*)\]/);
  assert.ok(m);
  for (const page of ['admin.html', 'espace-mj.html', 'mes-inscriptions.html']) assert.ok(m[1].includes(page), page + ' doit attendre le rôle réel');
});

test('un seul rafraîchissement de session à la fois (jeton de rafraîchissement à usage unique)', () => {
  assert.match(js, /var _refreshEnCours = null;/);
  assert.match(js, /_refreshSessionImpl\(\)\.then\(/);
});

test('toutes les pages chargent la même version de app.supabase.js que le préchargement', () => {
  const dansPrefetch = /'app\.supabase\.js\?v=(\d+)'\]/.exec(js)[1];
  for (const f of fs.readdirSync(racine).filter((x) => x.endsWith('.html') && x !== 'index.2026.html')) {
    const m = /app\.supabase\.js\?v=(\d+)/.exec(lire(f));
    if (m) assert.equal(m[1], dansPrefetch, f + ' : version de app.supabase.js différente du préchargement');
  }
});

test('toutes les pages chargent la même version de styles.css que le préchargement', () => {
  const dansPrefetch = /'styles\.css\?v=(\d+)'/.exec(js)[1];
  for (const f of fs.readdirSync(racine).filter((x) => x.endsWith('.html') && x !== 'index.2026.html')) {
    const m = /styles\.css\?v=(\d+)/.exec(lire(f));
    if (m) assert.equal(m[1], dansPrefetch, f + ' : version de styles.css différente du préchargement');
  }
});

test('la page Bénévoles n\'affiche pas de places inventées quand la liste des bénévoles est illisible', () => {
  assert.match(lire('app.supabase.js'), /benevoles_erreur: !!\(results\[4\] && results\[4\]\.error\)/);
  assert.match(lire('benevoles.html'), /if \(!allData \|\| allData\.benevoles_erreur\)/);
});

test('toutes les pages chargent la même version de edition.js que le préchargement', () => {
  const dansPrefetch = /'edition\.js\?v=(\d+)'/.exec(js)[1];
  for (const f of fs.readdirSync(racine).filter((x) => x.endsWith('.html') && x !== 'index.2026.html')) {
    const m = /edition\.js\?v=(\d+)/.exec(lire(f));
    if (m) assert.equal(m[1], dansPrefetch, f + ' : version de edition.js différente du préchargement');
  }
});

test('mention « e-mails pas encore activés » : drapeau dans edition.js, message après inscription et sur Mes inscriptions', () => {
  assert.match(lire('edition.js'), /emailsActifs: false,/);
  assert.match(js, /function mentionEmails\(\)/);
  assert.equal((lire('benevoles.html').match(/mentionEmails\(\)/g) || []).length, 2, 'les deux messages de confirmation bénévole');
  const mes = lire('mes-inscriptions.html');
  assert.match(mes, /id="emailsInactifs"/);
  assert.match(mes, /window\.EDITION\.emailsActifs === false\) \{\s*\/\/ Envoi des e-mails non réactivé/);
});

// ── Retrait du rideau et interrupteurs d'ouverture ──

test('le rideau d\'accès est retiré : plus de acces.js, plus de référence dans les pages', () => {
  assert.ok(!fs.existsSync(path.join(racine, 'acces.js')), 'acces.js doit être supprimé');
  for (const f of fs.readdirSync(racine).filter((x) => x.endsWith('.html'))) {
    assert.doesNotMatch(lire(f), /acces\.js|MelusineAcces|formAcces/, f + ' référence encore le rideau');
  }
});

test('seules les pages d\'administration et personnelles restent hors des moteurs de recherche', () => {
  const noindex = fs.readdirSync(racine).filter((x) => x.endsWith('.html') && /name="robots" content="noindex"/.test(lire(x))).sort();
  assert.deepEqual(noindex, ['admin.html', 'mes-inscriptions.html']);
});

test('les interrupteurs d\'ouverture sont tous fermés sauf décision contraire (propositions, tables, repas)', () => {
  const edition = lire('edition.js');
  for (const nom of ['propositionsTables', 'inscriptionsTables', 'repas']) {
    assert.match(edition, new RegExp(nom + ': false'), nom + ' doit valoir false jusqu\'à son ouverture');
  }
});

test('chaque interrupteur est branché : un bouton fermé est remplacé par un texte « bientôt »', () => {
  assert.match(js, /function ouvert\(nom\)/);
  assert.match(js, /return defauts\[nom\] === true;/);   // prudent : inconnu = fermé (comportement détaillé dans migration-008.test.js)
  assert.match(lire('programme.html'), /ouvert\('propositionsTables'\)/);
  assert.match(lire('programme.html'), /Les propositions de tables ouvriront bientôt\./);
  assert.match(lire('programme.html'), /ouvert\('inscriptionsTables'\)/);
  assert.match(lire('espace-mj.html'), /ouvert\('propositionsTables'\)/);
  assert.match(lire('espace-mj.html'), /Les propositions de tables ouvriront bientôt\./);
  assert.match(lire('infos.html'), /ouvert\('repas'\)/);
});

// ── Page d'accueil (ex-maquette accueil-2027) ──

test('l\'accueil est la vraie page d\'accueil : plus de maquette, menu complet, cartes liées aux interrupteurs', () => {
  assert.ok(!fs.existsSync(path.join(racine, 'accueil-2027.html')), 'accueil-2027.html doit avoir disparu');
  const accueil = lire('index.html');
  assert.doesNotMatch(accueil, /maquette-tag|MAQUETTE|accueil-2027/, 'aucune trace de la maquette');
  assert.doesNotMatch(accueil, /name="robots"/, 'l\'accueil doit être indexable');
  for (const lien of ['programme.html', 'infos.html', 'benevoles.html']) assert.ok(accueil.includes('href="' + lien + '"'), 'menu : ' + lien);
  for (const id of ['texteJouer', 'texteAnimer', 'goAnimer', 'texteBenevoles', 'goBenevoles']) assert.ok(accueil.includes('id="' + id + '"'), id);
  assert.match(accueil, /ouvert\('inscriptionsTables'\)/);
  assert.match(accueil, /ouvert\('propositionsTables'\)/);
  assert.match(accueil, /ouvert\('benevoles'\)/);
  assert.match(accueil, /id="texteAnimer">Les propositions de tables ouvriront bientôt\./, 'par défaut (sans JavaScript) rien d\'ouvert n\'est promis');
});

test('le programme vide ne propose que ce qui est ouvert (plus de lien « proposer une table » quand c\'est fermé)', () => {
  const p = lire('programme.html');
  assert.match(p, /function suiteProgrammeVide\(\)/);
  assert.match(p, /if \(ouvert\('benevoles'\)\) ouvertes\.push\(lienBenevoles\);/);
  assert.match(p, /if \(ouvert\('propositionsTables'\)\) ouvertes\.push\(lienPropositions\);/);
  assert.doesNotMatch(p, /ou <a href="espace-mj\.html"/, 'le lien vers l\'espace MJ ne doit plus être écrit en dur dans le texte');
});

test('la page Infos ne promet une inscription (tables, repas) que quand elle est ouverte', () => {
  const i = lire('infos.html');
  assert.match(i, /id="lienProgrammeInfos">Voir le programme<\/a>/, 'libellé par défaut = sans promesse');
  assert.match(i, /if \(lienProgramme && ouvert\('inscriptionsTables'\)\)/);
  assert.match(i, /repasDesc'\)\.textContent = 'Repas chaud le samedi soir\.'/);
});

test('le titre du menu met « Œil » en évidence sur toutes les pages à menu (miroir du titre de l\'accueil)', () => {
  for (const f of fs.readdirSync(racine).filter((x) => x.endsWith('.html') && x !== 'index.2026.html')) {
    const html = lire(f);
    if (!html.includes('class="nav-brand"')) continue;
    assert.ok(html.includes("<span>Sous l'<em>Œil</em> de Mélusine</span>"), f + ' : titre du menu sans mise en évidence de « Œil »');
  }
  const css = lire('styles.css');
  assert.match(css, /\.nav-brand span em\{font-style:normal;color:var\(--text\)\}/, 'couleur du mot « Œil » via le jeton --text');
});
