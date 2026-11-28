-- =============================================================================
-- TEST 006 — benevoles : lecture restreinte, vue publique sans e-mail, insertion au nom de soi
-- =============================================================================
-- LECTURE SEULE : une seule requête SELECT sur le catalogue, aucune donnée modifiée. Utilisable en
-- production, après migrations/006_benevoles_rls.sql. Résultat attendu : toutes les lignes ✅.
-- Contrôles complémentaires hors SQL (docs/RLS_AUDIT.md) : appel anonyme à l'API sur « benevoles »
-- (0 ligne) et sur « benevoles_publics » (pseudos seulement), puis test à deux comptes.
-- =============================================================================

WITH verifs (n, name, ok, detail) AS (
  SELECT 1, 'plus aucune règle SELECT « true » sur benevoles',
         NOT EXISTS (SELECT 1 FROM pg_policies
                     WHERE schemaname = 'public' AND tablename = 'benevoles' AND cmd = 'SELECT' AND qual = 'true'),
         'attendu : aucune'
  UNION ALL
  SELECT 2, 'règle benevoles_select_own_or_admin présente, réservée à authenticated',
         EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname = 'public' AND tablename = 'benevoles'
                   AND policyname = 'benevoles_select_own_or_admin' AND cmd = 'SELECT' AND roles = '{authenticated}'),
         'attendu : présente'
  UNION ALL
  SELECT 3, 'plus d''insertion « auth.uid() IS NOT NULL » seul sur benevoles',
         NOT EXISTS (SELECT 1 FROM pg_policies
                     WHERE schemaname = 'public' AND tablename = 'benevoles' AND cmd = 'INSERT'
                       AND with_check = '(auth.uid() IS NOT NULL)'),
         'attendu : aucune'
  UNION ALL
  SELECT 4, 'règle benevoles_insert_own présente, réservée à authenticated',
         EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname = 'public' AND tablename = 'benevoles'
                   AND policyname = 'benevoles_insert_own' AND cmd = 'INSERT' AND roles = '{authenticated}'),
         'attendu : présente'
  UNION ALL
  SELECT 5, 'la vue benevoles_publics ne contient aucune colonne d''e-mail',
         (SELECT array_agg(column_name::text ORDER BY column_name) FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'benevoles_publics')
         = ARRAY['creneau', 'nom', 'nom_accompagnant', 'statut'],
         'colonnes attendues : creneau, nom, nom_accompagnant, statut'
  UNION ALL
  SELECT 6, 'vue benevoles_publics : lecture seule pour ' || r,
         has_table_privilege(r, 'public.benevoles_publics', 'SELECT') = true
         AND NOT has_table_privilege(r, 'public.benevoles_publics', 'INSERT')
         AND NOT has_table_privilege(r, 'public.benevoles_publics', 'UPDATE')
         AND NOT has_table_privilege(r, 'public.benevoles_publics', 'DELETE'),
         'attendu : SELECT seul'
  FROM (VALUES ('anon'), ('authenticated')) AS roles(r)
)
SELECT CASE WHEN ok THEN '✅ OK' ELSE '❌ ÉCHEC' END AS resultat, name, detail
FROM verifs ORDER BY n, name;
