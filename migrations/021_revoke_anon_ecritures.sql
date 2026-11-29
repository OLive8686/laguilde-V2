-- =============================================================================
-- MIGRATION 021 — Défense en profondeur : retirer au visiteur non connecté (rôle « anon ») le droit d'écrire
-- =============================================================================
-- CONSTAT (relevé du 29/11/2026, information_schema.role_table_grants) : par défaut, Supabase donne à « anon »
-- les droits INSERT, UPDATE et DELETE sur toutes les tables du schéma public (12 tables ici ; sur « profiles »,
-- pas d'UPDATE, déjà retiré par la migration 004). Seule la RLS empêchait donc un visiteur d'écrire. La RLS est
-- active partout (vérifié le 29/11/2026) et ses règles exigent un e-mail de jeton ou le rôle admin, mais une règle
-- mal écrite un jour suffirait à ouvrir l'écriture à tout le monde.
--
-- CE QUE FAIT CETTE MIGRATION : retire INSERT, UPDATE, DELETE à « anon » sur ces 12 tables. Les comptes connectés
-- utilisent le rôle « authenticated », non touché. Les déclencheurs et fonctions SECURITY DEFINER s'exécutent avec
-- les droits de leur propriétaire, non touchés non plus. Le code du site n'écrit qu'après connexion (vérifié).
-- NE FAIT PAS : ne touche ni à la lecture (SELECT), ni aux règles RLS, ni aux fonctions (RPC).
-- LIMITE : une table créée plus tard reprendra les droits par défaut de Supabase : refaire un REVOKE pour elle.
-- RETOUR ARRIÈRE : migrations/rollback/021_revoke_anon_ecritures_rollback.sql
-- =============================================================================

REVOKE INSERT, UPDATE, DELETE ON TABLE
  public.config, public.programme, public.inscriptions, public.accompagnants,
  public.creneaux_benevoles, public.profiles, public.benevoles, public.presences,
  public.repas, public.audit_log, public.animations, public.restauration
FROM anon;
