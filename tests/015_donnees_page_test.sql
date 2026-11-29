-- =============================================================================
-- Vérification de la migration 015 (get_donnees_page) — LECTURE SEULE, un seul SELECT
-- =============================================================================
-- À lancer dans Supabase SQL Editor APRÈS la migration 015. Ne modifie rien.
-- Attention : l'éditeur SQL s'exécute comme administrateur, sans jeton de connexion : la fonction répond donc
-- comme pour un VISITEUR (connecte = false, sections personnelles absentes). Le test « compte connecté » se fait
-- sur le site (voir docs/RECETTE_OUVERTURE.md).
--
-- RÉSULTAT ATTENDU (une ligne par contrôle, tous « ok » = vrai) :
--   fonction_existe          : la fonction est créée
--   sans_security_definer    : elle s'exécute avec les droits de l'appelant (SECURITY INVOKER)
--   anon_peut_executer       : un visiteur peut l'appeler
--   public_ne_peut_pas       : le droit par défaut (PUBLIC) a été retiré
--   sections_publiques       : les 8 sections publiques sont présentes
--   aucune_section_perso     : aucune section personnelle pour un appel sans jeton
--   aucune_erreur            : aucune section en erreur
-- =============================================================================

WITH f AS (SELECT public.get_donnees_page() AS r),
infos AS (
  SELECT p.prosecdef, p.provolatile
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'get_donnees_page'
)
SELECT 'fonction_existe' AS controle, (SELECT count(*) = 1 FROM infos) AS ok
UNION ALL SELECT 'sans_security_definer', (SELECT NOT prosecdef FROM infos)
UNION ALL SELECT 'anon_peut_executer', has_function_privilege('anon', 'public.get_donnees_page()', 'EXECUTE')
UNION ALL SELECT 'public_ne_peut_pas', NOT EXISTS (
  SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  WHERE p.proname = 'get_donnees_page' AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')
UNION ALL SELECT 'sections_publiques', (SELECT r ?& ARRAY['config','programme','inscriptions','creneaux','benevoles','restauration','animations','repas'] FROM f)
UNION ALL SELECT 'aucune_section_perso', (SELECT NOT (r ?| ARRAY['mes_inscriptions','mes_accompagnants','mes_benevoles','mes_propositions','mes_repas','mes_presences']) FROM f)
UNION ALL SELECT 'aucune_erreur', (SELECT jsonb_array_length(r -> 'erreurs') = 0 FROM f);
