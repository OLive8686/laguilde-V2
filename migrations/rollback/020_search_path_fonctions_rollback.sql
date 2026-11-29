-- Retour arrière de la migration 020 : retire le search_path figé des 13 fonctions (retour à l'état d'avant).
DO $$
DECLARE
  v_fonction record;
BEGIN
  FOR v_fonction IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef
      AND p.proname = ANY (ARRAY[
        'trigger_email_inscription', 'trigger_email_inscription_delete', 'trigger_email_accompagnant_delete',
        'trigger_email_table_statut', 'trigger_audit_log', 'trigger_promote_first_waiting',
        'trigger_presence_from_inscription', 'trigger_presence_from_benevolat', 'trigger_presence_from_repas',
        'trigger_sync_inscriptions_on_programme_rename', 'get_admin_export_data', 'get_presences_stats', 'send_reminders'
      ])
      AND coalesce(p.proconfig::text, '') LIKE '%search_path%'
  LOOP
    EXECUTE format('ALTER FUNCTION %s RESET search_path', v_fonction.signature);
  END LOOP;
END $$;
