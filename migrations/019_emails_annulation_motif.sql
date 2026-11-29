-- =============================================================================
-- MIGRATION 019 — E-mails d'annulation explicites : « votre table a été annulée » / « annulée par l'organisation »
-- =============================================================================
-- PROBLÈME (29/11/2026) : quand une table est annulée, chaque joueur recevait « Inscription annulée / Votre inscription
-- a bien été annulée », le même message que s'il l'avait annulée lui-même : on croyait que l'annulation venait de lui.
--
-- CORRECTIF : trois messages distincts, choisis selon le MOTIF de l'annulation.
--   motif absent        → 'annulation'              (la personne a annulé elle-même : inchangé)
--   table_mj            → 'table_annulee' (par mj)  « Le maître du jeu a annulé cette table. Votre inscription est
--                          annulée automatiquement, ce n'est pas de votre fait. »
--   table_organisation  → 'table_annulee' (par organisation)
--   organisation        → 'annulation_organisation' « L'équipe organisatrice a annulé votre inscription… »
-- Le motif est posé par la fonction qui annule (set_config local : il ne vit que le temps de la transaction, donc ne
-- peut pas « fuir » vers une autre requête) et lu par le déclencheur d'e-mails.
--
-- CONTENU : redéfinit trigger_email_inscription (déclencheur d'e-mails des inscriptions), mj_annuler_ma_table (017) et
-- admin_annuler_inscription (018) ; le reste est inchangé (mêmes droits, mêmes contrôles).
--
-- ⚠ ORDRE OBLIGATOIRE : 1. copier le nouveau Worker (worker-email.js) dans Cloudflare → Deploy (il connaît les deux
-- nouveaux types) ; 2. PUIS lancer cette migration. Dans l'autre ordre, le Worker refuserait les nouveaux types
-- (erreur 400) et les joueurs ne recevraient AUCUN e-mail d'annulation de table.
--
-- NON VÉRIFIÉ : le déclencheur est reconstruit à partir de la copie du dépôt (email-triggers.sql), pas relu dans la
-- base ; sa version en base envoyait bien l'e-mail « annulation » dans les mêmes conditions (constaté le 29/11/2026).
--
-- Rejouable : oui. Retour arrière : migrations/rollback/019_emails_annulation_motif_rollback.sql
-- Vérification : tests/019_emails_annulation_motif_test.sql (lecture seule)
-- =============================================================================

CREATE OR REPLACE FUNCTION trigger_email_inscription()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_motif   text;
  v_donnees jsonb;
BEGIN
  -- ── Nouvelle inscription (INSERT) ──
  IF TG_OP = 'INSERT' THEN
    -- Envoyer un email de confirmation (inscrit ou attente)
    IF NEW.statut IN ('inscrit', 'attente') THEN
      PERFORM send_email_via_worker(
        'confirmation',
        NEW.email,
        jsonb_build_object(
          'nom',     COALESCE(NEW.nom, NEW.email),
          'jeu',     COALESCE(NEW.jeu, 'Table inconnue'),
          'creneau', COALESCE(NEW.creneau, 'Créneau non précisé'),
          'statut',  NEW.statut
        )
      );
    END IF;

  -- ── Promotion depuis la liste d'attente (UPDATE) ──
  ELSIF TG_OP = 'UPDATE' THEN
    -- Cas 1 : promotion attente → inscrit
    IF OLD.statut = 'attente' AND NEW.statut = 'inscrit' THEN
      PERFORM send_email_via_worker(
        'promotion',
        NEW.email,
        jsonb_build_object(
          'nom',     COALESCE(NEW.nom, NEW.email),
          'jeu',     COALESCE(NEW.jeu, 'Table inconnue'),
          'creneau', COALESCE(NEW.creneau, 'Créneau non précisé')
        )
      );

    -- Cas 2 : annulation (statut → 'annulé'). Le gabarit dépend du MOTIF posé par la fonction qui annule :
    --   (aucun)             : la personne a annulé elle-même                     → 'annulation'
    --   table_mj            : le maître du jeu a annulé sa table                 → 'table_annulee' (par = 'mj')
    --   table_organisation  : l'organisation a annulé la table                   → 'table_annulee' (par = 'organisation')
    --   organisation        : l'organisation a annulé cette inscription seule    → 'annulation_organisation'
    ELSIF NEW.statut = 'annulé' AND OLD.statut IN ('inscrit', 'attente') THEN
      v_motif := coalesce(current_setting('melusine.annulation_motif', true), '');
      v_donnees := jsonb_build_object(
        'nom',     COALESCE(NEW.nom, NEW.email),
        'jeu',     COALESCE(NEW.jeu, 'Table inconnue'),
        'creneau', COALESCE(NEW.creneau, 'Créneau non précisé')
      );
      IF v_motif = 'table_mj' THEN
        PERFORM send_email_via_worker('table_annulee', NEW.email, v_donnees || jsonb_build_object('par', 'mj'));
      ELSIF v_motif = 'table_organisation' THEN
        PERFORM send_email_via_worker('table_annulee', NEW.email, v_donnees || jsonb_build_object('par', 'organisation'));
      ELSIF v_motif = 'organisation' THEN
        PERFORM send_email_via_worker('annulation_organisation', NEW.email, v_donnees);
      ELSE
        PERFORM send_email_via_worker('annulation', NEW.email, v_donnees);
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.mj_annuler_ma_table(p_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email      text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_table      record;
  v_inscrits   integer := 0;
  v_attente    integer := 0;
BEGIN
  IF v_email = '' THEN
    RETURN jsonb_build_object('error', 'Connexion requise');
  END IF;

  -- Verrou sur la ligne : deux annulations simultanées ne s'exécutent pas en double
  SELECT * INTO v_table FROM public.programme WHERE id::text = p_id FOR UPDATE;

  IF NOT FOUND
     OR NOT (lower(trim(coalesce(v_table.email_mj, ''))) = v_email OR public.is_admin())
  THEN
    -- Même message dans les deux cas : on ne révèle pas l'existence des tables des autres
    RETURN jsonb_build_object('error', 'Table introuvable, ou vous n''en êtes pas le MJ');
  END IF;

  SELECT count(*) FILTER (WHERE statut = 'inscrit'), count(*) FILTER (WHERE statut = 'attente')
    INTO v_inscrits, v_attente
    FROM public.inscriptions
    WHERE jeu = v_table.jeu AND creneau = v_table.creneau;

  -- Motif de l'annulation, lu par le déclencheur d'e-mails (valable pour cette transaction seulement) :
  -- « table_mj » si l'appelant est le MJ de la table, « table_organisation » si c'est un admin qui l'annule.
  PERFORM set_config('melusine.annulation_motif',
    CASE WHEN lower(trim(coalesce(v_table.email_mj, ''))) = v_email THEN 'table_mj' ELSE 'table_organisation' END, true);

  -- Liste d'attente d'abord, puis inscrits (voir l'en-tête : évite une promotion inutile juste avant l'annulation)
  UPDATE public.inscriptions SET statut = 'annulé'
    WHERE jeu = v_table.jeu AND creneau = v_table.creneau AND statut = 'attente';
  UPDATE public.inscriptions SET statut = 'annulé'
    WHERE jeu = v_table.jeu AND creneau = v_table.creneau AND statut = 'inscrit';

  DELETE FROM public.programme WHERE id::text = p_id;

  RETURN jsonb_build_object('ok', true, 'inscrits_annules', v_inscrits, 'attente_annules', v_attente);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_annuler_inscription(p_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lignes integer;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('error', 'Action réservée aux administrateurs');
  END IF;

  -- Motif lu par le déclencheur d'e-mails : la personne n'est pas à l'origine de l'annulation
  PERFORM set_config('melusine.annulation_motif', 'organisation', true);

  -- Passage au statut « annulé » : les déclencheurs envoient l'e-mail d'annulation et promeuvent la liste d'attente
  UPDATE public.inscriptions SET statut = 'annulé' WHERE id = p_id AND statut IN ('inscrit', 'attente');
  GET DIAGNOSTICS v_lignes = ROW_COUNT;
  IF v_lignes = 0 THEN
    RETURN jsonb_build_object('error', 'Inscription introuvable ou déjà annulée');
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;
