# Purge des données nominatives de l'édition 2026

## Décision de l'association

On purge **tout le nominatif** de 2026 ; on garde **tous les créneaux**.

| Table | Sort | Pourquoi |
|---|---|---|
| `inscriptions`, `accompagnants`, `benevoles` | **Purgées** | Nom et e-mail des participants, accompagnants (tiers, parfois mineurs) |
| `programme` | **Purgée** | Tables proposées : noms et e-mails des MJ |
| `presences`, `repas` | **Purgées** | Copies nominatives des mêmes personnes (ajoutées : sinon la purge serait incomplète) |
| `audit_log`, `recap_email_log` | **Purgées** | Copies des lignes modifiées, et des e-mails ayant demandé un récapitulatif |
| `creneaux_benevoles`, `restauration`, `animations`, `config` | **Gardées** | Aucune donnée de participant |
| Créneaux de jeu | **Gardés** | Ils sont dans la liste de `espace-mj.html`, pas dans la base |
| `profiles`, `auth.users` | **Non touchés** | Comptes et rôles : décision à part (voir plus bas) |

## Ce que fait la migration

`migrations/011_purge_nominatif_2026.sql` :
1. copie les tables à purger dans un schéma temporaire `purge_tmp` (invisible de l'API) pour permettre un retour arrière ;
2. vide les tables avec une seule instruction `TRUNCATE` ;
3. contrôle que les tables purgées sont vides et que les tables gardées n'ont pas bougé, sinon **annule tout** ;
4. affiche un bilan avant/après.

**Pourquoi `TRUNCATE` et pas `DELETE` :** `TRUNCATE` ne déclenche aucun trigger de ligne. Pas d'e-mail d'annulation (que MailerSend soit actif ou non : il est désactivé d'après l'association, je ne l'ai pas vérifié), pas de promotion de liste d'attente, et surtout pas de recopie des lignes supprimées dans `audit_log`, qui recréerait les données qu'on veut effacer.

**Limites connues :**
- Le script n'a **jamais été exécuté** et sa syntaxe n'a pas été validée par un moteur PostgreSQL : je l'ai relue à la main. À essayer d'abord sur une copie de la base si possible.
- S'il existe une clé étrangère entre une table purgée et une table gardée, `TRUNCATE` refuse (erreur, rien n'est modifié). Le dépôt n'en définit aucune ; la base réelle n'a pas été consultée.
- Pendant que `purge_tmp` existe, les données sont **encore dans la base**. La purge n'est effective qu'au nettoyage.

## Procédure

### Avant

1. Faire la sauvegarde : `docs/SAUVEGARDE_AVANT_CORRECTIFS.md` (exports CSV et comparaison avec les compteurs). Garder ces fichiers **hors du dépôt Git**.
2. Dans le SQL Editor de Supabase, lancer **seul** (le résultat s'affiche, il n'est pas conservé) :

   ```sql
   SELECT DISTINCT creneau FROM programme ORDER BY creneau;
   ```

   Copier le résultat dans un fichier. Si un créneau de jeu n'est pas dans la liste de `espace-mj.html`, l'y ajouter pour ne pas le perdre.
3. Relire `migrations/011_purge_nominatif_2026.sql` en entier.

### Purger

1. Retirer le bloc « GARDE-FOU » du fichier.
2. Coller **tout** le fichier dans le SQL Editor, puis **Run**.
3. Lire le bilan : « apres » doit être **0** pour toutes les lignes « purgée », et égal à « avant » pour les lignes « gardée ».
4. Si une erreur s'affiche, rien n'a été modifié (tout est dans une transaction). Noter le message et ne pas relancer sans comprendre.

### Vérifier (le jour même)

1. Site : la page **Programme** affiche « Le programme est en préparation ».
2. Site : la page **Bénévoles** affiche tous les créneaux, sans inscrit.
3. Panneau **admin** : les statistiques sont à zéro, votre connexion et votre rôle admin fonctionnent.
4. Dans le SQL Editor : `SELECT count(*) FROM purge_tmp.inscriptions;` doit renvoyer le nombre d'inscrits d'avant (la sauvegarde existe encore).

### Finaliser (après quelques jours de surveillance)

1. Retirer le garde-fou de `migrations/011_purge_nominatif_2026_nettoyage.sql`, puis le lancer.
2. Contrôle : la requête de fin renvoie **0 ligne**. **C'est à ce moment que les données sont réellement effacées de la base.**

### En cas de problème avant la finalisation

Lancer `migrations/rollback/011_purge_nominatif_2026_rollback.sql` : il restaure les tables depuis `purge_tmp` (sans envoyer d'e-mail, sans toucher à `audit_log`). Il refuse de restaurer dans une table qui contient déjà des données.

## Ce que la migration ne couvre pas

| Reste à faire | Détail |
|---|---|
| **Comptes** (`profiles` et **Authentication → Users**) | Non touchés : les supprimer retirerait votre rôle admin. Si l'association veut aussi supprimer les comptes des joueurs : option commentée en fin de `011` (garde `admin` et `mj`, **désactiver le trigger d'audit avant**), puis supprimer les mêmes comptes dans Authentication → Users. À décider |
| **Sauvegardes Supabase** | Elles gardent les anciennes données pendant leur durée de conservation. Voir Database → Backups : la durée dépend de l'offre (non vérifiée) |
| **MailerSend** | L'historique (Activity) conserve des adresses de destinataires pendant sa durée de conservation propre |
| **Ancien classeur Google Sheets** | Il contient des données de 2026 et il est lisible par lien : à fermer puis supprimer (voir l'analyse précédente) |
| **Export CSV de sauvegarde** | À détruire quand l'association a fixé sa durée de conservation |

Je ne suis pas juriste : la durée de conservation et les obligations d'information des personnes sont à fixer par l'association.

## Après la purge

- Le bouton « Envoyer les rappels J-3 » peut être réactivé **plus tard** sans risque d'envoi aux participants de 2026 (la table `presences` est vide). Cocher l'item correspondant de la checklist de `ROADMAP.md`.
- Appliquer `migrations/010_edition_2027_config.sql` (valeurs 2027 de la table `config`) et ajouter les créneaux de l'édition si besoin.
