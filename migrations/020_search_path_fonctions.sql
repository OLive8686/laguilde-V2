-- =============================================================================
-- MIGRATION 020 — Durcissement : figer le « search_path » des fonctions SECURITY DEFINER qui ne l'ont pas
-- =============================================================================
-- CONSTAT (audit du 29/11/2026) : 13 fonctions et déclencheurs SECURITY DEFINER (donc exécutés avec les droits de leur
-- propriétaire, qui contournent la RLS) n'ont pas de « SET search_path » dans les fichiers du dépôt : e-mails
-- (trigger_email_*), journal (trigger_audit_log), promotion de la liste d'attente, présences, exports admin, rappels.
-- Sans search_path figé, une fonction qui nomme une table ou une fonction sans préfixe de schéma pourrait, dans le
-- cas où quelqu'un parvient à créer un objet homonyme dans un schéma placé plus tôt dans le chemin de recherche, être
-- détournée vers cet objet avec des droits élevés. Le risque est faible sur Supabase (les rôles anon et
-- authenticated ne peuvent pas créer d'objets dans public), mais c'est une règle de ce projet (CLAUDE.md, section
-- sécurité) et le conseiller de sécurité de Supabase le signale (« Function Search Path Mutable »).
--
-- NOTE : la migration 019 a redéfini trigger_email_inscription sans SET search_path (CREATE OR REPLACE efface la
-- configuration existante) ; cette migration le rétablit aussi.
--
-- CE QUE FAIT LA MIGRATION : pour chacune de ces fonctions, SI elle existe en base, est SECURITY DEFINER et n'a pas
-- encore de search_path, elle ajoute « SET search_path = public, pg_temp ». Le corps des fonctions n'est pas touché.
-- Les noms viennent d'une liste écrite ici ; la signature est lue dans le catalogue (aucune valeur extérieure).
--
-- RISQUE CONNU : une fonction qui appellerait un objet d'une extension SANS préfixe de schéma (par exemple une
-- fonction installée dans le schéma « extensions ») cesserait de le trouver. Les copies du dépôt utilisent des noms
-- qualifiés (net., vault., auth.) ou des objets de public : aucun cas connu. Le test de recette de la 019 (annuler une
-- table, inscrire quelqu'un, présences) valide ces fonctions ; en cas de souci : retour arrière immédiat.
--
-- Rejouable : oui (ne touche que les fonctions qui n'ont pas encore de search_path).
-- Retour arrière : migrations/rollback/020_search_path_fonctions_rollback.sql
-- Vérification : tests/020_search_path_fonctions_test.sql (lecture seule)
-- =============================================================================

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
      AND coalesce(p.proconfig::text, '') NOT LIKE '%search_path%'
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', v_fonction.signature);
    RAISE NOTICE 'search_path figé : %', v_fonction.signature;
  END LOOP;
END $$;
