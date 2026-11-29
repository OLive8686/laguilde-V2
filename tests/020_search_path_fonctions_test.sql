-- =============================================================================
-- Vérification de la migration 020 (search_path figé) — LECTURE SEULE, un seul SELECT
-- =============================================================================
-- À lancer dans Supabase SQL Editor APRÈS la migration 020. Ne modifie rien.
-- RÉSULTAT : une ligne par fonction SECURITY DEFINER du schéma public, avec « search_path_fige » = true attendu partout.
-- Une ligne à false = une fonction SECURITY DEFINER sans search_path (à examiner : fonction ajoutée depuis, ou absente de la liste).
-- =============================================================================

SELECT p.proname AS fonction,
       coalesce(p.proconfig::text, '') LIKE '%search_path%' AS search_path_fige
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosecdef
ORDER BY search_path_fige, p.proname;
