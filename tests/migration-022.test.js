// =============================================================================
// Tests STATIQUES de la migration 022 (interrupteur d'affichage « Restauration ») et de son branchement
// =============================================================================
// Ne valident pas le SQL (aucun moteur PostgreSQL ici) : ils vérifient que le nom de la ligne de config, la
// valeur par défaut, le panneau Admin et les pages restent d'accord entre eux, et exécutent les vraies
// fonctions du site (extraites du fichier) avec une configuration simulée.
// Lancer :   node --test "tests/*.test.js"
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sansCommentaires = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const migration = sansCommentaires(lire('migrations/022_affichage_restauration.sql'));
const retour = sansCommentaires(lire('migrations/rollback/022_affichage_restauration_rollback.sql'));
const js = lire('app.supabase.js');
const admin = lire('admin.html');
const infos = lire('infos.html');
const accueil = lire('index.html');
const mesInscriptions = lire('mes-inscriptions.html');

const CLE = 'affichage_restauration';

test('la migration crée la ligne « masquée » sans écraser une valeur existante ; le retour arrière la supprime', () => {
  assert.match(migration, /INSERT INTO public\.config \(cle, valeur\)/);
  assert.match(migration, new RegExp("SELECT '" + CLE + "', 'non'"));
  assert.match(migration, new RegExp("WHERE NOT EXISTS \\(SELECT 1 FROM public\\.config WHERE cle = '" + CLE + "'\\)"));
  assert.doesNotMatch(migration, /\b(UPDATE|DELETE|DROP|ALTER)\b/i, 'la migration ne fait qu\'ajouter une ligne');
  assert.match(retour, new RegExp("DELETE FROM public\\.config WHERE cle = '" + CLE + "'"));
});

test('le nom de l\'interrupteur est identique dans la migration, le site et le panneau Admin', () => {
  const dansJs = /var CLES_AFFICHAGE = \{([^}]*)\}/.exec(js);
  assert.ok(dansJs, 'CLES_AFFICHAGE introuvable dans app.supabase.js');
  assert.match(dansJs[1], new RegExp("restauration: '" + CLE + "'"));
  assert.ok(admin.includes("nom: 'restauration'"), 'le panneau Admin déclare l\'interrupteur « restauration »');
  assert.match(js, /window\.estAffiche = estAffiche;/);
  assert.match(js, /window\.CLES_AFFICHAGE = CLES_AFFICHAGE;/);
});

test('le site lit l\'interrupteur avec les données fraîches ET avec la copie du cache, repli visible sur edition.js', () => {
  assert.match(js, /appliquerAffichages\(config\);/);
  assert.match(js, /appliquerAffichages\(brut\.d\.config\);/);
  assert.match(lire('edition.js'), /affichages: \{\s+restauration: true\s+\}/, 'visible par défaut, comme avant la migration');
});

// Exécute les vraies fonctions du site avec une configuration simulée
function charge(edition) {
  const debut = js.indexOf('var CLES_AFFICHAGE = {');
  const fin = js.indexOf("// Pages dont l'accès dépend du rôle");
  assert.ok(debut > -1 && fin > debut);
  const bac = { window: { EDITION: edition } };
  vm.createContext(bac);
  vm.runInContext(js.slice(debut, fin) + '\nthis.appliquerAffichages = appliquerAffichages; this.estAffiche = estAffiche;', bac);
  return bac;
}

test('estAffiche() : « oui » affiche, tout le reste masque, la base prime sur edition.js', () => {
  const s = charge({ affichages: { restauration: true } });
  assert.equal(s.estAffiche('restauration'), true, 'sans configuration : valeur de edition.js');
  s.appliquerAffichages({ [CLE]: 'non' });
  assert.equal(s.estAffiche('restauration'), false);
  s.appliquerAffichages({ [CLE]: ' OUI ' });
  assert.equal(s.estAffiche('restauration'), true, 'espaces et majuscules tolérés');
  s.appliquerAffichages({ [CLE]: 'peut-être' });
  assert.equal(s.estAffiche('restauration'), false, 'toute autre valeur masque');
  s.appliquerAffichages({ [CLE]: '' });
  assert.equal(s.estAffiche('restauration'), false, 'valeur vide : masqué');
});

test('estAffiche() : une lecture vide ou sans la ligne GARDE l\'état connu au lieu de réafficher', () => {
  const s = charge({ affichages: { restauration: true } });
  s.appliquerAffichages({ [CLE]: 'non' });
  s.appliquerAffichages({});            // lecture échouée ou sans la ligne
  s.appliquerAffichages(null);
  assert.equal(s.estAffiche('restauration'), false, 'les prix ne réapparaissent pas sur une lecture ratée');
});

test('estAffiche() : sans edition.js ou sans la clé, visible (comportement d\'avant) ; edition.js peut masquer', () => {
  assert.equal(charge(undefined).estAffiche('restauration'), true);
  assert.equal(charge({}).estAffiche('restauration'), true);
  assert.equal(charge({ affichages: { restauration: false } }).estAffiche('restauration'), false);
});

test('page Infos : section masquée dès le chargement, et menu, prix, intro et repas ne sont pas écrits si masquée', () => {
  assert.match(infos, /<section class="section section-dark" id="restauration" style="display:none">/);
  assert.match(infos, /function afficherSectionRestauration\(\)/);
  assert.match(infos, /var restaurationVisible = afficherSectionRestauration\(\);/);
  assert.match(infos, /if \(restaurationVisible\) renderRestauration\(allData\.restauration \|\| null\);/);
  assert.match(infos, /if \(restaurationVisible\) renderRepas\(allData\);/);
  assert.match(infos, /appliquerAffichages\(results\[0\]\);/, 'le chemin de repli lit aussi l\'interrupteur');
  assert.match(infos, /if \(afficherSectionRestauration\(\)\) renderRestauration\(results\[1\]\);/);
  assert.match(infos, /if \(c\.restauration_intro && estAffiche\('restauration'\)\)/, 'l\'intro (qui peut citer des prix) n\'est pas écrite si masquée');
});

test('l\'accueil ne cite la restauration que si la section est affichée ; « Mes inscriptions » ne renvoie pas vers une section masquée', () => {
  assert.match(accueil, /<span id="libelleLienInfos">Lieu et dates<\/span>/);
  assert.match(accueil, /estAffiche\('restauration'\) \? 'Lieu, dates et restauration' : 'Lieu et dates'/);
  assert.match(mesInscriptions, /\(estAffiche\('restauration'\) \? ' <a href="infos\.html#restauration"/);
});

test('le panneau Admin lit l\'état réel, demande confirmation, signale une ligne absente et le repas ouvert sans section', () => {
  assert.match(admin, /<div id="adminAffichages"><\/div>/);
  assert.match(admin, /async function loadAffichagesAdmin\(\)/);
  assert.match(admin, /\.in\('cle', cles\.concat\(\[CLES_OUVERTURE\.repas\]\)\)/);
  assert.match(admin, /window\.changerAffichage = async function\(nom, afficher\)/);
  assert.match(admin, /if \(!confirm\(question\)\) return;/);
  assert.match(admin, /\.update\(\{ valeur: afficher \? 'oui' : 'non' \}\)/);
  assert.match(admin, /data\.length === 0\) throw new Error\('Modification non enregistrée : interrupteur absent \(migration 022/);
  assert.match(admin, /appliquer la migration 022 avant de les utiliser/);
  assert.match(admin, /l\\'inscription au repas est ouverte, mais la section Restauration est masquée/);
  assert.match(admin, /loadRolesAdmin\(\);\s+loadAffichagesAdmin\(\);/);
  assert.match(admin, /loadOuverturesAdmin\(\);\s+loadAffichagesAdmin\(\);/, 'l\'avertissement se met à jour quand on ouvre le repas');
});

test('les numéros de version du cache ont été relevés partout (edition.js et app.supabase.js)', () => {
  for (const page of ['admin', 'benevoles', 'espace-mj', 'index', 'infos', 'mes-inscriptions', 'programme']) {
    const html = lire(page + '.html');
    assert.match(html, /edition\.js\?v=6/, page + ' : edition.js?v=6');
    assert.match(html, /app\.supabase\.js\?v=16/, page + ' : app.supabase.js?v=16');
  }
  assert.match(js, /'edition\.js\?v=6', 'app\.supabase\.js\?v=16'/, 'liste de préchargement');
});
