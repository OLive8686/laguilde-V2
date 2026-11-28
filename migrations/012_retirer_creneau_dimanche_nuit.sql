-- =============================================================================
-- MIGRATION 012 — Retirer le créneau bénévole « Dimanche 3h-10h » (buvette nuit + petit-déjeuner)
-- =============================================================================
-- DÉCISION (association, 28/11/2026) : ce créneau n'est pas utile, on le supprime de la page Bénévoles.
-- Au moment de la décision, personne n'y était inscrit (vue benevoles_comptes). Le garde-fou ci-dessous
-- refuse quand même de supprimer s'il y a des inscrits, pour ne jamais effacer l'inscription de quelqu'un
-- sans le savoir.
--
-- À lancer dans Supabase SQL Editor, une seule fois. Aucun changement de code du site : la page lit la liste.
-- Rejouable : oui (si le créneau n'existe plus, il ne se passe rien).
-- Retour arrière : migrations/rollback/012_retirer_creneau_dimanche_nuit_rollback.sql
-- =============================================================================

DO $$
DECLARE
  nb_inscrits integer;
BEGIN
  SELECT count(*) INTO nb_inscrits
  FROM public.benevoles
  WHERE creneau = 'Dimanche 3h-10h' AND statut = 'inscrit';

  IF nb_inscrits > 0 THEN
    RAISE EXCEPTION 'Suppression refusée : % bénévole(s) inscrit(s) sur « Dimanche 3h-10h ». Les prévenir ou les annuler d''abord.', nb_inscrits;
  END IF;

  DELETE FROM public.creneaux_benevoles WHERE creneau = 'Dimanche 3h-10h';
END $$;
