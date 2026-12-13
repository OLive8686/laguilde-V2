-- =============================================================================
-- TEST 022 — Interrupteur d'affichage de la section Restauration
-- =============================================================================
-- LECTURE SEULE : une seule requête SELECT sur config, aucune donnée modifiée. Utilisable en production, après
-- migrations/022_affichage_restauration.sql. Résultat attendu : toutes les lignes ✅.
-- Contrôle complémentaire hors SQL : dans le panneau Admin, le bloc « Affichage » montre « Masquée » ou « Visible »
-- (et pas « Non configuré »), et la page Infos suit l'état après rechargement.
-- =============================================================================

WITH verifs (n, name, ok, detail) AS (
  SELECT 1, 'config : ligne affichage_restauration présente avec une valeur oui/non',
         EXISTS (SELECT 1 FROM public.config
                 WHERE cle = 'affichage_restauration' AND lower(trim(valeur)) IN ('oui', 'non')),
         'attendu : oui ou non'
  UNION ALL
  SELECT 2, 'config : une seule ligne affichage_restauration',
         (SELECT count(*) FROM public.config WHERE cle = 'affichage_restauration') = 1,
         'attendu : 1 ligne'
)
SELECT n, name,
       CASE WHEN ok THEN '✅' ELSE '❌' END AS resultat,
       detail
FROM verifs
ORDER BY n;
