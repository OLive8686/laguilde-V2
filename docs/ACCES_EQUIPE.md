# Rideau d'accès équipe : RETIRÉ le 28/11/2026

## Ce que c'était

Un « rideau » (`acces.js`) qui cachait les pages du site derrière un code saisi sur l'accueil, pendant la phase fermée. **Ce n'était pas une protection** : le fichier était lisible par tous et l'API de la base restait joignable sans passer par lui. Seules les règles de la base (RLS, voir `docs/RLS_AUDIT.md`) protègent les données.

## Pourquoi il est retiré

Le site est public. L'ouverture aux inscriptions se règle **bouton par bouton, depuis le panneau Admin** (bloc « Ouvertures », migration 008) : un interrupteur fermé remplace le bouton par un texte « bientôt » et la base refuse l'insertion (sauf pour un admin). État au 28/11/2026 (valeurs par défaut de la migration) :

| Interrupteur | Valeur | Effet |
|---|---|---|
| `ouverture_benevoles` | `oui` | Page Bénévoles et Mes inscriptions utilisables |
| `ouverture_propositions_tables` | `non` | « Les propositions de tables ouvriront bientôt. » (Programme et Espace MJ) |
| `ouverture_inscriptions_tables` | `non` | « Inscriptions bientôt ouvertes » sur chaque table du Programme |
| `ouverture_repas` | `non` | « Les inscriptions au repas ouvriront bientôt. » (Infos) |

**Ordre d'application : migration 007, puis 008, puis publication du site.** La 007 doit être appliquée avant d'ouvrir inscriptions, repas ou propositions. Les valeurs de `edition.js` (`EDITION.ouvertures`) ne servent que de repli tant que la table `config` n'a pas les lignes `ouverture_*`.

## Ce qui reste hors des moteurs de recherche

Les balises `noindex` sont conservées sur `admin.html` et `mes-inscriptions.html` (pages d'administration et personnelle). Les autres pages, accueil compris, sont indexables.

## Retrouver l'ancien rideau

Le code est dans l'historique Git (`git log --all -- acces.js`). Le code d'accès n'a jamais été écrit dans le dépôt (seule son empreinte l'était).
