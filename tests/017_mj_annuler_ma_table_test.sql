-- =============================================================================
-- Vérification de la migration 017 (mj_annuler_ma_table) — LECTURE SEULE, un seul SELECT
-- =============================================================================
-- À lancer dans Supabase SQL Editor APRÈS la migration 017. Ne modifie rien et n'appelle PAS la fonction.
-- RÉSULTAT ATTENDU : toutes les lignes « true ».
--   fonction_existe        : la fonction est créée
--   security_definer       : elle s'exécute avec les droits de son propriétaire (nécessaire, voir la migration)
--   search_path_fige       : son search_path est figé (protection contre le détournement d'objets homonymes)
--   anon_ne_peut_pas       : un visiteur ne peut pas l'appeler
--   public_ne_peut_pas     : le droit par défaut (PUBLIC) est retiré
--   connecte_peut          : un compte connecté peut l'appeler
-- =============================================================================

WITH infos AS (
  SELECT p.prosecdef, p.proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'mj_annuler_ma_table'
)
SELECT 'fonction_existe' AS controle, (SELECT count(*) = 1 FROM infos) AS ok
UNION ALL SELECT 'security_definer', (SELECT prosecdef FROM infos)
UNION ALL SELECT 'search_path_fige', (SELECT coalesce(proconfig::text, '') LIKE '%search_path%' FROM infos)
UNION ALL SELECT 'anon_ne_peut_pas', NOT has_function_privilege('anon', 'public.mj_annuler_ma_table(text)', 'EXECUTE')
UNION ALL SELECT 'public_ne_peut_pas', NOT EXISTS (
  SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  WHERE p.proname = 'mj_annuler_ma_table' AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')
UNION ALL SELECT 'connecte_peut', has_function_privilege('authenticated', 'public.mj_annuler_ma_table(text)', 'EXECUTE');
