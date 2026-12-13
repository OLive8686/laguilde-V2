# Journal des migrations SQL

Toutes les migrations se lancent à la main dans **Supabase → SQL Editor** (une seule fois, dans l'ordre ci-dessous quand un ordre est indiqué). Chacune a un **retour arrière** dans `migrations/rollback/` et, quand c'est possible, un **test en lecture seule** dans `tests/`. Rien n'est jamais appliqué par le code du site.

État au 29/11/2026. « Appliquée » = lancée en production et vérifiée par le test indiqué ou par un contrôle sans compte.

| N° | Contenu | Appliquée | Test |
|---|---|---|---|
| 001 | Secret du webhook lu dans Supabase Vault | oui (19/11/2026) | `tests/001_*` |
| 002 | `annuler_presence` : identité vérifiée | oui (19/11/2026) | `tests/002_*` |
| 003 | `send_recap_email` : identité, limite d'envoi | oui (19/11/2026) | `tests/003_*` |
| 004 | `profiles` : le rôle n'est plus modifiable par l'utilisateur | oui | `tests/004_*` |
| 005 | `profiles` : lecture restreinte, `is_admin()` | oui | `tests/005_*` |
| 006 | `benevoles` : règles RLS, vue sans e-mail | oui | `tests/006_*` |
| 007 | `inscriptions`, `repas`, `programme` : RLS et vues publiques | oui | `tests/007_*` |
| 008 | Interrupteurs d'ouverture (table `config`) | oui | `tests/008_*` |
| 009a | Vues de comptage sans noms | oui | `tests/009_*` |
| 009b | Noms réservés aux comptes connectés (APRÈS publication du site) | oui | `tests/009_*` |
| 010 | **Modèle non exécutable** : valeurs 2027 de la table `config` | non (à adapter) | — |
| 011 | Purge des données nominatives 2026 (+ nettoyage de `purge_tmp` à faire plus tard) | oui (fin novembre 2026) | `tests/migration-purge.test.js` |
| 012 | Retrait du créneau bénévole « Dimanche 3h-10h » | oui | — |
| 013 | Créneau « Samedi 19h15-21h30 » : 6 places | oui | — |
| 014 | `send_email_via_worker` : corps `pg_net` en JSONB (**l'envoi d'e-mails échouait sans elle**) | oui | journal Postgres |
| 015 | `get_donnees_page()` : toutes les données d'une page en une requête | oui | `tests/015_*` (7/7) |
| 016 | `get_donnees_page()` renvoie aussi le rôle | oui (clé `role` vérifiée) | `tests/donnees-page-role.test.js` |
| 017 | `mj_annuler_ma_table` : un MJ annule sa table | oui | `tests/017_*` (6/6) |
| 018 | Gestion en direct par les admins (inscrire, déplacer, annuler, modifier une table) + adresses `@sans-compte.invalid` ignorées | oui | `tests/018_*` (8/8) |
| 019 | E-mails d'annulation explicites (table annulée / annulée par l'organisation) | oui — **Worker déployé avant** | `tests/019_*` |
| 020 | Durcissement : `search_path` figé sur 13 fonctions SECURITY DEFINER (dont le déclencheur d'e-mails redéfini par la 019) | **non** (préparée, optionnelle) | `tests/020_*` |
| 021 | Défense en profondeur : retire à `anon` (visiteur) INSERT/UPDATE/DELETE sur les 12 tables ; la RLS reste en place | **non** (préparée) | `tests/021_*` (aucune ligne attendue) |
| 022 | Interrupteur d'affichage de la section Restauration (ligne `affichage_restauration` de `config`, posée à « non » = masquée ; panneau Admin → Affichage) | **non** (préparée) | `tests/022_*` (2 lignes attendues) et `tests/migration-022.test.js` |

## Règles à retenir
- **Une migration par sujet, avec retour arrière**, jamais de SQL lancé « à l'arrière » sans fichier.
- **Ordre** : quand une migration et une publication du site dépendent l'une de l'autre, l'ordre est écrit en tête du fichier (009a → site → 009b ; Worker → 019 ; 015/016 avant le site grâce au repli automatique).
- **Fonctions `SECURITY DEFINER`** : elles contournent les règles d'accès ; chacune doit vérifier elle-même l'identité (jeton), figer `search_path` et réserver `EXECUTE` (voir `ROADMAP.md`, section 2.8).
- **Les fichiers à la racine** (`email-triggers.sql`, `presences.sql`, `anti_doublon.sql`…) sont des **copies de référence** de ce que contient la base : les comparer à la base avant de les exécuter.
