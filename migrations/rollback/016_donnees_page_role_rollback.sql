-- Retour arrière de la migration 016 : remet get_donnees_page() telle qu'en 015 (sans la clé « role »).
-- Le site continue de fonctionner : il refait alors la requête séparée pour le rôle.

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
