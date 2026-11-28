-- =============================================================================
-- anti_doublon.sql — COPIE DE RÉFÉRENCE des 3 contrôles anti-doublon de la base de production
-- =============================================================================
-- Origine : relevé par pg_get_functiondef() dans Supabase le 28/11/2026. Ces fonctions existaient dans
-- la base mais PAS dans le dépôt ; ce fichier les y met pour que le comportement soit relisible sans accès
-- au tableau de bord. Le texte est celui de la base (seuls les retours à la ligne Windows ont été
-- normalisés). Si la base change, remettre ce fichier à jour (et inversement).
--
-- Déclencheurs qui les appellent (noms relevés ; événements et moments « BEFORE/AFTER INSERT/UPDATE »
-- NON relevés, à compléter avec pg_get_triggerdef) :
--   benevoles    : trg_check_benevole_doublon    → check_benevole_doublon()
--   inscriptions : trg_check_inscription_doublon → check_inscription_doublon()
--   programme    : trg_check_mj_doublon          → check_mj_doublon()
--
-- Ce qu'elles font : refuser qu'une même personne (même e-mail, accompagnants distingués par leur nom)
-- soit à deux endroits sur un même créneau : deux tables, une table et un bénévolat, une table et une
-- table proposée comme MJ, etc. Un MJ peut proposer plusieurs tables en attente sur un créneau, mais une
-- seule VALIDÉE.
--
-- Fonctionnement vis-à-vis de la RLS (vérifié le 28/11/2026 pour les migrations 006 et 007) : ces
-- fonctions ne sont PAS SECURITY DEFINER (elles lisent avec les droits de l'appelant) mais ne comparent
-- que des lignes de la MÊME adresse e-mail que la ligne écrite. Ces lignes restent lisibles pour leur
-- propriétaire après 006 et 007 : les contrôles continuent donc de fonctionner. Si une de ces fonctions
-- devait un jour comparer des lignes d'AUTRES personnes (capacité d'une table, par exemple), il faudrait
-- la passer en SECURITY DEFINER avec « SET search_path = public, pg_temp ».
--
-- ⚠ NE PAS EXÉCUTER tel quel en production sans l'avoir comparé à la base (CREATE OR REPLACE remplace).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.check_benevole_doublon()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  -- Déjà bénévole sur ce créneau ?
  IF EXISTS (
    SELECT 1 FROM benevoles
    WHERE email = NEW.email
      AND creneau = NEW.creneau
      AND statut = 'inscrit'
      AND COALESCE(nom_accompagnant, '') = COALESCE(NEW.nom_accompagnant, '')
      AND id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'Déjà bénévole sur ce créneau (%).', NEW.creneau;
  END IF;

  -- Pour le principal uniquement :
  IF COALESCE(NEW.nom_accompagnant, '') = '' THEN
    -- Déjà inscrit à une table JDR sur ce créneau ?
    IF EXISTS (
      SELECT 1 FROM inscriptions
      WHERE email = NEW.email
        AND creneau = NEW.creneau
        AND statut IN ('inscrit', 'attente')
        AND COALESCE(nom_accompagnant, '') = ''
    ) THEN
      RAISE EXCEPTION 'Vous êtes déjà inscrit·e à une table JDR sur ce créneau (%). Annulez d''abord.', NEW.creneau;
    END IF;

    -- Déjà MJ sur ce créneau ?
    IF EXISTS (
      SELECT 1 FROM programme
      WHERE email_mj = NEW.email
        AND creneau = NEW.creneau
        AND statut_table != 'refusé'
    ) THEN
      RAISE EXCEPTION 'Vous êtes MJ sur ce créneau (%). Vous ne pouvez pas être bénévole.', NEW.creneau;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_inscription_doublon()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  -- Déjà inscrit à une autre table sur ce créneau ?
  IF EXISTS (
    SELECT 1 FROM inscriptions
    WHERE email = NEW.email
      AND creneau = NEW.creneau
      AND statut IN ('inscrit', 'attente')
      AND COALESCE(nom_accompagnant, '') = COALESCE(NEW.nom_accompagnant, '')
      AND id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'Déjà inscrit·e sur ce créneau (%). Annulez d''abord votre autre inscription.', NEW.creneau;
  END IF;

  -- Pour le joueur principal uniquement (pas les accompagnants) :
  IF COALESCE(NEW.nom_accompagnant, '') = '' THEN
    -- Déjà bénévole sur ce créneau ?
    IF EXISTS (
      SELECT 1 FROM benevoles
      WHERE email = NEW.email
        AND creneau = NEW.creneau
        AND statut = 'inscrit'
        AND COALESCE(nom_accompagnant, '') = ''
    ) THEN
      RAISE EXCEPTION 'Vous êtes déjà bénévole sur ce créneau (%). Annulez votre bénévolat d''abord.', NEW.creneau;
    END IF;

    -- Déjà MJ sur ce créneau ?
    IF EXISTS (
      SELECT 1 FROM programme
      WHERE email_mj = NEW.email
        AND creneau = NEW.creneau
        AND statut_table != 'refusé'
    ) THEN
      RAISE EXCEPTION 'Vous êtes MJ sur ce créneau (%). Vous ne pouvez pas vous inscrire comme joueur.', NEW.creneau;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_mj_doublon()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  -- Un MJ ne peut avoir qu'une seule table VALIDÉE par créneau
  -- Mais il peut proposer plusieurs tables en_attente sur le même créneau
  IF EXISTS (
    SELECT 1 FROM programme
    WHERE email_mj = NEW.email_mj
      AND creneau = NEW.creneau
      AND statut_table = 'validé'
      AND id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'Vous avez déjà une table validée sur ce créneau (%).', NEW.creneau;
  END IF;

  -- Anti-chevauchement joueur
  IF EXISTS (
    SELECT 1 FROM inscriptions
    WHERE email = NEW.email_mj
      AND creneau = NEW.creneau
      AND statut IN ('inscrit', 'attente')
      AND COALESCE(nom_accompagnant, '') = ''
  ) THEN
    RAISE EXCEPTION 'Vous êtes inscrit·e comme joueur sur ce créneau (%). Annulez d''abord.', NEW.creneau;
  END IF;

  -- Anti-chevauchement bénévole
  IF EXISTS (
    SELECT 1 FROM benevoles
    WHERE email = NEW.email_mj
      AND creneau = NEW.creneau
      AND statut = 'inscrit'
      AND COALESCE(nom_accompagnant, '') = ''
  ) THEN
    RAISE EXCEPTION 'Vous êtes bénévole sur ce créneau (%). Annulez votre bénévolat d''abord.', NEW.creneau;
  END IF;

  RETURN NEW;
END;
$function$;
