// =============================================================================
// faire-emails-compte.js — Fabrique les 6 modèles d'e-mails de COMPTE Supabase (docs/emails-compte/*.html)
// =============================================================================
// Rôle : les e-mails de compte (confirmation d'adresse, mot de passe oublié…) sont envoyés par Supabase, pas par
// le Worker. Leurs modèles sont collés à la main dans Supabase (voir docs/EMAILS_COMPTE.md). Ce script les écrit
// tous depuis UNE structure commune, avec la charte des e-mails du site (worker-email.js) : bandeau clair avec le
// logo de La Guilde, carte crème, liseré orange. Ainsi un changement de charte se fait ici, une seule fois.
//
// Les couleurs sont recopiées en dur de worker-email.js (DEFAULT_COLORS) : un e-mail ne peut pas lire theme.css.
// Les fragments {{ .ConfirmationURL }}, {{ .Token }}, {{ .Email }} et {{ .NewEmail }} sont remplis par Supabase :
// ne pas les modifier.
//
// Aucune dépendance. Usage (depuis la racine du dépôt) :   node tools/faire-emails-compte.js
// =============================================================================

const fs = require('node:fs');
const path = require('node:path');

const C = {
  bg: '#e7d3c3', cardBg: '#fbf3ec', box: '#f3e3d6', border: '#c9b3a5',
  band: '#f3e3d6', bandText: '#1d2b32', bandSub: '#36545f', fill: '#e47557',
  accent: '#7e3f37', text: '#1d2b32', muted: '#36545f', onFill: '#0d1217',
};
const LOGO = 'https://sousloeildemelusine.fr/img/logo-email.png';
const POLICE_TEXTE = "Georgia,'Times New Roman',serif";
const POLICE_TITRE = "'Cinzel',Georgia,'Times New Roman',serif";

/**
 * Construit le HTML d'un modèle.
 * @param {Object} m - { modele, objet, titre, intro, bouton?, lienEtiquette?, code?, pied }
 *   bouton : libellé du bouton (le lien est {{ .ConfirmationURL }}) ; code : affiche {{ .Token }} en gros à la place
 * @returns {string} HTML complet (un fragment collable dans le champ « Message body » de Supabase)
 */
function construire(m) {
  const bouton = m.bouton
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:24px auto"><tr>`
      + `<td bgcolor="${C.fill}" style="background:${C.fill};border-radius:8px">`
      + `<a href="{{ .ConfirmationURL }}" style="display:inline-block;padding:14px 28px;font-family:${POLICE_TEXTE};font-size:16px;font-weight:bold;color:${C.onFill};text-decoration:none">${m.bouton}</a>`
      + `</td></tr></table>`
      + `<p style="margin:0 0 8px;font-family:${POLICE_TEXTE};font-size:14px;line-height:1.6;color:${C.muted}">Le bouton ne fonctionne pas ? Copiez cette adresse dans votre navigateur :</p>`
      + `<p style="margin:0 0 20px;font-family:${POLICE_TEXTE};font-size:13px;line-height:1.5;color:${C.accent};word-break:break-all">{{ .ConfirmationURL }}</p>`
    : '';
  const code = m.code
    ? `<p style="margin:20px 0;text-align:center;font-family:'Courier New',monospace;font-size:30px;letter-spacing:6px;font-weight:bold;color:${C.text}">{{ .Token }}</p>`
    : '';
  return `<!-- Modèle Supabase « ${m.modele} ».  Objet : ${m.objet} -->\n`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.bg}" style="background:${C.bg}"><tr>`
    + `<td align="center" style="padding:24px 12px">`
    + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.cardBg}" style="width:100%;max-width:600px;background:${C.cardBg};border:1px solid ${C.border};border-radius:12px">`
    // Bandeau clair : logo + nom de la convention
    + `<tr><td bgcolor="${C.band}" style="background:${C.band};padding:20px 24px;border-radius:12px 12px 0 0">`
    + `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td valign="middle" style="padding-right:16px"><img src="${LOGO}" width="72" height="68" alt="La Guilde — Poitiers" style="display:block;border:0;width:72px;height:68px"></td>`
    + `<td valign="middle">`
    + `<div style="font-family:${POLICE_TITRE};color:${C.bandText};font-size:22px;line-height:1.25;margin:0">Sous l'Œil de Mélusine</div>`
    + `<div style="font-family:${POLICE_TEXTE};color:${C.bandSub};font-size:13px;margin:4px 0 0">Convention JDR &middot; Poitiers</div>`
    + `</td></tr></table></td></tr>`
    + `<tr><td height="3" bgcolor="${C.fill}" style="background:${C.fill};height:3px;font-size:0;line-height:0">&nbsp;</td></tr>`
    // Contenu
    + `<tr><td style="padding:28px 24px 24px;font-family:${POLICE_TEXTE};color:${C.text};font-size:15px;line-height:1.6">`
    + `<h1 style="margin:0 0 16px;font-family:${POLICE_TITRE};font-size:22px;line-height:1.3;color:${C.text}">${m.titre}</h1>`
    + `<p style="margin:0 0 16px;font-family:${POLICE_TEXTE};font-size:16px;line-height:1.6;color:${C.text}">${m.intro}</p>`
    + bouton + code
    + `<p style="margin:0;padding-top:16px;border-top:1px solid ${C.border};font-family:${POLICE_TEXTE};font-size:13px;line-height:1.6;color:${C.muted}">${m.pied}</p>`
    + `</td></tr></table></td></tr></table>\n`;
}

const MODELES = [
  { fichier: 'confirmation-inscription.html', modele: 'Confirm sign up', objet: "Confirmez votre inscription — Sous l'Œil de Mélusine",
    titre: 'Confirmez votre inscription', intro: 'Bienvenue ! Pour activer votre compte, confirmez votre adresse e-mail en cliquant sur le bouton ci-dessous.',
    bouton: 'Confirmer mon adresse e-mail', pied: "Si vous n'êtes pas à l'origine de cette demande, ignorez simplement ce message : aucun compte ne sera activé." },
  { fichier: 'mot-de-passe-oublie.html', modele: 'Reset password', objet: "Réinitialisation de votre mot de passe — Sous l'Œil de Mélusine",
    titre: 'Réinitialisation de votre mot de passe', intro: 'Vous avez demandé à changer de mot de passe. Cliquez sur le bouton ci-dessous pour en choisir un nouveau.',
    bouton: 'Choisir un nouveau mot de passe', pied: "Si vous n'avez rien demandé, ignorez ce message : votre mot de passe actuel reste valable." },
  { fichier: 'lien-de-connexion.html', modele: 'Magic link or OTP', objet: "Votre lien de connexion — Sous l'Œil de Mélusine",
    titre: 'Votre lien de connexion', intro: "Cliquez sur le bouton ci-dessous pour vous connecter. Ce lien ne fonctionne qu'une fois.",
    bouton: 'Me connecter', pied: "Si vous n'avez pas demandé ce lien, ignorez ce message." },
  { fichier: 'changement-adresse.html', modele: 'Change email address', objet: "Confirmez votre nouvelle adresse e-mail — Sous l'Œil de Mélusine",
    titre: 'Confirmez votre nouvelle adresse e-mail', intro: 'Vous avez demandé à remplacer l\'adresse {{ .Email }} par {{ .NewEmail }}. Confirmez ce changement en cliquant sur le bouton ci-dessous.',
    bouton: 'Confirmer le changement', pied: "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : votre adresse ne sera pas modifiée." },
  { fichier: 'invitation.html', modele: 'Invite user', objet: "Vous êtes invité·e — Sous l'Œil de Mélusine",
    titre: 'Vous êtes invité·e', intro: "L'équipe de la convention vous invite à créer votre compte. Cliquez sur le bouton ci-dessous pour accepter l'invitation.",
    bouton: "Accepter l'invitation", pied: "Si cette invitation ne vous est pas destinée, ignorez simplement ce message." },
  { fichier: 'reauthentification.html', modele: 'Reauthentication', objet: "Votre code de confirmation — Sous l'Œil de Mélusine",
    titre: 'Votre code de confirmation', intro: 'Saisissez ce code pour confirmer votre identité :', code: true,
    pied: "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message." },
];

if (require.main === module) {
  const dossier = path.join(__dirname, '..', 'docs', 'emails-compte');
  for (const m of MODELES) {
    fs.writeFileSync(path.join(dossier, m.fichier), construire(m));
    console.log('écrit : docs/emails-compte/' + m.fichier);
  }
}

module.exports = { construire, MODELES };
