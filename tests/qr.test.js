// =============================================================================
// Tests du générateur de QR code (tools/faire-qr.js)
// =============================================================================
// Lancer :   node --test tests/qr.test.js        (Node 18 ou plus, aucune dépendance)
//
// Ce que ça protège :
//   - les calculs de correction d'erreurs et d'information de format, comparés à des valeurs
//     de référence publiées dans la norme (pas calculées par notre propre code) ;
//   - la structure de la matrice (3 repères, synchronisation, taille selon la version) ;
//   - un aller-retour : on relit la matrice comme le ferait un lecteur et on retrouve l'adresse.
// Ces tests ne remplacent pas un vrai scan au téléphone avant impression.
// =============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { encodeQr, matrixToSvg, reedSolomonRemainder, formatBits, versionBits, buildDataWords } = require('../tools/faire-qr.js');

test('correction d\'erreurs : vecteur de référence « HELLO WORLD » (version 1-M)', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(reedSolomonRemainder(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('information de format : niveau M + masque 0 = 101010000010010 (valeur de la norme)', () => {
  assert.equal(formatBits(0), 0b101010000010010);
});

test('information de version : version 7 = 000111110010010100 (valeur de la norme)', () => {
  assert.equal(versionBits(7), 0b000111110010010100);
});

test('taille de la matrice : 21 modules en version 1, +4 par version', () => {
  assert.equal(encodeQr('a').length, 21);
  assert.equal(buildDataWords('a'.repeat(14)).version, 1);
  assert.equal(buildDataWords('a'.repeat(15)).version, 2);
  assert.equal(encodeQr('a'.repeat(15)).length, 25);
});

test('les trois repères sont présents aux bons coins', () => {
  const modules = encodeQr('https://sousloeildemelusine.fr/');
  const size = modules.length;
  const coins = [[0, 0], [size - 7, 0], [0, size - 7]];
  for (const [x0, y0] of coins) {
    for (let dy = 0; dy < 7; dy++) {
      for (let dx = 0; dx < 7; dx++) {
        const distance = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
        assert.equal(modules[y0 + dy][x0 + dx], distance !== 2, `repère en (${x0},${y0}), module ${dx},${dy}`);
      }
    }
  }
  // Lignes de synchronisation : alternance sombre/clair entre les repères
  for (let i = 8; i < size - 8; i++) {
    assert.equal(modules[6][i], i % 2 === 0);
    assert.equal(modules[i][6], i % 2 === 0);
  }
});

test('adresse trop longue : refus explicite', () => {
  assert.throws(() => encodeQr('a'.repeat(300)), /trop longue/);
});

// Relecture de la matrice : on inverse le masque lu dans l'information de format, on
// parcourt les modules dans l'ordre de la norme et on reconstitue le texte.
test('aller-retour : la matrice relue redonne l\'adresse', () => {
  for (const texte of [
    'https://sousloeildemelusine.fr/',
    'https://sousloeildemelusine.fr/programme.html?utm_source=affiche',
    'https://sousloeildemelusine.fr/' + 'x'.repeat(150), // version 9 ou plus
  ]) {
    assert.equal(relireMatrice(encodeQr(texte)), texte);
  }
});

test('le SVG produit est un fichier SVG avec marge et fond blanc', () => {
  const svg = matrixToSvg(encodeQr('https://sousloeildemelusine.fr/'));
  assert.match(svg, /^<svg [^>]*viewBox="0 0 37 37"/); // 29 modules + 2 x 4 de marge
  assert.match(svg, /fill="#fff"/);
  assert.match(svg, /fill="#000"/);
});

test('img/qr-site.svg, s\'il existe, est à jour avec le domaine du fichier CNAME', () => {
  const racine = path.join(__dirname, '..');
  const fichier = path.join(racine, 'img', 'qr-site.svg');
  if (!fs.existsSync(fichier)) return;
  const domaine = fs.readFileSync(path.join(racine, 'CNAME'), 'utf8').trim();
  const attendu = matrixToSvg(encodeQr(`https://${domaine}/`));
  // Git peut convertir les fins de ligne (CRLF sous Windows) : on les ignore pour comparer
  assert.equal(fs.readFileSync(fichier, 'utf8').replace(/
/g, '
'), attendu, 'img/qr-site.svg est périmé : relancer node tools/faire-qr.js');
});

// --- Mini-lecteur pour le test d'aller-retour (volontairement séparé de l'encodeur) ---
function relireMatrice(modules) {
  const size = modules.length;
  const version = (size - 17) / 4;
  // Masque lu dans la première copie de l'information de format
  const positions = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  // (x, y) pour les bits 0 à 14 ; la lecture est écrite dans l'ordre de dessin de la norme
  const coords = [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]];
  void positions;
  let lu = 0;
  coords.forEach(([x, y], i) => { if (modules[y][x]) lu |= 1 << (14 - i); });
  let mask = -1;
  for (let m = 0; m < 8; m++) if (formatBits(m) === lu) mask = m;
  assert.notEqual(mask, -1, 'information de format illisible');

  const masques = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];

  // Modules de fonction : reconstitués indépendamment par zones
  const fonction = (x, y) => {
    if (x <= 8 && y <= 8) return true;
    if (x >= size - 8 && y <= 8) return true;
    if (x <= 8 && y >= size - 8) return true;
    if (x === 6 || y === 6) return true;
    if (version >= 7 && ((x >= size - 11 && y <= 5) || (y >= size - 11 && x <= 5))) return true;
    const align = { 2: [18], 3: [22], 4: [26], 5: [30], 6: [34], 7: [22, 38], 8: [24, 42], 9: [26, 46], 10: [28, 50] }[version] || [];
    const centres = [6, ...align];
    for (const cy of centres) {
      for (const cx of centres) {
        const surRepere = (cx === 6 && cy === 6) || (cx === 6 && cy === centres[centres.length - 1]) || (cy === 6 && cx === centres[centres.length - 1]);
        if (!surRepere && Math.abs(x - cx) <= 2 && Math.abs(y - cy) <= 2) return true;
      }
    }
    return false;
  };

  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (fonction(x, y)) continue;
        bits.push(modules[y][x] !== masques[mask](x, y) ? 1 : 0);
      }
    }
  }
  // Mots de données entrelacés -> on ne garde que le début, valable tant que le texte tient
  // dans le premier bloc ; au-delà on désentrelace avec la structure de la version.
  const mots = [];
  for (let i = 0; i + 7 < bits.length; i += 8) mots.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  const tables = {
    1: [[1, 16]], 2: [[1, 28]], 3: [[1, 44]], 4: [[2, 32]], 5: [[2, 43]], 6: [[4, 27]], 7: [[4, 31]],
    8: [[2, 38], [2, 39]], 9: [[3, 36], [2, 37]], 10: [[4, 43], [1, 44]],
  }[version];
  const tailles = tables.flatMap(([n, t]) => new Array(n).fill(t));
  const blocs = tailles.map(() => []);
  let curseur = 0;
  for (let i = 0; i < Math.max(...tailles); i++) {
    tailles.forEach((t, b) => { if (i < t) blocs[b].push(mots[curseur++]); });
  }
  const donnees = blocs.flat();
  const enTete = donnees[0] >>> 4;
  assert.equal(enTete, 0b0100, 'mode octets attendu');
  const longueurBits = version <= 9 ? 8 : 16;
  let flux = donnees.map((m) => m.toString(2).padStart(8, '0')).join('').slice(4);
  const longueur = parseInt(flux.slice(0, longueurBits), 2);
  flux = flux.slice(longueurBits);
  const octets = [];
  for (let i = 0; i < longueur; i++) octets.push(parseInt(flux.slice(i * 8, i * 8 + 8), 2));
  return Buffer.from(octets).toString('utf8');
}
