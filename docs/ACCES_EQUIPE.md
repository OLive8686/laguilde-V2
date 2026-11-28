# Rideau d'accès équipe : RETIRÉ le 28/11/2026

## Ce que c'était

Un « rideau » (`acces.js`) qui cachait les pages du site derrière un code saisi sur l'accueil, pendant la phase fermée. **Ce n'était pas une protection** : le fichier était lisible par tous et l'API de la base restait joignable sans passer par lui. Seules les règles de la base (RLS, voir `docs/RLS_AUDIT.md`) protègent les données.

## Pourquoi il est retiré

Le site est public. L'ouverture aux inscriptions se règle maintenant **bouton par bouton**, dans `edition.js` (objet `EDITION.ouvertures`) : un interrupteur à `false` remplace le bouton par un texte « bientôt ». État au 28/11/2026 :

| Interrupteur | Valeur | Effet |
|---|---|---|
| (bénévoles) | ouvert | Page Bénévoles et Mes inscriptions utilisables |
| `propositionsTables` | `false` | « La proposition de table viendra bientôt. » (Programme et Espace MJ) |
| `inscriptionsTables` | `false` | « Inscriptions bientôt » sur chaque table du Programme |
| `repas` | `false` | « L'inscription au repas viendra bientôt. » (Infos) |

**Avant de passer un interrupteur à `true` : la migration 007 doit être appliquée** (lecture publique des e-mails et insertions trop larges sur `inscriptions`, `repas` et `programme`), puis incrémenter `edition.js?v=N` dans les pages.

## Ce qui reste hors des moteurs de recherche

Les balises `noindex` sont conservées sur `admin.html`, `mes-inscriptions.html` (page personnelle) et `accueil-2027.html` (maquette). Les autres pages sont indexables.

## Retrouver l'ancien rideau

Le code est dans l'historique Git (`git log --all -- acces.js`). Le code d'accès n'a jamais été écrit dans le dépôt (seule son empreinte l'était).
