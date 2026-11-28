-- Retour arrière de la migration 012 : remet le créneau « Dimanche 3h-10h » (2 places).
INSERT INTO public.creneaux_benevoles (creneau, description, places)
SELECT 'Dimanche 3h-10h', 'Buvette nuit + petit-déjeuner', 2
WHERE NOT EXISTS (SELECT 1 FROM public.creneaux_benevoles WHERE creneau = 'Dimanche 3h-10h');
