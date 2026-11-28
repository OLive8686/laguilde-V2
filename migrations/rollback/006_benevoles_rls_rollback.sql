-- =============================================================================
-- RETOUR ARRIÈRE 006 — Rétablit les anciennes règles de benevoles
-- =============================================================================
-- ⚠ À ÉVITER : cela rouvre les deux failles (e-mails des bénévoles lisibles sans compte, insertion au
--   nom d'un autre). À utiliser seulement si la 006 bloque le site et qu'une correction vers l'avant
--   n'est pas possible tout de suite. Si vous revenez en arrière, remettre aussi app.supabase.js
--   sur la version qui lit la table « benevoles » (et non la vue) : sinon la vue supprimée casse l'affichage.
-- =============================================================================

DROP POLICY IF EXISTS benevoles_select_public ON public.benevoles;
CREATE POLICY benevoles_select_public ON public.benevoles
  FOR SELECT TO public
  USING (true);

DROP POLICY IF EXISTS benevoles_insert_auth ON public.benevoles;
CREATE POLICY benevoles_insert_auth ON public.benevoles
  FOR INSERT TO public
  WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS benevoles_select_own_or_admin ON public.benevoles;
DROP POLICY IF EXISTS benevoles_insert_own ON public.benevoles;
DROP VIEW IF EXISTS public.benevoles_publics;
