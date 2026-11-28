-- =============================================================================
-- RETOUR ARRIÈRE 009b — Redonne aux visiteurs la lecture des pseudos des bénévoles et des joueurs
-- =============================================================================
-- ⚠ À ÉVITER : cela rouvre la visibilité des noms d'inscrits aux visiteurs non connectés, contre la décision
--   de l'association du 28/11/2026. À utiliser seulement si 009b bloque l'affichage du site. Rejouable.
-- =============================================================================

GRANT SELECT ON public.benevoles_publics    TO anon;
GRANT SELECT ON public.inscriptions_publiques TO anon;
