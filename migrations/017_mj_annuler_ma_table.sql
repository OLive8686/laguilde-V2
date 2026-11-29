-- =============================================================================
-- MIGRATION 017 — Un MJ peut annuler sa propre table (fonction mj_annuler_ma_table)
-- =============================================================================
-- BESOIN (association, 29/11/2026) : un MJ qui a proposé une table doit pouvoir l'annuler lui-même. Aujourd'hui seul
-- un admin peut modifier ou supprimer une ligne de « programme » : le MJ n'avait aucun moyen de se rétracter.
--
-- DÉCISIONS : (1) le MJ peut annuler seul une table même déjà validée et pleine de joueurs ; les joueurs sont prévenus
-- par e-mail. (2) Le nombre de places fixé par le MJ reste souverain (cette fonction n'y touche pas).
--
-- CE QUE FAIT LA FONCTION (une seule transaction : tout ou rien) :
--   1. vérifie que l'appelant est le MJ de la table (e-mail du jeton = email_mj) ou un admin ;
--   2. annule d'abord les inscriptions « attente » (sinon la promotion automatique de la liste d'attente ferait
--      passer quelqu'un en « inscrit » juste avant son annulation), puis les inscriptions « inscrit » : les
--      déclencheurs existants envoient alors l'e-mail d'annulation à chaque joueur et libèrent les présences
--      selon les règles habituelles ;
--   3. retire la ligne de « programme » (la table disparaît du programme ; l'historique reste dans audit_log,
--      qui enregistre l'appelant).
-- Elle renvoie { ok, inscrits_annules, attente_annules } ou { error }.
--
-- SÉCURITÉ :
--   - SECURITY DEFINER (nécessaire : le MJ n'a pas le droit de modifier « programme » ni les inscriptions des autres),
--     donc la fonction vérifie elle-même l'identité (jeton, jamais un paramètre d'e-mail), le droit sur CETTE table
--     (anti-IDOR) et fige search_path. Le message d'erreur est le même que la table n'existe pas ou ne soit pas à
--     l'appelant : on ne révèle rien sur les tables des autres.
--   - EXECUTE réservé aux comptes connectés (retiré à PUBLIC et anon).
--   - Pas de SQL dynamique, aucune valeur de l'utilisateur concaténée ; l'identifiant est comparé en texte, ce qui
--     marche que « programme.id » soit un entier ou un uuid.
--
-- NON VÉRIFIÉ (à contrôler par le test de la page Espace MJ) : les déclencheurs d'e-mails et de promotion lus dans le
-- dépôt (email-triggers.sql, inscription_promotion.sql) sont ceux que la base est censée avoir ; la base elle-même
-- n'a pas été relue.
--
-- Rejouable : oui. Retour arrière : migrations/rollback/017_mj_annuler_ma_table_rollback.sql
-- Vérification : tests/017_mj_annuler_ma_table_test.sql (lecture seule)
-- =============================================================================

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

COMMENT ON FUNCTION public.mj_annuler_ma_table(text) IS
  'Annule une table : seul son MJ (ou un admin) peut l''appeler. Annule les inscriptions (e-mails d''annulation via les déclencheurs) puis retire la table du programme.';

REVOKE ALL ON FUNCTION public.mj_annuler_ma_table(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mj_annuler_ma_table(text) TO authenticated;
