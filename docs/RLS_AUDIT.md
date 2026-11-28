# Règles d'accès (RLS) : état et marche à suivre

## À quoi ça sert

La base est interrogée **directement par le navigateur** avec une clé publique (visible dans le dépôt, c'est normal). Ce qui empêche un visiteur de lire ou de modifier ce qu'il ne doit pas, ce sont les **règles RLS** (« Row Level Security ») de chaque table. Fermer une page du site (rideau d'accès) ne protège rien : n'importe qui peut appeler la base sans passer par les pages.

## État au 28/11/2026 (lecture de `pg_policies`)

| Table | Lecture | Écriture | Verdict | Suite |
|---|---|---|---|---|
| `profiles` | soi-même + admin | `nom` seulement (colonne) | **Corrigé** (migrations 004, 005) | — |
| `presences` | soi-même | soi-même | Bon | — |
| `accompagnants` | parent + admin | parent | Bon | — |
| `creneaux_benevoles` | publique (sans donnée perso) | admin | Bon | — |
| `benevoles` | **publique, e-mails compris** | **tout connecté, n'importe quel e-mail** | **À corriger** : migration 006 (préparée) | Appliquer avant l'ouverture aux bénévoles |
| `inscriptions` | **publique, e-mails compris** | **tout connecté, n'importe quel e-mail** | **À corriger** : migration 007 (préparée, non appliquée) | Avant l'ouverture des inscriptions aux tables |
| `repas` | **publique, e-mails compris** | **tout connecté, n'importe quel e-mail** | **À corriger** : migration 007 (préparée) | Idem |
| `programme` | **publique : propositions en attente et e-mail des MJ lisibles** | **tout connecté, y compris `statut_table = 'validé'`** ; modification : admin | **À corriger** : migration 007 (préparée) | Avant l'ouverture aux MJ |
| `config`, `animations`, `restauration`, `audit_log`, `recap_email_log` | non relues dans cette lecture | — | À relire | `audit_log` : 1 règle ; `recap_email_log` : aucune règle (accès fermé, voulu) |

Les conditions ont été lues tronquées (160 caractères) : le texte complet des règles `*_update_own` et `*_select_own` n'a pas été relu.

## Principe des corrections

- Les lectures « publiques » nécessaires à l'affichage (places restantes, pseudos des inscrits) passent par une **vue** qui n'expose que les colonnes autorisées, **sans e-mail**. Exemple : `benevoles_publics` (migration 006).
- La table elle-même n'est lisible que par son propriétaire et par les admins.
- Les insertions exigent que l'**e-mail de la ligne soit celui du jeton** de session.
- Une vue simple est modifiable : on lui retire tous les droits puis on ne donne que `SELECT`.
- Les nouvelles règles sont créées avant la suppression des anciennes.

## Migration 008 : interrupteurs d'ouverture et fermeture réelle

Quatre lignes de la table `config` (`ouverture_benevoles`, `ouverture_propositions_tables`, `ouverture_inscriptions_tables`, `ouverture_repas`) décident de ce qui est ouvert. Les règles d'insertion de `benevoles`, `inscriptions`, `repas` et `programme` exigent « interrupteur à oui, ET e-mail du jeton » ou admin (l'exception admin permet d'ajouter des inscriptions pour d'autres personnes). L'écriture dans `config` reste réservée aux admins (règle `config_admin_all`, relevée le 28/11/2026). **À appliquer après la 007.** Limite connue : seules les insertions sont fermées ; une ligne déjà annulée pourrait être réactivée par son propriétaire (règles `*_update_own`).

Test d'ouverture/fermeture (deux comptes) : interrupteur fermé → un non-admin ne peut pas s'inscrire, l'admin le peut ; interrupteur ouvert → un non-admin peut s'inscrire pour lui seulement, pas pour un autre.

## Migrations 009a et 009b : les noms des inscrits réservés aux comptes connectés (décision du 28/11/2026)

Un visiteur non connecté ne voit **ni les joueurs, ni les bénévoles, ni aucun autre inscrit** : il voit les tables proposées, leur MJ et les places restantes. Il faut se connecter pour voir qui est inscrit.

- **009a** (sans risque, avant la publication du site) : crée `benevoles_comptes` et `inscriptions_comptes` (nombres par créneau / par table, aucun nom), lisibles par tous.
- **Publication du site** : il lit ces vues de comptage tant qu'on n'est pas connecté, et les vues avec pseudos une fois connecté.
- **009b** (après la publication) : retire à `anon` la lecture de `benevoles_publics` et `inscriptions_publiques` (les pseudos). Les comptes connectés gardent la lecture.

Ordre : **009a, publication, 009b.** Dans l'ordre inverse, l'ancienne version du site afficherait une erreur aux visiteurs pendant quelques minutes.

Contrôle sans compte après 009b : `benevoles_publics` et `inscriptions_publiques` doivent répondre « permission denied » ; `programme_public`, `benevoles_comptes`, `inscriptions_comptes` doivent répondre normalement.

## AVANT d'appliquer 006 ou 007 : les déclencheurs doivent être SECURITY DEFINER

Ces migrations réduisent ce qu'un utilisateur peut LIRE dans `benevoles`, `inscriptions`, `repas` et `programme`. Un déclencheur ou une fonction qui lit ces tables « avec les droits de l'appelant » (non SECURITY DEFINER) ne verrait plus que les lignes de l'utilisateur : promotion de la liste d'attente, contrôle de doublon ou de capacité, présences, e-mails pourraient alors échouer **sans message**. Les fichiers du dépôt déclarent ces fonctions SECURITY DEFINER, mais la base réelle n'a pas été relue. Lancer (lecture seule) :

```sql
SELECT c.relname AS table_name, t.tgname AS declencheur, p.proname AS fonction, p.prosecdef AS security_definer
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_proc p ON p.oid = t.tgfoid
WHERE c.relname IN ('benevoles', 'inscriptions', 'repas', 'programme') AND NOT t.tgisinternal
ORDER BY c.relname, t.tgname;
```

Toute ligne avec `security_definer = false` est à examiner (lit-elle d'autres lignes que celles de l'appelant ?) **avant** d'appliquer. Aucun déclencheur n'est modifié par ces migrations.

**Résultat du 28/11/2026 :** 14 déclencheurs sur 17 sont SECURITY DEFINER. Les 3 autres sont les contrôles anti-doublon `check_benevole_doublon`, `check_inscription_doublon` et `check_mj_doublon` : leur code a été lu (copie dans `anti_doublon.sql`), ils ne comparent que les lignes de la **même adresse e-mail**, qui restent lisibles pour leur propriétaire après 006 et 007. **Compatibles, rien à changer.**

## Contrôles après chaque migration

1. Test SQL en lecture seule `tests/00N_*_test.sql` : toutes les lignes ✅.
2. **Appel anonyme** (sans compte), qui doit renvoyer 0 ligne sur la table et seulement les colonnes publiques sur la vue.
3. **Test à deux comptes** : le compte A s'inscrit ; le compte B ne voit ni l'e-mail ni les lignes privées de A, et ne peut pas inscrire A.

## Maintenance

Après toute création de table ou modification de règle : relire `pg_policies` (requête dans l'historique du projet : `SELECT tablename, policyname, cmd, roles, qual, with_check FROM pg_policies WHERE schemaname = 'public'`) et mettre ce tableau à jour.
