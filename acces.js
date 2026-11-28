// =============================================================================
// acces.js — « Rideau » d'accès réservé à l'équipe organisatrice
// =============================================================================
// ⚠ CE N'EST PAS UNE PROTECTION. C'est un rideau : il évite que le public tombe sur un site
// inachevé, rien de plus. Le site est statique : ce fichier est lisible par tout le monde, un
// code d'un seul mot se retrouve en une seconde, et l'API Supabase reste joignable sans passer
// par ce rideau. Les vraies protections sont côté base (RLS, rôles joueur / mj / admin).
// Aucune donnée sensible ne doit jamais dépendre de ce code.
//
// Fonctionnement :
//   - Page publique (index.html) : propose un champ « code d'accès ». Un bon code enregistre
//     un jeton dans le navigateur (localStorage, à défaut sessionStorage) puis ouvre le site.
//   - PAGES_OUVERTES (index, bénévoles, mes inscriptions) restent visibles sans code ; leurs menus
//     n'affichent plus les liens vers les pages fermées.
//   - Toutes les autres pages chargent ce fichier en tête : sans jeton valide, elles cachent
//     la page et renvoient vers index.html.
//   - Le jeton est l'empreinte du code : changer le code (donc l'empreinte) déconnecte tout le
//     monde d'un coup.
//   - Le code n'est PAS écrit en clair ici, seulement son empreinte SHA-256 salée.
//
// Changer le code : docs/ACCES_EQUIPE.md. Retirer le rideau au lancement public : même document.
// =============================================================================

(function () {
  'use strict';

  var EMPREINTE = '5e95d17d0ee86266bf6ce82bedd9a0c73e793827568a25dde9f9f9f979581b2b';              // SHA-256 de « melusine-equipe: » + code (minuscules, sans espaces autour)
  var SEL = 'melusine-equipe:';
  var CLE = 'melusine_acces';          // nom du jeton dans le navigateur
  var PAGE_PUBLIQUE = 'index.html';    // page où l'on est renvoyé quand on tente d'ouvrir une page fermée
  // Pages visibles SANS code (phase « bénévoles ouverts », le reste du site reste fermé). Pour ouvrir
  // une page de plus, l'ajouter ici (et retirer sa balise « noindex »). mes-inscriptions : un bénévole
  // doit pouvoir consulter et annuler ses inscriptions.
  var PAGES_OUVERTES = ['index.html', 'benevoles.html', 'mes-inscriptions.html'];
  var PAGE_EQUIPE = 'accueil-2027.html'; // où va l'équipe après le code

  /** Vrai si un jeton valide est présent (localStorage ou, à défaut, sessionStorage). */
  function estAccorde() {
    try { if (localStorage.getItem(CLE) === EMPREINTE) return true; } catch (e) { /* stockage bloqué */ }
    try { if (sessionStorage.getItem(CLE) === EMPREINTE) return true; } catch (e) { /* stockage bloqué */ }
    return false;
  }

  /** Enregistre le jeton. Renvoie false si le navigateur bloque tout stockage. */
  function accorder() {
    var ok = false;
    try { localStorage.setItem(CLE, EMPREINTE); ok = true; } catch (e) { /* ignoré */ }
    try { sessionStorage.setItem(CLE, EMPREINTE); ok = true; } catch (e) { /* ignoré */ }
    return ok;
  }

  /** Supprime le jeton (déconnexion du rideau). */
  function revoquer() {
    try { localStorage.removeItem(CLE); } catch (e) { /* ignoré */ }
    try { sessionStorage.removeItem(CLE); } catch (e) { /* ignoré */ }
  }

  /** Calcule l'empreinte SHA-256 salée d'un code saisi (minuscules, espaces autour retirés). */
  function empreinte(code) {
    if (!window.crypto || !window.crypto.subtle) return Promise.reject(new Error('crypto indisponible'));
    var donnees = new TextEncoder().encode(SEL + String(code || '').trim().toLowerCase());
    return window.crypto.subtle.digest('SHA-256', donnees).then(function (tampon) {
      return Array.prototype.map.call(new Uint8Array(tampon), function (o) {
        return ('0' + o.toString(16)).slice(-2);
      }).join('');
    });
  }

  /** Vrai (via une promesse) si le code saisi est le bon. */
  function verifier(code) {
    return empreinte(code).then(function (h) { return h === EMPREINTE; });
  }

  /**
   * Vrai si l'adresse désigne une page du site qui est FERMÉE au public (donc à ne pas montrer dans
   * les menus d'une page ouverte). Les liens externes, les ancres et les fichiers qui ne sont pas
   * des pages (images, feuilles de style) ne sont jamais « fermés ».
   * @param {string} href - Valeur de l'attribut href d'un lien
   */
  function lienFerme(href) {
    if (!href) return false;
    var cible = String(href).split('#')[0].split('?')[0];
    if (cible === '' || /^[a-z][a-z0-9+.-]*:/i.test(cible) || cible.indexOf('//') === 0) return false;
    var nom = cible.split('/').pop();
    if (!/\.html$/i.test(nom)) return false;
    return PAGES_OUVERTES.indexOf(nom) === -1;
  }

  /** Cache, dans une page ouverte, les liens vers les pages fermées (un visiteur n'a pas à cliquer dans le vide). */
  function masquerLiensFermes() {
    if (!document.addEventListener) return;
    function passer() {
      var liens = document.querySelectorAll('a[href]');
      for (var i = 0; i < liens.length; i++) {
        if (!lienFerme(liens[i].getAttribute('href'))) continue;
        var ligne = liens[i].closest ? liens[i].closest('li') : null;
        (ligne || liens[i]).style.display = 'none';
      }
    }
    document.addEventListener('DOMContentLoaded', function () {
      passer();
      // Les pages construisent une partie de leur contenu après coup (ex. « Voir le programme » dans
      // Mes inscriptions) : on repasse quand le contenu change. Changer un style ne déclenche pas
      // l'observateur (il ne suit que l'ajout de nœuds), donc pas de boucle.
      if (typeof MutationObserver === 'function' && document.body) {
        new MutationObserver(passer).observe(document.body, { childList: true, subtree: true });
      }
    });
  }

  window.MelusineAcces = {
    estAccorde: estAccorde,
    accorder: accorder,
    revoquer: revoquer,
    verifier: verifier,
    lienFerme: lienFerme,
    PAGE_EQUIPE: PAGE_EQUIPE,
    PAGE_PUBLIQUE: PAGE_PUBLIQUE,
    PAGES_OUVERTES: PAGES_OUVERTES
  };

  // ── Garde ──
  var courante = location.pathname.split('/').pop();
  var estOuverte = courante === '' || PAGES_OUVERTES.indexOf(courante) !== -1;
  if (estAccorde()) return;                          // équipe : tout est visible
  if (estOuverte) { masquerLiensFermes(); return; }  // public : pages ouvertes, menu sans les pages fermées

  // Pas de jeton : on cache la page sans clignotement et on renvoie vers la page publique
  var style = document.createElement('style');
  style.textContent = 'html{visibility:hidden!important}';
  (document.head || document.documentElement).appendChild(style);
  location.replace(PAGE_PUBLIQUE);
})();
