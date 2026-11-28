-- =============================================================================
-- MIGRATION 009b — Les noms des inscrits ne sont lisibles que par les comptes connectés (partie 2 sur 2)
-- =============================================================================
-- À LANCER APRÈS la migration 009a ET après la publication du site qui lit les vues de comptage.
-- Sinon l'ancienne version du site, qui lit encore les vues de noms sans être connectée, afficherait une
-- erreur pendant quelques minutes.
--
-- EFFET : les vues qui contiennent des pseudos (benevoles_publics, inscriptions_publiques) ne sont plus
-- accessibles aux visiteurs (rôle anon). Les comptes connectés (authenticated) gardent la lecture : ils voient
-- qui est inscrit, ce qui permet de choisir un créneau selon ses affinités. Un visiteur n'a plus que :
-- les tables et leur MJ (programme_public), les places restantes (benevoles_comptes, inscriptions_comptes)
-- et le nombre de repas (repas_publics, sans nom).
--
-- Rejouable : oui. Retour arrière : migrations/rollback/009b_noms_reserves_aux_connectes_rollback.sql
-- Vérification : tests/009_noms_prives_test.sql (lecture seule)
-- =============================================================================

REVOKE ALL ON public.benevoles_publics    FROM anon;
REVOKE ALL ON public.inscriptions_publiques FROM anon;

-- Les comptes connectés conservent la lecture seule (déjà accordée par les migrations 006 et 007) ;
-- on la reconfirme pour que cette migration reste vraie même si elle est rejouée seule.
GRANT SELECT ON public.benevoles_publics    TO authenticated;
GRANT SELECT ON public.inscriptions_publiques TO authenticated;
