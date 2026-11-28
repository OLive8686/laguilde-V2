-- =============================================================================
-- MIGRATION 009a — Nombres d'inscrits SANS les noms (partie 1 sur 2 : à lancer AVANT la publication du site)
-- =============================================================================
-- DÉCISION (association, 28/11/2026) : tant qu'on n'est pas connecté, on ne voit NI les joueurs, NI les
-- bénévoles, NI aucun autre inscrit. Un visiteur voit seulement les tables proposées, leur MJ et les places
-- restantes. Il faut se connecter pour voir qui est inscrit.
--
-- Pour afficher les places restantes à un visiteur sans révéler de noms, on ajoute deux vues de COMPTAGE :
--   benevoles_comptes     (creneau, inscrits)        : nombre de bénévoles inscrits par créneau
--   inscriptions_comptes  (creneau, jeu, inscrits)   : nombre de joueurs inscrits par table
-- Elles ne contiennent AUCUN nom et sont lisibles par tout le monde (anon et authenticated).
--
-- COHÉRENCE : les comptages reprennent les mêmes filtres que les vues avec pseudos pour ce qui compte dans les
-- places : bénévoles = statut 'inscrit' ; tables = statut 'inscrit' (la liste d'attente n'occupe pas de place et
-- n'est pas comptée ici ; un compte connecté la voit dans inscriptions_publiques).
--
-- Cette partie est sans risque : elle ne retire aucun droit. La partie 2 (009b) retire aux visiteurs
-- la lecture des vues qui contiennent les noms ; elle se lance APRÈS la publication du site (qui lit
-- désormais ces vues de comptage pour les visiteurs).
--
-- ORDRE : 009a, puis publication du site, puis 009b.
-- Rejouable : oui. Retour arrière : migrations/rollback/009a_comptes_sans_noms_rollback.sql
-- Vérification : tests/009_noms_prives_test.sql (lecture seule)
-- =============================================================================

CREATE OR REPLACE VIEW public.benevoles_comptes AS
  SELECT creneau, count(*)::int AS inscrits
  FROM public.benevoles
  WHERE statut = 'inscrit'
  GROUP BY creneau;

CREATE OR REPLACE VIEW public.inscriptions_comptes AS
  SELECT creneau, jeu, count(*)::int AS inscrits
  FROM public.inscriptions
  WHERE statut = 'inscrit'
  GROUP BY creneau, jeu;

-- Lecture seule : une vue simple peut être modifiable, on retire tout puis on ne donne que SELECT
REVOKE ALL ON public.benevoles_comptes    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.inscriptions_comptes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.benevoles_comptes    TO anon, authenticated;
GRANT SELECT ON public.inscriptions_comptes TO anon, authenticated;
