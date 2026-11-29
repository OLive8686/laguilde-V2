-- =============================================================================
-- MIGRATION 013 — Créneau bénévole « Samedi 19h15-21h30 » (table ronde + repas) : 4 places → 6 places
-- =============================================================================
-- DÉCISION (association, 29/11/2026) : ce créneau a besoin de 6 bénévoles au lieu de 4.
-- La page Bénévoles lit le nombre de places dans la table creneaux_benevoles : aucun changement de code.
-- Le garde-fou refuse la mise à jour si le créneau n'est pas trouvé exactement une fois (faute de frappe,
-- créneau renommé ou supprimé), pour ne jamais modifier autre chose sans le savoir.
--
-- À lancer dans Supabase SQL Editor, une seule fois. Rejouable : oui (6 reste 6).
-- Retour arrière : migrations/rollback/013_creneau_repas_6_places_rollback.sql
-- =============================================================================

DO $$
DECLARE
  nb_lignes integer;
BEGIN
  SELECT count(*) INTO nb_lignes FROM public.creneaux_benevoles WHERE creneau = 'Samedi 19h15-21h30';
  IF nb_lignes <> 1 THEN
    RAISE EXCEPTION 'Mise à jour refusée : le créneau « Samedi 19h15-21h30 » doit exister exactement une fois (trouvé : %).', nb_lignes;
  END IF;

  UPDATE public.creneaux_benevoles SET places = 6 WHERE creneau = 'Samedi 19h15-21h30';
END $$;
