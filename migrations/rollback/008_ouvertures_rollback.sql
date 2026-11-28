-- =============================================================================
-- RETOUR ARRIÈRE 008 — Rétablit les règles d'insertion des migrations 006 et 007 (sans interrupteurs)
-- =============================================================================
-- ⚠ À utiliser si la 008 bloque les inscriptions de façon inattendue. Les insertions redeviennent
--   possibles à tout compte connecté AU NOM DE SOI (e-mail du jeton), sans condition d'ouverture : la
--   fermeture réelle disparaît. Remettre aussi le site sur la version qui ne lit pas les interrupteurs
--   (sinon les boutons restent cachés ou affichés selon des lignes de config que ce fichier supprime).
-- Rejouable.
-- =============================================================================

DROP POLICY IF EXISTS benevoles_insert_own ON public.benevoles;
CREATE POLICY benevoles_insert_own ON public.benevoles
  FOR INSERT TO authenticated
  WITH CHECK (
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

DROP POLICY IF EXISTS repas_insert_own ON public.repas;
CREATE POLICY repas_insert_own ON public.repas
  FOR INSERT TO authenticated
  WITH CHECK (
    lower(trim(email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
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

DROP FUNCTION IF EXISTS public.ouverture_active(TEXT);

DELETE FROM public.config
WHERE cle IN ('ouverture_benevoles', 'ouverture_propositions_tables', 'ouverture_inscriptions_tables', 'ouverture_repas');
