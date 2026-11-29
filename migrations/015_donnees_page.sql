-- =============================================================================
-- MIGRATION 015 — Une seule requête pour charger les données d'une page (get_donnees_page)
-- =============================================================================
-- POURQUOI : une page (Programme, Bénévoles, Mes inscriptions…) lançait 8 requêtes pour un visiteur et 14 pour un
-- compte connecté, toutes en parallèle. La page attendait la PLUS LENTE des 14. Les mesures du 29/11/2026 montrent
-- que la base répond de façon irrégulière (0,2 à 4,5 s pour la même requête) : plus il y a de requêtes, plus on
-- tombe sur une lente. Cette fonction renvoie TOUT en un seul appel.
--
-- CE QUE RENVOIE LA FONCTION (un objet JSON) :
--   connecte   : true si l'appelant est un compte connecté (e-mail dans son jeton), false pour un visiteur
--   erreurs    : liste des sections qui n'ont pas pu être lues (la page affiche alors son message d'erreur habituel,
--                comme avec les anciennes requêtes) ; une section en erreur ne fait pas échouer les autres
--   Sections publiques  : config, programme, inscriptions, creneaux, benevoles, restauration, animations, repas
--   Sections personnelles (compte connecté seulement, sinon absentes) :
--                mes_inscriptions, mes_accompagnants, mes_benevoles, mes_propositions, mes_repas, mes_presences
-- Chaque section est la liste de lignes que renvoyait l'ancienne requête : le code du site n'a rien à recalculer.
--
-- SÉCURITÉ (important) :
--   - SECURITY INVOKER (le mode par défaut, volontairement conservé) : la fonction s'exécute avec les DROITS DE
--     L'APPELANT. Les règles d'accès (RLS) et les droits sur les vues s'appliquent donc exactement comme pour les
--     anciennes requêtes. Un visiteur ne peut rien lire de plus qu'avant : il reçoit les mêmes vues SANS noms
--     (migrations 009a/009b) ; les noms ne sont lus que pour un compte connecté.
--   - Les sections personnelles sont filtrées sur l'e-mail du jeton (auth.jwt()), jamais sur un paramètre : la
--     fonction n'a AUCUN paramètre.
--   - search_path figé ; EXECUTE retiré à PUBLIC, donné à anon et authenticated seulement.
--   - Le SQL dynamique est fait de textes écrits ici (aucune valeur venant de l'utilisateur n'y est concaténée) ;
--     l'e-mail passe en paramètre (USING).
--   - STABLE : la fonction ne modifie rien ; PostgREST autorise alors l'appel en GET, qui évite la requête
--     préalable de sécurité (preflight) pour un visiteur.
--
-- ORDRE DE MISE EN SERVICE : cette migration d'abord, puis la publication du site. Tant que la fonction est absente
-- (ou en échec), le site retombe tout seul sur les anciennes requêtes : aucun risque de panne.
--
-- Rejouable : oui. Retour arrière : migrations/rollback/015_donnees_page_rollback.sql
-- Vérification : tests/015_donnees_page_test.sql (lecture seule)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_donnees_page()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  -- E-mail du compte connecté d'après le jeton (vide pour un visiteur)
  v_email     text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_connecte  boolean;
  v_resultat  jsonb := '{}'::jsonb;
  v_erreurs   jsonb := '[]'::jsonb;
  v_lignes    jsonb;
  v_section   record;
BEGIN
  v_connecte := (v_email <> '');

  -- Chaque ligne : nom de la section, SQL qui la produit, et « perso » = vrai si elle n'existe que pour un compte
  -- connecté. Les requêtes reprennent À L'IDENTIQUE celles que faisait le site (mêmes tables ou vues, mêmes filtres).
  FOR v_section IN
    SELECT * FROM (VALUES
      ('config',        false, 'SELECT * FROM public.config'),
      ('programme',     false, 'SELECT * FROM public.programme_public WHERE statut_table = ''validé'' OR statut_table = '''' OR statut_table IS NULL'),
      ('inscriptions',  false, CASE WHEN v_connecte
          THEN 'SELECT nom, creneau, jeu, statut, type_inscrit, nom_accompagnant FROM public.inscriptions_publiques WHERE statut IN (''inscrit'', ''attente'')'
          ELSE 'SELECT creneau, jeu, inscrits FROM public.inscriptions_comptes' END),
      ('creneaux',      false, 'SELECT * FROM public.creneaux_benevoles'),
      ('benevoles',     false, CASE WHEN v_connecte
          THEN 'SELECT * FROM public.benevoles_publics'
          ELSE 'SELECT creneau, inscrits FROM public.benevoles_comptes' END),
      ('restauration',  false, 'SELECT * FROM public.restauration'),
      ('animations',    false, 'SELECT * FROM public.animations'),
      ('repas',         false, 'SELECT * FROM public.repas_publics WHERE statut = ''inscrit'''),
      ('mes_inscriptions',  true, 'SELECT * FROM public.inscriptions   WHERE lower(trim(email)) = $1 AND statut IN (''inscrit'', ''attente'')'),
      ('mes_accompagnants', true, 'SELECT * FROM public.accompagnants  WHERE lower(trim(email_parent)) = $1'),
      ('mes_benevoles',     true, 'SELECT * FROM public.benevoles      WHERE lower(trim(email)) = $1 AND statut = ''inscrit'''),
      ('mes_propositions',  true, 'SELECT * FROM public.programme      WHERE lower(trim(email_mj)) = $1'),
      ('mes_repas',         true, 'SELECT * FROM public.repas          WHERE lower(trim(email)) = $1 AND statut = ''inscrit'''),
      ('mes_presences',     true, 'SELECT * FROM public.presences      WHERE lower(trim(email)) = $1')
    ) AS s(cle, perso, requete)
  LOOP
    -- Visiteur : les sections personnelles sont simplement absentes
    CONTINUE WHEN v_section.perso AND NOT v_connecte;

    BEGIN
      EXECUTE 'SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM (' || v_section.requete || ') t'
        INTO v_lignes USING v_email;
    EXCEPTION WHEN OTHERS THEN
      -- Une section illisible (vue absente, droit refusé…) ne fait pas échouer les autres : on la signale
      v_lignes  := '[]'::jsonb;
      v_erreurs := v_erreurs || to_jsonb(v_section.cle);
      RAISE WARNING 'get_donnees_page : section % illisible : %', v_section.cle, SQLERRM;
    END;

    v_resultat := v_resultat || jsonb_build_object(v_section.cle, v_lignes);
  END LOOP;

  RETURN v_resultat || jsonb_build_object('connecte', v_connecte, 'erreurs', v_erreurs);
END;
$$;

COMMENT ON FUNCTION public.get_donnees_page() IS
  'Toutes les données d''une page en un seul appel (publiques + personnelles du compte connecté). SECURITY INVOKER : mêmes droits et mêmes règles RLS que les requêtes séparées.';

REVOKE ALL ON FUNCTION public.get_donnees_page() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_donnees_page() TO anon, authenticated;
