-- =============================================================================
-- RETOUR ARRIÈRE 009a — Supprime les vues de comptage (benevoles_comptes, inscriptions_comptes)
-- =============================================================================
-- À faire seulement après avoir remis le site sur une version qui ne les lit pas (sinon les visiteurs
-- n'auraient plus les places restantes). Rejouable.
-- =============================================================================

DROP VIEW IF EXISTS public.benevoles_comptes;
DROP VIEW IF EXISTS public.inscriptions_comptes;
