// =============================================================================
// faire-qr.js — Fabrique un QR code (fichier SVG) qui pointe vers le site
// =============================================================================
// Rôle : produire img/qr-site.svg, un QR code vectoriel (net à toute taille, donc bon pour
// l'impression) qui ouvre le site. À relancer si le domaine change.
//
// Aucune dépendance : l'encodeur QR est écrit ici (mode octets, correction d'erreurs niveau M,
// versions 1 à 10, soit jusqu'à 213 caractères — largement assez pour une adresse de page).
//
// Usage :   node tools/faire-qr.js [<adresse>] [<fichier de sortie>]
// Défauts : adresse = https://<contenu du fichier CNAME>/   sortie = img/qr-site.svg
// Exemple : node tools/faire-qr.js https://sousloeildemelusine.fr/programme.html img/qr-programme.svg
//
// Niveau de correction M : ~15 % du code peut être abîmé ou masqué (pli d'affiche, tache) et il
// se lit encore. Pas de logo au centre : il ne ferait que réduire cette marge.
//
// Fiabilité : l'encodeur est testé (tests/qr.test.js) sur des valeurs de référence publiées de
// la norme, mais un test automatique ne remplace pas de SCANNER le résultat avec un téléphone
// avant d'imprimer.
// =============================================================================

const fs = require('node:fs');
const path = require('node:path');

// --- Tables de la norme (niveau de correction M uniquement) ---
// Pour chaque version (index 0 = version 1) :
//   ecPerBlock   : mots de correction d'erreurs par bloc
//   blocks       : liste de [nombre de blocs, mots de données par bloc]
//   alignment    : positions des motifs d'alignement (vide pour la version 1)
const VERSIONS_M = [
  { ecPerBlock: 10, blocks: [[1, 16]], alignment: [] },
  { ecPerBlock: 16, blocks: [[1, 28]], alignment: [6, 18] },
  { ecPerBlock: 26, blocks: [[1, 44]], alignment: [6, 22] },
  { ecPerBlock: 18, blocks: [[2, 32]], alignment: [6, 26] },
  { ecPerBlock: 24, blocks: [[2, 43]], alignment: [6, 30] },
  { ecPerBlock: 16, blocks: [[4, 27]], alignment: [6, 34] },
  { ecPerBlock: 18, blocks: [[4, 31]], alignment: [6, 22, 38] },
  { ecPerBlock: 22, blocks: [[2, 38], [2, 39]], alignment: [6, 24, 42] },
  { ecPerBlock: 22, blocks: [[3, 36], [2, 37]], alignment: [6, 26, 46] },
  { ecPerBlock: 26, blocks: [[4, 43], [1, 44]], alignment: [6, 28, 50] },
];

/** Nombre total de mots de données d'une version (niveau M). */
function dataCapacityWords(version) {
  return VERSIONS_M[version - 1].blocks.reduce((sum, [count, words]) => sum + count * words, 0);
}

// --- Arithmétique de Reed-Solomon (corps de Galois à 256 éléments) ---
// Les QR codes ajoutent des mots de correction calculés avec ce corps ; le polynôme réducteur
// 0x11D est celui imposé par la norme.
const EXP_TABLE = new Array(512);
const LOG_TABLE = new Array(256);
(function buildGaloisTables() {
  let value = 1;
  for (let i = 0; i < 255; i++) {
    EXP_TABLE[i] = value;
    LOG_TABLE[value] = i;
    value <<= 1;
    if (value & 0x100) value ^= 0x11d;
  }
  // Doublé pour éviter un modulo 255 dans la multiplication
  for (let i = 255; i < 512; i++) EXP_TABLE[i] = EXP_TABLE[i - 255];
})();

/** Multiplication dans le corps de Galois. */
function gfMultiply(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP_TABLE[LOG_TABLE[a] + LOG_TABLE[b]];
}

/**
 * Calcule les mots de correction d'erreurs d'un bloc de données.
 * @param {number[]} data - Mots de données du bloc (0-255)
 * @param {number} ecLength - Nombre de mots de correction voulus
 * @returns {number[]} Les ecLength mots de correction
 */
function reedSolomonRemainder(data, ecLength) {
  // Polynôme générateur : produit des (x - alpha^i) pour i de 0 à ecLength-1
  let generator = [1];
  for (let i = 0; i < ecLength; i++) {
    const next = new Array(generator.length + 1).fill(0);
    for (let j = 0; j < generator.length; j++) {
      next[j] ^= generator[j];
      next[j + 1] ^= gfMultiply(generator[j], EXP_TABLE[i]);
    }
    generator = next;
  }
  // Division polynomiale : le reste est le résultat
  const remainder = new Array(ecLength).fill(0);
  for (const word of data) {
    const factor = word ^ remainder.shift();
    remainder.push(0);
    for (let i = 0; i < ecLength; i++) {
      remainder[i] ^= gfMultiply(generator[i + 1], factor);
    }
  }
  return remainder;
}

// --- Préparation des mots (données + correction, entrelacés) ---

/**
 * Transforme le texte en suite de mots de données (en-tête mode octets, longueur, octets UTF-8,
 * terminateur, bourrage), pour la plus petite version qui le contient.
 * @param {string} text - Texte à encoder (ici une adresse web)
 * @returns {{version: number, words: number[]}} Version choisie et mots de données complets
 */
function buildDataWords(text) {
  const bytes = Array.from(Buffer.from(text, 'utf8'));
  for (let version = 1; version <= VERSIONS_M.length; version++) {
    const lengthBits = version <= 9 ? 8 : 16;
    const capacityBits = dataCapacityWords(version) * 8;
    if (4 + lengthBits + bytes.length * 8 > capacityBits) continue;

    const bits = [];
    const pushBits = (value, count) => {
      for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    };
    pushBits(0b0100, 4);                 // mode « octets »
    pushBits(bytes.length, lengthBits);
    bytes.forEach((byte) => pushBits(byte, 8));
    pushBits(0, Math.min(4, capacityBits - bits.length)); // terminateur
    while (bits.length % 8 !== 0) bits.push(0);

    const words = [];
    for (let i = 0; i < bits.length; i += 8) {
      words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    }
    // Bourrage alterné imposé par la norme jusqu'à remplir la capacité
    for (let pad = 0xec; words.length < dataCapacityWords(version); pad ^= 0xec ^ 0x11) {
      words.push(pad);
    }
    return { version, words };
  }
  throw new Error('Adresse trop longue pour ce générateur (maximum 213 caractères).');
}

/**
 * Découpe les mots de données en blocs, ajoute la correction d'erreurs de chaque bloc, puis
 * entrelace le tout (un mot de chaque bloc à tour de rôle) comme l'exige la norme.
 * @param {number} version - Version du QR (1 à 10)
 * @param {number[]} dataWords - Mots de données complets
 * @returns {number[]} Suite finale de mots à dessiner
 */
function interleaveWithErrorCorrection(version, dataWords) {
  const { ecPerBlock, blocks } = VERSIONS_M[version - 1];
  const dataBlocks = [];
  let offset = 0;
  for (const [count, size] of blocks) {
    for (let i = 0; i < count; i++) {
      dataBlocks.push(dataWords.slice(offset, offset + size));
      offset += size;
    }
  }
  const ecBlocks = dataBlocks.map((block) => reedSolomonRemainder(block, ecPerBlock));

  const result = [];
  const longest = Math.max(...dataBlocks.map((block) => block.length));
  for (let i = 0; i < longest; i++) {
    for (const block of dataBlocks) if (i < block.length) result.push(block[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const block of ecBlocks) result.push(block[i]);
  }
  return result;
}

// --- Dessin de la matrice ---

/** Renvoie le bit n d'un nombre (0 ou 1). */
function bitAt(value, n) {
  return (value >>> n) & 1;
}

/**
 * Calcule les 15 bits d'information de format (niveau M + numéro de masque), avec la
 * correction BCH et le masque 0x5412 de la norme.
 * @param {number} mask - Numéro de masque (0 à 7)
 * @returns {number} Valeur sur 15 bits
 */
function formatBits(mask) {
  const data = (0b00 << 3) | mask; // 00 = niveau M
  let remainder = data;
  for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  return ((data << 10) | remainder) ^ 0x5412;
}

/** Calcule les 18 bits d'information de version (versions 7 et plus). */
function versionBits(version) {
  let remainder = version;
  for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  return (version << 12) | remainder;
}

/** Prédicat de chaque masque : vrai si le module (x, y) doit être inversé. */
const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/**
 * Construit la matrice complète du QR code.
 * @param {number} version - Version (1 à 10)
 * @param {number[]} words - Mots finaux (données + correction entrelacés)
 * @returns {boolean[][]} Matrice [ligne][colonne], true = module sombre
 */
function buildMatrix(version, words) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));

  const setFunction = (x, y, dark) => {
    modules[y][x] = dark;
    isFunction[y][x] = true;
  };

  // Lignes de synchronisation (dessinées AVANT les repères : ceux-ci les recouvrent aux coins)
  for (let i = 0; i < size; i++) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }

  // Motifs de repérage (3 coins) avec leur marge claire
  const drawFinder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        setFunction(x, y, distance !== 2 && distance !== 4);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  // Motifs d'alignement (sauf ceux qui chevaucheraient un motif de repérage)
  const positions = VERSIONS_M[version - 1].alignment;
  const last = positions.length - 1;
  positions.forEach((cy, row) => {
    positions.forEach((cx, col) => {
      const onFinder = (row === 0 && col === 0) || (row === 0 && col === last) || (row === last && col === 0);
      if (onFinder) return;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFunction(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    });
  });

  // Information de version (versions 7 et plus), deux copies
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(a, b, bitAt(bits, i) === 1);
      setFunction(b, a, bitAt(bits, i) === 1);
    }
  }

  // Information de format : on réserve la place maintenant (valeur provisoire, masque 0),
  // elle est réécrite une fois le meilleur masque choisi.
  const drawFormat = (mask) => {
    const bits = formatBits(mask);
    for (let i = 0; i <= 5; i++) setFunction(8, i, bitAt(bits, i) === 1);
    setFunction(8, 7, bitAt(bits, 6) === 1);
    setFunction(8, 8, bitAt(bits, 7) === 1);
    setFunction(7, 8, bitAt(bits, 8) === 1);
    for (let i = 9; i < 15; i++) setFunction(14 - i, 8, bitAt(bits, i) === 1);
    for (let i = 0; i < 8; i++) setFunction(size - 1 - i, 8, bitAt(bits, i) === 1);
    for (let i = 8; i < 15; i++) setFunction(8, size - 15 + i, bitAt(bits, i) === 1);
    setFunction(8, size - 8, true); // module sombre fixe
  };
  drawFormat(0);

  // Placement des mots en zigzag, par colonnes de 2 modules, de droite à gauche
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // la colonne de synchronisation est sautée
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && bitIndex < words.length * 8) {
          modules[y][x] = bitAt(words[bitIndex >>> 3], 7 - (bitIndex & 7)) === 1;
          bitIndex++;
        }
      }
    }
  }

  // Choix du masque : celui qui donne la plus faible pénalité (motifs difficiles à lire)
  const applyMask = (mask) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!isFunction[y][x] && MASKS[mask](x, y)) modules[y][x] = !modules[y][x];
      }
    }
  };
  let bestMask = 0;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(mask);
    drawFormat(mask);
    const penalty = computePenalty(modules);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
    }
    applyMask(mask); // le masque est son propre inverse : on revient à l'état de départ
  }
  applyMask(bestMask);
  drawFormat(bestMask);
  return modules;
}

/**
 * Note de « difficulté de lecture » d'une matrice (4 règles de la norme, simplifiées pour la
 * règle des motifs de repérage). Un score bas est meilleur ; n'importe quel masque reste
 * lisible, le score ne sert qu'à choisir le plus confortable.
 * @param {boolean[][]} modules - Matrice à noter
 * @returns {number} Pénalité
 */
function computePenalty(modules) {
  const size = modules.length;
  let penalty = 0;

  // Règle 1 : séries de 5 modules identiques ou plus, en ligne et en colonne
  for (let a = 0; a < size; a++) {
    for (const horizontal of [true, false]) {
      let run = 1;
      for (let b = 1; b < size; b++) {
        const current = horizontal ? modules[a][b] : modules[b][a];
        const previous = horizontal ? modules[a][b - 1] : modules[b - 1][a];
        if (current === previous) {
          run++;
          if (run === 5) penalty += 3;
          else if (run > 5) penalty += 1;
        } else {
          run = 1;
        }
      }
    }
  }

  // Règle 2 : blocs de 2x2 modules identiques
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const color = modules[y][x];
      if (color === modules[y][x + 1] && color === modules[y + 1][x] && color === modules[y + 1][x + 1]) {
        penalty += 3;
      }
    }
  }

  // Règle 3 : motif 1:1:3:1:1 sombre-clair-sombre-sombre-sombre-clair-sombre (ressemble à un repère)
  const finderLike = [true, false, true, true, true, false, true];
  for (let a = 0; a < size; a++) {
    for (let b = 0; b <= size - 7; b++) {
      for (const horizontal of [true, false]) {
        const matches = finderLike.every((dark, i) => (horizontal ? modules[a][b + i] : modules[b + i][a]) === dark);
        if (matches) penalty += 40;
      }
    }
  }

  // Règle 4 : équilibre sombre/clair (idéal : 50 %)
  let darkCount = 0;
  for (const row of modules) for (const cell of row) if (cell) darkCount++;
  const percent = (darkCount * 100) / (size * size);
  penalty += Math.floor(Math.abs(percent - 50) / 5) * 10;

  return penalty;
}

// --- API publique du module ---

/**
 * Encode un texte en matrice de QR code.
 * @param {string} text - Texte à encoder
 * @returns {boolean[][]} Matrice carrée, true = module sombre
 */
function encodeQr(text) {
  const { version, words } = buildDataWords(text);
  return buildMatrix(version, interleaveWithErrorCorrection(version, words));
}

/**
 * Transforme une matrice en fichier SVG (noir sur fond blanc, marge de 4 modules exigée par la
 * norme : sans elle certains lecteurs ne détectent pas le code).
 * @param {boolean[][]} modules - Matrice à dessiner
 * @returns {string} Contenu du fichier SVG
 */
function matrixToSvg(modules) {
  const margin = 4;
  const total = modules.length + margin * 2;
  // Un seul tracé : une ligne horizontale par série de modules sombres consécutifs
  const segments = [];
  modules.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) { x++; continue; }
      let end = x;
      while (end < row.length && row[end]) end++;
      segments.push(`M${x + margin} ${y + margin}h${end - x}v1h-${end - x}z`);
      x = end;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR code du site">`
    + `<rect width="${total}" height="${total}" fill="#fff"/>`
    + `<path d="${segments.join('')}" fill="#000"/></svg>\n`;
}

module.exports = { encodeQr, matrixToSvg, reedSolomonRemainder, formatBits, versionBits, buildDataWords };

// --- Ligne de commande ---
if (require.main === module) {
  const racine = path.join(__dirname, '..');
  const domaine = fs.readFileSync(path.join(racine, 'CNAME'), 'utf8').trim();
  const [, , adresse = `https://${domaine}/`, sortie = path.join(racine, 'img', 'qr-site.svg')] = process.argv;

  // On n'encode que des adresses https : un QR vers autre chose serait une surprise à l'impression
  if (!/^https:\/\/[^\s"'<>]+$/.test(adresse)) {
    console.error('Adresse refusée : il faut une adresse https:// sans espace.');
    process.exit(1);
  }
  const modules = encodeQr(adresse);
  fs.writeFileSync(sortie, matrixToSvg(modules));
  console.log(`QR code de ${adresse} écrit dans ${sortie} (${modules.length}x${modules.length} modules)`);
}
