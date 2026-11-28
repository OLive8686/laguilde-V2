-- =============================================================================
-- TEST 009 — Les noms des inscrits ne sont visibles que des comptes connectés
-- =============================================================================
-- LECTURE SEULE : une seule requête SELECT sur le catalogue, aucune donnée modifiée. Utilisable en production.
-- Les lignes 1 et 2 se vérifient après la 009a ; les lignes 3 et 4 après la 009b (avant elle, elles sont en ❌
-- c'est normal). Résultat attendu après les deux : toutes les lignes ✅.
-- =============================================================================

WITH verifs (n, name, ok, detail) AS (
  SELECT 1, 'vue ' || v || ' : colonnes sans nom',
         (SELECT array_agg(column_name::text ORDER BY column_name) FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = v) = cols,
         'attendu : ' || array_to_string(cols, ', ')
  FROM (VALUES ('benevoles_comptes', ARRAY['creneau', 'inscrits']),
               ('inscriptions_comptes', ARRAY['creneau', 'inscrits', 'jeu'])) AS vues(v, cols)
  UNION ALL
  SELECT 2, 'vue ' || v || ' : lecture seule pour ' || r,
         has_table_privilege(r, 'public.' || v, 'SELECT') = true
         AND NOT has_table_privilege(r, 'public.' || v, 'INSERT')
         AND NOT has_table_privilege(r, 'public.' || v, 'UPDATE')
         AND NOT has_table_privilege(r, 'public.' || v, 'DELETE'),
         'attendu : SELECT seul'
  FROM (VALUES ('benevoles_comptes'), ('inscriptions_comptes')) AS vues(v)
  CROSS JOIN (VALUES ('anon'), ('authenticated')) AS roles(r)
  UNION ALL
  SELECT 3, 'vue ' || v || ' (avec pseudos) : refusée à anon',
         has_table_privilege('anon', 'public.' || v, 'SELECT') = false,
         'attendu : refusé (009b)'
  FROM (VALUES ('benevoles_publics'), ('inscriptions_publiques')) AS vues(v)
  UNION ALL
  SELECT 4, 'vue ' || v || ' (avec pseudos) : lecture autorisée à authenticated',
         has_table_privilege('authenticated', 'public.' || v, 'SELECT') = true,
         'attendu : autorisé'
  FROM (VALUES ('benevoles_publics'), ('inscriptions_publiques')) AS vues(v)
  UNION ALL
  SELECT 5, 'programme_public reste lisible par anon (tables et MJ)',
         has_table_privilege('anon', 'public.programme_public', 'SELECT') = true,
         'attendu : autorisé'
)
SELECT CASE WHEN ok THEN '✅ OK' ELSE '❌ ÉCHEC' END AS resultat, name, detail
FROM verifs ORDER BY n, name;
