-- =============================================================================
-- RETOUR ARRIÈRE 022 — Supprime l'interrupteur d'affichage de la section Restauration
-- =============================================================================
-- Effet : la ligne affichage_restauration disparaît de la table config. Le site retombe alors sur la valeur par
-- défaut de edition.js (affichages.restauration = true) : la section Restauration redevient VISIBLE. Le bloc
-- « Affichage » du panneau Admin indique « Non configuré » (plus de bouton).
-- Rejouable : oui.
-- =============================================================================

DELETE FROM public.config WHERE cle = 'affichage_restauration';
