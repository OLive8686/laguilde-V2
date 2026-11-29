-- =============================================================================
-- Vérification de la migration 019 (e-mails d'annulation explicites) — LECTURE SEULE, un seul SELECT
-- =============================================================================
-- À lancer dans Supabase SQL Editor APRÈS la migration 019 (et après avoir déployé le nouveau Worker).
-- N'appelle aucune fonction et ne modifie rien. RÉSULTAT ATTENDU : toutes les lignes « true ».
-- =============================================================================

SELECT 'declencheur_connait_les_motifs' AS controle,
       (SELECT prosrc LIKE '%table_annulee%' AND prosrc LIKE '%annulation_organisation%' AND prosrc LIKE '%melusine.annulation_motif%'
          FROM pg_proc WHERE proname = 'trigger_email_inscription' AND pronamespace = 'public'::regnamespace) AS ok
UNION ALL SELECT 'declencheur_garde_annulation_simple',
       (SELECT prosrc LIKE '%send_email_via_worker(''annulation''%' FROM pg_proc WHERE proname = 'trigger_email_inscription' AND pronamespace = 'public'::regnamespace)
UNION ALL SELECT 'annulation_de_table_pose_le_motif',
       (SELECT prosrc LIKE '%melusine.annulation_motif%' AND prosrc LIKE '%table_mj%' FROM pg_proc WHERE proname = 'mj_annuler_ma_table' AND pronamespace = 'public'::regnamespace)
UNION ALL SELECT 'annulation_admin_pose_le_motif',
       (SELECT prosrc LIKE '%melusine.annulation_motif%' FROM pg_proc WHERE proname = 'admin_annuler_inscription' AND pronamespace = 'public'::regnamespace)
UNION ALL SELECT 'droits_mj_toujours_fermes_aux_visiteurs',
       (SELECT NOT has_function_privilege('anon', 'public.mj_annuler_ma_table(text)', 'EXECUTE'))
UNION ALL SELECT 'droits_admin_toujours_fermes_aux_visiteurs',
       (SELECT NOT has_function_privilege('anon', 'public.admin_annuler_inscription(integer)', 'EXECUTE'));
