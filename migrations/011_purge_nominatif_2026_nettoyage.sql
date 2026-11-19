-- =============================================================================
-- NETTOYAGE 011 — Supprime les copies temporaires (schéma purge_tmp) : fin de la purge
-- =============================================================================
-- ⚠ IRRÉVERSIBLE. Après ce fichier, le retour arrière n'est plus possible : seules subsistent les
--   sauvegardes CSV faites à la main (à détruire à leur tour quand l'association l'a décidé).
-- ⚠ NON EXÉCUTÉ, NON TESTÉ sur une vraie base.
--
-- À LANCER seulement quand la purge est vérifiée (docs/PURGE_2026.md, étape « Vérifier ») et après un
-- délai de quelques jours de surveillance. C'est cette étape qui efface réellement les données des
-- participants de 2026 : tant que purge_tmp existe, elles sont encore dans la base.
-- =============================================================================

BEGIN;

-- Garde-fou : retirer ce bloc pour confirmer
DO $$
BEGIN
  RAISE EXCEPTION 'Nettoyage non confirmé : retirer ce garde-fou une fois la purge vérifiée et le délai de surveillance écoulé.';
END $$;

DROP SCHEMA IF EXISTS purge_tmp CASCADE;

-- Contrôle (attendu : 0 ligne)
SELECT schema_name FROM information_schema.schemata WHERE schema_name = 'purge_tmp';

COMMIT;
