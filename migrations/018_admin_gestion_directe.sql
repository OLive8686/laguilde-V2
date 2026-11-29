-- =============================================================================
-- MIGRATION 018 — Gestion en direct par les admins : inscrire, déplacer, annuler, modifier une table
-- =============================================================================
-- BESOIN (association, 29/11/2026) : pouvoir, le jour J, inscrire quelqu'un sur une table, le déplacer, annuler une
-- inscription, modifier une table, y compris pour des gens SANS compte. Décisions : (1) joueur sans compte = adresse
-- factice « invite-xxxxxxxx@sans-compte.invalid » (le domaine .invalid est réservé : rien ne peut en partir ni y
-- arriver) ; (2) table pleine : refus, avec la possibilité d'ajouter explicitement en LISTE D'ATTENTE ; (3) au
-- déplacement, l'e-mail « confirmation » de la nouvelle table est envoyé (adresses réelles seulement) ;
-- (4) le nombre de places fixé par le MJ reste souverain : aucune de ces fonctions ne le modifie ni ne le dépasse.
--
-- CONTENU (4 fonctions, toutes réservées aux admins, vérifiées DANS la fonction) :
--   admin_inscrire_joueur(p_nom, p_email, p_jeu, p_creneau, p_attente)
--   admin_deplacer_inscription(p_id, p_jeu, p_creneau)
--   admin_annuler_inscription(p_id)
--   admin_modifier_table(p_id, p_jeu, p_creneau, p_systeme, p_description, p_content_warning)
-- + une règle dans send_email_via_worker : les adresses « @sans-compte.invalid » sont ignorées (aucun envoi, aucune erreur).
-- L'annulation d'une table entière par un admin existe déjà : mj_annuler_ma_table (migration 017) accepte les admins.
--
-- SÉCURITÉ (même règle que 017) :
--   - SECURITY DEFINER (un admin écrit déjà dans ces tables, mais les contrôles et la trace sont ici) ;
--     la fonction vérifie ELLE-MÊME le rôle admin (public.is_admin(), lu dans profiles d'après le jeton), fige
--     search_path, EXECUTE retiré à PUBLIC et anon, aucun SQL dynamique, entrées validées (longueurs, nullité).
--   - Les modifications passent par les tables habituelles : le journal audit_log (déclencheur trg_audit) enregistre
--     qui a fait quoi ; les déclencheurs d'e-mails (annulation, promotion) et de présences s'appliquent comme d'habitude.
--   - Places : une table est « pleine » quand le nombre d'inscrits (statut 'inscrit') atteint « places » (le total fixé
--     par le MJ ; « places_web », qui réserve des places à l'inscription en ligne, ne limite pas l'admin).
--   - Interrupteurs d'ouverture (migration 008) : l'admin y échappe, comme pour les écritures directes.
--
-- ORDRE : cette migration d'abord, puis la publication du site. Sans elle, les nouveaux boutons du panneau Admin
-- répondent par une erreur, rien n'est modifié.
-- Rejouable : oui. Retour arrière : migrations/rollback/018_admin_gestion_directe_rollback.sql
-- Vérification : tests/018_admin_gestion_directe_test.sql (lecture seule)
-- =============================================================================

-- ── 1. send_email_via_worker : ignorer les adresses factices ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION send_email_via_worker(
  email_type TEXT,
  recipient  TEXT,
  payload    JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF recipient IS NULL OR recipient = '' OR position('@' IN recipient) = 0 THEN
    RAISE NOTICE 'Email invalide ignoré : %', COALESCE(recipient, 'NULL');
    RETURN;
  END IF;

  -- Joueur sans compte inscrit à la main par un admin : adresse factice, rien à envoyer
  IF lower(recipient) LIKE '%@sans-compte.invalid' THEN
    RETURN;
  END IF;

  PERFORM net.http_post(
    url     := get_email_worker_url(),
    headers := jsonb_build_object(
      'Content-Type',      'application/json',
      'X-Webhook-Secret',  get_webhook_secret()
    ),
    body    := jsonb_build_object(
      'type', email_type,
      'to',   recipient,
      'data', payload
    )
  );

EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Erreur envoi email (%) à % : %', email_type, recipient, SQLERRM;
END;
$$;

REVOKE ALL ON FUNCTION send_email_via_worker(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

-- ── 2. Inscrire un joueur à une table ──────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_inscrire_joueur(
  p_nom     text,
  p_email   text,
  p_jeu     text,
  p_creneau text,
  p_attente boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_nom       text := trim(coalesce(p_nom, ''));
  v_email     text := lower(trim(coalesce(p_email, '')));
  v_table     record;
  v_places    integer;
  v_inscrits  integer;
  v_statut    text;
  v_id        integer;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('error', 'Action réservée aux administrateurs');
  END IF;

  IF length(v_nom) < 1 OR length(v_nom) > 60 THEN
    RETURN jsonb_build_object('error', 'Le nom doit faire entre 1 et 60 caractères');
  END IF;

  -- Pas d'adresse : adresse factice unique (voir l'en-tête). Sinon, un format minimal.
  IF v_email = '' THEN
    v_email := 'invite-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8) || '@sans-compte.invalid';
  ELSIF length(v_email) > 120 OR position('@' IN v_email) < 2 THEN
    RETURN jsonb_build_object('error', 'Adresse e-mail invalide');
  END IF;

  -- La table doit exister et être validée (ou sans statut : anciennes lignes)
  SELECT * INTO v_table FROM public.programme
    WHERE jeu = p_jeu AND creneau = p_creneau AND (statut_table = 'validé' OR statut_table IS NULL OR statut_table = '')
    LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Table introuvable');
  END IF;

  v_places := coalesce(nullif(regexp_replace(v_table.places::text, '\D', '', 'g'), '')::integer, 0);
  SELECT count(*) INTO v_inscrits FROM public.inscriptions
    WHERE jeu = p_jeu AND creneau = p_creneau AND statut = 'inscrit';

  IF p_attente THEN
    v_statut := 'attente';
  ELSIF v_inscrits >= v_places THEN
    -- Table pleine : on ne dépasse jamais le nombre de places du MJ ; l'interface propose la liste d'attente
    RETURN jsonb_build_object('error', 'Table complète (' || v_inscrits || '/' || v_places || ')', 'complete', true);
  ELSE
    v_statut := 'inscrit';
  END IF;

  -- Les contrôles anti-doublon existants (un seul créneau par personne…) s'appliquent à cet INSERT
  INSERT INTO public.inscriptions (nom, email, creneau, jeu, statut, type_inscrit)
    VALUES (v_nom, v_email, p_creneau, p_jeu, v_statut, 'principal')
    RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'statut', v_statut, 'sans_compte', v_email LIKE '%@sans-compte.invalid');
END;
$$;

-- ── 3. Déplacer une inscription vers une autre table ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_deplacer_inscription(
  p_id      integer,
  p_jeu     text,
  p_creneau text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ins       record;
  v_cible     record;
  v_places    integer;
  v_inscrits  integer;
  v_suivant   integer;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('error', 'Action réservée aux administrateurs');
  END IF;

  SELECT * INTO v_ins FROM public.inscriptions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR v_ins.statut NOT IN ('inscrit', 'attente') THEN
    RETURN jsonb_build_object('error', 'Inscription introuvable ou déjà annulée');
  END IF;
  IF v_ins.jeu = p_jeu AND v_ins.creneau = p_creneau THEN
    RETURN jsonb_build_object('error', 'La personne est déjà sur cette table');
  END IF;

  SELECT * INTO v_cible FROM public.programme
    WHERE jeu = p_jeu AND creneau = p_creneau AND (statut_table = 'validé' OR statut_table IS NULL OR statut_table = '')
    LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Table cible introuvable');
  END IF;

  -- Un autre créneau : mêmes règles que les contrôles anti-doublon (aucune autre table, aucun bénévolat, pas MJ)
  IF v_ins.creneau <> p_creneau THEN
    IF EXISTS (SELECT 1 FROM public.inscriptions WHERE email = v_ins.email AND creneau = p_creneau AND statut IN ('inscrit', 'attente') AND id <> v_ins.id)
       OR EXISTS (SELECT 1 FROM public.benevoles WHERE email = v_ins.email AND creneau = p_creneau AND statut = 'inscrit')
       OR EXISTS (SELECT 1 FROM public.programme WHERE lower(trim(email_mj)) = lower(trim(v_ins.email)) AND creneau = p_creneau AND statut_table <> 'refusé') THEN
      RETURN jsonb_build_object('error', 'Cette personne est déjà prise sur ce créneau (autre table, bénévolat ou MJ)');
    END IF;
  END IF;

  -- Places de la table cible (le nombre du MJ n'est jamais dépassé) : seulement pour une inscription « inscrit »
  IF v_ins.statut = 'inscrit' THEN
    v_places := coalesce(nullif(regexp_replace(v_cible.places::text, '\D', '', 'g'), '')::integer, 0);
    SELECT count(*) INTO v_inscrits FROM public.inscriptions WHERE jeu = p_jeu AND creneau = p_creneau AND statut = 'inscrit';
    IF v_inscrits >= v_places THEN
      RETURN jsonb_build_object('error', 'Table cible complète (' || v_inscrits || '/' || v_places || ')', 'complete', true);
    END IF;
  END IF;

  -- Le nom du jeu ET le créneau changent en une seule mise à jour (la ligne garde son identité et son ordre)
  UPDATE public.inscriptions SET jeu = p_jeu, creneau = p_creneau WHERE id = p_id;

  -- Une place s'est libérée sur l'ancienne table : on promeut le premier de la liste d'attente
  -- (le déclencheur habituel ne se déclenche que sur un changement de statut, pas sur un déplacement)
  IF v_ins.statut = 'inscrit' THEN
    SELECT id INTO v_suivant FROM public.inscriptions
      WHERE jeu = v_ins.jeu AND creneau = v_ins.creneau AND statut = 'attente'
      ORDER BY id ASC LIMIT 1;
    IF v_suivant IS NOT NULL THEN
      UPDATE public.inscriptions SET statut = 'inscrit' WHERE id = v_suivant;   -- déclenche l'e-mail de promotion
    END IF;
  END IF;

  -- Le joueur apprend sa nouvelle table : e-mail « confirmation » (ignoré pour une adresse factice)
  PERFORM send_email_via_worker('confirmation', v_ins.email,
    jsonb_build_object('nom', coalesce(v_ins.nom, v_ins.email), 'jeu', p_jeu, 'creneau', p_creneau, 'statut', v_ins.statut));

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- ── 4. Annuler une inscription ──────────────────────────────────────────────────────────────────────────────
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

  -- Passage au statut « annulé » : les déclencheurs envoient l'e-mail d'annulation et promeuvent la liste d'attente
  UPDATE public.inscriptions SET statut = 'annulé' WHERE id = p_id AND statut IN ('inscrit', 'attente');
  GET DIAGNOSTICS v_lignes = ROW_COUNT;
  IF v_lignes = 0 THEN
    RETURN jsonb_build_object('error', 'Inscription introuvable ou déjà annulée');
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- ── 5. Modifier une table (jamais ses places) ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_modifier_table(
  p_id              text,
  p_jeu             text,
  p_creneau         text,
  p_systeme         text,
  p_description     text,
  p_content_warning text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_jeu      text := trim(coalesce(p_jeu, ''));
  v_creneau  text := trim(coalesce(p_creneau, ''));
  v_table    record;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('error', 'Action réservée aux administrateurs');
  END IF;
  IF length(v_jeu) < 1 OR length(v_jeu) > 120 OR length(v_creneau) < 1 OR length(v_creneau) > 80 THEN
    RETURN jsonb_build_object('error', 'Nom du jeu et créneau obligatoires (longueurs raisonnables)');
  END IF;
  IF length(coalesce(p_systeme, '')) > 120 OR length(coalesce(p_description, '')) > 2000 OR length(coalesce(p_content_warning, '')) > 500 THEN
    RETURN jsonb_build_object('error', 'Texte trop long');
  END IF;

  SELECT * INTO v_table FROM public.programme WHERE id::text = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Table introuvable');
  END IF;

  -- Pas deux tables identiques sur le même créneau
  IF EXISTS (SELECT 1 FROM public.programme WHERE jeu = v_jeu AND creneau = v_creneau AND id::text <> p_id) THEN
    RETURN jsonb_build_object('error', 'Une autre table porte déjà ce nom sur ce créneau');
  END IF;

  -- Les places ne sont PAS dans cette liste : le nombre fixé par le MJ reste souverain.
  -- Le déclencheur trg_sync_inscriptions_on_programme_rename propage le nouveau nom ou créneau aux inscriptions.
  UPDATE public.programme
    SET jeu = v_jeu, creneau = v_creneau, systeme = nullif(trim(coalesce(p_systeme, '')), ''),
        description = nullif(trim(coalesce(p_description, '')), ''), content_warning = nullif(trim(coalesce(p_content_warning, '')), '')
    WHERE id::text = p_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- ── Droits : comptes connectés seulement (les fonctions vérifient elles-mêmes le rôle admin) ─────────────────
REVOKE ALL ON FUNCTION public.admin_inscrire_joueur(text, text, text, text, boolean)  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_deplacer_inscription(integer, text, text)         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_annuler_inscription(integer)                      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_modifier_table(text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_inscrire_joueur(text, text, text, text, boolean)  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_deplacer_inscription(integer, text, text)         TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_annuler_inscription(integer)                      TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_modifier_table(text, text, text, text, text, text) TO authenticated;
