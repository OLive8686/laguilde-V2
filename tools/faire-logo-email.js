// =============================================================================
// faire-logo-email.js — Fabrique le logo PNG utilisé dans les e-mails (img/logo-email.png)
// =============================================================================
// Rôle : les e-mails ne peuvent pas utiliser le WebP du site (Outlook l'affiche mal), il leur faut un PNG.
// On part de la version « mode sombre » du logo (bordeaux éclairci, fond transparent) parce que le logo est
// posé sur le bandeau SOMBRE de l'e-mail. Taille : 144 x 136 px, affiché à 72 x 68 px (double densité pour
// les écrans nets). À relancer si le logo change.
//
// Aucune dépendance : le script pilote Chrome ou Edge (déjà installé) avec Node 22 ou plus.
// Usage :   node tools/faire-logo-email.js [<logo>] [<fichier de sortie>]
// Défauts : node tools/faire-logo-email.js img/logo-guilde-sombre-256.webp img/logo-email.png
// =============================================================================

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const [, , logo = 'img/logo-guilde-sombre-256.webp', sortie = 'img/logo-email.png'] = process.argv;
const LARGEUR = 144;
const HAUTEUR = 136;

const candidats = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const navigateur = candidats.find((c) => fs.existsSync(c));
if (!navigateur) { console.error('Chrome ou Edge introuvable (définir CHROME_PATH).'); process.exit(1); }

const mime = /\.png$/i.test(logo) ? 'image/png' : /\.webp$/i.test(logo) ? 'image/webp' : 'image/jpeg';
const dataUrl = 'data:' + mime + ';base64,' + fs.readFileSync(logo).toString('base64');

const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9300 + Math.floor(Math.random() * 400);
const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-logo-email-'));
const chrome = spawn(navigateur, ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars',
  '--remote-debugging-port=' + port, '--user-data-dir=' + profil, 'about:blank'], { stdio: 'ignore' });

async function main() {
  let cible = null;
  for (let i = 0; i < 60 && !cible; i++) {
    await attendre(500);
    try { cible = (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find((t) => t.type === 'page'); } catch (e) { /* démarrage */ }
  }
  if (!cible) throw new Error('Chrome ne répond pas');
  const ws = new WebSocket(cible.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const attente = new Map();
  ws.addEventListener('message', (m) => { const x = JSON.parse(m.data); if (x.id && attente.has(x.id)) { attente.get(x.id)(x); attente.delete(x.id); } });
  const cmd = (method, params = {}) => new Promise((res) => { const n = ++id; attente.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });

  await cmd('Page.enable');
  await cmd('Page.navigate', { url: 'about:blank' });
  await attendre(300);
  await cmd('Emulation.setDeviceMetricsOverride', { width: LARGEUR, height: HAUTEUR, deviceScaleFactor: 1, mobile: false });
  await cmd('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });   // fond transparent
  await cmd('Runtime.evaluate', {
    expression: `document.documentElement.style.background='transparent'; document.body.style.cssText='margin:0;background:transparent';
      document.body.innerHTML='<img id="a" src="${dataUrl}" style="display:block;width:${LARGEUR}px;height:${HAUTEUR}px;object-fit:contain">'`,
  });
  await cmd('Runtime.evaluate', { awaitPromise: true, expression: `document.getElementById('a').decode()` });
  await attendre(200);
  const r = await cmd('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: LARGEUR, height: HAUTEUR, scale: 1 } });
  fs.mkdirSync(path.dirname(sortie), { recursive: true });
  fs.writeFileSync(sortie, Buffer.from(r.result.data, 'base64'));
  console.log(sortie + ' : ' + LARGEUR + 'x' + HAUTEUR + ' px, ' + fs.statSync(sortie).size + ' octets');
  ws.close();
}

main().catch((e) => { console.error('ERREUR', e.message || e); process.exitCode = 1; })
  .finally(() => { chrome.kill(); try { fs.rmSync(profil, { recursive: true, force: true }); } catch (e) { /* ignoré */ } setTimeout(() => process.exit(), 300); });
