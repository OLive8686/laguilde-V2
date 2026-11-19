-- =============================================================================
-- MIGRATION 011 — Purge des données NOMINATIVES de l'édition 2026
-- =============================================================================
-- ⚠ IRRÉVERSIBLE UNE FOIS LE NETTOYAGE FAIT (migrations/011_purge_nominatif_2026_nettoyage.sql).
-- ⚠ NON EXÉCUTÉ, NON TESTÉ sur une vraie base : écrit sans accès à Supabase, syntaxe relue à la main
--   (aucun moteur PostgreSQL disponible pour la valider). À lire en entier avant de lancer.
--
-- DÉCISION (association) : on purge tout le nominatif ; on garde tous les créneaux.
--
-- PURGÉES (TRUNCATE) :
--   inscriptions, accompagnants, benevoles, programme (tables proposées : noms et e-mails de MJ),
--   et leurs copies nominatives : presences, repas, audit_log, recap_email_log (si elle existe).
-- GARDÉES, intactes :
--   creneaux_benevoles, restauration, animations, config (aucune donnée de participant).
--   Les créneaux de jeu sont la liste de espace-mj.html (pas la base) : ils restent aussi.
-- NON TOUCHÉES (décision à part) :
--   profiles (comptes et rôles : la vider supprimerait le rôle admin et bloquerait le panneau admin)
--   et auth.users (Supabase Authentication). Voir l'OPTION en fin de fichier et docs/PURGE_2026.md.
--
-- POURQUOI TRUNCATE ET PAS DELETE :
--   - TRUNCATE ne déclenche PAS les triggers de ligne : aucun e-mail d'annulation (trigger
--     d'e-mail, que MailerSend soit actif ou non), aucune promotion de liste d'attente, et
--     SURTOUT aucune recopie des lignes supprimées dans audit_log par les triggers d'audit
--     (un DELETE recréerait les données personnelles qu'on veut effacer) ;
--   - une seule instruction, atomique, rapide.
--   Limite : si une clé étrangère relie une table purgée à une table gardée, TRUNCATE refuse
--   (erreur, rien n'est modifié). Le dépôt ne définit aucune clé étrangère ; la base réelle n'a
--   pas été consultée.
--
-- AVANT DE LANCER (voir docs/PURGE_2026.md) :
--   1. Faire la sauvegarde (docs/SAUVEGARDE_AVANT_CORRECTIFS.md) et vérifier les CSV.
--   2. Relire la liste des tables ci-dessous, et lancer À PART la photo des créneaux de jeu :
--        SELECT DISTINCT creneau FROM programme ORDER BY creneau;
--      (copier le résultat dans un fichier ; si un créneau n'est pas dans la liste de espace-mj.html, l'y ajouter).
--   3. Retirer le bloc « GARDE-FOU ».
--   4. Coller TOUT le fichier dans Supabase → SQL Editor, puis Run (le fichier est une seule transaction).
--
-- SAUVEGARDE TEMPORAIRE : le script copie les tables purgées dans un schéma « purge_tmp » (non exposé
-- par l'API, accès retiré aux rôles anon et authenticated) pour permettre un retour arrière
-- (migrations/rollback/011_purge_nominatif_2026_rollback.sql). Ces copies SONT des données personnelles :
-- le nettoyage final (…_nettoyage.sql) les supprime, à faire une fois la purge vérifiée.
--
-- Retour arrière : migrations/rollback/011_purge_nominatif_2026_rollback.sql (tant que le nettoyage n'a pas été fait).
-- Ne pas relancer ce fichier deux fois : il refuse d'écraser une sauvegarde existante.
-- =============================================================================

BEGIN;

-- ── GARDE-FOU : retirer ce bloc après relecture et sauvegarde des CSV ──
DO $$
BEGIN
  RAISE EXCEPTION 'Purge non confirmée : relire le fichier, faire la sauvegarde, puis retirer ce garde-fou.';
END $$;


-- (Photo des créneaux de jeu : à lancer SÉPARÉMENT avant ce fichier, voir « AVANT DE LANCER » ci-dessus.
--  L'éditeur SQL n'affiche que le dernier résultat d'un script, celui-ci serait donc invisible ici.)
--     SELECT DISTINCT creneau FROM programme ORDER BY creneau;


-- ── 1. Sauvegarde temporaire dans purge_tmp (refuse d'écraser une sauvegarde existante) ──
CREATE SCHEMA IF NOT EXISTS purge_tmp;
REVOKE ALL ON SCHEMA purge_tmp FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  t TEXT;
  purgees TEXT[] := ARRAY['inscriptions', 'accompagnants', 'benevoles', 'programme',
                          'presences', 'repas', 'audit_log', 'recap_email_log'];
BEGIN
  FOREACH t IN ARRAY purgees LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE NOTICE 'Table % absente : ignorée', t;
      CONTINUE;
    END IF;
    IF to_regclass('purge_tmp.' || t) IS NOT NULL THEN
      RAISE EXCEPTION 'Une sauvegarde purge_tmp.% existe déjà : ne pas écraser. Vérifier l''état (rollback ou nettoyage) avant de relancer.', t;
    END IF;
    EXECUTE format('CREATE TABLE purge_tmp.%I AS SELECT * FROM public.%I', t, t);
    EXECUTE format('REVOKE ALL ON TABLE purge_tmp.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;
END $$;


-- ── 2. Comptages avant, purge, comptages après, contrôles (tout dans la même transaction) ──
CREATE TABLE purge_tmp.comptes (nom TEXT PRIMARY KEY, role TEXT, avant BIGINT, apres BIGINT);

DO $$
DECLARE
  t TEXT;
  n BIGINT;
  purgees TEXT[] := ARRAY['inscriptions', 'accompagnants', 'benevoles', 'programme',
                          'presences', 'repas', 'audit_log', 'recap_email_log'];
  gardees TEXT[] := ARRAY['creneaux_benevoles', 'restauration', 'animations', 'config', 'profiles'];
  a_vider TEXT;
BEGIN
  -- comptages avant
  FOREACH t IN ARRAY purgees LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
      INSERT INTO purge_tmp.comptes VALUES (t, 'purgée', n, NULL);
    END IF;
  END LOOP;
  FOREACH t IN ARRAY gardees LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
      INSERT INTO purge_tmp.comptes VALUES (t, 'gardée', n, NULL);
    END IF;
  END LOOP;

  -- UNE seule instruction TRUNCATE pour toutes les tables existantes (gère d'éventuelles clés étrangères entre elles)
  SELECT string_agg(format('public.%I', nom), ', ') INTO a_vider FROM purge_tmp.comptes WHERE role = 'purgée';
  IF a_vider IS NULL THEN
    RAISE EXCEPTION 'Aucune table à purger trouvée : vérifier les noms de tables.';
  END IF;
  EXECUTE 'TRUNCATE TABLE ' || a_vider;

  -- comptages après
  FOR t IN SELECT nom FROM purge_tmp.comptes LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
    UPDATE purge_tmp.comptes SET apres = n WHERE nom = t;
  END LOOP;

  -- contrôles : tout ce qui est purgé est vide, tout ce qui est gardé n'a pas bougé
  IF EXISTS (SELECT 1 FROM purge_tmp.comptes WHERE role = 'purgée' AND apres <> 0) THEN
    RAISE EXCEPTION 'Une table purgée n''est pas vide : annulation (rien n''est modifié).';
  END IF;
  IF EXISTS (SELECT 1 FROM purge_tmp.comptes WHERE role = 'gardée' AND apres <> avant) THEN
    RAISE EXCEPTION 'Une table gardée a changé : annulation (rien n''est modifié).';
  END IF;
END $$;

-- Bilan affiché (attendu : « apres » = 0 pour les purgées ; « apres » = « avant » pour les gardées)
SELECT role, nom, avant, apres FROM purge_tmp.comptes ORDER BY role DESC, nom;

COMMIT;


-- =============================================================================
-- APRÈS LA PURGE (voir docs/PURGE_2026.md)
--   1. Vérifier le site : Programme « en préparation », Bénévoles avec tous les créneaux libres,
--      panneau admin (statistiques à zéro), connexion et rôle admin intacts.
--   2. Attendre quelques jours, puis lancer le nettoyage : supprime les copies de purge_tmp.
-- =============================================================================

-- =============================================================================
-- OPTION (NON APPLIQUÉE) — purger aussi les profils des participants, en gardant admin et mj
-- =============================================================================
-- À ne faire que si l'association décide de supprimer aussi les comptes joueurs.
-- ⚠ Désactiver le trigger d'audit d'abord, sinon chaque suppression recopie la ligne dans audit_log.
-- ⚠ Supprimer ensuite les mêmes comptes dans Supabase → Authentication → Users (sinon ils peuvent se
--   reconnecter et recréer un profil). Faire une sauvegarde de profiles avant.
--
-- BEGIN;
--   ALTER TABLE profiles DISABLE TRIGGER trg_audit;
--   DELETE FROM profiles WHERE role = 'joueur';
--   ALTER TABLE profiles ENABLE TRIGGER trg_audit;
-- COMMIT;
-- SELECT role, count(*) FROM profiles GROUP BY role;   -- attendu : seulement admin et mj
