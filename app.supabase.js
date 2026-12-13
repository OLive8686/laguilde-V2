// =============================================================================
// SOUS L'ŒIL DE MÉLUSINE — Code JavaScript partagé (app.supabase.js)
// =============================================================================
// Version Supabase : remplace Google Apps Script + Cloudflare Worker par
// des appels REST directs à Supabase (auth + base de données).
//
// IMPORTANT : on n'utilise PAS le SDK Supabase JS (bug de lock auth v2).
// À la place, on utilise fetch() directement vers l'API REST de Supabase.
// C'est plus léger (~0KB de dépendance) et 100% fiable.
//
// Ce fichier contient le code commun à toutes les pages du site :
//   - Configuration (URL Supabase, clé publique)
//   - Client REST léger (sbQuery, sbInsert, sbUpdate, sbDelete)
//   - Helpers (escHtml, esc, toast)
//   - Authentification (login, logout, SSO Google/Discord via Supabase Auth REST)
//   - Navigation (menu responsive, scroll)
//   - Gestion des rôles (lecture depuis la table profiles)
//   - Chargement des données (requêtes parallèles fetch)
//
// Importé par toutes les pages : index.html, programme.html, etc.
// =============================================================================

(function() {
'use strict';

// =============================================================================
// CONFIGURATION SUPABASE
// =============================================================================
const SUPABASE_URL = 'https://hdbhvwaemrjoantcecuv.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_YGImet9fG8OKLDf_H0GNyQ_SmY5Mo56';

// Token de session (récupéré depuis localStorage après login)
let _accessToken = null;

// Charger le token depuis localStorage au démarrage
try {
    var stored = localStorage.getItem('melusine_session');
    if (stored) {
        var session = JSON.parse(stored);
        if (session && session.access_token) _accessToken = session.access_token;
    }
} catch(e) {}

// =============================================================================
// CLIENT REST LÉGER (remplace le SDK Supabase)
// =============================================================================
// Chaque fonction retourne une Promise qui résout avec { data, error }.
// Même interface que le SDK pour que les pages HTML n'aient pas à changer.

/**
 * Headers communs pour toutes les requêtes Supabase REST.
 * Si l'utilisateur est connecté, inclut le Bearer token pour le RLS.
 */
function sbHeaders(extra) {
    var h = {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': 'Bearer ' + (_accessToken || SUPABASE_ANON_KEY),
        'Content-Type': 'application/json',
        'Prefer': 'return=representation'
    };
    if (extra) Object.assign(h, extra);
    return h;
}

/**
 * Rafraîchit le token d'accès si un refresh_token est disponible.
 * Appelé automatiquement quand une requête retourne 401.
 * @returns {boolean} true si le refresh a réussi
 */
var _refreshEnCours = null;   // promesse partagée : un seul rafraîchissement à la fois

function refreshSession() {
    if (!_refreshEnCours) {
        _refreshEnCours = _refreshSessionImpl().then(function(ok) { _refreshEnCours = null; return ok; });
    }
    return _refreshEnCours;
}

async function _refreshSessionImpl() {
    try {
        var stored = JSON.parse(localStorage.getItem('melusine_session') || '{}');
        if (!stored.refresh_token) return false;
        var r = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', {
            method: 'POST',
            headers: { 'apikey': SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: stored.refresh_token })
        });
        if (!r.ok) return false;
        var data = await r.json();
        _accessToken = data.access_token;
        localStorage.setItem('melusine_session', JSON.stringify(data));
        return true;
    } catch(e) {
        return false;
    }
}

/**
 * Requête SELECT sur une table Supabase.
 * @param {string} table - Nom de la table
 * @param {string} query - Query string PostgREST (ex: 'select=*&statut=eq.inscrit')
 * @returns {Promise<{data, error}>}
 */
async function sbQuery(table, query) {
    try {
        var url = SUPABASE_URL + '/rest/v1/' + table + '?' + (query || 'select=*');
        var r;
        if (!_accessToken) {
            // Visiteur non connecté : la clé publique passe dans l'URL et on n'ajoute AUCUN en-tête
            // personnalisé. Le navigateur traite alors la requête comme « simple » et saute la requête
            // préalable de sécurité (OPTIONS, « preflight »), qui doublait chaque aller-retour réseau.
            // Même résultat qu'avant : sans session, l'en-tête Authorization valait déjà la clé publique.
            r = await fetch(url + '&apikey=' + encodeURIComponent(SUPABASE_ANON_KEY));
        } else {
            r = await fetch(url, { headers: sbHeaders() });
        }
        // Si 401 (token expiré), tenter un refresh et réessayer
        if (r.status === 401 && _accessToken) {
            var refreshed = await refreshSession();
            if (refreshed) {
                r = await fetch(url, { headers: sbHeaders() });
            } else {
                // Session irrécupérable : on retente UNE fois comme visiteur. Les données publiques
                // (programme, créneaux…) restent ainsi disponibles ; les données privées, elles,
                // reviendront vides (la base refuse sans session valide), ce qui est le comportement voulu.
                r = await fetch(url + '&apikey=' + encodeURIComponent(SUPABASE_ANON_KEY));
            }
        }
        if (!r.ok) {
            var err = await r.json().catch(function() { return { message: r.statusText }; });
            return { data: null, error: err };
        }
        var data = await r.json();
        return { data: data, error: null };
    } catch(e) {
        return { data: null, error: { message: e.message } };
    }
}

/**
 * Requête INSERT sur une table Supabase.
 * @param {string} table - Nom de la table
 * @param {Object|Array} rows - Objet ou tableau d'objets à insérer
 * @returns {Promise<{data, error}>}
 */
async function sbInsert(table, rows) {
    try {
        var url = SUPABASE_URL + '/rest/v1/' + table;
        var r = await fetch(url, {
            method: 'POST',
            headers: sbHeaders(),
            body: JSON.stringify(rows)
        });
        if (r.status === 401 && _accessToken) {
            var refreshed = await refreshSession();
            if (refreshed) r = await fetch(url, { method: 'POST', headers: sbHeaders(), body: JSON.stringify(rows) });
        }
        if (!r.ok) {
            var err = await r.json().catch(function() { return { message: r.statusText }; });
            return { data: null, error: err };
        }
        var data = await r.json();
        return { data: data, error: null };
    } catch(e) {
        return { data: null, error: { message: e.message } };
    }
}

/**
 * Requête UPDATE sur une table Supabase.
 * @param {string} table - Nom de la table
 * @param {Object} values - Colonnes à mettre à jour
 * @param {string} filter - Filtre PostgREST (ex: 'id=eq.5' ou 'email=eq.test@test.com&creneau=eq.Samedi')
 * @returns {Promise<{data, error}>}
 */
async function sbUpdate(table, values, filter) {
    try {
        var url = SUPABASE_URL + '/rest/v1/' + table + '?' + filter;
        var r = await fetch(url, {
            method: 'PATCH',
            headers: sbHeaders(),
            body: JSON.stringify(values)
        });
        if (r.status === 401 && _accessToken) {
            var refreshed = await refreshSession();
            if (refreshed) r = await fetch(url, { method: 'PATCH', headers: sbHeaders(), body: JSON.stringify(values) });
        }
        if (!r.ok) {
            var err = await r.json().catch(function() { return { message: r.statusText }; });
            return { data: null, error: err };
        }
        var data = await r.json();
        return { data: data, error: null };
    } catch(e) {
        return { data: null, error: { message: e.message } };
    }
}

/**
 * Requête DELETE sur une table Supabase.
 * @param {string} table - Nom de la table
 * @param {string} filter - Filtre PostgREST (ex: 'id=eq.5')
 * @returns {Promise<{data, error}>}
 */
async function sbDelete(table, filter) {
    try {
        var url = SUPABASE_URL + '/rest/v1/' + table + '?' + filter;
        var r = await fetch(url, {
            method: 'DELETE',
            headers: sbHeaders()
        });
        if (r.status === 401 && _accessToken) {
            var refreshed = await refreshSession();
            if (refreshed) r = await fetch(url, { method: 'DELETE', headers: sbHeaders() });
        }
        if (!r.ok) {
            var err = await r.json().catch(function() { return { message: r.statusText }; });
            return { data: null, error: err };
        }
        var data = await r.json().catch(function() { return []; });
        return { data: data, error: null };
    } catch(e) {
        return { data: null, error: { message: e.message } };
    }
}

/**
 * Objet proxy qui imite l'interface du SDK Supabase : APP.supabase.from('table').select('*')
 * Permet aux pages HTML de fonctionner sans changement.
 */
var supabaseProxy = {
    from: function(table) {
        // Méthodes de filtre communes à select/update/delete
        function makeFilters() {
            var _f = [];
            return {
                _f: _f,
                eq: function(col, val) { _f.push(col + '=eq.' + encodeURIComponent(val)); return this; },
                neq: function(col, val) { _f.push(col + '=neq.' + encodeURIComponent(val)); return this; },
                in: function(col, vals) { _f.push(col + '=in.(' + vals.map(encodeURIComponent).join(',') + ')'); return this; },
                or: function(expr) { _f.push('or=(' + expr + ')'); return this; },
                match: function(obj) { var self = this; Object.keys(obj).forEach(function(k) { self.eq(k, obj[k]); }); return this; },
                order: function(col, opts) { _f.push('order=' + col + '.' + (opts && opts.ascending === false ? 'desc' : 'asc')); return this; },
                limit: function(n) { _f.push('limit=' + n); return this; },
                qs: function() { return _f.join('&'); }
            };
        }
        return {
            // ── SELECT ──────────────────────────────────────────────
            select: function(cols) {
                var q = 'select=' + encodeURIComponent(cols || '*');
                var filters = makeFilters();
                var chain = Object.create(filters);
                // maybeSingle() : retourne le premier résultat ou null
                var _single = false;
                chain.maybeSingle = function() { _single = true; return chain; };
                chain.single = function() { _single = true; return chain; };
                chain.then = function(resolve, reject) {
                    var fullQuery = q + (filters.qs() ? '&' + filters.qs() : '');
                    return sbQuery(table, fullQuery).then(function(result) {
                        if (_single && result.data) {
                            result.data = result.data.length > 0 ? result.data[0] : null;
                        }
                        if (resolve) resolve(result);
                    }, reject);
                };
                chain.catch = function(fn) { return chain.then(undefined, fn); };
                // Rendre chaînable (eq/in/or retournent chain, pas filters)
                ['eq','neq','in','or','match','order','limit'].forEach(function(m) {
                    var orig = chain[m];
                    chain[m] = function() { orig.apply(filters, arguments); return chain; };
                });
                return chain;
            },
            // ── INSERT ──────────────────────────────────────────────
            insert: function(rows) {
                var _promise = sbInsert(table, rows);
                // Supporter .select() après insert (no-op, les données sont déjà retournées)
                _promise.select = function() { return _promise; };
                return _promise;
            },
            // ── UPSERT ──────────────────────────────────────────────
            upsert: function(rows, opts) {
                var onConflict = opts && opts.onConflict ? '&on_conflict=' + opts.onConflict : '';
                return (async function() {
                    try {
                        var url = SUPABASE_URL + '/rest/v1/' + table + '?select=*' + onConflict;
                        var r = await fetch(url, {
                            method: 'POST',
                            headers: sbHeaders({ 'Prefer': 'return=representation,resolution=merge-duplicates' }),
                            body: JSON.stringify(rows)
                        });
                        if (!r.ok) {
                            var err = await r.json().catch(function() { return { message: r.statusText }; });
                            return { data: null, error: err };
                        }
                        var data = await r.json();
                        return { data: data, error: null };
                    } catch(e) {
                        return { data: null, error: { message: e.message } };
                    }
                })();
            },
            // ── UPDATE ──────────────────────────────────────────────
            update: function(values) {
                var filters = makeFilters();
                var chain = Object.create(filters);
                chain.then = function(resolve, reject) {
                    return sbUpdate(table, values, filters.qs()).then(resolve, reject);
                };
                chain.catch = function(fn) { return chain.then(undefined, fn); };
                ['eq','neq','in','or','match'].forEach(function(m) {
                    var orig = chain[m];
                    chain[m] = function() { orig.apply(filters, arguments); return chain; };
                });
                return chain;
            },
            // ── DELETE ──────────────────────────────────────────────
            delete: function() {
                var filters = makeFilters();
                var chain = Object.create(filters);
                chain.then = function(resolve, reject) {
                    return sbDelete(table, filters.qs()).then(resolve, reject);
                };
                chain.catch = function(fn) { return chain.then(undefined, fn); };
                ['eq','neq','in','or','match'].forEach(function(m) {
                    var orig = chain[m];
                    chain[m] = function() { orig.apply(filters, arguments); return chain; };
                });
                return chain;
            }
        };
    },
    // ── FUNCTIONS (Edge Functions) ───────────────────────────────────────
    functions: {
        invoke: async function(name, opts) {
            try {
                var r = await fetch(SUPABASE_URL + '/functions/v1/' + name, {
                    method: 'POST',
                    headers: sbHeaders(),
                    body: JSON.stringify(opts && opts.body ? opts.body : {})
                });
                var data = await r.json().catch(function() { return {}; });
                if (!r.ok) return { data: null, error: data };
                return { data: data, error: null };
            } catch(e) {
                return { data: null, error: { message: e.message } };
            }
        }
    },
    // ── RPC (PostgreSQL stored procedures) ───────────────────────────────
    // Permet d'appeler les fonctions définies en SQL côté Supabase.
    // Exemple : APP.supabase.rpc('annuler_presence', { p_email: '...', p_jour: 'samedi' })
    // Retourne { data, error } comme les autres méthodes.
    rpc: async function(fnName, params) {
        try {
            var url = SUPABASE_URL + '/rest/v1/rpc/' + encodeURIComponent(fnName);
            var body = JSON.stringify(params || {});
            var r = await fetch(url, {
                method: 'POST',
                headers: sbHeaders(),
                body: body
            });
            // Si 401 (token expiré), tenter un refresh et réessayer
            if (r.status === 401 && _accessToken) {
                var refreshed = await refreshSession();
                if (refreshed) {
                    r = await fetch(url, { method: 'POST', headers: sbHeaders(), body: body });
                }
            }
            var data = await r.json().catch(function() { return null; });
            if (!r.ok) {
                return { data: null, error: data || { message: r.statusText } };
            }
            return { data: data, error: null };
        } catch(e) {
            return { data: null, error: { message: e.message } };
        }
    },
    auth: {
        // Placeholder — l'auth est gérée par les fonctions loginGoogle/loginDiscord/etc.
        getUser: async function() {
            if (!_accessToken) return { data: { user: null }, error: null };
            try {
                var r = await fetch(SUPABASE_URL + '/auth/v1/user', { headers: sbHeaders() });
                if (!r.ok) return { data: { user: null }, error: { message: 'Non connecté' } };
                var user = await r.json();
                return { data: { user: user }, error: null };
            } catch(e) {
                return { data: { user: null }, error: { message: e.message } };
            }
        },
        signOut: async function() {
            if (_accessToken) {
                try {
                    await fetch(SUPABASE_URL + '/auth/v1/logout', {
                        method: 'POST',
                        headers: sbHeaders()
                    });
                } catch(e) {}
            }
            _accessToken = null;
            localStorage.removeItem('melusine_session');
            return { error: null };
        },
        signInWithPassword: async function(creds) {
            try {
                var r = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=password', {
                    method: 'POST',
                    headers: { 'apikey': SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: creds.email, password: creds.password })
                });
                var data = await r.json();
                if (!r.ok) return { data: null, error: data };
                _accessToken = data.access_token;
                localStorage.setItem('melusine_session', JSON.stringify(data));
                return { data: { user: data.user, session: data }, error: null };
            } catch(e) {
                return { data: null, error: { message: e.message } };
            }
        },
        signUp: async function(creds) {
            try {
                var r = await fetch(SUPABASE_URL + '/auth/v1/signup', {
                    method: 'POST',
                    headers: { 'apikey': SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: creds.email, password: creds.password, data: creds.options ? creds.options.data : {} })
                });
                var data = await r.json();
                if (!r.ok) return { data: null, error: data };
                if (data.access_token) {
                    _accessToken = data.access_token;
                    localStorage.setItem('melusine_session', JSON.stringify(data));
                }
                return { data: { user: data.user || data, session: data }, error: null };
            } catch(e) {
                return { data: null, error: { message: e.message } };
            }
        },
        resetPasswordForEmail: async function(email) {
            try {
                var redirectTo = (window.location.origin + window.location.pathname).replace(/\/[^\/]*$/, '/index.html');
                var r = await fetch(SUPABASE_URL + '/auth/v1/recover', {
                    method: 'POST',
                    headers: { 'apikey': SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: email, gotrue_meta_security: {}, redirect_to: redirectTo })
                });
                if (!r.ok) { var err = await r.json(); return { error: err }; }
                return { error: null };
            } catch(e) {
                return { error: { message: e.message } };
            }
        },
        updateUser: async function(updates) {
            try {
                var r = await fetch(SUPABASE_URL + '/auth/v1/user', {
                    method: 'PUT',
                    headers: sbHeaders(),
                    body: JSON.stringify(updates)
                });
                var data = await r.json();
                if (!r.ok) return { data: null, error: data };
                return { data: { user: data }, error: null };
            } catch(e) {
                return { data: null, error: { message: e.message } };
            }
        },
        signInWithOAuth: function(opts) {
            var provider = opts.provider;
            var redirectTo = opts.options && opts.options.redirectTo
                ? opts.options.redirectTo
                : window.location.href;
            var url = SUPABASE_URL + '/auth/v1/authorize?provider=' + provider
                + '&redirect_to=' + encodeURIComponent(redirectTo);
            window.location.href = url;
            return { error: null };
        }
    }
};

// =============================================================================

// Alias pour que le reste du code (et les pages HTML) puisse utiliser "supabase.from(...)"
const supabase = supabaseProxy;

// ── État global ─────────────────────────────────────────────────────────────
let currentUser = null;   // { nom, email, id } — null si déconnecté
let currentRole = 'joueur';
let accompagnants = [];
let pendingInscription = null;
let pendingSSOUser = null;

// Exposer l'état global en lecture pour les pages spécifiques
// Note : setPresence/annulerPresence sont exposées plus bas (après leur définition)
// car elles ne sont pas encore déclarées à ce stade du fichier.
window.APP = {
    get currentUser() { return currentUser; },
    get currentRole() { return currentRole; },
    get accompagnants() { return accompagnants; },
    set accompagnants(val) { accompagnants = val; },
    SUPABASE_URL: SUPABASE_URL,
    SUPABASE_KEY: SUPABASE_ANON_KEY,
    // Proxy qui imite le SDK Supabase — les pages HTML utilisent APP.supabase.from('table')...
    get supabase() { return supabaseProxy; }
};

// =============================================================================
// SÉCURITÉ XSS
// =============================================================================

/**
 * Échappe les caractères HTML dangereux pour empêcher les injections XSS.
 * @param {string} str - Chaîne à échapper
 * @returns {string} Chaîne échappée
 */
function escHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Échappe le HTML mais autorise les balises de mise en forme simples.
 * Utilisé pour les champs de config qui peuvent contenir du formatage
 * (bienvenue_texte, restauration_intro, etc.).
 * Balises autorisées : strong, em, b, i, br, a (avec href https uniquement).
 * @param {string} str - Chaîne à échapper partiellement
 * @returns {string} Chaîne avec balises sûres préservées
 */
function escHtmlSafe(str) {
    if (!str) return '';
    // D'abord on échappe tout
    var escaped = escHtml(str);
    // Puis on ré-autorise les balises sûres
    escaped = escaped.replace(/&lt;(\/?(strong|em|b|i|br)\s*\/?)&gt;/gi, '<$1>');
    // Ré-autoriser les liens <a href="https://...">texte</a>
    escaped = escaped.replace(/&lt;a\s+href=&quot;(https?:\/\/[^&]*)&quot;[^&]*&gt;/gi, '<a href="$1" target="_blank" rel="noopener">');
    escaped = escaped.replace(/&lt;\/a&gt;/gi, '</a>');
    return escaped;
}

/**
 * Échappe une chaîne pour insertion dans un attribut onclick='...'.
 * Gère les apostrophes, backslashes, et retours à la ligne.
 * @param {string} s - Chaîne à échapper
 * @returns {string} Chaîne sûre pour un attribut onclick
 */
function esc(s) {
    return (s||'').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '');
}

// =============================================================================
// TOASTS (notifications utilisateur)
// =============================================================================

/**
 * Affiche une notification temporaire en bas de l'écran.
 * @param {string} msg - Message à afficher
 * @param {string} type - Type de toast : 'info', 'success', 'error'
 * @param {Object} options - Options supplémentaires (linkText, linkHref)
 */
function toast(msg, type='info', options) {
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    if (options && options.linkText && options.linkHref) {
        var link = document.createElement('a');
        link.textContent = ' ' + options.linkText;
        link.href = options.linkHref;
        link.style.cssText = 'color:inherit;font-weight:600;text-decoration:underline;margin-left:6px';
        el.appendChild(link);
    }
    document.getElementById('toasts').appendChild(el);
    setTimeout(() => { el.style.opacity='0'; setTimeout(() => el.remove(), 300); }, 4000);
}

// =============================================================================
// CHARGEMENT DES DONNÉES (remplace callAPI / callAPIPost / fetchAllPublic)
// =============================================================================
// Toutes les lectures passent maintenant par des requêtes directes Supabase.
// Plus besoin de proxy Cloudflare Worker ni de cache localStorage :
// Supabase répond en ~50-100ms (vs ~7s pour Google Apps Script).

/**
 * Charge TOUTES les données publiques + données utilisateur en parallèle.
 * Remplace l'ancien fetchAllPublic() qui faisait un seul appel GAS.
 * Ici on fait plusieurs requêtes Supabase en parallèle (bien plus rapide).
 *
 * @returns {Object} Objet contenant config, programme, inscriptions, etc.
 *   Structure similaire à l'ancien get_all_public pour compatibilité.
 */
async function fetchAllData() {
    // Cache simple : si les données ont déjà été chargées dans cette session de page,
    // on retourne le cache au lieu de refaire toutes les requêtes Supabase.
    // Cela évite le double-fetch entre loadTheme() et onPageInit().
    if (_allDataCache) return _allDataCache;
    // Éviter les appels concurrents : si un fetch est déjà en cours, réutiliser la même Promise
    if (_allDataCachePromise) return _allDataCachePromise;
    _allDataCachePromise = _fetchAllDataImpl();
    var result = await _allDataCachePromise;
    _allDataCachePromise = null;
    return result;
}

/**
 * Position chronologique d'un créneau d'après son libellé (ex. « Samedi 21h30-3h », « Dimanche 10h-12h30 »).
 * @param {string} libelle - Libellé du créneau
 * @returns {number} jour * 10000 + minutes de début (samedi = 0, dimanche = 1) ; 99999999 si le libellé n'est pas reconnu
 *   (il passe alors en fin de liste, sans casser le tri)
 */
function positionCreneau(libelle) {
    var texte = String(libelle || '').toLowerCase();
    var jour = texte.indexOf('samedi') > -1 ? 0 : (texte.indexOf('dimanche') > -1 ? 1 : -1);
    var heure = texte.match(/(\d{1,2})\s*h\s*(\d{2})?/);
    if (jour < 0 || !heure) return 99999999;
    return jour * 10000 + parseInt(heure[1], 10) * 60 + (heure[2] ? parseInt(heure[2], 10) : 0);
}

/**
 * Trie des créneaux dans l'ordre chronologique (jour, puis heure de début), puis par identifiant en cas d'égalité.
 * Pourquoi : la base ne garantit aucun ordre (une ligne modifiée revient en dernier), et un créneau ajouté plus tard
 * reçoit un identifiant plus grand sans être plus tardif dans le week-end.
 * @param {Array<{creneau: string, id?: number}>} creneaux
 * @returns {Array} Nouvelle liste triée (l'originale n'est pas modifiée)
 */
function trierCreneaux(creneaux) {
    return (creneaux || []).slice().sort(function(a, b) {
        return (positionCreneau(a.creneau) - positionCreneau(b.creneau)) || ((a.id || 0) - (b.id || 0));
    });
}

/**
 * Transforme des lignes de comptage ({ ..., inscrits: n }) en n lignes SANS NOM, pour que le calcul des places
 * restantes (qui compte des lignes) fonctionne à l'identique pour un visiteur.
 * @param {Array} lignes - Lignes de comptage renvoyées par une vue « *_comptes »
 * @param {Function} fabrique - Construit une ligne anonyme à partir d'une ligne de comptage
 * @returns {Array} Lignes sans nom (au plus 500 par ligne de comptage, par prudence)
 */
function developperComptes(lignes, fabrique) {
    var resultat = [];
    (lignes || []).forEach(function(l) {
        var n = Math.min(parseInt(l.inscrits, 10) || 0, 500);
        for (var i = 0; i < n; i++) resultat.push(fabrique(l));
    });
    return resultat;
}

/**
 * Convertit la réponse de la fonction SQL get_donnees_page (migration 015) en tableau « résultats » de MÊME FORME
 * que celui des anciennes requêtes (une entrée { data, error } par requête, dans le même ordre : 0 config,
 * 1 programme, 2 inscriptions, 3 créneaux, 4 bénévoles, 5 restauration, 6 animations, 7 repas, puis, pour un
 * compte connecté, 8 à 13 : mes inscriptions, accompagnants, bénévolat, propositions, repas, présences).
 * Le reste de _fetchAllDataImpl n'a ainsi rien à changer.
 * @param {Object} donnees - Réponse JSON de get_donnees_page
 * @param {boolean} connecte - Le site se croit-il connecté ? (doit concorder avec la réponse)
 * @returns {Array|null} Les résultats, ou null si la réponse est inutilisable ou incohérente (le site retombe alors
 *   sur les anciennes requêtes : par exemple un jeton expiré vu comme « visiteur » par la base)
 */
function resultatsDepuisDonneesPage(donnees, connecte) {
    if (!donnees || typeof donnees !== 'object' || donnees.connecte !== connecte) return null;
    var cles = ['config', 'programme', 'inscriptions', 'creneaux', 'benevoles', 'restauration', 'animations', 'repas'];
    if (connecte) cles = cles.concat(['mes_inscriptions', 'mes_accompagnants', 'mes_benevoles', 'mes_propositions', 'mes_repas', 'mes_presences']);
    var enErreur = Array.isArray(donnees.erreurs) ? donnees.erreurs : [];
    var resultats = [];
    for (var i = 0; i < cles.length; i++) {
        var lignes = donnees[cles[i]];
        if (!Array.isArray(lignes)) return null;   // réponse incomplète : on ne devine rien
        // Même convention que les requêtes séparées : une section illisible porte une erreur (les pages le testent)
        resultats.push(enErreur.indexOf(cles[i]) > -1 ? { data: [], error: { message: 'Section illisible : ' + cles[i] } } : { data: lignes, error: null });
    }
    return resultats;
}

/**
 * Charge toutes les données de la page en UN SEUL appel (fonction SQL get_donnees_page, migration 015).
 * Visiteur : GET avec la clé publique dans l'URL (pas de requête préalable de sécurité). Connecté : GET avec le jeton.
 * Sécurité : la fonction s'exécute avec les droits de l'appelant ; elle ne donne rien de plus que les requêtes séparées.
 * @param {boolean} connecte - État de connexion vu par le site
 * @returns {Promise<Array|null>} Les résultats au format des anciennes requêtes, ou null (fonction absente, erreur,
 *   réponse incohérente) : l'appelant utilise alors les anciennes requêtes
 */
async function chargerViaDonneesPage(connecte) {
    try {
        var url = SUPABASE_URL + '/rest/v1/rpc/get_donnees_page';
        var r;
        if (!_accessToken) {
            r = await fetch(url + '?apikey=' + encodeURIComponent(SUPABASE_ANON_KEY));
        } else {
            r = await fetch(url, { headers: sbHeaders() });
            if (r.status === 401) {
                var rafraichi = await refreshSession();
                if (!rafraichi) return null;
                r = await fetch(url, { headers: sbHeaders() });
            }
        }
        if (!r.ok) return null;   // fonction absente (migration pas encore appliquée) ou erreur serveur
        var donnees = await r.json();
        var resultats = resultatsDepuisDonneesPage(donnees, connecte);
        // Rôle reçu avec les données : évite la requête séparée de fetchRole (une étape de moins). Mémorisé avec l'e-mail
        // pour qu'il ne puisse servir qu'au même compte ; ne sert qu'à choisir l'affichage (les droits sont décidés par la base).
        if (resultats && connecte && currentUser && currentUser.email && typeof donnees.role === 'string' && donnees.role) {
            _roleDonneesPage = { email: currentUser.email, role: donnees.role };
        }
        return resultats;
    } catch (e) {
        return null;
    }
}

/**
 * Annule une table du MJ connecté (bouton « Annuler la table » / « Retirer ma proposition », présent dans
 * « Espace MJ » et « Mes inscriptions »). Appelle la fonction SQL mj_annuler_ma_table (migration 017) : la base
 * vérifie elle-même que la table est bien la sienne. Pour une table validée, les joueurs inscrits sont désinscrits
 * et prévenus par e-mail : on le dit AVANT de demander la confirmation. Fonctionne même quand les propositions sont
 * fermées (se rétracter reste possible). Après succès, rappelle window.apresAnnulationTable (définie par la page)
 * pour rafraîchir sa liste.
 * @param {HTMLElement} bouton - Le bouton cliqué (porte data-id, data-jeu, data-creneau, data-statut)
 */
async function annulerTableMJ(bouton) {
    var id = bouton.getAttribute('data-id');
    var jeu = bouton.getAttribute('data-jeu') || '';
    var creneau = bouton.getAttribute('data-creneau') || '';
    var validee = bouton.getAttribute('data-statut') === 'validé';
    if (!id || !currentUser) return;

    // Combien de joueurs sont concernés ? (comptes connectés : la liste des inscrits est lisible ; en cas d'échec on demande sans le nombre)
    var nombre = null;
    if (validee) {
        try {
            var lecture = await supabase.from('inscriptions_publiques').select('jeu, creneau, statut').eq('jeu', jeu).eq('creneau', creneau);
            if (!lecture.error && lecture.data) {
                nombre = lecture.data.filter(function(i) { return i.statut === 'inscrit' || i.statut === 'attente'; }).length;
            }
        } catch (e) { /* on demande confirmation sans le nombre */ }
    }

    var question = validee
        ? 'Annuler la table « ' + jeu + ' » (' + creneau + ') ?\n\n'
            + (nombre === null ? 'Les joueurs inscrits éventuels seront désinscrits et prévenus par e-mail.'
                : (nombre === 0 ? 'Aucun joueur n\'est inscrit pour le moment.' : nombre + ' joueur(s) inscrit(s) ou en liste d\'attente seront désinscrits et prévenus par e-mail.'))
            + '\n\nCette action est définitive.'
        : 'Retirer votre proposition « ' + jeu + ' » (' + creneau + ') ?\n\nCette action est définitive.';
    if (!window.confirm(question)) return;

    bouton.disabled = true;
    var libelle = bouton.textContent;
    bouton.textContent = 'Annulation…';
    try {
        var r = await supabase.rpc('mj_annuler_ma_table', { p_id: id });
        var reponse = r && r.data;
        if ((r && r.error) || !reponse || reponse.error || !reponse.ok) {
            throw new Error((reponse && reponse.error) || (r && r.error && r.error.message) || 'Erreur');
        }
        invalidateCache();
        toast(validee && reponse.inscrits_annules > 0
            ? 'Table annulée. ' + reponse.inscrits_annules + ' joueur(s) prévenu(s) par e-mail.'
            : 'Table annulée.', 'success');
        if (typeof window.apresAnnulationTable === 'function') await window.apresAnnulationTable();
    } catch (e) {
        bouton.disabled = false;
        bouton.textContent = libelle;
        toast('Annulation impossible : ' + (e.message || 'erreur inconnue') + '. Si la table devrait pouvoir être annulée, contactez un admin.', 'error');
    }
}

/**
 * Implémentation réelle de fetchAllData (appelée une seule fois par page).
 */
async function _fetchAllDataImpl() {
    try {
        // --- Requêtes publiques (pas besoin d'être connecté) ---
        // Visiteur (non connecté) : AUCUN nom d'inscrit. Il reçoit seulement des nombres par table et par créneau
        // (vues benevoles_comptes et inscriptions_comptes, migration 009a), transformés plus bas en lignes sans nom
        // pour que le calcul des places restantes reste le même. Connecté : les vues avec pseudos (009b les
        // réserve aux comptes connectés).
        var connecte = !!(currentUser && currentUser.email);
        var generationDebut = _generationCache;
        var queries = [
            /* 0 */ supabase.from('config').select('*'),
            /* 1 */ supabase.from('programme_public').select('*').or('statut_table.eq.validé,statut_table.eq.,statut_table.is.null'),   // vue SANS e-mail du MJ, tables validées seulement (migration 007)
            /* 2 */ connecte
                ? supabase.from('inscriptions_publiques').select('nom, creneau, jeu, statut, type_inscrit, nom_accompagnant').in('statut', ['inscrit', 'attente'])
                : supabase.from('inscriptions_comptes').select('creneau, jeu, inscrits'),
            /* 3 */ supabase.from('creneaux_benevoles').select('*'),
            /* 4 */ connecte
                ? supabase.from('benevoles_publics').select('*')           // pseudos, SANS e-mail (migrations 006 et 009b)
                : supabase.from('benevoles_comptes').select('creneau, inscrits'),   // nombres seulement
            /* 5 */ supabase.from('restauration').select('*'),
            /* 6 */ supabase.from('animations').select('*'),
            /* 7 */ supabase.from('repas_publics').select('*').eq('statut', 'inscrit')
        ];

        // --- Requêtes privées (seulement si connecté) ---
        var privateStart = queries.length;
        if (currentUser && currentUser.email) {
            /* 8 */ queries.push(supabase.from('inscriptions').select('*').eq('email', currentUser.email).in('statut', ['inscrit', 'attente']));
            /* 9 */ queries.push(supabase.from('accompagnants').select('*').eq('email_parent', currentUser.email));
            /* 10 */ queries.push(supabase.from('benevoles').select('*').eq('email', currentUser.email).eq('statut', 'inscrit'));
            /* 11 */ queries.push(supabase.from('programme').select('*').eq('email_mj', currentUser.email));
            /* 12 */ queries.push(supabase.from('repas').select('*').eq('email', currentUser.email).eq('statut', 'inscrit'));
            /* 13 */ queries.push(supabase.from('presences').select('*').eq('email', currentUser.email));
        }

        // Un seul appel (fonction SQL get_donnees_page) ; repli sur les requêtes séparées ci-dessus si besoin.
        // Les « queries » ne partent qu'à leur « await » (constructeur paresseux) : en cas de succès, aucune n'est envoyée.
        var results = (await chargerViaDonneesPage(connecte)) || (await Promise.all(queries));

        // Config clé/valeur
        var config = {};
        (results[0].data || []).forEach(function(row) {
            if (row.cle) config[row.cle.trim()] = (row.valeur || '').trim();
        });
        appliquerOuvertures(config);   // interrupteurs d'ouverture (clés ouverture_*)
        appliquerAffichages(config);   // interrupteurs d'affichage (clés affichage_*)

        // Compteur repas
        var repasAll = results[7].data || [];

        // ── Calcul places restantes pour le programme ──
        // (équivalent de getProgrammeAvecPlaces() dans l'ancien code.gs)
        var programmeRows = results[1].data || [];
        var inscriptionsRows = results[2].data || [];
        if (!connecte) {
            // Visiteur : une ligne SANS NOM par inscrit (le nombre vient de la vue de comptage).
            // Asymétrie voulue : seules les lignes « inscrit » existent ici (pas de liste d'attente) ; un connecté reçoit
            // aussi les « attente » avec leurs noms. Aucune page ne doit compter les « attente » pour un visiteur.
            inscriptionsRows = developperComptes(inscriptionsRows, function(l) {
                return { creneau: l.creneau, jeu: l.jeu, statut: 'inscrit', type_inscrit: 'principal', nom: '', nom_accompagnant: '' };
            });
        }
        var inscCounts = {};
        inscriptionsRows.forEach(function(ins) {
            if (ins.statut === 'inscrit') {
                var key = ins.creneau + '|||' + ins.jeu;
                inscCounts[key] = (inscCounts[key] || 0) + 1;
            }
        });
        programmeRows.forEach(function(p) {
            var key = p.creneau + '|||' + p.jeu;
            var maxPlaces = parseInt(p.places) || 0;
            var placesWeb = p.places_web ? parseInt(p.places_web) : maxPlaces;
            var inscrits = inscCounts[key] || 0;
            p.places_restantes = Math.max(0, maxPlaces - inscrits);
            p.places_web_restantes = Math.max(0, placesWeb - inscrits);
            p.inscrits = inscrits;
            p.complet_web = p.places_web_restantes <= 0;
            p.complet = p.places_restantes <= 0;
            p.has_quota = (p.places_web && parseInt(p.places_web) < maxPlaces);
        });

        // ── Calcul places restantes pour les créneaux bénévoles ──
        // (équivalent de getPostesBenevoles() dans l'ancien code.gs)
        var creneauxBen = results[3].data || [];
        // Ordre chronologique (jour puis heure de début) : la base ne garantit aucun ordre (une ligne modifiée,
        // par exemple un changement du nombre de places, peut revenir en dernier).
        creneauxBen = trierCreneaux(creneauxBen);
        var benevolesAll = results[4].data || [];
        if (!connecte) {
            benevolesAll = developperComptes(benevolesAll, function(l) {
                return { creneau: l.creneau, statut: 'inscrit', nom: '', nom_accompagnant: '' };
            });
        }
        var benCounts = {};
        var benNoms = {};
        benevolesAll.forEach(function(b) {
            benCounts[b.creneau] = (benCounts[b.creneau] || 0) + 1;
            if (!benNoms[b.creneau]) benNoms[b.creneau] = [];
            benNoms[b.creneau].push(b.nom_accompagnant || b.nom || '');
        });
        creneauxBen.forEach(function(c) {
            var maxP = parseInt(c.places) || 0;
            var ins = benCounts[c.creneau] || 0;
            c.inscrits = ins;
            c.places_restantes = Math.max(0, maxP - ins);
            c.complet = c.places_restantes <= 0;
            // Visiteur : AUCUN nom (règle explicite). Connecté : tous les noms, y compris un éventuel nom vide ignoré.
            c.noms_inscrits = connecte ? (benNoms[c.creneau] || []).filter(function(nom) { return nom; }) : [];
        });

        // Si le programme ou les inscriptions n'ont pas pu être lus (ex. vue absente), les places restantes
        // seraient FAUSSES (tout paraîtrait libre) : on ne fournit pas de programme plutôt qu'un faux.
        var programmeErreur = !!((results[1] && results[1].error) || (results[2] && results[2].error));

        // Construire l'objet de retour compatible avec l'ancien format
        var allData = {
            ok: true,
            config: config,
            programme: programmeErreur ? null : programmeRows,
            programme_erreur: programmeErreur,
            inscriptions_publiques: inscriptionsRows,
            inscriptions: inscriptionsRows,  // alias pour compatibilité
            creneaux_benevoles: creneauxBen,
            benevoles_all: benevolesAll,
            // Vrai si la liste publique des bénévoles n'a pas pu être lue (ex. vue absente) : les places
            // restantes seraient alors FAUSSES (tous les créneaux paraîtraient libres). La page Bénévoles
            // affiche un message d'erreur plutôt que de montrer ces chiffres.
            benevoles_erreur: !!(results[4] && results[4].error),
            restauration: results[5].data || [],
            animations: results[6].data || [],
            repas_count: repasAll.length
        };

        // Données privées si connecté
        if (currentUser && currentUser.email) {
            allData.mes_inscriptions = (results[privateStart] || {}).data || [];
            var mesAcc = (results[privateStart + 1] || {}).data || [];
            allData.mes_accompagnants = mesAcc;
            accompagnants = mesAcc;
            allData.mes_benevoles = (results[privateStart + 2] || {}).data || [];
            allData.mes_propositions = (results[privateStart + 3] || {}).data || [];
            allData.mes_repas = (results[privateStart + 4] || {}).data || [];
            // Présences à la convention (samedi/dimanche, principal + accompagnants)
            allData.mes_presences = (results[privateStart + 5] || {}).data || [];
        }

        // Stocker dans le cache mémoire pour éviter le double-fetch
        if (generationDebut === _generationCache) _allDataCache = allData;   // sinon : connexion ou écriture survenue pendant le chargement
        // Et garder une copie « publique » dans le navigateur pour l'affichage instantané à la visite
        // suivante, SEULEMENT si les 8 requêtes publiques ont toutes réussi : sinon une panne réseau
        // remplacerait une bonne copie par des listes vides (« programme en préparation » à tort).
        var publicOk = results.slice(0, privateStart).every(function(res) { return res && !res.error; });
        if (publicOk) savePublicCache(allData);
        return allData;
    } catch(e) {
        console.error('fetchAllData erreur:', e);
        return null;
    }
}

// ── Copie publique des données, gardée dans le navigateur (affichage instantané) ──────────────
// Idée : à la 2e visite, on affiche TOUT DE SUITE ce qu'on a reçu la dernière fois, puis on rafraîchit
// en arrière-plan. Pour un programme vide, « Le programme est en préparation » apparaît sans attente.
//
// Ce qu'on stocke (données déjà publiques) : config, programme, créneaux bénévoles, restauration,
// animations, nombre de repas, limités aux colonnes de la liste blanche ci-dessous. Ce qu'on ne stocke
// JAMAIS : e-mails, noms des inscrits, données de l'utilisateur connecté.
// Utilisée uniquement pour un VISITEUR : un utilisateur connecté a besoin de ses inscriptions pour
// afficher les bons boutons, et elles arrivent avec la même requête (aucun gain à afficher avant).
var CLE_CACHE_PUBLIC = 'melusine_cache_public_v1';
var DUREE_MAX_CACHE_PUBLIC = 24 * 3600 * 1000;   // au-delà d'un jour, on l'ignore (places vite périmées)

// LISTE BLANCHE des colonnes gardées : seules celles qu'affichent les pages. Une colonne ajoutée plus
// tard à la base (note interne, téléphone…) ne sera donc JAMAIS recopiée dans le navigateur par défaut.
// À mettre à jour si une page affiche une nouvelle colonne.
var COLONNES_CACHE_PROGRAMME = ['creneau', 'jeu', 'mj', 'systeme', 'description', 'content_warning',
    'places', 'places_web', 'statut_table', 'places_restantes', 'places_web_restantes',
    'inscrits', 'complet', 'complet_web', 'has_quota'];
var COLONNES_CACHE_CRENEAUX = ['creneau', 'description', 'places', 'inscrits', 'places_restantes', 'complet'];

/** Copie d'une ligne limitée aux colonnes autorisées. */
function colonnesAutorisees(ligne, autorisees) {
    var copie = {};
    autorisees.forEach(function(cle) {
        if (ligne && ligne[cle] !== undefined) copie[cle] = ligne[cle];
    });
    return copie;
}

/** Forme « publique » des données, prête à être stockée. */
function versCachePublic(allData) {
    return {
        config: allData.config || {},
        programme: (allData.programme || []).map(function(t) { return colonnesAutorisees(t, COLONNES_CACHE_PROGRAMME); }),
        creneaux_benevoles: (allData.creneaux_benevoles || []).map(function(c) { return colonnesAutorisees(c, COLONNES_CACHE_CRENEAUX); }),
        restauration: allData.restauration || [],
        animations: allData.animations || [],
        repas_count: allData.repas_count || 0,
        inscriptions_publiques: []
    };
}

function savePublicCache(allData) {
    try {
        localStorage.setItem(CLE_CACHE_PUBLIC, JSON.stringify({ t: Date.now(), d: versCachePublic(allData) }));
    } catch(e) { /* stockage plein ou bloqué : sans conséquence, on n'aura simplement pas de cache */ }
}

/**
 * Renvoie la copie publique de la dernière visite, ou null (pas de copie, trop ancienne, illisible,
 * ou utilisateur connecté).
 */
function readPublicCache() {
    if (currentUser || _accessToken) return null;
    try {
        var brut = JSON.parse(localStorage.getItem(CLE_CACHE_PUBLIC) || 'null');
        if (!brut || !brut.d || Date.now() - brut.t > DUREE_MAX_CACHE_PUBLIC) return null;
        appliquerOuvertures(brut.d.config);   // la copie garde aussi l'état des interrupteurs
        appliquerAffichages(brut.d.config);
        return brut.d;
    } catch(e) { return null; }
}

// Cache config en mémoire (évite les appels multiples dans la même page)
var _configCacheClient = null;
// Cache fetchAllData en mémoire : évite le double-fetch (loadTheme + onPageInit)
var _allDataCache = null;
var _allDataCachePromise = null;
var _roleDonneesPage = null;   // { email, role } reçu avec get_donnees_page ; lu une seule fois par fetchRole
var _generationCache = 0;   // incrémentée à chaque invalidation : un chargement lancé avant ne doit pas écraser le cache d'après

/**
 * Invalide le cache de fetchAllData.
 * À appeler après chaque écriture (inscription, annulation, etc.)
 * pour que le prochain fetchAllData() recharge les données fraîches.
 */
function invalidateCache() {
    _generationCache++;
    _roleDonneesPage = null;
    _allDataCache = null;
    _allDataCachePromise = null;
    _configCacheClient = null;
}
// Exposer pour que les pages puissent l'appeler après une action
window.invalidateCache = invalidateCache;

/**
 * Charge la configuration du site depuis la table config.
 * Mise en cache mémoire : un seul appel réseau par session de page.
 * @returns {Object} Objet clé/valeur de la config
 */
async function fetchConfig() {
    if (_configCacheClient) return _configCacheClient;
    try {
        var { data, error } = await supabase.from('config').select('*');
        if (error) throw error;
        if (!data) return null;
        var c = {};
        data.forEach(function(row) {
            if (row.cle) c[row.cle.trim()] = (row.valeur || '').trim();
        });
        _configCacheClient = c;
        return c;
    } catch(e) {
        console.error('fetchConfig erreur:', e);
        return null;
    }
}

/**
 * Lit les données d'une table Supabase.
 * Remplace l'ancien fetchSheetData() qui lisait un onglet Google Sheet.
 * @param {string} table - Nom de la table Supabase
 * @returns {Array} Lignes de la table
 */
async function fetchSheetData(table) {
    try {
        var { data, error } = await supabase.from(table).select('*');
        if (error) throw error;
        return data || [];
    } catch(e) {
        console.error('fetchSheetData erreur:', e);
        return null;
    }
}

/**
 * Alias de fetchAllData pour compatibilité avec le code existant.
 * Les pages qui appelaient fetchAllPublic() continuent de fonctionner.
 */
async function fetchAllPublic() {
    return fetchAllData();
}


// =============================================================================
// PRÉSENCES À LA CONVENTION
// =============================================================================
// Helpers pour gérer la présence d'un utilisateur (et de ses accompagnants)
// à la convention, indépendamment de ses inscriptions à des tables.
//
// Voir presences.sql pour la structure de la table et les triggers.
//
// LOGIQUE :
//   - setPresence(jour, opts) : crée une présence pour le jour donné.
//     Auto-créée par trigger SQL si on s'inscrit à une table/repas/bénévolat
//     ce jour-là, donc cet helper est utilisé uniquement pour la déclaration
//     "explicite" de présence (cases à cocher dans mes-inscriptions.html
//     ou modal post-login).
//   - annulerPresence(jour, opts) : appelle la RPC annuler_presence qui
//     supprime la présence ET annule les inscriptions/repas/bénévolats du jour.
//     ATTENTION : opération destructive, à confirmer côté UI.
//
// SÉCURITÉ :
//   - Les deux helpers utilisent currentUser.email comme email cible
//     (jamais une valeur arbitraire).
//   - Le RLS Supabase impose le filtre côté DB (ceinture-bretelles).

/**
 * Crée une présence à la convention pour un jour donné.
 * Si la présence existe déjà, ne fait rien (le RLS + l'index unique côté DB
 * garantissent l'idempotence ; on traite l'erreur de doublon comme un succès).
 *
 * @param {string} jour - 'samedi' ou 'dimanche'
 * @param {Object} [opts] - Options
 * @param {string} [opts.nom_accompagnant] - Si défini, crée la présence pour
 *   un accompagnant (sinon pour le user principal).
 * @returns {Promise<{ok: boolean, error: string|null}>}
 */
async function setPresence(jour, opts) {
    opts = opts || {};

    // Validations basiques côté client (la DB re-vérifiera)
    if (!currentUser || !currentUser.email) {
        return { ok: false, error: 'Non connecté' };
    }
    if (jour !== 'samedi' && jour !== 'dimanche') {
        return { ok: false, error: 'Jour invalide (samedi ou dimanche attendu)' };
    }

    // Construire la ligne à insérer
    var row = {
        email: currentUser.email,
        nom: currentUser.nom || currentUser.email,
        jour: jour,
        type_inscrit: opts.nom_accompagnant ? 'accompagnant' : 'principal',
        nom_accompagnant: opts.nom_accompagnant || null
    };

    var res = await supabaseProxy.from('presences').insert(row);

    if (res.error) {
        // Code 23505 = unique_violation = présence déjà existante → on considère ok
        // (idempotence : "set" doit être no-op si déjà set)
        var code = res.error.code || '';
        var msg  = (res.error.message || '').toLowerCase();
        if (code === '23505' || msg.indexOf('duplicate') !== -1 || msg.indexOf('unique') !== -1) {
            return { ok: true, error: null, alreadyExists: true };
        }
        return { ok: false, error: res.error.message || 'Erreur lors de la création de la présence' };
    }

    // Invalider le cache pour que le prochain fetchAllData() récupère la nouvelle présence
    invalidateCache();
    return { ok: true, error: null };
}

/**
 * Annule la présence d'un utilisateur (ou d'un accompagnant) pour un jour donné.
 * Appelle la RPC annuler_presence qui :
 *   1. Annule (statut='annulé') toutes les inscriptions tables du jour
 *   2. Annule les bénévolats du jour (si principal)
 *   3. Annule les repas du jour
 *   4. Supprime la ligne presences correspondante
 *
 * ATTENTION : opération destructive. À CONFIRMER côté UI avant l'appel
 * (un dialog "vos inscriptions tables/repas/bénévolat seront annulées").
 *
 * @param {string} jour - 'samedi' ou 'dimanche'
 * @param {Object} [opts]
 * @param {string} [opts.nom_accompagnant] - Si défini, annule pour un accompagnant
 * @returns {Promise<{ok: boolean, error: string|null, stats: Object}>}
 */
async function annulerPresence(jour, opts) {
    opts = opts || {};

    if (!currentUser || !currentUser.email) {
        return { ok: false, error: 'Non connecté' };
    }
    if (jour !== 'samedi' && jour !== 'dimanche') {
        return { ok: false, error: 'Jour invalide (samedi ou dimanche attendu)' };
    }

    var res = await supabaseProxy.rpc('annuler_presence', {
        p_email: currentUser.email,
        p_jour: jour,
        p_nom_accompagnant: opts.nom_accompagnant || null
    });

    if (res.error) {
        return { ok: false, error: res.error.message || 'Erreur lors de l\'annulation' };
    }

    // La RPC retourne { ok, nb_inscriptions_annulees, nb_benevoles_annules, nb_repas_annules }
    // ou { error: '...' } si validation côté DB a échoué
    var data = res.data || {};
    if (data.error) {
        return { ok: false, error: data.error };
    }

    invalidateCache();
    return {
        ok: true,
        error: null,
        stats: {
            nb_inscriptions: data.nb_inscriptions_annulees || 0,
            nb_benevoles:    data.nb_benevoles_annules     || 0,
            nb_repas:        data.nb_repas_annules         || 0
        }
    };
}

// Exposer les helpers présences pour les pages HTML.
// Utilisation depuis une page :
//   await APP.setPresence('samedi');
//   await APP.annulerPresence('dimanche', { nom_accompagnant: 'Lucie' });
window.APP.setPresence     = setPresence;
window.APP.annulerPresence = annulerPresence;


// =============================================================================
// MODAL DE PRÉSENCE POST-LOGIN
// =============================================================================
// À la première connexion, on demande à l'utilisateur quels jours il vient
// à la convention. Modal affiché APRÈS login complet, uniquement si :
//   - L'utilisateur n'a aucune présence enregistrée (ni manuelle ni auto-trigger)
//   - L'utilisateur n'a pas cliqué "Plus tard" dans cette session navigateur
//
// Le modal n'est PAS persistant (sessionStorage) : à la prochaine connexion
// dans une nouvelle fenêtre, il réapparaît si toujours sans présence.

/**
 * Décide s'il faut afficher le modal de présence et l'affiche le cas échéant.
 * Appelée après chaque login réussi (loginEmail, confirmPseudo après SSO).
 */
async function maybeShowPresenceModal() {
    // Pas connecté → rien à faire
    if (!currentUser || !currentUser.email) return;

    // Déjà refusé dans cette session → ne pas re-spammer
    if (sessionStorage.getItem('melusine_presence_modal_dismissed') === '1') return;

    // Charger les présences actuelles via le cache (1 appel max grâce à _allDataCache)
    try {
        var allData = await fetchAllData();
        var presences = (allData && allData.mes_presences) || [];

        // Déjà au moins une présence → l'utilisateur s'est déjà déclaré (ou auto-trigger
        // depuis une inscription table/repas/bénévolat)
        if (presences.length > 0) return;

        // Sinon → afficher le modal
        showPresenceModal();
    } catch(e) {
        // En cas d'erreur (ex: réseau), on ne bloque pas l'utilisateur
        console.warn('maybeShowPresenceModal:', e.message);
    }
}

/**
 * Libellé d'un jour de la convention (« samedi 8 mai »), lu dans edition.js.
 * Si edition.js n'est pas chargé, on retombe sur le seul nom du jour plutôt que de
 * casser l'affichage : jamais de date écrite en dur ici.
 * @param {string} jour - 'samedi' ou 'dimanche'
 * @param {boolean} [majuscule] - true pour « Samedi 8 mai »
 * @returns {string}
 */
function editionDayLabel(jour, majuscule) {
    if (window.EDITION && typeof window.EDITION.dayLabel === 'function') {
        return window.EDITION.dayLabel(jour, majuscule);
    }
    return majuscule ? jour.charAt(0).toUpperCase() + jour.slice(1) : jour;
}

/**
 * Construit et insère le modal dans le DOM.
 * Réutilise les classes CSS existantes (.modal-overlay, .modal) pour rester
 * cohérent avec le style du site.
 */
function showPresenceModal() {
    // Sécurité : éviter le doublon si déjà affiché
    if (document.getElementById('presenceModalOverlay')) return;

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';
    overlay.id = 'presenceModalOverlay';
    overlay.style.display = 'flex';
    // Sur le HTML : on inline les styles utilitaires pour éviter de toucher styles.css
    // pour ce one-shot. Les classes principales (.modal, .btn) viennent de styles.css.
    overlay.innerHTML =
          '<div class="modal" style="max-width:480px">'
        +   '<h3>Bienvenue !</h3>'
        +   '<p style="margin-bottom:8px">Quels jours comptes-tu venir &agrave; la convention&nbsp;?</p>'
        +   '<div style="margin:20px 0;text-align:left">'
        +     '<label class="presence-toggle" style="display:flex;align-items:center;gap:10px;padding:8px 0;font-size:16px">'
        +       '<input type="checkbox" id="presenceModalSamedi" style="width:20px;height:20px;accent-color:var(--gold)">'
        +       '<span>' + editionDayLabel('samedi', true) + '</span>'
        +     '</label>'
        +     '<label class="presence-toggle" style="display:flex;align-items:center;gap:10px;padding:8px 0;font-size:16px">'
        +       '<input type="checkbox" id="presenceModalDimanche" style="width:20px;height:20px;accent-color:var(--gold)">'
        +       '<span>' + editionDayLabel('dimanche', true) + '</span>'
        +     '</label>'
        +   '</div>'
        +   '<div style="display:flex;gap:12px;justify-content:space-between;margin-top:8px">'
        +     '<button class="btn btn-small" onclick="dismissPresenceModal()" style="background:transparent;border:1px solid rgba(212,168,67,0.3);color:var(--text-light);padding:10px 20px">Plus tard</button>'
        +     '<button class="btn btn-primary" onclick="confirmPresenceModal()" id="presenceModalConfirmBtn">Confirmer</button>'
        +   '</div>'
        +   '<p style="font-size:13px;color:var(--text-muted);text-align:center;margin-top:20px;margin-bottom:0">Tu peux modifier &agrave; tout moment depuis <em>Mes inscriptions</em>.</p>'
        + '</div>';

    document.body.appendChild(overlay);
}

/**
 * Handler "Plus tard" : ferme sans rien faire et marque la session
 * comme refusée pour ne pas re-afficher le modal cette session.
 */
window.dismissPresenceModal = function() {
    sessionStorage.setItem('melusine_presence_modal_dismissed', '1');
    var el = document.getElementById('presenceModalOverlay');
    if (el) el.remove();
};

/**
 * Handler "Confirmer" : enregistre les jours cochés via setPresence,
 * ferme le modal et rafraîchit l'affichage de la page courante si possible.
 */
window.confirmPresenceModal = async function() {
    var btn = document.getElementById('presenceModalConfirmBtn');
    if (btn) btn.disabled = true;

    try {
        var samedi   = document.getElementById('presenceModalSamedi').checked;
        var dimanche = document.getElementById('presenceModalDimanche').checked;

        // Appels en série (et non parallèle) pour respecter d'éventuels rate limits
        if (samedi)   await setPresence('samedi');
        if (dimanche) await setPresence('dimanche');

        // Toast adapté au choix
        if (samedi && dimanche) {
            toast('Présence enregistrée pour samedi et dimanche', 'success');
        } else if (samedi) {
            toast('Présence enregistrée pour ' + editionDayLabel('samedi'), 'success');
        } else if (dimanche) {
            toast('Présence enregistrée pour ' + editionDayLabel('dimanche'), 'success');
        }
        // Si aucun jour coché : pas de toast (l'utilisateur a explicitement dit "rien")

        // Marquer comme dismissed pour la session (et fermer)
        sessionStorage.setItem('melusine_presence_modal_dismissed', '1');
        var el = document.getElementById('presenceModalOverlay');
        if (el) el.remove();

        // Si une présence a été créée, rafraîchir l'affichage de la page courante
        // (les pages qui définissent onUserLogin l'utilisent pour rendre les données)
        if ((samedi || dimanche) && window.onUserLogin) {
            window.onUserLogin();
        }
    } catch(e) {
        toast('Erreur : ' + (e.message || e), 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
};


// =============================================================================
// RÔLES
// =============================================================================

/**
 * Récupère le rôle de l'utilisateur depuis la table profiles.
 * Appelé après chaque connexion.
 * Si l'utilisateur n'existe pas dans la table, il est considéré comme "joueur".
 *
 * @returns {string} Le rôle de l'utilisateur ('joueur', 'mj', 'admin')
 */
async function fetchRole() {
    if (!currentUser || !currentUser.email) return 'joueur';
    // Le chargement des données est déjà en route (lancé avant la vérification de session) : on l'attend, il porte le rôle.
    // Aucune attente de plus : la page attend de toute façon ces données.
    if (_allDataCachePromise) { try { await _allDataCachePromise; } catch (e) { /* sans effet : on retombe sur la requête séparée */ } }
    // Rôle déjà reçu avec les données de la page (get_donnees_page) pour CE compte : pas de requête de plus.
    // Lu une seule fois : un appel ultérieur (après un changement de rôle, par exemple) relit la base.
    if (_roleDonneesPage && _roleDonneesPage.email === currentUser.email) {
        currentRole = _roleDonneesPage.role;
        _roleDonneesPage = null;
        return currentRole;
    }
    _roleDonneesPage = null;
    try {
        // Corrigé : utilise la table 'profiles' (et non 'roles') conformément au schéma Supabase
        var { data, error } = await supabase
            .from('profiles')
            .select('role')
            .eq('email', currentUser.email)
            .maybeSingle();

        if (error) throw error;

        if (data && data.role) {
            currentRole = data.role;
        } else {
            // Nouveau joueur : créer l'entrée dans profiles avec le rôle par défaut
            currentRole = 'joueur';
            await supabase.from('profiles').insert({
                email: currentUser.email,
                nom: currentUser.nom || '',
                role: 'joueur',
                date_inscription: new Date().toISOString()
            });
        }
        return currentRole;
    } catch(e) {
        console.error('fetchRole erreur:', e);
        return 'joueur';
    }
}

/**
 * Met à jour la navigation selon l'état de connexion.
 * "Mes inscriptions" visible si connecté. Admin via le bouton dans le user area.
 */
function updateNavForRole() {
    var inscriptionsLink = document.getElementById('navInscriptionsLink');
    if (inscriptionsLink) inscriptionsLink.style.display = currentUser ? '' : 'none';
}

// =============================================================================
// AUTHENTIFICATION (via Supabase Auth)
// =============================================================================
// Supabase gère automatiquement :
//   - Le stockage de la session (localStorage)
//   - Le refresh des tokens JWT
//   - Les callbacks OAuth (Google, Discord)
//   - La réinitialisation de mot de passe par email

/**
 * Met à jour l'état local après connexion.
 * Extrait le nom/email depuis l'objet user Supabase.
 * @param {Object} supabaseUser - Objet user retourné par Supabase Auth
 */
function setUserFromSupabase(supabaseUser) {
    if (!supabaseUser) return;

    // Le nom peut venir de user_metadata (inscription email) ou des données OAuth
    var meta = supabaseUser.user_metadata || {};
    var nom = meta.nom || meta.full_name || meta.name || meta.preferred_username || '';
    var email = supabaseUser.email || '';

    currentUser = {
        id: supabaseUser.id,
        nom: nom,
        email: email
    };
}

/**
 * Finalise la connexion : récupère le rôle, met à jour la nav, appelle les callbacks.
 * Appelé après toute connexion réussie (email, Google, Discord).
 */
async function finalizeLogin() {
    await fetchRole();
    updateNavUser();
    updateNavForRole();

    // Si l'utilisateur SSO n'a pas de pseudo, proposer d'en choisir un
    if (currentUser && (!currentUser.nom || currentUser.nom.trim() === '')) {
        // Récupérer un nom par défaut depuis les métadonnées Supabase
        var defaultNom = '';
        try {
            var { data: { user } } = await supabase.auth.getUser();
            if (user && user.user_metadata) {
                defaultNom = user.user_metadata.full_name || user.user_metadata.name || user.user_metadata.preferred_username || '';
            }
        } catch(e) {}
        showPseudoForm({
            nom: defaultNom,
            email: currentUser.email,
            auth_type: 'sso'
        });
        var modal = document.getElementById('authModal');
        if (modal) modal.classList.add('active');
        return;
    }

    // Rediriger vers la page d'origine si on vient d'un SSO
    var returnPage = localStorage.getItem('melusine_return_page');
    if (returnPage) {
        localStorage.removeItem('melusine_return_page');
        if (window.location.href !== returnPage) {
            window.location.href = returnPage;
            return;
        }
    }

    // Appeler le callback de la page si défini
    if (window.onUserLogin) window.onUserLogin();
    closeAuthModal();

    // Modal de saisie initiale de présence (1ère connexion sans présence enregistrée)
    maybeShowPresenceModal();
}

/**
 * Déconnexion : vide la session Supabase + l'état local.
 */
async function logout() {
    try {
        await supabase.auth.signOut();
    } catch(e) {
        console.error('Erreur logout:', e);
    }
    currentUser = null;
    currentRole = 'joueur';
    accompagnants = [];
    // Nettoyer toutes les données locales
    localStorage.removeItem('melusine_session');
    localStorage.removeItem('melusine_user');
    localStorage.removeItem('melusine_role');
    localStorage.removeItem('melusine_accompagnants');
    localStorage.removeItem('melusine_pending');
    localStorage.removeItem('melusine_return_page');
    // Réinitialiser le flag du modal de présence pour qu'il puisse réapparaître
    // si l'utilisateur se reconnecte avec un autre compte dans la même session.
    sessionStorage.removeItem('melusine_presence_modal_dismissed');
    invalidateCache();
    updateNavUser();
    updateNavForRole();
    // Appeler le callback de la page si défini
    if (window.onUserLogout) window.onUserLogout();
}

/**
 * Met à jour l'affichage de la zone utilisateur dans la navigation.
 * Si connecté : affiche le pseudo (cliquable pour modifier), bouton admin si admin, bouton déco.
 * Si déconnecté : affiche le bouton "Se connecter".
 */
function updateNavUser() {
    const area = document.getElementById('navUserArea');
    if (!area) return;
    if (currentUser) {
        var adminBtn = currentRole === 'admin' ? '<a href="admin.html" class="nav-user-btn" style="font-size:11px;padding:4px 10px">Admin</a>' : '';
        area.innerHTML = '<div class="nav-user"><span class="nav-user-name" title="' + escHtml(currentUser.email) + '" onclick="editPseudo()" style="cursor:pointer;text-decoration:underline dotted;text-underline-offset:3px">' + escHtml(currentUser.nom) + '</span>' + adminBtn + '<button class="nav-user-btn logout" onclick="logout()">Déco</button></div>';
    } else {
        area.innerHTML = '<button class="nav-user-btn" onclick="openAuthModal()">Se connecter</button>';
    }
}

// ── Modals d'authentification ────────────────────────────────────────────────

/**
 * Ouvre le modal de connexion.
 * Si creneau + jeu sont fournis, l'utilisateur essaie de s'inscrire à une table.
 * @param {string} creneau - Créneau de la table (optionnel)
 * @param {string} jeu - Nom du jeu (optionnel)
 */
function openAuthModal(creneau, jeu) {
    if (creneau && jeu) {
        pendingInscription = { creneau, jeu };
        // Persister pour survivre aux redirections SSO
        localStorage.setItem('melusine_pending', JSON.stringify(pendingInscription));
        document.getElementById('modalGame').textContent = jeu;
        document.getElementById('modalSubtext').textContent = 'Créneau : ' + creneau;
    } else {
        document.getElementById('modalGame').textContent = '';
        document.getElementById('modalSubtext').textContent = 'Connectez-vous pour gérer vos inscriptions';
    }
    showAuthOptions();
    document.getElementById('authModal').classList.add('active');
}

/**
 * Ferme le modal d'authentification.
 */
function closeAuthModal() {
    var modal = document.getElementById('authModal');
    if (modal) modal.classList.remove('active');
}

/**
 * Cache tous les formulaires du modal auth.
 * Appelé avant d'afficher un formulaire spécifique.
 */
function hideAllAuthForms() {
    document.getElementById('authOptions').style.display='none';
    document.getElementById('emailForm').classList.remove('active');
    document.getElementById('registerForm').classList.remove('active');
    document.getElementById('pseudoForm').classList.remove('active');
    document.getElementById('forgotForm').classList.remove('active');
    document.getElementById('resetForm').classList.remove('active');
    var googleBtn = document.getElementById('googleBtnContainer');
    if (googleBtn) googleBtn.style.display = 'none';
}

/**
 * Affiche les options d'authentification (choix entre email, Google, Discord).
 */
function showAuthOptions() {
    hideAllAuthForms();
    document.getElementById('authOptions').style.display='flex';
}

/**
 * Affiche le formulaire de connexion (email + mot de passe).
 */
function showEmailForm() {
    hideAllAuthForms();
    document.getElementById('emailForm').classList.add('active');
    document.getElementById('inputEmail').focus();
}

/**
 * Affiche le formulaire d'inscription (pseudo + email + mot de passe + confirmation).
 */
function showRegisterForm() {
    hideAllAuthForms();
    document.getElementById('registerForm').classList.add('active');
    document.getElementById('inputRegNom').focus();
}

/**
 * Affiche le formulaire "mot de passe oublié" (saisie email).
 */
function showForgotForm() {
    hideAllAuthForms();
    document.getElementById('forgotForm').classList.add('active');
    document.getElementById('inputForgotEmail').focus();
}

/**
 * Affiche le formulaire de réinitialisation de mot de passe.
 * Utilisé après que l'utilisateur clique sur le lien reçu par email.
 */
function showResetForm() {
    hideAllAuthForms();
    document.getElementById('resetForm').classList.add('active');
    document.getElementById('inputResetPassword').focus();
}

/**
 * Affiche le formulaire de choix de pseudo après un SSO (Google/Discord).
 * Le pseudo proposé par défaut est le nom récupéré du provider.
 * @param {Object} ssoUser - Infos du provider : { nom, email, auth_type }
 */
function showPseudoForm(ssoUser) {
    pendingSSOUser = ssoUser;
    hideAllAuthForms();
    document.getElementById('pseudoForm').classList.add('active');
    document.getElementById('inputPseudo').value = ssoUser.nom;
    document.getElementById('inputPseudo').focus();
    document.getElementById('inputPseudo').select();
    const provider = ssoUser.auth_type === 'google' ? 'Google' : 'Discord';
    document.getElementById('pseudoHint').textContent = 'Connecté·e via ' + provider + ' (' + ssoUser.email + '). Choisissez votre pseudo :';
}

/**
 * Confirme le pseudo choisi après un SSO.
 * Met à jour le user_metadata dans Supabase avec le pseudo choisi.
 */
async function confirmPseudo() {
    const pseudo = document.getElementById('inputPseudo').value.trim();
    if (!pseudo) { toast('Entrez un pseudo', 'error'); return; }

    try {
        // Mettre à jour le pseudo dans Supabase Auth (user_metadata)
        var { error } = await supabase.auth.updateUser({
            data: { nom: pseudo }
        });
        if (error) throw error;

        // Mettre à jour l'état local
        if (currentUser) {
            currentUser.nom = pseudo;
        }

        // Mettre à jour le pseudo dans la table profiles
        // On utilise UPDATE (pas upsert) pour déclencher le trigger trg_sync_pseudo
        // qui propage le changement dans inscriptions, benevoles, repas et programme
        if (currentUser && currentUser.email) {
            await supabase.from('profiles').update({ nom: pseudo })
                .eq('email', currentUser.email);
        }

        updateNavUser();
        closeAuthModal();
        toast('Bienvenue ' + pseudo + ' !', 'success');

        // Invalider le cache pour que les données fraîches (pseudo propagé par le trigger)
        // soient rechargées sur toutes les pages
        invalidateCache();

        // Appeler le callback de la page pour rafraîchir l'affichage
        if (window.onUserLogin) window.onUserLogin();

        // Modal de saisie initiale de présence (1ère connexion sans présence enregistrée)
        maybeShowPresenceModal();
    } catch(e) {
        toast('Erreur : ' + e.message, 'error');
    }
    pendingSSOUser = null;
}

// ── Connexion email/mot de passe ────────────────────────────────────────────

/**
 * Connexion par email + mot de passe via Supabase Auth.
 * En cas de succès, Supabase stocke automatiquement la session.
 */
async function loginEmail() {
    var email = document.getElementById('inputEmail').value.trim();
    var password = document.getElementById('inputPassword').value;
    if (!email || !email.includes('@')) { toast('Email invalide', 'error'); return; }
    if (!password) { toast('Entrez votre mot de passe', 'error'); return; }

    try {
        var { data, error } = await supabase.auth.signInWithPassword({
            email: email,
            password: password
        });

        if (error) throw error;

        // setUserFromSupabase est appelé automatiquement par onAuthStateChange
        // mais on le fait aussi ici pour que le toast affiche le bon nom
        setUserFromSupabase(data.user);
        toast('Bienvenue ' + (currentUser.nom || email) + ' !', 'success');
        await finalizeLogin();
    } catch(e) {
        // Messages d'erreur Supabase traduits en français
        // L'objet erreur peut venir du proxy REST ({ error, error_description })
        // ou d'une vraie Error JS (avec .message). On teste tous les formats.
        var msg = e.message || e.error_description || e.msg || e.error || 'Erreur de connexion';
        if (msg.includes && msg.includes('Invalid login credentials')) msg = 'Email ou mot de passe incorrect';
        else if (msg.includes && msg.includes('Email not confirmed')) msg = 'Veuillez confirmer votre email (vérifiez vos spams)';
        toast(msg, 'error');
    }
}

/**
 * Inscription par pseudo + email + mot de passe via Supabase Auth.
 * Crée un nouveau compte. Supabase peut envoyer un email de confirmation
 * selon la config du projet.
 */
async function registerEmail() {
    var nom = document.getElementById('inputRegNom').value.trim();
    var email = document.getElementById('inputRegEmail').value.trim();
    var password = document.getElementById('inputRegPassword').value;
    var confirm = document.getElementById('inputRegConfirm').value;

    if (!nom || nom.length < 2) { toast('Le pseudo doit contenir au moins 2 caractères', 'error'); return; }
    if (!email || !email.includes('@')) { toast('Email invalide', 'error'); return; }
    if (!password || password.length < 6) { toast('Le mot de passe doit contenir au moins 6 caractères', 'error'); return; }
    if (password !== confirm) { toast('Les mots de passe ne correspondent pas', 'error'); return; }

    try {
        var { data, error } = await supabase.auth.signUp({
            email: email,
            password: password,
            options: {
                // Le pseudo est stocké dans user_metadata (accessible côté client)
                data: { nom: nom }
            }
        });

        if (error) throw error;

        // Vérifier si Supabase demande une confirmation email
        // (dépend de la config : Authentication > Settings > Email Confirmations)
        if (data.user && data.user.identities && data.user.identities.length === 0) {
            // L'utilisateur existe déjà (Supabase retourne un "fake" user sans identities)
            toast('Un compte existe déjà avec cet email. Essayez de vous connecter.', 'error');
            showEmailForm();
            return;
        }

        if (data.session) {
            // Connexion immédiate (pas de confirmation email requise)
            setUserFromSupabase(data.user);
            toast('Compte créé ! Bienvenue ' + nom + ' !', 'success');
            await finalizeLogin();
        } else {
            // Email de confirmation envoyé
            toast('Compte créé ! Vérifiez votre email pour confirmer votre inscription.', 'success');
            showEmailForm();
        }
    } catch(e) {
        var msg = e.message;
        if (msg.includes('already registered')) msg = 'Un compte existe déjà avec cet email';
        if (msg.includes('Password should be')) msg = 'Le mot de passe doit contenir au moins 6 caractères';
        toast(msg, 'error');
    }
}

// ── SSO Google ──────────────────────────────────────────────────────────────

/**
 * Connexion via Google OAuth, gérée entièrement par Supabase.
 * Supabase redirige vers Google, puis revient sur le site avec la session active.
 * Plus besoin de charger le script Google Identity Services.
 */
function loginGoogle() {
    // Sauvegarder la page de retour pour rediriger après le callback OAuth
    localStorage.setItem('melusine_return_page', window.location.href);

    supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
            // Rediriger vers la page actuelle après authentification
            redirectTo: window.location.origin + window.location.pathname
        }
    });
}

// ── SSO Discord ─────────────────────────────────────────────────────────────

/**
 * Connexion via Discord OAuth, gérée entièrement par Supabase.
 * Supabase redirige vers Discord, puis revient sur le site avec la session active.
 * Plus besoin d'échanger le code manuellement via le backend.
 */
function loginDiscord() {
    // Sauvegarder la page de retour pour rediriger après le callback OAuth
    localStorage.setItem('melusine_return_page', window.location.href);

    supabase.auth.signInWithOAuth({
        provider: 'discord',
        options: {
            // Rediriger vers la page actuelle après authentification
            redirectTo: window.location.origin + window.location.pathname
        }
    });
}

// ── Mot de passe oublié ─────────────────────────────────────────────────────

/**
 * Envoie un email de réinitialisation de mot de passe via Supabase Auth.
 * Supabase gère l'envoi de l'email avec un lien sécurisé.
 * On répond toujours "succès" pour ne pas révéler si l'email existe.
 */
async function sendForgotPassword() {
    var email = document.getElementById('inputForgotEmail').value.trim();
    if (!email || !email.includes('@')) { toast('Entrez une adresse email valide', 'error'); return; }

    try {
        var { error } = await supabase.auth.resetPasswordForEmail(email, {
            // URL de redirection après clic sur le lien dans l'email
            redirectTo: window.location.origin + window.location.pathname
        });

        if (error) throw error;

        toast('Si un compte existe avec cet email, un lien de réinitialisation a été envoyé.', 'success');
        // Revenir au formulaire de connexion après 2 secondes
        setTimeout(function() { showEmailForm(); }, 2000);
    } catch(e) {
        // Ne pas révéler si l'email existe ou non
        toast('Si un compte existe avec cet email, un lien de réinitialisation a été envoyé.', 'success');
        setTimeout(function() { showEmailForm(); }, 2000);
    }
}

/**
 * Soumet le nouveau mot de passe après réinitialisation.
 * Supabase gère le token automatiquement via la session récupérée
 * depuis le lien email (le token est dans le hash fragment de l'URL).
 */
async function submitResetPassword() {
    var password = document.getElementById('inputResetPassword').value;
    var confirm = document.getElementById('inputResetConfirm').value;

    if (!password || password.length < 6) { toast('Le mot de passe doit contenir au moins 6 caractères', 'error'); return; }
    if (password !== confirm) { toast('Les mots de passe ne correspondent pas', 'error'); return; }

    try {
        var { data, error } = await supabase.auth.updateUser({
            password: password
        });

        if (error) throw error;

        setUserFromSupabase(data.user);
        toast('Mot de passe mis à jour !', 'success');
        await finalizeLogin();
    } catch(e) {
        toast('Erreur : ' + e.message, 'error');
    }
}

// ── Modification de pseudo ──────────────────────────────────────────────────

/**
 * Ouvre le modal pour modifier le pseudo de l'utilisateur connecté.
 */
function editPseudo() {
    if (!currentUser) return;
    document.getElementById('authModal').classList.add('active');
    hideAllAuthForms();
    document.getElementById('pseudoForm').classList.add('active');
    document.getElementById('inputPseudo').value = currentUser.nom;
    document.getElementById('inputPseudo').focus();
    document.getElementById('inputPseudo').select();
    pendingSSOUser = { ...currentUser };
    document.getElementById('pseudoHint').textContent = 'Modifier votre pseudo :';
}

// ── Détection du callback auth Supabase ─────────────────────────────────────

/**
 * Vérifie si l'URL contient un callback d'authentification Supabase.
 * Après un SSO (Google/Discord) ou un clic sur un lien de reset,
 * Supabase redirige vers le site avec des tokens dans le hash fragment.
 *
 * Cas gérés :
 * - Retour SSO : tokens dans le hash → session restaurée automatiquement
 * - Reset password : event PASSWORD_RECOVERY → afficher le formulaire de reset
 * - Confirmation email : session active → connexion automatique
 */
/**
 * Vérifie si l'URL contient un callback d'authentification Supabase.
 * Si type=recovery est détecté dans le hash, affiche le formulaire de reset mot de passe.
 * Le token a déjà été extrait et sauvegardé dans initApp() avant cet appel.
 */
async function checkAuthCallback() {
    // Vérifier si on revient d'un lien de réinitialisation de mot de passe
    // (Supabase utilise le hash fragment : #type=recovery&access_token=...)
    // Note : le hash a pu être nettoyé par initApp(), on vérifie aussi un flag en mémoire
    var hash = window.location.hash || '';
    if (hash.includes('type=recovery') || window._pendingRecovery) {
        // Afficher le formulaire de réinitialisation de mot de passe
        // Le token d'accès a déjà été extrait et stocké par initApp()
        openAuthModal();
        showResetForm();
        toast('Choisissez votre nouveau mot de passe', 'info');
        return;
    }
}

// =============================================================================
// UI COMMUNE
// =============================================================================

/**
 * Initialise les interactions communes à toutes les pages :
 * scroll effects, navigation active, menu mobile, modals, animations.
 */
function initCommonUI() {
    // Scroll effects : nav compacte au scroll, bouton "retour en haut"
    window.addEventListener('scroll', () => {
        var nav = document.getElementById('nav');
        if (nav) nav.classList.toggle('scrolled', scrollY>50);
        var scrollTop = document.getElementById('scrollTop');
        if (scrollTop) scrollTop.classList.toggle('visible', scrollY>500);
    });

    // Navigation active section highlighting
    // Met en surbrillance le lien de navigation correspondant à la section visible
    var allSections = document.querySelectorAll('section[id]');
    if (allSections.length) {
        window.addEventListener('scroll', () => {
            const y = scrollY+100;
            allSections.forEach(s => {
                const link = document.querySelector('.nav-links a[href="#' + s.id + '"]');
                if (link) { if (y>=s.offsetTop&&y<s.offsetTop+s.offsetHeight) { document.querySelectorAll('.nav-links a').forEach(a=>a.classList.remove('active')); link.classList.add('active'); } }
            });
        });
    }

    // Menu mobile toggle
    var navToggle = document.getElementById('navToggle');
    if (navToggle) {
        navToggle.addEventListener('click', function() {
            this.classList.toggle('open');
            document.getElementById('navLinks').classList.toggle('open');
        });
        document.querySelectorAll('.nav-links a').forEach(l => l.addEventListener('click', () => {
            navToggle.classList.remove('open');
            document.getElementById('navLinks').classList.remove('open');
        }));
    }

    // Scroll to top
    var scrollTopBtn = document.getElementById('scrollTop');
    if (scrollTopBtn) scrollTopBtn.addEventListener('click', () => window.scrollTo({ top:0, behavior:'smooth' }));

    // Modals — fermer en cliquant à l'extérieur
    var authModal = document.getElementById('authModal');
    if (authModal) authModal.addEventListener('click', e => { if (e.target===e.currentTarget) closeAuthModal(); });
    var choixModal = document.getElementById('choixModal');
    if (choixModal) choixModal.addEventListener('click', e => { if (e.target===e.currentTarget) closeChoixModal(); });

    // Scroll animations (IntersectionObserver)
    // Les éléments avec la classe .animate-on-scroll apparaissent en fondu
    var obs = new IntersectionObserver(entries => {
        entries.forEach((e,i) => {
            if (e.isIntersecting) { setTimeout(()=>e.target.classList.add('visible'), i*100); obs.unobserve(e.target); }
        });
    }, { threshold:0.1 });
    document.querySelectorAll('.animate-on-scroll').forEach(el => obs.observe(el));
}

/**
 * Ferme le modal de choix (utilisé pour "Pour qui s'inscrire ?").
 */
function closeChoixModal() {
    var modal = document.getElementById('choixModal');
    if (modal) modal.classList.remove('active');
}

// =============================================================================
// INITIALISATION
// =============================================================================

// Thème : supprimé — le site utilise uniquement le thème clair (défaut CSS).

/**
 * Point d'entrée principal de l'application.
 * Appelé au DOMContentLoaded. Séquence :
 *   1. Vérifier si on revient d'un callback auth (SSO, reset password)
 *   2. Restaurer la session Supabase existante
 *   3. Charger le thème + données
 *   4. Mettre à jour la navigation
 *   5. Initialiser l'UI commune
 *   6. Appeler l'init spécifique de la page
 *   7. Précharger les autres pages
 */
/**
 * Phrase à ajouter après un message de confirmation d'inscription tant que l'envoi des e-mails n'est pas
 * en service (EDITION.emailsActifs dans edition.js). Vide quand les e-mails sont actifs.
 * @returns {string} Texte à concaténer au message (avec un espace devant), ou ''
 */
function mentionEmails() {
    return (window.EDITION && window.EDITION.emailsActifs === false)
        ? ' Les e-mails de confirmation ne sont pas encore activés.'
        : '';
}

// ── Interrupteurs d'ouverture des inscriptions ──────────────────────────────────────────────────
// Source : lignes « ouverture_* » de la table config (migration 008), modifiables par un admin depuis le
// panneau Admin. Lues avec les données de la page (_fetchAllDataImpl) ou avec la copie publique du cache.
// Valeur « oui » = ouvert ; autre valeur = fermé. Si la base n'a pas la ligne (008 pas encore appliquée),
// les valeurs par défaut de edition.js s'appliquent.
var CLES_OUVERTURE = {
    benevoles: 'ouverture_benevoles',
    propositionsTables: 'ouverture_propositions_tables',
    inscriptionsTables: 'ouverture_inscriptions_tables',
    repas: 'ouverture_repas'
};
var _ouverturesBase = null;   // { nom: true/false } lu dans config

/** Mémorise les interrupteurs présents dans l'objet de configuration (clé → valeur). */
function appliquerOuvertures(config) {
    if (!config) return;
    var etat = {};
    var trouves = 0;
    Object.keys(CLES_OUVERTURE).forEach(function(nom) {
        var cle = CLES_OUVERTURE[nom];
        if (Object.prototype.hasOwnProperty.call(config, cle)) {
            etat[nom] = String(config[cle]).trim().toLowerCase() === 'oui';
            trouves++;
        }
    });
    // Lecture vide ou échouée (aucun interrupteur dans la config) : on GARDE l'état déjà connu plutôt que de
    // retomber sur les valeurs par défaut de edition.js (qui diraient « bénévoles ouverts » même fermés en base).
    if (trouves > 0) _ouverturesBase = etat;
}

/**
 * Dit si une ouverture d'inscription est active.
 * @param {string} nom - 'benevoles', 'propositionsTables', 'inscriptionsTables' ou 'repas'
 * @returns {boolean} Prudent : nom inconnu ou edition.js absent = fermé (sauf bénévoles, ouvert par défaut)
 */
function ouvert(nom) {
    if (_ouverturesBase && Object.prototype.hasOwnProperty.call(_ouverturesBase, nom)) return _ouverturesBase[nom];
    var defauts = (window.EDITION && window.EDITION.ouvertures) || {};
    if (nom === 'benevoles') return defauts.benevoles !== false;
    return defauts[nom] === true;
}

/** État des 4 interrupteurs (sert à savoir si un nouvel affichage est nécessaire). */
function ouverturesActuelles() {
    var etat = {};
    Object.keys(CLES_OUVERTURE).forEach(function(nom) { etat[nom] = ouvert(nom); });
    return etat;
}

// ── Interrupteurs d'affichage (masquer ou afficher une partie du site) ───────────────────────────
// Source : lignes « affichage_* » de la table config (migration 022), modifiables par un admin depuis le
// panneau Admin (bloc « Affichage »). Même principe que les ouvertures ci-dessus, mais ici on n'ouvre pas
// d'inscriptions : on cache ou on montre un contenu. Valeur « oui » = visible ; autre valeur = masqué.
// Ligne absente (migration 022 pas encore appliquée) : les valeurs par défaut de edition.js s'appliquent
// (visible, comme avant). LIMITE : c'est un masquage d'AFFICHAGE ; les données restent lisibles dans la base.
var CLES_AFFICHAGE = {
    restauration: 'affichage_restauration'
};
var _affichagesBase = null;   // { nom: true/false } lu dans config

/** Mémorise les interrupteurs d'affichage présents dans l'objet de configuration (clé → valeur). */
function appliquerAffichages(config) {
    if (!config) return;
    var etat = {};
    var trouves = 0;
    Object.keys(CLES_AFFICHAGE).forEach(function(nom) {
        var cle = CLES_AFFICHAGE[nom];
        if (Object.prototype.hasOwnProperty.call(config, cle)) {
            etat[nom] = String(config[cle]).trim().toLowerCase() === 'oui';
            trouves++;
        }
    });
    // Lecture vide ou échouée : on GARDE l'état déjà connu (même précaution que pour les ouvertures)
    if (trouves > 0) _affichagesBase = etat;
}

/**
 * Dit si une partie du site doit être affichée.
 * @param {string} nom - 'restauration'
 * @returns {boolean} true = visible. Sans ligne en base : valeur de edition.js, et visible si elle manque aussi.
 */
function estAffiche(nom) {
    if (_affichagesBase && Object.prototype.hasOwnProperty.call(_affichagesBase, nom)) return _affichagesBase[nom];
    var defauts = (window.EDITION && window.EDITION.affichages) || {};
    return defauts[nom] !== false;
}

// Pages dont l'accès dépend du rôle : elles doivent connaître le rôle RÉEL avant de s'initialiser.
var PAGES_SELON_ROLE = ['admin.html', 'espace-mj.html', 'mes-inscriptions.html'];

/**
 * Lit le contenu d'un jeton de session (JWT) SANS en vérifier la signature.
 * Ne sert qu'à connaître l'e-mail et la date d'expiration pour lancer les requêtes plus tôt :
 * c'est la base de données qui vérifie la signature à chaque requête.
 * @param {string} jeton - Jeton d'accès (3 parties séparées par des points)
 * @returns {Object|null} Contenu du jeton (email, sub, exp, user_metadata…) ou null si illisible
 */
function lireJeton(jeton) {
    try {
        var morceau = String(jeton).split('.')[1];
        var base64 = morceau.replace(/-/g, '+').replace(/_/g, '/');
        var octets = Uint8Array.from(atob(base64), function(c) { return c.charCodeAt(0); });
        return JSON.parse(new TextDecoder().decode(octets));
    } catch(e) { return null; }
}

async function initApp() {
    // ── Détecter le retour SSO (Google/Discord) ──────────────────────────
    // Après un SSO, Supabase redirige vers le site avec un fragment #access_token=...
    // ou des paramètres ?error=... On les traite ici.
    try {
        var hashParams = {};
        if (window.location.hash) {
            window.location.hash.substring(1).split('&').forEach(function(part) {
                var kv = part.split('=');
                if (kv.length === 2) hashParams[kv[0]] = decodeURIComponent(kv[1]);
            });
        }
        // Si on a un access_token dans le hash → retour SSO réussi ou recovery
        if (hashParams.access_token) {
            _accessToken = hashParams.access_token;
            // Sauvegarder la session complète
            var sessionData = {
                access_token: hashParams.access_token,
                refresh_token: hashParams.refresh_token || '',
                token_type: hashParams.token_type || 'bearer',
                expires_in: hashParams.expires_in || 3600
            };
            localStorage.setItem('melusine_session', JSON.stringify(sessionData));
            // Détecter le type=recovery AVANT de nettoyer le hash
            // On sauvegarde un flag pour que checkAuthCallback() puisse l'utiliser
            if (hashParams.type === 'recovery') {
                window._pendingRecovery = true;
            }
            // Nettoyer l'URL (enlever le fragment)
            history.replaceState(null, '', window.location.pathname + window.location.search);
        }
        // Si erreur dans l'URL (ex: ?error=server_error)
        var urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('error')) {
            var errDesc = urlParams.get('error_description') || urlParams.get('error');
            console.error('Auth error:', errDesc);
            toast('Erreur de connexion : ' + errDesc.replace(/\+/g, ' '), 'error');
            history.replaceState(null, '', window.location.pathname);
        }
    } catch(e) {
        console.error('Erreur traitement callback SSO:', e);
    }

    // ── Restaurer la session existante, SANS attendre le réseau ─────────────
    // Avant : getUser() puis fetchRole() puis le chargement des données, l'un après l'autre
    // (3 allers-retours réseau avant d'afficher quoi que ce soit). Maintenant : l'identité provisoire
    // est lue dans le jeton déjà stocké (e-mail, nom), le chargement des données part tout de suite,
    // et la vérification réelle (getUser + rôle) tourne EN PARALLÈLE.
    // Sécurité : cette identité provisoire ne sert qu'à choisir quoi demander et quoi afficher. Les
    // droits réels restent décidés par la base (RLS, jeton vérifié à chaque requête), et la
    // vérification ci-dessous corrige ou efface l'état si le jeton est invalide.
    var sessionProvisoire = false;
    if (_accessToken) {
        var infosJeton = lireJeton(_accessToken);
        if (infosJeton && infosJeton.exp && infosJeton.exp * 1000 < Date.now() + 30000) {
            // Jeton périmé (ou presque) : UN rafraîchissement avant de lancer les requêtes, sinon elles
            // partiraient toutes en 401 en même temps.
            var rafraichi = await refreshSession();
            if (!rafraichi) {
                // Session irrécupérable : même traitement qu'un jeton invalide (voir la vérification plus bas)
                _accessToken = null;
                localStorage.removeItem('melusine_session');
            }
            infosJeton = _accessToken ? lireJeton(_accessToken) : null;
        }
        if (infosJeton && infosJeton.email) {
            setUserFromSupabase({ id: infosJeton.sub, email: infosJeton.email, user_metadata: infosJeton.user_metadata });
            sessionProvisoire = true;
        }
    }

    // Navigation tout de suite (le rôle, donc le bouton Admin, arrive avec la vérification)
    updateNavUser();
    updateNavForRole();

    // Chargement des données lancé MAINTENANT : onPageInit() réutilisera cette même requête
    // (fetchAllData partage sa promesse), il n'attendra que ce qui reste.
    fetchAllData();

    // Vérification réelle de la session, en parallèle
    var verification = (async function() {
        try {
            if (_accessToken) {
                var { data: { user } } = await supabase.auth.getUser();
                if (user) {
                    setUserFromSupabase(user);
                    await fetchRole();
                } else {
                    // Token invalide → nettoyer
                    _accessToken = null;
                    currentUser = null;
                    localStorage.removeItem('melusine_session');
                }
            }
        } catch(e) {
            console.error('Erreur restauration session:', e);
            _accessToken = null;
            currentUser = null;
            localStorage.removeItem('melusine_session');
        }
    })();

    // Vérifier les callbacks d'authentification dans l'URL
    await checkAuthCallback();

    // Initialiser l'UI commune (scroll, menu mobile, modals, animations)
    initCommonUI();

    // Les pages réservées (admin, MJ) décident de laisser entrer d'après le rôle : elles attendent
    // donc la vérification. Les autres pages s'affichent sans l'attendre.
    var pageCourante = location.pathname.split('/').pop() || 'index.html';
    if (PAGES_SELON_ROLE.indexOf(pageCourante) !== -1) await verification;

    // Appeler l'init spécifique de la page si définie
    if (window.onPageInit) await window.onPageInit();

    // La vérification est finie (ou le sera presque tout de suite) : navigation définitive
    await verification;
    if (sessionProvisoire && !currentUser) {
        // L'identité provisoire s'est révélée fausse (jeton révoqué) : la page a pu s'afficher avec des
        // données « connecté ». Le jeton est maintenant effacé : un rechargement repart en visiteur
        // (et ne peut pas boucler, puisqu'il n'y a plus de jeton).
        location.reload();
        return;
    }
    updateNavUser();
    updateNavForRole();

    // Précharger les autres pages en arrière-plan
    prefetchAllPages();
}

/**
 * Précharge toutes les pages et ressources du site en arrière-plan.
 * Utilise <link rel="prefetch"> pour une priorité basse native.
 * Les fichiers sont mis en cache HTTP du navigateur → les navigations
 * suivantes chargeront depuis le cache local.
 */
function prefetchAllPages() {
    // Attendre 1 seconde après le rendu pour ne pas concurrencer le contenu visible
    setTimeout(function() {
        var pages = ['index.html', 'programme.html', 'infos.html', 'benevoles.html', 'mes-inscriptions.html', 'espace-mj.html', 'aide.html', 'styles.css?v=5', 'edition.js?v=6', 'app.supabase.js?v=16'];
        var current = location.pathname.split('/').pop() || 'index.html';
        pages.forEach(function(page) {
            if (page === current) return;
            try {
                var link = document.createElement('link');
                link.rel = 'prefetch';
                link.href = page;
                document.head.appendChild(link);
            } catch(e) { /* silencieux */ }
        });
    }, 1500);
}

// Lancer l'initialisation au chargement du DOM
document.addEventListener('DOMContentLoaded', initApp);

// ── Service Worker : désenregistrer l'ancien SW ─────────────────────────────
// L'ancien SW (version GAS) servait des fichiers cachés qui interfèrent
// avec la nouvelle version Supabase. On le désenregistre proprement.
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then(function(registrations) {
        registrations.forEach(function(reg) { reg.unregister(); });
    });
}

// =============================================================================
// EXPORTS WINDOW
// =============================================================================
// Nécessaires pour les handlers onclick dans le HTML.
// Chaque fonction exportée est utilisée dans au moins une page.

window.openAuthModal = openAuthModal;
window.closeAuthModal = closeAuthModal;
window.closeChoixModal = closeChoixModal;
window.showAuthOptions = showAuthOptions;
window.showEmailForm = showEmailForm;
window.showRegisterForm = showRegisterForm;
window.showForgotForm = showForgotForm;
window.showResetForm = showResetForm;
window.showPseudoForm = showPseudoForm;
window.confirmPseudo = confirmPseudo;
window.editPseudo = editPseudo;
window.loginGoogle = loginGoogle;
window.loginDiscord = loginDiscord;
window.loginEmail = loginEmail;
window.registerEmail = registerEmail;
window.sendForgotPassword = sendForgotPassword;
window.submitResetPassword = submitResetPassword;
window.logout = logout;
window.toast = toast;
window.escHtml = escHtml;
window.escHtmlSafe = escHtmlSafe;
window.esc = esc;
window.fetchSheetData = fetchSheetData;
window.fetchConfig = fetchConfig;
window.fetchAllPublic = fetchAllPublic;
window.readPublicCache = readPublicCache;
window.mentionEmails = mentionEmails;
window.annulerTableMJ = annulerTableMJ;
window.ouvert = ouvert;
window.ouverturesActuelles = ouverturesActuelles;
window.estAffiche = estAffiche;
window.appliquerAffichages = appliquerAffichages;
window.CLES_AFFICHAGE = CLES_AFFICHAGE;
window.CLES_OUVERTURE = CLES_OUVERTURE;
window.versCachePublic = versCachePublic;
window.fetchAllData = fetchAllData;
window.fetchRole = fetchRole;

})();
