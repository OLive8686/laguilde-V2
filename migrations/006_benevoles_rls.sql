-- =============================================================================
-- MIGRATION 006 — benevoles : plus de lecture publique des e-mails, insertion au nom de soi seulement
-- =============================================================================
-- PROBLÈMES (constatés le 28/11/2026 dans pg_policies) :
--   1. « benevoles_select_public » (SELECT, rôle public, condition « true ») : n'importe qui, SANS compte,
--      peut lire toutes les lignes de benevoles, e-mail compris (le site demande lui-même « select * »).
--   2. « benevoles_insert_auth » (WITH CHECK auth.uid() IS NOT NULL) : tout compte connecté peut insérer
--      une ligne avec N'IMPORTE QUEL e-mail (inscrire quelqu'un d'autre, remplir les créneaux de faux
--      bénévoles).
--
-- CORRECTIF :
--   1. Vue « benevoles_publics » : ne montre que creneau, nom (pseudo), nom_accompagnant, statut (jamais
--      l'e-mail), pour les inscrits. Le site continue d'afficher les places restantes et les pseudos des
--      bénévoles par créneau (fonctionnalité voulue : choisir un créneau selon ses affinités).
--      La vue s'exécute avec les droits de son propriétaire (comportement par défaut de PostgreSQL) :
--      c'est ce qui lui permet de lire la table malgré la RLS. Supabase peut signaler un avertissement
--      « Security Definer View » : attendu, la vue est faite pour n'exposer que ces 4 colonnes.
--      ⚠ Une vue simple est modifiable : on retire donc tous les droits puis on ne donne que SELECT,
--      sinon un visiteur pourrait écrire dans la table à travers la vue en contournant la RLS.
--   2. Lecture de la table elle-même : réservée à soi-même (e-mail du jeton) et aux admins (is_admin()).
--   3. Insertion : e-mail de la ligne = e-mail du jeton (ou admin). Le site envoie déjà « email: user.email »,
--      y compris pour les accompagnants (identifiés par email + nom_accompagnant).
--   Les nouvelles règles sont créées AVANT la suppression des anciennes (jamais d'instant sans règle).
--
-- PRÉREQUIS : migration 005 appliquée (fonction is_admin()).
-- NE CHANGE PAS : la règle UPDATE « benevoles_update_own » (soi-même ou admin), la table creneaux_benevoles.
-- Rejouable : oui. Retour arrière : migrations/rollback/006_benevoles_rls_rollback.sql
-- Vérification : tests/006_benevoles_rls_test.sql (lecture seule)
-- Côté site : app.supabase.js lit désormais la vue (requête n° 4 de _fetchAllDataImpl), version ?v=6.
-- =============================================================================

-- 1. Vue publique (4 colonnes, inscrits seulement)
CREATE OR REPLACE VIEW public.benevoles_publics AS
  SELECT creneau, nom, nom_accompagnant, statut
  FROM public.benevoles
  WHERE statut = 'inscrit';

REVOKE ALL ON public.benevoles_publics FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.benevoles_publics TO anon, authenticated;

-- 2. Lecture de la table : soi-même ou admin
DROP POLICY IF EXISTS benevoles_select_own_or_admin ON public.benevoles;
CREATE POLICY benevoles_select_own_or_admin ON public.benevoles
  FOR SELECT TO authenticated
  USING (
    lower(trim(email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
    OR public.is_admin()
  );

-- 3. Insertion : au nom de soi-même (ou admin)
DROP POLICY IF EXISTS benevoles_insert_own ON public.benevoles;
CREATE POLICY benevoles_insert_own ON public.benevoles
  FOR INSERT TO authenticated
  WITH CHECK (
    lower(trim(email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
    OR public.is_admin()
  );

-- 4. Suppression des anciennes règles, EN DERNIER
DROP POLICY IF EXISTS benevoles_select_public ON public.benevoles;
DROP POLICY IF EXISTS benevoles_insert_auth ON public.benevoles;
