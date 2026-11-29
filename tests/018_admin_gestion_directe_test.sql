-- =============================================================================
-- Vérification de la migration 018 (gestion en direct) — LECTURE SEULE, un seul SELECT
-- =============================================================================
-- À lancer dans Supabase SQL Editor APRÈS la migration 018. N'appelle aucune des fonctions et ne modifie rien.
-- RÉSULTAT ATTENDU : toutes les lignes « true » (4 fonctions × 3 contrôles + la règle d'e-mail).
-- =============================================================================

WITH f AS (
  SELECT p.proname, p.prosecdef, p.proconfig, p.oid,
         pg_get_function_identity_arguments(p.oid) AS args
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN ('admin_inscrire_joueur', 'admin_deplacer_inscription', 'admin_annuler_inscription', 'admin_modifier_table')
)
SELECT 'les_4_fonctions_existent' AS controle, (SELECT count(*) = 4 FROM f) AS ok
UNION ALL SELECT 'toutes_security_definer', (SELECT bool_and(prosecdef) FROM f)
UNION ALL SELECT 'toutes_search_path_fige', (SELECT bool_and(coalesce(proconfig::text, '') LIKE '%search_path%') FROM f)
UNION ALL SELECT 'anon_ne_peut_appeler_aucune', (SELECT bool_and(NOT has_function_privilege('anon', oid, 'EXECUTE')) FROM f)
UNION ALL SELECT 'connecte_peut_les_appeler', (SELECT bool_and(has_function_privilege('authenticated', oid, 'EXECUTE')) FROM f)
UNION ALL SELECT 'public_ne_peut_appeler_aucune', (SELECT NOT EXISTS (
  SELECT 1 FROM f, aclexplode(coalesce((SELECT proacl FROM pg_proc WHERE oid = f.oid), acldefault('f', (SELECT proowner FROM pg_proc WHERE oid = f.oid)))) a
  WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))
UNION ALL SELECT 'emails_factices_ignores', (SELECT prosrc LIKE '%sans-compte.invalid%' FROM pg_proc WHERE proname = 'send_email_via_worker' AND pronamespace = 'public'::regnamespace)
UNION ALL SELECT 'corps_http_post_en_jsonb', (SELECT prosrc NOT LIKE '%::text%' FROM pg_proc WHERE proname = 'send_email_via_worker' AND pronamespace = 'public'::regnamespace);
