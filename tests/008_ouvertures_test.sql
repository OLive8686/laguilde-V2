-- =============================================================================
-- TEST 008 — Interrupteurs d'ouverture et fermeture réelle des insertions
-- =============================================================================
-- LECTURE SEULE : une seule requête SELECT sur le catalogue et sur config, aucune donnée modifiée. Utilisable
-- en production, après migrations/008_ouvertures.sql. Résultat attendu : toutes les lignes ✅.
-- Contrôles complémentaires hors SQL : test à deux comptes (docs/RLS_AUDIT.md) : fermé → un non-admin ne peut
-- pas insérer, l'admin le peut ; ouvert → un non-admin peut insérer SON inscription seulement.
-- =============================================================================

WITH verifs (n, name, ok, detail) AS (
  SELECT 1, 'config : ligne ' || c || ' présente avec une valeur oui/non',
         EXISTS (SELECT 1 FROM public.config WHERE cle = c AND lower(trim(valeur)) IN ('oui', 'non')),
         'attendu : oui ou non'
  FROM (VALUES ('ouverture_benevoles'), ('ouverture_propositions_tables'),
               ('ouverture_inscriptions_tables'), ('ouverture_repas')) AS cles(c)
  UNION ALL
  SELECT 2, 'fonction ouverture_active : SECURITY DEFINER avec search_path',
         COALESCE((SELECT p.prosecdef AND p.proconfig IS NOT NULL
                          AND EXISTS (SELECT 1 FROM unnest(p.proconfig) x WHERE x LIKE 'search_path=%')
                   FROM pg_proc p
                   WHERE p.proname = 'ouverture_active' AND p.pronamespace = 'public'::regnamespace), false),
         'attendu : oui'
  UNION ALL
  SELECT 3, 'fonction ouverture_active exécutable par ' || r,
         has_function_privilege(r, 'public.ouverture_active(text)', 'EXECUTE') = true,
         'attendu : autorisé'
  FROM (VALUES ('anon'), ('authenticated')) AS roles(r)
  UNION ALL
  SELECT 4, 'règle ' || t || '_insert_own : exige l''interrupteur ' || k || ' (ou admin)',
         EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_insert_own'
                   AND cmd = 'INSERT' AND roles = '{authenticated}'
                   AND with_check LIKE '%ouverture_active%' AND with_check LIKE '%' || k || '%'
                   AND with_check LIKE '%is_admin%'),
         'attendu : la condition cite l''interrupteur et is_admin'
  FROM (VALUES ('benevoles', 'ouverture_benevoles'), ('inscriptions', 'ouverture_inscriptions_tables'),
               ('repas', 'ouverture_repas'), ('programme', 'ouverture_propositions_tables')) AS regles(t, k)
  UNION ALL
  SELECT 5, 'toute règle d''insertion de ' || t || ' cite un interrupteur',
         NOT EXISTS (SELECT 1 FROM pg_policies
                     WHERE schemaname = 'public' AND tablename = t AND cmd = 'INSERT'
                       AND (with_check IS NULL OR with_check NOT LIKE '%ouverture_active%')),
         'attendu : toute règle d''insertion cite un interrupteur'
  FROM (VALUES ('benevoles'), ('inscriptions'), ('repas'), ('programme')) AS tables(t)
  UNION ALL
  SELECT 6, 'config : l''écriture reste réservée aux admins',
         EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname = 'public' AND tablename = 'config' AND policyname = 'config_admin_all' AND cmd = 'ALL')
         AND NOT EXISTS (SELECT 1 FROM pg_policies
                         WHERE schemaname = 'public' AND tablename = 'config'
                           AND cmd IN ('INSERT', 'UPDATE', 'DELETE') AND policyname <> 'config_admin_all'),
         'attendu : seule config_admin_all écrit'
)
SELECT CASE WHEN ok THEN '✅ OK' ELSE '❌ ÉCHEC' END AS resultat, name, detail
FROM verifs ORDER BY n, name;
