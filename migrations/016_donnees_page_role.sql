-- =============================================================================
-- MIGRATION 016 — get_donnees_page() renvoie aussi le RÔLE du compte connecté (joueur, mj, admin)
-- =============================================================================
-- POURQUOI : après le chargement des données, le site faisait encore une requête séparée (profiles?select=role)
-- pour connaître le rôle (affichage du lien Admin, de l'Espace MJ). Mesuré sur les journaux du 29/11/2026 : c'est
-- une étape de plus à la suite des autres. La fonction renvoie maintenant le rôle dans la même réponse.
--
-- CHANGEMENT : une clé « role » en plus dans la réponse ('joueur', 'mj', 'admin', ou null si le compte n'a pas
-- encore de ligne dans profiles, ou pour un visiteur). Rien d'autre ne change.
--
-- SÉCURITÉ : identique à la 015 (SECURITY INVOKER : mêmes droits et même RLS que la requête séparée ; la ligne
-- profiles lue est celle de l'e-mail du jeton, la RLS de la migration 005 ne laisse de toute façon lire que la
-- sienne ou, pour un admin, celles des autres). Le rôle renvoyé ne sert qu'à CHOISIR CE QU'ON AFFICHE (liens de
-- navigation) : les droits réels restent décidés par la base à chaque requête (RLS, fonctions SECURITY DEFINER
-- qui vérifient le rôle admin).
--
-- ORDRE : cette migration d'abord, puis la publication du site (qui lit la clé « role » si elle est présente ;
-- sans elle, il fait la requête séparée comme avant : aucune panne dans l'autre ordre).
--
-- Rejouable : oui. Retour arrière : migrations/rollback/016_donnees_page_role_rollback.sql (remet la fonction de la 015).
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
  v_role      text;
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

  -- Rôle du compte connecté (null pour un visiteur ou un compte sans ligne profiles : le site crée alors la ligne)
  IF v_connecte THEN
    BEGIN
      SELECT p.role INTO v_role FROM public.profiles p WHERE lower(trim(p.email)) = v_email LIMIT 1;
    EXCEPTION WHEN OTHERS THEN
      v_role    := NULL;
      v_erreurs := v_erreurs || to_jsonb('role'::text);
      RAISE WARNING 'get_donnees_page : rôle illisible : %', SQLERRM;
    END;
  END IF;

  RETURN v_resultat || jsonb_build_object('connecte', v_connecte, 'role', v_role, 'erreurs', v_erreurs);
END;
$$;

COMMENT ON FUNCTION public.get_donnees_page() IS
  'Toutes les données d''une page en un seul appel (publiques + personnelles du compte connecté + son rôle). SECURITY INVOKER : mêmes droits et mêmes règles RLS que les requêtes séparées.';

REVOKE ALL ON FUNCTION public.get_donnees_page() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_donnees_page() TO anon, authenticated;
