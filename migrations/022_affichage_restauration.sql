-- =============================================================================
-- MIGRATION 022 — Interrupteur d'affichage de la section Restauration (table config)
-- =============================================================================
-- OBJECTIF : un admin masque ou affiche la section « Restauration » de la page Infos (texte d'intro, menu et
-- prix, bloc « Repas du samedi soir ») depuis le panneau Admin (bloc « Affichage »), sans modifier le code ni
-- republier le site. Motif : les prix ne sont pas encore définitifs.
--
-- L'état est UNE ligne de la table config (lecture publique, écriture réservée aux admins par la règle
-- config_admin_all, comme les interrupteurs de la migration 008) :
--     affichage_restauration   oui = section visible ; tout le reste (« non », vide, ligne absente côté base) = masquée
--
-- VALEUR POSÉE PAR CETTE MIGRATION : « non » (section MASQUÉE). C'est voulu : les prix ne sont pas sûrs. Pour
-- afficher la section ensuite : panneau Admin → Affichage → « Afficher » (ou remplacer 'non' par 'oui' ci-dessous
-- avant de lancer le script). Sans ligne du tout, le site retombe sur edition.js (affichages.restauration = true,
-- donc VISIBLE, comme avant cette migration).
--
-- LIMITE CONNUE : c'est un masquage d'AFFICHAGE. La table restauration (menu et prix) reste lisible par toute
-- personne qui interroge directement l'API de la base. Si les prix ne doivent pas du tout être accessibles, il
-- faut en plus une règle d'accès sur cette table (migration à part, non écrite).
--
-- PRÉREQUIS : migration 008 (table config, lignes ouverture_*, règle d'écriture réservée aux admins).
-- ORDRE : sans importance avec la publication du site. Avant la publication, le site ignore cette ligne (la
-- section reste visible) ; avant la migration, le bloc Admin indique « Non configuré » et la section reste visible.
-- AVANT DE LANCER (lecture seule) : vérifier la forme de la table config (voir migrations/008_ouvertures.sql) :
--     SELECT column_name, is_nullable, column_default FROM information_schema.columns
--     WHERE table_schema = 'public' AND table_name = 'config' ORDER BY ordinal_position;
--   Toute colonne autre que cle et valeur doit être NULLABLE ou avoir une valeur par défaut, sinon l'INSERT échoue
--   (rien n'est alors modifié).
-- Rejouable : oui (ne remplace jamais une valeur déjà posée par l'admin).
-- Retour arrière : migrations/rollback/022_affichage_restauration_rollback.sql
-- Vérification : tests/022_affichage_restauration_test.sql (lecture seule)
-- =============================================================================

INSERT INTO public.config (cle, valeur)
SELECT 'affichage_restauration', 'non'
WHERE NOT EXISTS (SELECT 1 FROM public.config WHERE cle = 'affichage_restauration');
