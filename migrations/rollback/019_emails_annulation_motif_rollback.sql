-- Retour arrière de la migration 019 : remet le déclencheur d'e-mails d'origine (un seul gabarit « annulation »)
-- et les fonctions des migrations 017 et 018 sans motif. Les nouveaux types d'e-mails du Worker restent sans effet.

CREATE OR REPLACE FUNCTION trigger_email_inscription()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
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

    -- Cas 2 : annulation (statut → 'annulé')
    ELSIF NEW.statut = 'annulé' AND OLD.statut IN ('inscrit', 'attente') THEN
      PERFORM send_email_via_worker(
        'annulation',
        NEW.email,
        jsonb_build_object(
          'nom',     COALESCE(NEW.nom, NEW.email),
          'jeu',     COALESCE(NEW.jeu, 'Table inconnue'),
          'creneau', COALESCE(NEW.creneau, 'Créneau non précisé')
        )
      );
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

  -- Passage au statut « annulé » : les déclencheurs envoient l'e-mail d'annulation et promeuvent la liste d'attente
  UPDATE public.inscriptions SET statut = 'annulé' WHERE id = p_id AND statut IN ('inscrit', 'attente');
  GET DIAGNOSTICS v_lignes = ROW_COUNT;
  IF v_lignes = 0 THEN
    RETURN jsonb_build_object('error', 'Inscription introuvable ou déjà annulée');
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;
