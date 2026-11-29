-- Retour arrière de la migration 017 : supprime la fonction. Le bouton « Annuler la table » de l'Espace MJ
-- affichera alors une erreur (la fonction n'existe plus) ; les tables déjà annulées ne reviennent pas
-- (leur contenu reste lisible dans audit_log).
DROP FUNCTION IF EXISTS public.mj_annuler_ma_table(text);
