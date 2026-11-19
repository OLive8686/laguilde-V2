-- =============================================================================
-- RETOUR ARRIÈRE 011 — Restaure les tables purgées depuis le schéma purge_tmp
-- =============================================================================
-- ⚠ NON EXÉCUTÉ, NON TESTÉ sur une vraie base (voir migrations/011_purge_nominatif_2026.sql).
-- Utilisable UNIQUEMENT tant que le nettoyage (…_nettoyage.sql) n'a pas été fait : il supprime purge_tmp.
--
-- Principe : pour chaque table sauvegardée, recopier purge_tmp.<table> dans public.<table>.
--   - refuse de restaurer dans une table qui contient déjà des données (pas de doublons) :
--     si de nouvelles inscriptions ont eu lieu depuis la purge, les traiter à la main d'abord ;
--   - désactive les triggers de ligne pendant la copie (ALTER TABLE … DISABLE TRIGGER USER), pour ne
--     déclencher ni e-mails, ni promotions de liste d'attente, ni copies dans audit_log ; ils sont
--     réactivés ensuite. Tout est dans une seule transaction : en cas d'erreur, rien n'est modifié.
--   - les colonnes sont recopiées dans le même ordre (la sauvegarde est faite par CREATE TABLE AS SELECT *).
-- =============================================================================

BEGIN;

DO $$
DECLARE
  t TEXT;
  n BIGINT;
  tables TEXT[] := ARRAY['inscriptions', 'accompagnants', 'benevoles', 'programme',
                         'presences', 'repas', 'audit_log', 'recap_email_log'];
  restaurees INT := 0;
BEGIN
  IF to_regnamespace('purge_tmp') IS NULL THEN
    RAISE EXCEPTION 'Le schéma purge_tmp n''existe pas (nettoyage déjà fait ?) : impossible de restaurer.';
  END IF;

  -- 1. Vérifications avant toute écriture
  FOREACH t IN ARRAY tables LOOP
    IF to_regclass('purge_tmp.' || t) IS NULL THEN CONTINUE; END IF;
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE EXCEPTION 'La table public.% n''existe plus : restauration impossible.', t;
    END IF;
    EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
    IF n > 0 THEN
      RAISE EXCEPTION 'public.% contient déjà % ligne(s) : restauration refusée pour ne pas créer de doublons.', t, n;
    END IF;
  END LOOP;

  -- 2. Restauration, triggers de ligne désactivés le temps de la copie
  FOREACH t IN ARRAY tables LOOP
    IF to_regclass('purge_tmp.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t);
    EXECUTE format('INSERT INTO public.%I SELECT * FROM purge_tmp.%I', t, t);
    EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', t);
    restaurees := restaurees + 1;
  END LOOP;

  RAISE NOTICE '% table(s) restaurée(s).', restaurees;
END $$;

-- Contrôle : même nombre de lignes qu'avant la purge (sauvegarde = source de vérité)
SELECT 'inscriptions' AS tbl,
       (SELECT count(*) FROM public.inscriptions) AS public_apres,
       (SELECT count(*) FROM purge_tmp.inscriptions) AS sauvegarde;
-- Refaire la même requête pour accompagnants, benevoles, programme, presences, repas, audit_log si besoin.

COMMIT;
