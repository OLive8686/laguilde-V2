// =============================================================================
// CLOUDFLARE WORKER — Envoi des e-mails transactionnels (relais MailerSend)
// =============================================================================
// Rôle : recevoir les appels de la base de données (Supabase, via pg_net) et
// envoyer l'e-mail correspondant avec l'API MailerSend. Le front du site
// n'appelle PAS ce Worker.
//
// ARCHITECTURE :
//   Trigger PostgreSQL → send_email_via_worker() → pg_net (net.http_post)
//     → CE WORKER (POST + en-tête X-Webhook-Secret) → API MailerSend → e-mail
//   (Le Worker de maintien en éveil de Supabase est un autre fichier : worker.js.)
//
// POURQUOI un Worker séparé ?
//   - la clé MailerSend reste côté serveur, jamais dans la base ni dans le front ;
//   - la base peut envoyer un e-mail sans connaître l'API du fournisseur.
//
// VARIABLES (Cloudflare → Worker « melusine-email » → Settings → Variables and Secrets) :
//   - MAILERSEND_API_KEY : clé API MailerSend (type Secret)
//   - WEBHOOK_SECRET     : secret partagé, même valeur que le secret Vault
//                          « melusine_webhook_secret » lu par la base (en-tête X-Webhook-Secret ;
//                          type Secret ; voir docs/ROTATION_WEBHOOK_SECRET.md)
//   - FROM_EMAIL         : adresse d'expédition (optionnelle ; défaut dans le code)
//
// DÉPLOIEMENT : copier ce fichier dans le Worker « melusine-email » → Deploy.
//
// SÉCURITÉ :
//   - appel refusé (403) sans le bon X-Webhook-Secret ;
//   - validation stricte du type d'e-mail et des paramètres ;
//   - CORS restreint aux origines autorisées (utile aux appels depuis un navigateur ;
//     les appels de la base n'en ont pas besoin) ;
//   - limite par IP en mémoire (peu efficace : voir ROADMAP.md, section 1.5) ;
//   - aucune donnée sensible dans les logs.
//
// TYPES D'E-MAILS SUPPORTÉS (ALLOWED_EMAIL_TYPES) :
//   - confirmation          : inscription confirmée ou liste d'attente
//   - promotion             : promotion depuis la liste d'attente
//   - annulation            : inscription annulée par la personne elle-même
//   - table_annulee         : la TABLE a été annulée (par son maître du jeu ou par l'organisation) : inscription annulée d'office
//   - annulation_organisation : inscription annulée par l'organisation (pas par la personne)
//   - accompagnant_supprime : accompagnant supprimé (+ inscriptions annulées)
//   - table_validee         : proposition de table MJ validée par l'admin
//   - table_refusee         : proposition de table MJ refusée par l'admin
//   - nouvelle_proposition, proposition_recue : propositions de tables MJ
//   - recap                 : récapitulatif des inscriptions
//   - rappel                : rappel J-3 avant la convention
// =============================================================================

// ── Origines autorisées (CORS) — identiques à worker.js ──
const ALLOWED_ORIGINS = [
  'https://sousloeildemelusine.fr',
  'https://olive8686.github.io',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
];

// ── Couleurs des e-mails — charte 2027 (thème CLAIR de theme.css) ──
// Un e-mail ne peut pas lire les variables CSS du site : chaque valeur est donc recopiée en dur depuis
// theme.css (mode clair) ; en cas de changement de charte, les mettre à jour ici. Les couleurs de TEXTE
// (accent, success, error, muted…) sont celles qui tiennent un contraste WCAG AA sur la carte crème.
// Les clés bg, cardBg, accent, text, muted, light, success, error gardent leur nom : les modèles les utilisent.
const DEFAULT_COLORS = {
  bg:       '#e7d3c3',   // Fond de page, autour de la carte (theme.css --surface-2 clair)
  cardBg:   '#fbf3ec',   // Fond de la carte (--bg clair, crème)
  box:      '#f3e3d6',   // Encadré des champs, un cran plus foncé que la carte (--surface clair)
  border:   '#c9b3a5',   // Filets (--border clair)
  band:     '#f3e3d6',   // Bandeau d'en-tête clair, derrière le logo (--surface clair)
  bandText: '#1d2b32',   // Titre dans le bandeau (--text clair)
  bandSub:  '#36545f',   // Sous-titre dans le bandeau (--text-2 clair)
  fill:     '#e47557',   // Liseré orange sous le bandeau (--accent sombre) : décoratif, jamais du texte
  accent:   '#7e3f37',   // Accent en TEXTE et liens (--accent-text clair)
  text:     '#1d2b32',   // Texte principal (--text clair)
  muted:    '#36545f',   // Texte secondaire (--text-2 clair)
  light:    '#36545f',   // Texte tertiaire : même valeur, le gris-bleu clair d'avant manquait de contraste
  success:  '#2c5844',   // Vert (--success clair)
  error:    '#85352c',   // Rouge brique (--danger clair)
};

// Logo de La Guilde (PNG, version normale, pour fond clair) : fabriqué par tools/faire-logo-email.js, publié avec le site.
// Il n'apparaît dans les e-mails qu'une fois le site publié avec ce fichier.
const LOGO_EMAIL_URL = 'https://sousloeildemelusine.fr/img/logo-email.png';

// ── Types d'emails autorisés ──
// Sécurité : on refuse tout type non listé pour éviter les abus
const ALLOWED_EMAIL_TYPES = [
  'confirmation',
  'promotion',
  'annulation',
  'table_annulee',
  'annulation_organisation',
  'accompagnant_supprime',
  'table_validee',
  'table_refusee',
  'nouvelle_proposition',
  'proposition_recue',
  'recap',
  'rappel',  // J-3 : rappel envoyé 3 jours avant la convention
];

// ── URL du site (pour les liens dans les emails) ──
const SITE_URL = 'https://sousloeildemelusine.fr/';

// Adresse de contact de l'association (publique : elle figure sur la page Confidentialité du site)
const CONTACT_ASSOCIATION = 'la-guilde@foyerduporteau.fr';

// =============================================================================
// VALEURS ANNUELLES — le SEUL bloc à modifier chaque année dans ce fichier
// =============================================================================
// À garder identique à edition.js (côté site). Les libellés (« samedi 8 mai »)
// sont calculés à partir des dates ISO : on ne saisit une date qu'une fois.
// Une valeur vide ('') MASQUE le passage de l'e-mail qui l'utilise (jamais de
// lien cassé ni d'information de l'année précédente).
const EDITION = {
  year: 2027,
  saturday: '2027-05-08',          // AAAA-MM-JJ (doit être un samedi)
  sunday:   '2027-05-09',          // AAAA-MM-JJ (doit être un dimanche)
  venueName: 'Foyer du Porteau (salle Gérard Gaschet)',
  venueCity: 'Poitiers',
  // TODO(à fournir) : horaires de l'édition, ex. 'samedi 9h-00h, dimanche 9h-17h'
  horaires: '',
  // TODO(à fournir) : page HelloAsso du repas du samedi soir 2027
  helloassoMealUrl: '',
  // TODO(à fournir) : événement Facebook 2027
  facebookEventUrl: '',
};

// Constantes dérivées (utilisées par les liens agenda et les gabarits)
const DATE_SAMEDI   = EDITION.saturday;
const DATE_DIMANCHE = EDITION.sunday;
const LIEU_NOM      = EDITION.venueName;
const LIEU_ADRESSE  = EDITION.venueCity;

const JOURS_SEMAINE = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MOIS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août',
                 'septembre', 'octobre', 'novembre', 'décembre'];

/**
 * Découpe une date ISO (calcul en UTC : pas de décalage de fuseau).
 * @param {string} iso - « AAAA-MM-JJ »
 * @returns {{jour: string, numero: number, mois: string}} ex. { jour: 'samedi', numero: 8, mois: 'mai' }
 */
function decomposeDate(iso) {
  const [annee, mois, numero] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(annee, mois - 1, numero));
  return { jour: JOURS_SEMAINE[d.getUTCDay()], numero, mois: MOIS_FR[mois - 1] };
}

/**
 * Texte des deux jours pour les e-mails, selon les jours de présence.
 * @param {string[]} jours - ex. ['samedi'], ['dimanche'] ou les deux ; vide = les deux jours
 * @returns {string} ex. « samedi 8 et dimanche 9 mai », « samedi 8 mai », « les 8 et 9 mai »
 */
function libelleJours(jours) {
  const sam = decomposeDate(EDITION.saturday);
  const dim = decomposeDate(EDITION.sunday);
  const memeMois = sam.mois === dim.mois;
  const aSam = jours.includes('samedi');
  const aDim = jours.includes('dimanche');
  if (aSam && aDim) {
    return memeMois
      ? sam.jour + ' ' + sam.numero + ' et ' + dim.jour + ' ' + dim.numero + ' ' + dim.mois
      : sam.jour + ' ' + sam.numero + ' ' + sam.mois + ' et ' + dim.jour + ' ' + dim.numero + ' ' + dim.mois;
  }
  if (aSam) return sam.jour + ' ' + sam.numero + ' ' + sam.mois;
  if (aDim) return dim.jour + ' ' + dim.numero + ' ' + dim.mois;
  return memeMois
    ? 'les ' + sam.numero + ' et ' + dim.numero + ' ' + dim.mois
    : 'les ' + sam.numero + ' ' + sam.mois + ' et ' + dim.numero + ' ' + dim.mois;
}


// =============================================================================
// HELPERS — Headers CORS
// =============================================================================

/**
 * Génère les headers CORS en vérifiant l'origine de la requête.
 * Seules les origines listées dans ALLOWED_ORIGINS sont acceptées.
 * @param {Request} request - La requête entrante
 * @returns {Object} Les headers CORS à inclure dans la réponse
 */
function getCorsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Webhook-Secret',
    'Vary': 'Origin',
  };
}


// =============================================================================
// RATE LIMITING — Protection anti-abus
// =============================================================================
// Rate limiting basique en mémoire. Attention : en production, chaque
// instance du Worker a sa propre mémoire. Pour un rate limiting plus robuste,
// utiliser Cloudflare Rate Limiting (payant) ou KV/Durable Objects.
// Pour notre usage (convention ~200 personnes), c'est largement suffisant.

/** @type {Map<string, {count: number, resetAt: number}>} */
const rateLimitMap = new Map();

/**
 * Vérifie si une IP a dépassé la limite d'envoi (10 emails / minute).
 * @param {string} ip - L'adresse IP du client
 * @returns {boolean} true si la limite est dépassée, false sinon
 */
function isRateLimited(ip) {
  const now = Date.now();
  const limit = rateLimitMap.get(ip);

  // Pas d'entrée ou fenêtre expirée → on crée/recrée
  if (!limit || now > limit.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + 60000 }); // 1 minute
    return false;
  }

  // Incrémenter le compteur
  limit.count++;
  if (limit.count > 10) {
    return true; // Limite dépassée
  }
  return false;
}


// =============================================================================
// ÉCHAPPEMENT HTML — toute valeur saisie par un utilisateur
// =============================================================================
// Les pseudos, noms de jeu, créneaux et noms d'accompagnants sont saisis par des
// utilisateurs : sans échappement, un pseudo comme <img src=x onerror=...> serait
// inséré tel quel dans le HTML de l'e-mail. Règle du fichier : toute valeur issue
// de « data » insérée dans un gabarit HTML passe par escapeHtml().
//
// Ne PAS l'appliquer :
//   - au sujet de l'e-mail (texte brut : un « &amp; » y serait affiché tel quel) ;
//   - aux liens d'agenda (déjà encodés avec encodeURIComponent) ;
//   - aux fragments HTML écrits dans ce fichier (<strong>, <a href=...>).

/**
 * Échappe les cinq caractères spéciaux du HTML pour qu'une valeur soit affichée
 * comme du texte et jamais interprétée comme du code.
 * @param {*} value - La valeur à afficher (texte, nombre, null ou undefined)
 * @returns {string} Le texte échappé ; chaîne vide pour null et undefined
 */
function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')   // en premier : sinon on échapperait les & déjà produits
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}


// =============================================================================
// TEMPLATE HTML — Construction des emails
// =============================================================================

/**
 * Construit le HTML complet d'un email avec la charte 2027 (carte crème sur fond clair, bandeau clair avec le logo).
 * Structure : bandeau "Sous l'Œil de Mélusine" + encadré titre/champs + paragraphe + pied + lien du site.
 *
 * @param {Object} options
 * @param {string} options.titreBloc    - Titre affiché dans la carte (ex: "Inscription confirmée !")
 * @param {string} options.couleurTitre - Couleur CSS du titre (ex: "#4A8B5E")
 * @param {Array}  options.champs       - Liste de { label, valeur } affichés sous le titre
 * @param {string} [options.paragraphe] - Texte libre sous la carte
 * @param {string} [options.pied]       - Petit texte en bas de l'email
 * @param {Object} [options.colors]     - Couleurs custom (écrase les défauts)
 * @returns {string} Le HTML complet de l'email
 */
function buildEmailHtml(options) {
  // Fusionner les couleurs custom avec les défauts
  const c = { ...DEFAULT_COLORS, ...(options.colors || {}) };
  const policeTexte = "Georgia,'Times New Roman',serif";
  const policeTitre = "'Cinzel',Georgia,'Times New Roman',serif";   // Cinzel seulement si le client de messagerie la connaît

  // Construction des lignes de champs (Pseudo, Table, Créneau...)
  let champsHtml = '';
  if (options.champs && options.champs.length > 0) {
    for (const champ of options.champs) {
      champsHtml += `<p style="color:${c.text};margin:0 0 8px"><strong>${escapeHtml(champ.label)} :</strong> ${escapeHtml(champ.valeur)}</p>`;
    }
  }

  // Mise en page en TABLEAUX avec styles en ligne : c'est la seule structure que tous les clients de messagerie
  // (dont Outlook) affichent correctement. Largeur 600 px maximum, qui se réduit sur téléphone.
  // L'attribut bgcolor double chaque fond : certains clients ignorent le style « background ».
  return `<!DOCTYPE html>`
    + `<html lang="fr"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width, initial-scale=1">`
    // Charte claire : on le dit aux clients qui respectent ces deux balises (certains forcent quand même leur thème sombre)
    + `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">`
    + `<title>Sous l'Œil de Mélusine</title></head>`
    + `<body style="margin:0;padding:0;background:${c.bg}" bgcolor="${c.bg}">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${c.bg}" style="background:${c.bg}"><tr>`
    + `<td align="center" style="padding:24px 12px">`
    + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${c.cardBg}" style="width:100%;max-width:600px;background:${c.cardBg};border:1px solid ${c.border};border-radius:12px">`
    // Bandeau clair : logo + nom de la convention
    + `<tr><td bgcolor="${c.band}" style="background:${c.band};padding:20px 24px;border-radius:12px 12px 0 0">`
    + `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td valign="middle" style="padding-right:16px"><img src="${LOGO_EMAIL_URL}" width="72" height="68" alt="La Guilde — Poitiers" style="display:block;border:0;width:72px;height:68px"></td>`
    + `<td valign="middle">`
    + `<div style="font-family:${policeTitre};color:${c.bandText};font-size:22px;line-height:1.25;margin:0">Sous l'Œil de Mélusine</div>`
    + `<div style="font-family:${policeTexte};color:${c.bandSub};font-size:13px;margin:4px 0 0">Convention JDR &middot; Poitiers</div>`
    + `</td></tr></table></td></tr>`
    // Liseré orange (décoratif)
    + `<tr><td height="3" bgcolor="${c.fill}" style="background:${c.fill};height:3px;font-size:0;line-height:0">&nbsp;</td></tr>`
    // Contenu
    + `<tr><td style="padding:28px 24px 24px;font-family:${policeTexte};color:${c.text};font-size:15px;line-height:1.6">`
    // Encadré : titre + champs, avec un trait de couleur à gauche
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${c.box}" style="background:${c.box};border-left:4px solid ${options.couleurTitre};border-radius:6px"><tr>`
    + `<td style="padding:18px 20px;font-family:${policeTexte};color:${c.text};font-size:15px;line-height:1.6">`
    + `<h2 style="font-family:${policeTitre};color:${options.couleurTitre};font-size:19px;line-height:1.3;margin:0 0 12px">${options.titreBloc}</h2>`
    + champsHtml
    + `</td></tr></table>`
    + (options.paragraphe ? `<p style="font-family:${policeTexte};color:${c.light};font-size:14px;line-height:1.6;margin:20px 0 0">${options.paragraphe}</p>` : '')
    + (options.pied ? `<p style="font-family:${policeTexte};color:${c.muted};font-size:13px;margin:20px 0 0">${options.pied}</p>` : '')
    // Lien vers le site ajouté automatiquement dans tous les emails
    + `<p style="font-family:${policeTexte};color:${c.muted};font-size:13px;margin:24px 0 0;text-align:center;border-top:1px solid ${c.border};padding-top:16px">`
    + `<a href="${SITE_URL}" style="color:${c.accent};text-decoration:underline">${SITE_URL}</a>`
    + `</p>`
    + `</td></tr></table>`
    + `</td></tr></table></body></html>`;
}


// =============================================================================
// LIENS AGENDA — Google Calendar + .ics
// =============================================================================

/**
 * Parse un créneau textuel (ex: "Samedi 10h-13h") en dates start/end
 * au format YYYYMMDDTHHMMSS (pour Google Calendar et .ics).
 *
 * @param {string} creneau - Le créneau textuel
 * @returns {Object|null} { start, end } au format YYYYMMDDTHHMMSS, ou null si non parsable
 */
function parseCreneauDates(creneau) {
  if (!creneau) return null;

  // Déterminer le jour à partir du texte du créneau
  let date;
  const lower = creneau.toLowerCase();
  if (lower.includes('samedi')) date = DATE_SAMEDI;
  else if (lower.includes('dimanche')) date = DATE_DIMANCHE;
  else return null;

  // Extraire les heures : pattern "XXh-YYh" ou "XXh00-YYh00"
  const match = creneau.match(/(\d{1,2})h(\d{2})?[–\-](\d{1,2})h(\d{2})?/i);
  if (!match) return null;

  const startH = parseInt(match[1]);
  const startM = match[2] ? parseInt(match[2]) : 0;
  const endH   = parseInt(match[3]);
  const endM   = match[4] ? parseInt(match[4]) : 0;

  // Si le créneau passe minuit (ex: 21h-01h), la fin est le jour suivant
  let endDate = date;
  if (endH < startH) {
    const d = new Date(date + 'T00:00:00');
    d.setDate(d.getDate() + 1);
    const y  = d.getFullYear();
    const mo = ('0' + (d.getMonth() + 1)).slice(-2);
    const da = ('0' + d.getDate()).slice(-2);
    endDate = `${y}-${mo}-${da}`;
  }

  // Formater en YYYYMMDDTHHMMSS
  const fmt = (d, h, m) => {
    return d.replace(/-/g, '') + 'T' + (h < 10 ? '0' : '') + h + (m < 10 ? '0' : '') + m + '00';
  };

  return { start: fmt(date, startH, startM), end: fmt(endDate, endH, endM) };
}

/**
 * Construit le HTML des liens "Ajouter à l'agenda" pour un email.
 * Génère un lien Google Calendar et un lien .ics (data URI).
 *
 * @param {string} creneau - Le créneau (ex: "Samedi 10h-13h")
 * @param {string} jeu     - Le nom du jeu / événement
 * @param {string} type    - "table" ou "benevole" (adapte le titre)
 * @returns {string} HTML des liens, ou chaîne vide si créneau non parsable
 */
function buildCalendarLinks(creneau, jeu, type) {
  const dates = parseCreneauDates(creneau);
  if (!dates) return '';

  const lieu = `${LIEU_NOM}, ${LIEU_ADRESSE}`;
  const titre = type === 'benevole'
    ? `Bénévolat Mélusine — ${creneau}`
    : `${jeu} — Sous l'Œil de Mélusine`;
  const description = type === 'benevole'
    ? `Créneau bénévole à la convention Sous l'Œil de Mélusine`
    : `Table de JDR : ${jeu} · Créneau : ${creneau}`;

  // Lien Google Calendar
  const gcalUrl = 'https://calendar.google.com/calendar/render?action=TEMPLATE'
    + '&text='     + encodeURIComponent(titre)
    + '&dates='    + dates.start + '/' + dates.end
    + '&location=' + encodeURIComponent(lieu)
    + '&details='  + encodeURIComponent(description)
    + '&ctz=Europe/Paris';

  // Contenu .ics (fichier iCalendar universel — Outlook, Apple Calendar, etc.)
  const ics = 'BEGIN:VCALENDAR\r\n'
    + 'VERSION:2.0\r\n'
    + 'PRODID:-//Melusine//Convention JDR//FR\r\n'
    + 'BEGIN:VEVENT\r\n'
    + 'DTSTART;TZID=Europe/Paris:' + dates.start + '\r\n'
    + 'DTEND;TZID=Europe/Paris:'   + dates.end + '\r\n'
    + 'SUMMARY:'     + titre.replace(/[,;\\]/g, ' ') + '\r\n'
    + 'LOCATION:'    + lieu.replace(/[,;\\]/g, ' ') + '\r\n'
    + 'DESCRIPTION:' + description.replace(/[,;\\]/g, ' ') + '\r\n'
    + 'END:VEVENT\r\n'
    + 'END:VCALENDAR';

  // Encoder le .ics en data URI pour le lien de téléchargement
  const icsDataUri = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics);

  return `<p style="margin-top:16px;font-size:13px;color:${DEFAULT_COLORS.muted}">`
    + `📅 Ajouter à mon agenda : `
    + `<a href="${gcalUrl}" target="_blank" style="color:${DEFAULT_COLORS.accent};text-decoration:underline">Google Agenda</a>`
    + ` · `
    + `<a href="${icsDataUri}" download="melusine.ics" style="color:${DEFAULT_COLORS.accent};text-decoration:underline">iCal / Outlook (.ics)</a>`
    + `</p>`;
}


// =============================================================================
// GÉNÉRATEURS D'EMAILS — Un par type, reproduisant code.gs à l'identique
// =============================================================================

/**
 * Génère l'email de confirmation d'inscription (inscrit ou liste d'attente).
 * @param {Object} data - { nom, jeu, creneau, statut ("inscrit"|"attente") }
 * @returns {Object} { subject, html }
 */
function buildConfirmationEmail(data) {
  const { nom, jeu, creneau, statut } = data;
  const champs = [
    { label: 'Pseudo', valeur: nom },
    { label: 'Table',  valeur: jeu },
    { label: 'Créneau', valeur: creneau },
  ];
  const calLinks = buildCalendarLinks(creneau, jeu, 'table');

  if (statut === 'inscrit') {
    return {
      subject: `🎲 Inscription confirmée — ${jeu}`,
      html: buildEmailHtml({
        titreBloc: '✅ Inscription confirmée !',
        couleurTitre: DEFAULT_COLORS.success,
        champs,
        paragraphe: `Votre place est réservée. Vous pouvez annuler ou modifier votre inscription à tout moment sur `
          + `<a href="${SITE_URL}" style="color:${DEFAULT_COLORS.accent}">${SITE_URL}</a>.`
          + calLinks,
        pied: 'À bientôt aux tables ! 🐉',
      }),
    };
  }

  // statut === 'attente'
  return {
    subject: `⏳ Liste d'attente — ${jeu}`,
    html: buildEmailHtml({
      titreBloc: '⏳ En liste d\'attente',
      couleurTitre: DEFAULT_COLORS.accent,
      champs,
      paragraphe: `Cette table est actuellement complète. Vous êtes en liste d'attente et serez `
        + `<strong>automatiquement inscrit·e</strong> si une place se libère. Vous recevrez un email de confirmation.`,
      pied: 'Patience, les dés tournent ! 🎲',
    }),
  };
}

/**
 * Génère l'email de promotion depuis la liste d'attente.
 * @param {Object} data - { nom, jeu, creneau }
 * @returns {Object} { subject, html }
 */
function buildPromotionEmail(data) {
  const { nom, jeu, creneau } = data;
  const calLinks = buildCalendarLinks(creneau, jeu, 'table');

  return {
    subject: `🎉 Place libérée — ${jeu}`,
    html: buildEmailHtml({
      titreBloc: '🎉 Bonne nouvelle !',
      couleurTitre: DEFAULT_COLORS.success,
      champs: [
        { label: 'Pseudo', valeur: nom },
        { label: 'Table',  valeur: jeu },
        { label: 'Créneau', valeur: creneau },
      ],
      paragraphe: `Une place s'est libérée et vous êtes maintenant <strong style="color:${DEFAULT_COLORS.success}">inscrit·e</strong> ! `
        + `Rendez-vous sur <a href="${SITE_URL}" style="color:${DEFAULT_COLORS.accent}">${SITE_URL}</a> pour gérer vos inscriptions.`
        + calLinks,
      pied: 'On se retrouve aux tables ! 🐉',
    }),
  };
}

/**
 * Génère l'email de confirmation d'annulation.
 * @param {Object} data - { nom, jeu, creneau }
 * @returns {Object} { subject, html }
 */
function buildAnnulationEmail(data) {
  const { jeu, creneau } = data;

  return {
    subject: `❌ Inscription annulée — ${jeu}`,
    html: buildEmailHtml({
      titreBloc: 'Inscription annulée',
      couleurTitre: DEFAULT_COLORS.error,
      champs: [
        { label: 'Table',   valeur: jeu },
        { label: 'Créneau', valeur: creneau },
      ],
      paragraphe: 'Votre inscription a bien été annulée. Vous pouvez vous réinscrire à tout moment.',
      pied: '',
    }),
  };
}

/**
 * Génère l'e-mail « votre TABLE a été annulée » : la personne n'y est pour rien, son inscription est annulée d'office.
 * Envoyé quand un MJ annule sa table, ou quand l'organisation annule une table.
 * @param {Object} data - { nom, jeu, creneau, par ("mj" ou "organisation") }
 * @returns {Object} { subject, html }
 */
function buildTableAnnuleeEmail(data) {
  const { jeu, creneau, par } = data;
  const qui = par === 'mj'
    ? 'Le maître du jeu de cette table l\'a annulée.'
    : 'L\'équipe organisatrice a annulé cette table.';

  return {
    subject: `❌ Table annulée — ${jeu}`,
    html: buildEmailHtml({
      titreBloc: 'Cette table a été annulée',
      couleurTitre: DEFAULT_COLORS.error,
      champs: [
        { label: 'Table',   valeur: jeu },
        { label: 'Créneau', valeur: creneau },
      ],
      paragraphe: qui + ' <strong>Votre inscription est donc annulée automatiquement</strong> : ce n\'est pas de votre fait, et vous n\'avez rien à faire.'
        + `<br><br>Vous pouvez choisir une autre table sur le <a href="${SITE_URL}programme.html" style="color:${DEFAULT_COLORS.accent}">programme</a>.`,
      pied: 'Désolé pour ce changement, et à bientôt aux tables ! 🎲',
    }),
  };
}

/**
 * Génère l'e-mail « votre INSCRIPTION a été annulée par l'organisation » (et non par la personne).
 * @param {Object} data - { nom, jeu, creneau }
 * @returns {Object} { subject, html }
 */
function buildAnnulationOrganisationEmail(data) {
  const { jeu, creneau } = data;

  return {
    subject: `❌ Inscription annulée par l'organisation — ${jeu}`,
    html: buildEmailHtml({
      titreBloc: 'Votre inscription a été annulée par l\'organisation',
      couleurTitre: DEFAULT_COLORS.error,
      champs: [
        { label: 'Table',   valeur: jeu },
        { label: 'Créneau', valeur: creneau },
      ],
      paragraphe: 'L\'équipe organisatrice a annulé votre inscription à cette table : <strong>ce n\'est pas vous qui l\'avez annulée</strong>.'
        + ` Si vous pensez qu'il s'agit d'une erreur, contactez-nous à <a href="mailto:${CONTACT_ASSOCIATION}" style="color:${DEFAULT_COLORS.accent}">${CONTACT_ASSOCIATION}</a>.`
        + `<br><br>Selon les places disponibles, vous pouvez aussi vous inscrire à une autre table depuis le <a href="${SITE_URL}programme.html" style="color:${DEFAULT_COLORS.accent}">programme</a>.`,
      pied: '',
    }),
  };
}

/**
 * Génère l'email de suppression d'un accompagnant.
 * @param {Object} data - { nomAccompagnant, nbAnnulees }
 * @returns {Object} { subject, html }
 */
function buildAccompagnantSupprimeEmail(data) {
  const { nomAccompagnant, nbAnnulees } = data;

  return {
    subject: `Accompagnant supprimé — ${nomAccompagnant}`,
    html: buildEmailHtml({
      titreBloc: 'Accompagnant supprimé',
      couleurTitre: DEFAULT_COLORS.error,
      champs: [
        { label: 'Accompagnant',          valeur: nomAccompagnant },
        { label: 'Inscriptions annulées',  valeur: String(nbAnnulees) },
      ],
      paragraphe: "L'accompagnant a été supprimé et ses inscriptions ont été annulées.",
      pied: '',
    }),
  };
}

/**
 * Génère l'email de validation d'une table MJ.
 * @param {Object} data - { jeu, creneau }
 * @returns {Object} { subject, html }
 */
function buildTableValideeEmail(data) {
  const { jeu, creneau } = data;
  const calLinks = buildCalendarLinks(creneau, jeu, 'table');

  return {
    subject: `✅ Table validée — ${jeu}`,
    html: buildEmailHtml({
      titreBloc: '✅ Table validée !',
      couleurTitre: DEFAULT_COLORS.success,
      champs: [
        { label: 'Table',   valeur: jeu },
        { label: 'Créneau', valeur: creneau },
      ],
      paragraphe: `Votre proposition de table a été <strong>validée</strong> par l'équipe organisatrice. `
        + `Elle est maintenant visible dans le programme et les joueurs peuvent s'y inscrire.`
        + `<br><br>Voir le programme : <a href="${SITE_URL}" style="color:${DEFAULT_COLORS.accent}">${SITE_URL}</a>`
        + calLinks,
      pied: 'Merci pour votre participation ! 🎲',
    }),
  };
}

/**
 * Génère l'email de refus d'une table MJ.
 * @param {Object} data - { jeu, creneau }
 * @returns {Object} { subject, html }
 */
function buildTableRefuseeEmail(data) {
  const { jeu, creneau } = data;

  return {
    subject: `❌ Table non retenue — ${jeu}`,
    html: buildEmailHtml({
      titreBloc: 'Table non retenue',
      couleurTitre: DEFAULT_COLORS.error,
      champs: [
        { label: 'Table',   valeur: jeu },
        { label: 'Créneau', valeur: creneau },
      ],
      paragraphe: "Votre proposition de table n'a pas été retenue pour cette édition. "
        + "N'hésitez pas à contacter l'équipe organisatrice si vous avez des questions ou souhaitez proposer une autre table.",
      pied: '',
    }),
  };
}

/**
 * Génère l'email de notification admin pour une nouvelle proposition de table MJ.
 * @param {Object} data - { jeu, mj, email_mj, creneau, places }
 * @returns {Object} { subject, html }
 */
function buildNouvellePropositionEmail(data) {
  const { jeu, mj, email_mj, creneau, places } = data;

  return {
    subject: `📋 Nouvelle proposition de table — ${jeu}`,
    html: buildEmailHtml({
      titreBloc: '📋 Nouvelle proposition de table',
      couleurTitre: DEFAULT_COLORS.accent,
      champs: [
        { label: 'Table', valeur: jeu || 'Non précisé' },
        { label: 'MJ', valeur: (mj || '') + (email_mj ? ' (' + email_mj + ')' : '') },
        { label: 'Créneau', valeur: creneau || 'Non précisé' },
        { label: 'Places', valeur: String(places || '5') },
      ],
      paragraphe: 'Un MJ a proposé une nouvelle table pour la convention. '
        + 'Connectez-vous au <a href="' + SITE_URL + 'admin.html" style="color:' + DEFAULT_COLORS.accent + '">panneau admin</a> pour la valider ou la refuser.',
      pied: '',
    }),
  };
}

/**
 * Génère l'email de confirmation de prise en compte d'une proposition MJ.
 * Envoyé au MJ quand sa table est en attente de validation par les admins.
 * @param {Object} data - { nom, jeu, creneau }
 * @returns {Object} { subject, html }
 */
function buildPropositionRecueEmail(data) {
  const { nom, jeu, creneau } = data;

  return {
    subject: `📋 Proposition reçue — ${jeu}`,
    html: buildEmailHtml({
      titreBloc: '📋 Proposition reçue',
      couleurTitre: DEFAULT_COLORS.accent,
      champs: [
        { label: 'MJ', valeur: nom },
        { label: 'Table', valeur: jeu },
        { label: 'Créneau', valeur: creneau },
      ],
      paragraphe: `Votre proposition de table a bien été prise en compte. Elle est en attente de validation par l'équipe organisatrice. `
        + `Vous recevrez un email dès qu'elle sera validée ou si nous avons des questions.`,
      pied: 'Merci pour votre participation ! 🎲',
    }),
  };
}

/**
 * Génère l'email récapitulatif complet des inscriptions d'un utilisateur.
 * Inclut : tables JDR (joueur + accompagnants), bénévolat, tables MJ.
 *
 * @param {Object} data - {
 *   inscriptions: [{ jeu, creneau, statut, nom_accompagnant? }],
 *   benevoles:    [{ creneau, nom_accompagnant? }],
 *   tablesMJ:     [{ jeu, creneau, statut_table }]
 * }
 * @returns {Object} { subject, html }
 */
function buildRecapEmail(data) {
  const { inscriptions = [], benevoles = [], tablesMJ = [], repas = [] } = data;
  const c = DEFAULT_COLORS;

  let sections = '';

  // --- Section MJ ---
  if (tablesMJ.length > 0) {
    sections += `<h3 style="color:${c.accent};font-size:16px;margin:16px 0 8px">🎲 Mes tables MJ</h3>`;
    for (const t of tablesMJ) {
      const statut = t.statut_table === 'validé' ? '✅ Validée' : '⏳ En attente';
      sections += `<p style="color:${c.text};margin:0 0 4px">• <strong>${escapeHtml(t.jeu)}</strong> — ${escapeHtml(t.creneau)} (${statut})</p>`;
      if (t.statut_table === 'validé') {
        sections += buildCalendarLinks(t.creneau, t.jeu + ' (MJ)', 'table');
      }
    }
  }

  // --- Section Joueur (inscriptions personnelles) ---
  const perso = inscriptions.filter(i => !i.nom_accompagnant || i.nom_accompagnant.trim() === '');
  if (perso.length > 0) {
    sections += `<h3 style="color:${c.success};font-size:16px;margin:16px 0 8px">🧑 Mes tables joueur</h3>`;
    for (const i of perso) {
      const statut = i.statut === 'inscrit' ? '✅ Inscrit·e' : '⏳ En attente';
      sections += `<p style="color:${c.text};margin:0 0 4px">• <strong>${escapeHtml(i.jeu)}</strong> — ${escapeHtml(i.creneau)} (${statut})</p>`;
      if (i.statut === 'inscrit') {
        sections += buildCalendarLinks(i.creneau, i.jeu, 'table');
      }
    }
  }

  // --- Section Accompagnants ---
  const accs = inscriptions.filter(i => i.nom_accompagnant && i.nom_accompagnant.trim() !== '');
  if (accs.length > 0) {
    sections += `<h3 style="color:${c.accent};font-size:16px;margin:16px 0 8px">👤 Accompagnants</h3>`;
    for (const i of accs) {
      const statut = i.statut === 'inscrit' ? '✅' : '⏳';
      sections += `<p style="color:${c.text};margin:0 0 4px">• ${escapeHtml(i.nom_accompagnant)} → <strong>${escapeHtml(i.jeu)}</strong> — ${escapeHtml(i.creneau)} ${statut}</p>`;
    }
  }

  // --- Section Bénévolat ---
  const benPerso = benevoles.filter(b => !b.nom_accompagnant || b.nom_accompagnant.trim() === '');
  const benAcc   = benevoles.filter(b => b.nom_accompagnant && b.nom_accompagnant.trim() !== '');

  if (benPerso.length > 0) {
    sections += `<h3 style="color:${c.accent};font-size:16px;margin:16px 0 8px">🤝 Bénévolat</h3>`;
    for (const b of benPerso) {
      sections += `<p style="color:${c.text};margin:0 0 4px">• <strong>${escapeHtml(b.creneau)}</strong></p>`;
      sections += buildCalendarLinks(b.creneau, 'Bénévolat', 'benevole');
    }
  }

  if (benAcc.length > 0) {
    sections += `<h3 style="color:${c.accent};font-size:16px;margin:16px 0 8px">🤝 Bénévolat accompagnants</h3>`;
    for (const b of benAcc) {
      sections += `<p style="color:${c.text};margin:0 0 4px">• ${escapeHtml(b.nom_accompagnant)} → <strong>${escapeHtml(b.creneau)}</strong></p>`;
    }
  }

  // --- Section Repas ---
  if (repas.length > 0) {
    sections += `<h3 style="color:${c.accent};font-size:16px;margin:16px 0 8px">🍽️ Repas du samedi soir</h3>`;
    for (const r of repas) {
      var nom = r.nom_accompagnant || r.nom || 'Vous';
      sections += `<p style="color:${c.text};margin:0 0 4px">• ${escapeHtml(nom)} — inscrit·e</p>`;
    }
    if (EDITION.helloassoMealUrl) {
      sections += `<p style="color:${c.muted};font-size:13px;margin-top:8px">Paiement en ligne : <a href="${EDITION.helloassoMealUrl}" style="color:${c.accent};text-decoration:underline">HelloAsso</a></p>`;
    }
  }

  return {
    subject: "📋 Récap de vos inscriptions — Sous l'Œil de Mélusine",
    html: buildEmailHtml({
      titreBloc: '📋 Récapitulatif de vos inscriptions',
      couleurTitre: c.accent,
      champs: [],
      paragraphe: sections
        + `<p style="color:${c.muted};font-size:13px;margin-top:20px">`
        + `Gérez vos inscriptions sur <a href="${SITE_URL}" style="color:${c.accent}">${SITE_URL}</a>.`
        + `</p>`,
      pied: 'À bientôt à la convention ! 🐉',
    }),
  };
}


/**
 * Génère l'email de rappel J-3.
 * Envoyé manuellement par l'admin 3 jours avant la convention pour rappeler
 * le programme aux inscrits. Inclut le récap personnel (tables, repas,
 * bénévolat), les jours de présence, et les infos pratiques.
 *
 * @param {Object} data - {
 *   nom: string,
 *   jours: string[]  ('samedi', 'dimanche'),
 *   inscriptions: [{ jeu, creneau, statut, nom_accompagnant? }],
 *   benevolats:   [{ creneau }],
 *   repas:        [{ nom_accompagnant? }]
 * }
 * @returns {Object} { subject, html }
 */
function buildRappelEmail(data) {
  const { nom = '', jours = [], tablesMJ = [], inscriptions = [], benevolats = [], repas = [] } = data;
  const c = DEFAULT_COLORS;

  // Phrase d'introduction adaptée au(x) jour(s) de présence
  const joursTexte = `<strong>${libelleJours(jours)}</strong>`;

  let sections = '';

  // --- Section Tables MJ (si l'utilisateur est MJ sur des tables) ---
  if (tablesMJ.length > 0) {
    sections += `<h3 style="color:${c.accent};font-size:16px;margin:16px 0 8px">🎲 Vos tables en tant que MJ</h3>`;
    for (const t of tablesMJ) {
      const statut = t.statut_table === 'validé' ? '✅ Validée' : '⏳ En attente de validation';
      sections += `<p style="color:${c.text};margin:0 0 4px">• <strong>${escapeHtml(t.jeu)}</strong> — ${escapeHtml(t.creneau)} (${statut})</p>`;
    }
  }

  // --- Section Tables joueur ---
  const perso = inscriptions.filter(i => !i.nom_accompagnant || i.nom_accompagnant.trim() === '');
  if (perso.length > 0) {
    sections += `<h3 style="color:${c.success};font-size:16px;margin:16px 0 8px">🧑 Vos tables en tant que joueur·euse</h3>`;
    for (const i of perso) {
      const statut = i.statut === 'inscrit' ? '✅ Inscrit·e' : '⏳ En attente';
      sections += `<p style="color:${c.text};margin:0 0 4px">• <strong>${escapeHtml(i.jeu)}</strong> — ${escapeHtml(i.creneau)} (${statut})</p>`;
    }
  }

  // --- Section Accompagnants ---
  const accs = inscriptions.filter(i => i.nom_accompagnant && i.nom_accompagnant.trim() !== '');
  if (accs.length > 0) {
    sections += `<h3 style="color:${c.accent};font-size:16px;margin:16px 0 8px">👤 Vos accompagnant·e·s</h3>`;
    for (const i of accs) {
      const statut = i.statut === 'inscrit' ? '✅' : '⏳';
      sections += `<p style="color:${c.text};margin:0 0 4px">• ${escapeHtml(i.nom_accompagnant)} → <strong>${escapeHtml(i.jeu)}</strong> — ${escapeHtml(i.creneau)} ${statut}</p>`;
    }
  }

  // --- Section Bénévolat ---
  if (benevolats.length > 0) {
    sections += `<h3 style="color:${c.accent};font-size:16px;margin:16px 0 8px">🤝 Bénévolat</h3>`;
    for (const b of benevolats) {
      sections += `<p style="color:${c.text};margin:0 0 4px">• <strong>${escapeHtml(b.creneau)}</strong></p>`;
    }
  }

  // --- Section Repas ---
  if (repas.length > 0) {
    sections += `<h3 style="color:${c.accent};font-size:16px;margin:16px 0 8px">🍽️ Repas du samedi soir</h3>`;
    sections += `<p style="color:${c.text};margin:0 0 4px">${repas.length} repas réservé(s).</p>`;
    if (EDITION.helloassoMealUrl) {
      sections += `<p style="color:${c.muted};font-size:13px;margin-top:4px">Si pas encore réglé : paiement en ligne sur <a href="${EDITION.helloassoMealUrl}" style="color:${c.accent};text-decoration:underline">HelloAsso</a>.</p>`;
    }
  }

  // Si pas d'inscription, message court
  if (sections === '') {
    sections = `<p style="color:${c.text};margin:0 0 4px">Vous n'êtes inscrit·e à aucune table pour le moment, mais vous êtes attendu·e à la convention !</p>`;
  }

  // --- Infos pratiques ---
  const infosPratiques = ''
    + `<h3 style="color:${c.accent};font-size:16px;margin:20px 0 8px">📍 Infos pratiques</h3>`
    + `<p style="color:${c.text};margin:0 0 4px"><strong>Lieu :</strong> ${LIEU_NOM}, ${LIEU_ADRESSE}</p>`
    + (EDITION.horaires ? `<p style="color:${c.text};margin:0 0 4px"><strong>Horaires :</strong> ${EDITION.horaires}</p>` : '')
    + `<p style="color:${c.muted};font-size:13px;margin-top:8px">Programme complet : <a href="${SITE_URL}programme.html" style="color:${c.accent}">${SITE_URL}programme.html</a></p>`;

  const intro = `Bonjour ${escapeHtml(nom)},<br><br>`
    + `La convention <strong>Sous l'Œil de Mélusine</strong> approche : c'est ${joursTexte} ! `
    + `Voici un rappel de votre programme :`;

  // --- Invitation à partager l'événement Facebook ---
  // Ajouté en bas du mail (avant le pied) pour booster la visibilité
  // de la convention dans les jours qui précèdent.
  const FB_EVENT_URL = EDITION.facebookEventUrl;
  const partage = !FB_EVENT_URL ? '' : ''
    + `<p style="color:${c.text};font-size:14px;margin-top:24px;padding-top:16px;border-top:1px solid ${c.muted}33">`
    + `📣 <strong>Aidez-nous à faire connaître la convention Sous l'Œil de Mélusine !</strong><br>`
    + `Partagez l'<a href="${FB_EVENT_URL}" style="color:${c.accent};text-decoration:underline">événement Facebook</a> avec vos amis et invitez-les à venir.`
    + `</p>`;

  return {
    subject: `🎲 J-3 : Rappel pour la convention Mélusine`,
    html: buildEmailHtml({
      titreBloc: '🎲 Plus que 3 jours !',
      couleurTitre: c.success,
      champs: [],
      paragraphe: intro
        + sections
        + infosPratiques
        + `<p style="color:${c.muted};font-size:13px;margin-top:20px">`
        + `Modifier vos inscriptions : <a href="${SITE_URL}mes-inscriptions.html" style="color:${c.accent}">${SITE_URL}mes-inscriptions.html</a>`
        + `</p>`
        + partage,
      pied: 'À très vite aux tables ! 🐉',
    }),
  };
}


// =============================================================================
// DISPATCHER — Sélectionne le bon générateur selon le type d'email
// =============================================================================

/**
 * Sélectionne et exécute le bon générateur d'email selon le type demandé.
 * @param {string} type - Le type d'email (ex: "confirmation", "annulation")
 * @param {Object} data - Les données nécessaires au générateur
 * @returns {Object} { subject, html }
 * @throws {Error} Si le type n'est pas reconnu
 */
function buildEmail(type, data) {
  switch (type) {
    case 'confirmation':          return buildConfirmationEmail(data);
    case 'promotion':             return buildPromotionEmail(data);
    case 'annulation':            return buildAnnulationEmail(data);
    case 'table_annulee':         return buildTableAnnuleeEmail(data);
    case 'annulation_organisation': return buildAnnulationOrganisationEmail(data);
    case 'accompagnant_supprime': return buildAccompagnantSupprimeEmail(data);
    case 'table_validee':         return buildTableValideeEmail(data);
    case 'table_refusee':         return buildTableRefuseeEmail(data);
    case 'nouvelle_proposition':  return buildNouvellePropositionEmail(data);
    case 'proposition_recue':     return buildPropositionRecueEmail(data);
    case 'recap':                 return buildRecapEmail(data);
    case 'rappel':                return buildRappelEmail(data);
    default:
      throw new Error(`Type d'email inconnu : ${type}`);
  }
}


// =============================================================================
// VALIDATION — Vérification des paramètres de la requête
// =============================================================================

/**
 * Vérifie qu'une adresse email a un format valide (regex basique).
 * @param {string} email - L'adresse à vérifier
 * @returns {boolean} true si le format est valide
 */
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * Valide le body de la requête POST.
 * Vérifie que le type est autorisé, que l'email est valide,
 * et que les données minimales sont présentes selon le type.
 *
 * @param {Object} body - Le body parsé de la requête
 * @returns {string|null} Message d'erreur, ou null si tout est valide
 */
function validateRequest(body) {
  // Type d'email obligatoire et autorisé
  if (!body.type || !ALLOWED_EMAIL_TYPES.includes(body.type)) {
    return `Type d'email invalide ou manquant. Types autorisés : ${ALLOWED_EMAIL_TYPES.join(', ')}`;
  }

  // Email destinataire obligatoire et valide
  if (!body.to || !isValidEmail(body.to)) {
    return 'Adresse email destinataire invalide ou manquante.';
  }

  // Données obligatoires selon le type
  const data = body.data || {};
  switch (body.type) {
    case 'confirmation':
      if (!data.nom || !data.jeu || !data.creneau || !data.statut) {
        return 'Données manquantes pour confirmation : nom, jeu, creneau, statut requis.';
      }
      if (data.statut !== 'inscrit' && data.statut !== 'attente') {
        return 'Statut invalide : doit être "inscrit" ou "attente".';
      }
      break;

    case 'promotion':
      if (!data.nom || !data.jeu || !data.creneau) {
        return 'Données manquantes pour promotion : nom, jeu, creneau requis.';
      }
      break;

    case 'annulation':
      if (!data.jeu || !data.creneau) {
        return 'Données manquantes pour annulation : jeu, creneau requis.';
      }
      break;

    case 'table_annulee':
    case 'annulation_organisation':
      if (!data.jeu || !data.creneau) {
        return 'Données manquantes pour ' + body.type + ' : jeu, creneau requis.';
      }
      break;

    case 'accompagnant_supprime':
      if (!data.nomAccompagnant || data.nbAnnulees === undefined) {
        return 'Données manquantes pour accompagnant_supprime : nomAccompagnant, nbAnnulees requis.';
      }
      break;

    case 'table_validee':
    case 'table_refusee':
    case 'nouvelle_proposition':
    case 'proposition_recue':
      if (!data.jeu) {
        return 'Données manquantes : jeu requis.';
      }
      break;

    case 'recap':
      // Le récap peut avoir des listes vides, pas de validation stricte
      break;

    case 'rappel':
      // Le rappel peut avoir des listes vides (utilisateur sans inscription
      // mais avec présence à la convention) ; validation seulement du nom.
      if (!data.nom) {
        return 'Données manquantes pour rappel : nom requis.';
      }
      break;
  }

  return null; // Tout est valide
}


// =============================================================================
// ENVOI — Appel à l'API MailerSend
// =============================================================================
// MailerSend envoie des emails via le domaine vérifié sousloeildemelusine.fr.
// 3000 emails/mois sur le plan Hobby (gratuit).
//
// Variable d'environnement requise : MAILERSEND_API_KEY
// Variable optionnelle : FROM_EMAIL (défaut: noreply@sousloeildemelusine.fr)
// =============================================================================

/**
 * Envoie un email via l'API MailerSend.
 * @param {string} apiKey    - Clé API MailerSend
 * @param {string} fromEmail - Adresse d'expédition (format "Nom <email>")
 * @param {string} to        - Adresse du destinataire
 * @param {string} subject   - Objet de l'email
 * @param {string} html      - Contenu HTML de l'email
 * @returns {Object} { ok: boolean, error?: string }
 */
async function sendViaMailerSend(apiKey, fromEmail, to, subject, html) {
  try {
    var fromName = 'Sous l oeil de Melusine';
    var fromAddr = fromEmail;
    var match = fromEmail.match(/^(.+?)\s*<(.+?)>$/);
    if (match) { fromName = match[1].trim(); fromAddr = match[2].trim(); }

    const response = await fetch('https://api.mailersend.com/v1/email', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: { email: fromAddr, name: fromName },
        to: [{ email: to }],
        subject: subject,
        html: html,
      }),
    });

    if (response.status === 202 || response.status === 200) {
      return { ok: true };
    }

    const result = await response.json().catch(function() { return {}; });
    console.error('MailerSend error:', response.status, JSON.stringify(result));
    return { ok: false, error: 'MailerSend ' + response.status + ': ' + JSON.stringify(result) };
  } catch (err) {
    console.error('MailerSend fetch error:', err.message);
    return { ok: false, error: err.message };
  }
}


// =============================================================================
// HANDLER PRINCIPAL — Point d'entrée du Worker
// =============================================================================

export default {
  /**
   * Handler HTTP principal du Worker.
   * Accepte uniquement POST /send-email avec un body JSON.
   *
   * Body attendu :
   * {
   *   "type": "confirmation" | "promotion" | "annulation" | ... ,
   *   "to": "email@example.com",
   *   "data": { ... données spécifiques au type ... }
   * }
   *
   * Variables d'environnement requises (dans Cloudflare → Settings → Variables) :
   *   - MAILERSEND_API_KEY : clé API MailerSend
   *   - FROM_EMAIL      : adresse d'expédition (optionnel, défaut: "Sous l oeil de Melusine <noreply@sousloeildemelusine.fr>")
   *   - WEBHOOK_SECRET  : secret partagé, identique au secret Vault « melusine_webhook_secret » (Supabase) ; authentifie les appels de pg_net
   *
   * @param {Request} request - La requête HTTP entrante
   * @param {Object}  env     - Variables d'environnement du Worker
   * @returns {Response} Réponse JSON
   */
  async fetch(request, env) {
    // ── Preflight CORS ──
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: getCorsHeaders(request) });
    }

    // ── Seul POST est accepté ──
    if (request.method !== 'POST') {
      return new Response(
        JSON.stringify({ error: 'Méthode non autorisée. Utilisez POST.' }),
        { status: 405, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request) } }
      );
    }

    // ── Vérification du secret partagé (webhook) ──
    // Seuls les appels provenant de pg_net (Supabase) doivent inclure ce header.
    // Cela empêche un tiers d'envoyer des emails via ce Worker sans le secret.
    const webhookSecret = request.headers.get('X-Webhook-Secret');
    if (!env.WEBHOOK_SECRET) {
      console.error('WEBHOOK_SECRET non configurée dans les variables d\'environnement.');
      return new Response(
        JSON.stringify({ error: 'Service email non configuré (secret manquant).' }),
        { status: 500, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request) } }
      );
    }
    if (!webhookSecret || webhookSecret !== env.WEBHOOK_SECRET) {
      return new Response(
        JSON.stringify({ error: 'Accès refusé : secret invalide.' }),
        { status: 403, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request) } }
      );
    }

    // ── Rate limiting par IP ──
    const clientIP = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (isRateLimited(clientIP)) {
      return new Response(
        JSON.stringify({ error: 'Trop de requêtes. Réessayez dans une minute.' }),
        { status: 429, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request) } }
      );
    }

    // ── Vérifier que la clé API MailerSend est configurée ──
    if (!env.MAILERSEND_API_KEY) {
      console.error('MAILERSEND_API_KEY non configurée.');
      return new Response(
        JSON.stringify({ error: 'Service email non configuré.' }),
        { status: 500, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request) } }
      );
    }

    // ── Parser le body JSON ──
    let body;
    try {
      body = await request.json();
    } catch (err) {
      return new Response(
        JSON.stringify({ error: 'Body JSON invalide.' }),
        { status: 400, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request) } }
      );
    }

    // ── Valider les paramètres ──
    const validationError = validateRequest(body);
    if (validationError) {
      return new Response(
        JSON.stringify({ error: validationError }),
        { status: 400, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request) } }
      );
    }

    // ── Construire l'email ──
    let email;
    try {
      email = buildEmail(body.type, body.data || {});
    } catch (err) {
      return new Response(
        JSON.stringify({ error: 'Erreur construction email.' }),
        { status: 500, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request) } }
      );
    }

    // ── Envoyer via MailerSend ──
    const fromEmail = env.FROM_EMAIL || 'Sous l oeil de Melusine <noreply@sousloeildemelusine.fr>';
    const result = await sendViaMailerSend(env.MAILERSEND_API_KEY, fromEmail, body.to, email.subject, email.html);

    if (!result.ok) {
      // On retourne 200 quand même — l'email est un bonus, pas un blocage
      // Le frontend ne doit pas afficher d'erreur si l'email échoue
      return new Response(
        JSON.stringify({ ok: false, message: 'Email non envoyé (erreur service).' }),
        { status: 200, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request) } }
      );
    }

    return new Response(
      JSON.stringify({ ok: true, message: 'Email envoyé.' }),
      { status: 200, headers: { 'Content-Type': 'application/json', ...getCorsHeaders(request) } }
    );
  },
};
