-- =============================================================================
-- TEST 007 — inscriptions, repas, programme : lecture restreinte, vues publiques sans e-mail,
--            insertion au nom de soi, propositions non auto-validables
-- =============================================================================
-- LECTURE SEULE : une seule requête SELECT sur le catalogue, aucune donnée modifiée. Utilisable en
-- production, après migrations/007_inscriptions_repas_programme_rls.sql. Résultat attendu : toutes les
-- lignes ✅. Contrôles complémentaires hors SQL (docs/RLS_AUDIT.md) : appel anonyme à l'API sur
-- inscriptions / repas / programme (0 ligne), puis test à deux comptes.
-- =============================================================================

WITH verifs (n, name, ok, detail) AS (
  SELECT 1, 'plus aucune règle SELECT « true » sur ' || t,
         NOT EXISTS (SELECT 1 FROM pg_policies
                     WHERE schemaname = 'public' AND tablename = t AND cmd = 'SELECT' AND qual = 'true'),
         'attendu : aucune'
  FROM (VALUES ('inscriptions'), ('repas'), ('programme')) AS tables(t)
  UNION ALL
  SELECT 2, 'règle ' || t || '_select_own_or_admin présente, réservée à authenticated',
         EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname = 'public' AND tablename = t
                   AND policyname = t || '_select_own_or_admin' AND cmd = 'SELECT' AND roles = '{authenticated}'),
         'attendu : présente'
  FROM (VALUES ('inscriptions'), ('repas'), ('programme')) AS tables(t)
  UNION ALL
  SELECT 3, 'plus d''insertion « auth.uid() IS NOT NULL » seul sur ' || t,
         NOT EXISTS (SELECT 1 FROM pg_policies
                     WHERE schemaname = 'public' AND tablename = t AND cmd = 'INSERT'
                       AND with_check = '(auth.uid() IS NOT NULL)'),
         'attendu : aucune'
  FROM (VALUES ('inscriptions'), ('repas'), ('programme')) AS tables(t)
  UNION ALL
  SELECT 4, 'règle ' || t || '_insert_own présente, réservée à authenticated',
         EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname = 'public' AND tablename = t
                   AND policyname = t || '_insert_own' AND cmd = 'INSERT' AND roles = '{authenticated}'),
         'attendu : présente'
  FROM (VALUES ('inscriptions'), ('repas'), ('programme')) AS tables(t)
  UNION ALL
  SELECT 5, 'programme_insert_own impose statut_table = en_attente',
         EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname = 'public' AND tablename = 'programme'
                   AND policyname = 'programme_insert_own' AND with_check LIKE '%en_attente%'),
         'attendu : la condition cite en_attente'
  UNION ALL
  SELECT 6, 'vue ' || v || ' : aucune colonne d''e-mail ni de téléphone',
         NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = v
                       AND column_name ~* '(e_?mail|mail|tel|phone)'),
         'attendu : aucune'
  FROM (VALUES ('inscriptions_publiques'), ('repas_publics'), ('programme_public')) AS vues(v)
  UNION ALL
  SELECT 7, 'vue programme_public : colonne est_ma_table présente',
         EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'programme_public' AND column_name = 'est_ma_table'),
         'attendu : présente'
  UNION ALL
  SELECT 7, 'vue programme_public : colonne ' || c || ' présente (nécessaire à l''affichage)',
         EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'programme_public' AND column_name = c),
         'attendu : présente'
  FROM (VALUES ('creneau'), ('jeu'), ('mj'), ('systeme'), ('description'), ('places'), ('statut_table')) AS cols(c)
  UNION ALL
  SELECT 8, 'vue ' || v || ' : lecture seule pour ' || r,
         has_table_privilege(r, 'public.' || v, 'SELECT') = true
         AND NOT has_table_privilege(r, 'public.' || v, 'INSERT')
         AND NOT has_table_privilege(r, 'public.' || v, 'UPDATE')
         AND NOT has_table_privilege(r, 'public.' || v, 'DELETE'),
         'attendu : SELECT seul'
  FROM (VALUES ('inscriptions_publiques'), ('repas_publics'), ('programme_public')) AS vues(v)
  CROSS JOIN (VALUES ('anon'), ('authenticated')) AS roles(r)
)
SELECT CASE WHEN ok THEN '✅ OK' ELSE '❌ ÉCHEC' END AS resultat, name, detail
FROM verifs ORDER BY n, name;
