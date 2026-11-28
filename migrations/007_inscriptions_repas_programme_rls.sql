-- =============================================================================
-- MIGRATION 007 — inscriptions, repas, programme : fin de la lecture publique des e-mails,
--                 insertion au nom de soi seulement, propositions de tables non auto-validables
-- =============================================================================
-- PROBLÈMES (constatés le 28/11/2026 dans pg_policies) :
--   1. « inscriptions_select_public » et « repas_select_public » (SELECT, rôle public, condition « true ») :
--      n'importe qui, SANS compte, peut lire toutes les lignes, e-mail compris.
--   2. « programme_select_public » (SELECT « true ») : les propositions EN ATTENTE et l'e-mail du MJ
--      (email_mj) sont lisibles par tous ; le filtre « validé seulement » n'existait que dans le navigateur.
--   3. « inscriptions_insert_auth », « repas_insert_auth », « programme_insert_auth »
--      (WITH CHECK auth.uid() IS NOT NULL) : tout compte connecté peut insérer une ligne au nom de
--      n'importe qui. Pour programme, un utilisateur peut même insérer statut_table = 'validé' et
--      publier une table sans l'organisation.
--
-- CORRECTIF (même principe que 006 pour benevoles) :
--   • Vues publiques SANS e-mail :
--       inscriptions_publiques  (nom, creneau, jeu, statut, type_inscrit, nom_accompagnant ; inscrit/attente)
--       repas_publics           (statut seulement ; sert uniquement à compter les repas)
--       programme_public        (toutes les colonnes de programme SAUF celles d'e-mail/téléphone ;
--                                tables validées seulement ; + est_ma_table : vrai si la table est celle
--                                de l'appelant, calculé d'après l'e-mail de son jeton)
--     Les vues s'exécutent avec les droits de leur propriétaire (comportement par défaut de PostgreSQL),
--     ce qui leur permet de lire la table malgré la RLS. Supabase peut signaler « Security Definer View » :
--     attendu. Une vue simple est modifiable : on retire tous les droits puis on ne donne que SELECT.
--   • Lecture des tables : soi-même (e-mail du jeton ; pour programme : email_mj) et admins (is_admin()).
--   • Insertion : e-mail de la ligne = e-mail du jeton (ou admin). programme : de plus, statut_table
--     doit être 'en_attente' (seul un admin peut insérer autre chose).
--   Les nouvelles règles sont créées AVANT la suppression des anciennes.
--
-- NE CHANGE PAS : les règles UPDATE/DELETE existantes (*_update_own, *_delete_own, programme_update_admin).
-- Les déclencheurs d'e-mail, de promotion de la liste d'attente, de présence et d'audit sont
-- SECURITY DEFINER dans les fichiers du dépôt (ils lisent donc toutes les lignes) : non modifiés. À confirmer
-- par le test à deux comptes (annulation puis promotion), car la base réelle n'a pas été relue.
--
-- PRÉREQUIS : migration 005 (is_admin()). La 006 (benevoles) est indépendante.
-- ORDRE D'APPLICATION : cette migration, PUIS publier le site (il lit les vues créées ici).
-- Rejouable : oui. Retour arrière : migrations/rollback/007_inscriptions_repas_programme_rls_rollback.sql
-- Vérification : tests/007_inscriptions_repas_programme_rls_test.sql (lecture seule)
-- =============================================================================

-- ── 1. Vues publiques ──────────────────────────────────────────────────────

CREATE OR REPLACE VIEW public.inscriptions_publiques AS
  SELECT nom, creneau, jeu, statut, type_inscrit, nom_accompagnant
  FROM public.inscriptions
  WHERE statut IN ('inscrit', 'attente');

CREATE OR REPLACE VIEW public.repas_publics AS
  SELECT statut
  FROM public.repas
  WHERE statut = 'inscrit';

-- programme_public : liste des colonnes construite d'après la table réelle, en excluant les colonnes
-- de coordonnées (tout nom contenant email, mail, tel ou phone). Évite d'écrire à la main une liste que je n'ai pas pu
-- relire dans la base ; s'arrête si le résultat est vide ou si une colonne sensible subsiste.
DROP VIEW IF EXISTS public.programme_public;
DO $$
DECLARE
  colonnes TEXT;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO colonnes
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'programme'
    AND column_name !~* '(e_?mail|mail|tel|phone)';   -- sous-chaîne : contact_email, mj_phone… sont exclus aussi

  IF colonnes IS NULL THEN
    RAISE EXCEPTION 'Aucune colonne publique trouvée pour programme : vérifier le nom de la table.';
  END IF;

  EXECUTE
    'CREATE VIEW public.programme_public AS SELECT ' || colonnes
    || ', COALESCE(lower(trim(email_mj)) = lower(trim(COALESCE(auth.jwt() ->> ''email'', ''''))), false) AS est_ma_table'
    || ' FROM public.programme'
    || ' WHERE statut_table = ''validé'' OR statut_table IS NULL OR statut_table = ''''';
END $$;

-- Aucun droit d'écriture sur les vues, SELECT seulement
REVOKE ALL ON public.inscriptions_publiques FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.repas_publics          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.programme_public       FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.inscriptions_publiques TO anon, authenticated;
GRANT SELECT ON public.repas_publics          TO anon, authenticated;
GRANT SELECT ON public.programme_public       TO anon, authenticated;

-- ── 2. inscriptions ────────────────────────────────────────────────────────

DROP POLICY IF EXISTS inscriptions_select_own_or_admin ON public.inscriptions;
CREATE POLICY inscriptions_select_own_or_admin ON public.inscriptions
  FOR SELECT TO authenticated
  USING (
    lower(trim(email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS inscriptions_insert_own ON public.inscriptions;
CREATE POLICY inscriptions_insert_own ON public.inscriptions
  FOR INSERT TO authenticated
  WITH CHECK (
    lower(trim(email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
    OR public.is_admin()
  );

-- ── 3. repas ───────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS repas_select_own_or_admin ON public.repas;
CREATE POLICY repas_select_own_or_admin ON public.repas
  FOR SELECT TO authenticated
  USING (
    lower(trim(email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS repas_insert_own ON public.repas;
CREATE POLICY repas_insert_own ON public.repas
  FOR INSERT TO authenticated
  WITH CHECK (
    lower(trim(email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
    OR public.is_admin()
  );

-- ── 4. programme ───────────────────────────────────────────────────────────

DROP POLICY IF EXISTS programme_select_own_or_admin ON public.programme;
CREATE POLICY programme_select_own_or_admin ON public.programme
  FOR SELECT TO authenticated
  USING (
    lower(trim(email_mj)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS programme_insert_own ON public.programme;
CREATE POLICY programme_insert_own ON public.programme
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (
      lower(trim(email_mj)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
      AND statut_table = 'en_attente'
    )
  );

-- ── 5. Suppression des anciennes règles, EN DERNIER ────────────────────────

DROP POLICY IF EXISTS inscriptions_select_public ON public.inscriptions;
DROP POLICY IF EXISTS inscriptions_insert_auth   ON public.inscriptions;
DROP POLICY IF EXISTS repas_select_public        ON public.repas;
DROP POLICY IF EXISTS repas_insert_auth          ON public.repas;
DROP POLICY IF EXISTS programme_select_public    ON public.programme;
DROP POLICY IF EXISTS programme_insert_auth      ON public.programme;

-- ── 6. À RELIRE : colonnes exposées au public par la vue programme_public ──
-- Cette liste est construite automatiquement. La lire : AUCUNE colonne de contact (adresse, téléphone,
-- identifiant Discord, etc.) ne doit y figurer. Si c'est le cas, signaler avant d'ouvrir le programme.
SELECT column_name AS colonnes_publiques_de_programme_public
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'programme_public'
ORDER BY ordinal_position;
