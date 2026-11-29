-- Retour arrière de la migration 013 : remet « Samedi 19h15-21h30 » à 4 places.
-- Attention : s'il y a déjà plus de 4 inscrits, la page affichera un créneau « complet » avec un dépassement.
UPDATE public.creneaux_benevoles SET places = 4 WHERE creneau = 'Samedi 19h15-21h30';
