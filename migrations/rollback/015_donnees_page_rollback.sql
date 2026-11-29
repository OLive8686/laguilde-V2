-- Retour arrière de la migration 015 : supprime la fonction get_donnees_page().
-- Le site retombe automatiquement sur ses anciennes requêtes (une par table) : rien d'autre à faire.
DROP FUNCTION IF EXISTS public.get_donnees_page();
