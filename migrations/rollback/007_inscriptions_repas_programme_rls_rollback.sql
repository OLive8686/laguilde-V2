-- =============================================================================
-- RETOUR ARRIÈRE 007 — Rétablit les anciennes règles de inscriptions, repas, programme
-- =============================================================================
-- ⚠ À ÉVITER : cela rouvre les failles (e-mails lisibles sans compte, propositions en attente visibles,
--   insertion au nom d'un autre, possibilité de s'auto-valider une table). À utiliser seulement si la 007
--   bloque le site et qu'une correction vers l'avant n'est pas possible tout de suite. Remettre aussi
--   app.supabase.js et programme.html sur la version qui lit les tables (et non les vues) : sinon la
--   suppression des vues casse l'affichage. Rejouable.
-- =============================================================================

DROP POLICY IF EXISTS inscriptions_select_public ON public.inscriptions;
CREATE POLICY inscriptions_select_public ON public.inscriptions FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS inscriptions_insert_auth ON public.inscriptions;
CREATE POLICY inscriptions_insert_auth ON public.inscriptions FOR INSERT TO public WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS repas_select_public ON public.repas;
CREATE POLICY repas_select_public ON public.repas FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS repas_insert_auth ON public.repas;
CREATE POLICY repas_insert_auth ON public.repas FOR INSERT TO public WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS programme_select_public ON public.programme;
CREATE POLICY programme_select_public ON public.programme FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS programme_insert_auth ON public.programme;
CREATE POLICY programme_insert_auth ON public.programme FOR INSERT TO public WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS inscriptions_select_own_or_admin ON public.inscriptions;
DROP POLICY IF EXISTS inscriptions_insert_own          ON public.inscriptions;
DROP POLICY IF EXISTS repas_select_own_or_admin        ON public.repas;
DROP POLICY IF EXISTS repas_insert_own                 ON public.repas;
DROP POLICY IF EXISTS programme_select_own_or_admin    ON public.programme;
DROP POLICY IF EXISTS programme_insert_own             ON public.programme;

DROP VIEW IF EXISTS public.inscriptions_publiques;
DROP VIEW IF EXISTS public.repas_publics;
DROP VIEW IF EXISTS public.programme_public;
