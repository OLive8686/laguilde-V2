-- =============================================================================
-- Vérification de la migration 021 (écritures retirées à « anon ») — LECTURE SEULE, un seul SELECT
-- =============================================================================
-- À lancer dans Supabase SQL Editor APRÈS la migration 021. Ne modifie rien.
-- RÉSULTAT ATTENDU : aucune ligne. Chaque ligne renvoyée est un droit d'écriture que « anon » a encore.
-- =============================================================================

SELECT table_name, privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'anon' AND table_schema = 'public'
  AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
ORDER BY table_name, privilege_type;
