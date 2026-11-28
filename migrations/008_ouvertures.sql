-- =============================================================================
-- MIGRATION 008 — Interrupteurs d'ouverture dans la base (table config) + fermeture RÉELLE des insertions
-- =============================================================================
-- OBJECTIF : un admin ouvre ou ferme les inscriptions depuis le panneau Admin (bloc « Ouvertures »), sans
-- modifier le code ni republier le site. L'état est dans 4 lignes de la table config (lecture publique,
-- écriture réservée aux admins par la règle config_admin_all) :
--     ouverture_benevoles            inscriptions des bénévoles                  (défaut : oui)
--     ouverture_propositions_tables  propositions de tables par les MJ           (défaut : non)
--     ouverture_inscriptions_tables  inscriptions des joueurs aux tables         (défaut : non)
--     ouverture_repas                inscription au repas du samedi soir         (défaut : non)
--   valeur « oui » = ouvert ; tout le reste (« non », vide, ligne absente) = fermé.
--
-- FERMETURE RÉELLE : sans cette migration, un interrupteur fermé ne cacherait que le bouton (la base,
-- joignable directement, accepterait quand même l'écriture). Les règles d'INSERTION de benevoles,
-- inscriptions, repas et programme exigent désormais « interrupteur ouvert OU admin » en plus de
-- l'e-mail du jeton. L'exception admin est volontaire : elle permet d'ajouter des inscriptions « à la
-- volée » pour d'autres personnes, même quand c'est fermé au public.
--
-- LIMITE CONNUE : seule l'INSERTION est fermée. Une personne qui a déjà une ligne annulée pourrait la
-- réactiver par UPDATE de son propre statut (règles *_update_own, non modifiées ici).
--
-- PRÉREQUIS : migrations 005 (is_admin), 006 (benevoles) et 007 (inscriptions, repas, programme) APPLIQUÉES :
-- cette migration remplace leurs règles « *_insert_own ».
-- ORDRE : 007, puis 008, puis publication du site (le site lit ces lignes de config).
-- AVANT DE LANCER (lecture seule) : vérifier la forme de la table config, que cette migration n'a jamais vue :
--     SELECT column_name, is_nullable, column_default FROM information_schema.columns
--     WHERE table_schema = 'public' AND table_name = 'config' ORDER BY ordinal_position;
--   Toute colonne autre que cle et valeur doit être NULLABLE ou avoir une valeur par défaut, sinon le premier
--   INSERT échoue. Le script est une seule transaction implicite : en cas d'erreur rien n'est modifié.
-- Rejouable : oui. Retour arrière : migrations/rollback/008_ouvertures_rollback.sql
-- Vérification : tests/008_ouvertures_test.sql (lecture seule)
-- =============================================================================

-- 1. Les 4 lignes de configuration (sans écraser une valeur déjà posée)
INSERT INTO public.config (cle, valeur)
SELECT v.cle, v.valeur
FROM (VALUES
  ('ouverture_benevoles',           'oui'),
  ('ouverture_propositions_tables', 'non'),
  ('ouverture_inscriptions_tables', 'non'),
  ('ouverture_repas',               'non')
) AS v(cle, valeur)
WHERE NOT EXISTS (SELECT 1 FROM public.config c WHERE c.cle = v.cle);

-- 2. Fonction de lecture d'un interrupteur (SECURITY DEFINER : ne dépend pas des règles de lecture de config)
CREATE OR REPLACE FUNCTION public.ouverture_active(p_cle TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.config
    WHERE cle = p_cle AND lower(trim(valeur)) = 'oui'
  );
$$;

-- Les règles s'évaluent avec les droits de l'appelant : anon et authenticated doivent pouvoir l'exécuter
REVOKE ALL ON FUNCTION public.ouverture_active(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ouverture_active(TEXT) TO anon, authenticated;

-- 3. Règles d'insertion : interrupteur ouvert ET e-mail du jeton, ou admin
DROP POLICY IF EXISTS benevoles_insert_own ON public.benevoles;
CREATE POLICY benevoles_insert_own ON public.benevoles
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (
      public.ouverture_active('ouverture_benevoles')
      AND lower(trim(email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
    )
  );

DROP POLICY IF EXISTS inscriptions_insert_own ON public.inscriptions;
CREATE POLICY inscriptions_insert_own ON public.inscriptions
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (
      public.ouverture_active('ouverture_inscriptions_tables')
      AND lower(trim(email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
    )
  );

DROP POLICY IF EXISTS repas_insert_own ON public.repas;
CREATE POLICY repas_insert_own ON public.repas
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (
      public.ouverture_active('ouverture_repas')
      AND lower(trim(email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
    )
  );

DROP POLICY IF EXISTS programme_insert_own ON public.programme;
CREATE POLICY programme_insert_own ON public.programme
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (
      public.ouverture_active('ouverture_propositions_tables')
      AND lower(trim(email_mj)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
      AND statut_table = 'en_attente'
    )
  );

-- 4. À RELIRE : état des interrupteurs après la migration
SELECT cle, valeur FROM public.config WHERE cle LIKE 'ouverture\_%' ORDER BY cle;
