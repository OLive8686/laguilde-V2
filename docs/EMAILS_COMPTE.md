# E-mails de compte en français (Supabase Auth)

## À quoi ça sert

Quand quelqu'un crée un compte par e-mail et mot de passe, demande un nouveau mot de passe ou change d'adresse, **Supabase** envoie un e-mail. Il part de `noreply@sousloeildemelusine.fr` par le SMTP personnalisé configuré dans Supabase (serveur Proton Mail, vérifié le 28/11/2026), **sans passer par MailerSend**. Par défaut, ces e-mails sont en **anglais** (« Confirm your signup / Follow this link to confirm your user »).

Les modèles de ce dossier (`docs/emails-compte/`) sont leur version française. Ils ne sont **pas** les e-mails du Worker (confirmation d'inscription à une table, rappel, etc. : voir `worker-email.js`).

## Marche à suivre (dans le tableau de bord, à faire à la main)

Pour chaque modèle :
1. Supabase → **Authentication** → **Emails** → onglet **Templates**.
2. Choisir le modèle (colonne de gauche) selon le tableau ci-dessous.
3. Champ **Subject** : coller l'objet indiqué.
4. Champ **Message body** (code HTML) : remplacer tout le contenu par celui du fichier (Ctrl+A puis Ctrl+V). Les fragments `{{ .ConfirmationURL }}`, `{{ .Token }}`, `{{ .Email }}` et `{{ .NewEmail }}` sont remplis automatiquement par Supabase : **ne pas les modifier**.
5. **Save changes**.

| Libellé EXACT dans Supabase (Authentication → Emails → Templates) | Fichier à coller | Objet (Subject) |
|---|---|---|
| **Confirm sign up** (« Ask users to confirm their email address after signing up ») | `confirmation-inscription.html` | Confirmez votre inscription — Sous l'Œil de Mélusine |
| **Reset password** (« Send a password reset link or code ») | `mot-de-passe-oublie.html` | Réinitialisation de votre mot de passe — Sous l'Œil de Mélusine |
| **Magic link or OTP** (« Send a one-time sign-in link or one-time password ») | `lien-de-connexion.html` | Votre lien de connexion — Sous l'Œil de Mélusine |
| **Change email address** (« Ask users to verify their new email address after changing it ») | `changement-adresse.html` | Confirmez votre nouvelle adresse e-mail — Sous l'Œil de Mélusine |
| **Invite user** (« Invite someone to create an account ») | `invitation.html` | Vous êtes invité·e — Sous l'Œil de Mélusine |
| **Reauthentication** (« Ask users to verify their identity before a sensitive operation ») | `reauthentification.html` | Votre code de confirmation — Sous l'Œil de Mélusine |

**Priorité :** « Confirm signup » et « Reset password » (les deux seuls utilisés par le site aujourd'hui, à ma connaissance). Les autres peuvent suivre.

## Vérifier

1. Créer un compte de test (adresse jamais utilisée) : l'e-mail reçu est en français, le bouton mène bien au site.
2. « Mot de passe oublié ? » sur la fenêtre de connexion : l'e-mail est en français.
3. Regarder le message dans le mode clair **et** le mode sombre de la messagerie (le modèle a un fond clair volontaire pour rester lisible partout).

## Limites et maintenance

- Les noms de variables (`{{ .ConfirmationURL }}`…) sont ceux de Supabase Auth à ma connaissance ; je ne les ai pas vérifiés sur la version actuelle du tableau de bord. L'aperçu de Supabase ou un compte de test le confirme.
- Le nom d'expéditeur (« Sous l'oeil de Melusine », sans accents) se règle dans **SMTP Settings** → *Sender name*. Il peut être mis avec accents : « Sous l'Œil de Mélusine ».
- Si le SMTP change (autre fournisseur) ou si le projet Supabase est recréé, **refaire cette procédure** : les modèles sont stockés dans Supabase, pas dans le site.
- Le mot de passe du SMTP expire ou change selon le fournisseur : si les e-mails de compte cessent d'arriver, c'est le premier point à contrôler (Authentication → Emails → SMTP Settings).

## Charte et régénération (29/11/2026)

Les six modèles reprennent la charte des e-mails du site (bandeau clair avec le logo de La Guilde, carte crème, liseré orange ; mêmes couleurs que `worker-email.js`). Ils sont **fabriqués par `tools/faire-emails-compte.js`** : pour changer le visuel ou un texte, modifier ce script puis lancer `node tools/faire-emails-compte.js`, et recoller les fichiers obtenus dans Supabase. Le logo est servi par le site (`https://sousloeildemelusine.fr/img/logo-email.png`, déjà publié) : sans lui, les e-mails affichent une image cassée. Le rendu a été contrôlé dans Chrome ; **Gmail, Outlook et Apple Mail ne sont pas testés** : un envoi réel (compte de test, puis « Mot de passe oublié ») est nécessaire.
