# Recette de l'ouverture « bénévoles » (site public, 28/11/2026)

À faire **une fois le site publié**, en une seule session. Il faut : votre compte habituel (admin, « compte A »), un second compte par e-mail et mot de passe avec une adresse jamais utilisée (« compte B »), et une fenêtre de **navigation privée** pour le visiteur et le compte B.

Cocher chaque ligne. En cas d'écart : noter la page, l'heure et la capture, sans corriger soi-même.

## 1. Visiteur (navigation privée, sans compte)

- [ ] **Accueil** : menu complet (Accueil, Programme, Infos, Bénévoles, Se connecter) ; titre du menu « SOUS L'ŒIL DE MÉLUSINE » avec « ŒIL » en clair ; trois cartes : Jouer = « Le programme sera annoncé prochainement. », Animer = « Les propositions de tables ouvriront bientôt. », Donner un coup de main = « Devenir bénévole ».
- [ ] **Programme** : « Le programme est en préparation », phrase « vous pouvez vous inscrire comme bénévole » **sans** « proposer une table » ; « Les propositions de tables ouvriront bientôt. ».
- [ ] **Infos** : bouton « Voir le programme » (sans « et s'inscrire ») ; repas : « Les inscriptions au repas ouvriront bientôt. ».
- [ ] **Espace MJ** (adresse `espace-mj.html`) : « Les propositions de tables ouvriront bientôt. », aucun formulaire.
- [ ] **Bénévoles** : 9 créneaux avec les places restantes ; **aucun pseudo d'inscrit** (ni d'e-mail) ; un message invite à se connecter pour voir les personnes inscrites.
- [ ] **Téléphone** (ou fenêtre étroite) : menu replié, titre sur deux lignes, aucun défilement horizontal.

## 2. Compte A (admin)

- [ ] Connexion ; le bouton **Admin** apparaît dans le menu.
- [ ] **Admin → Ouvertures** : Bénévoles = Ouvert ; Propositions, Inscriptions aux tables, Repas = Fermé.
- [ ] **Bénévoles** : s'inscrire à **un** créneau → message de confirmation avec « Les e-mails de confirmation ne sont pas encore activés. ».
- [ ] **Mes inscriptions** : l'inscription apparaît ; la mention « L'envoi des e-mails n'est pas encore activé » est visible ; le bouton « Recevoir par email » affiche « Les e-mails ne sont pas encore prêts à être envoyés ».

## 3. Compte B (autre adresse, navigation privée)

- [ ] **Créer un compte** (e-mail et mot de passe) : l'e-mail de confirmation arrive (indésirables ?) ; cliquer sur le lien puis se connecter.
- [ ] **Bénévoles** : B (connecté) voit le **pseudo de A** sur son créneau, **sans e-mail** ; en navigation privée, sans connexion, ce pseudo n'est plus visible.
- [ ] B s'inscrit à un **autre** créneau : confirmation affichée ; le même créneau que A est possible aussi (places permettant).
- [ ] **Programme, Infos** : aucun bouton d'inscription (tables, repas).
- [ ] **« Mot de passe oublié ? »** avec l'adresse de B : l'e-mail de réinitialisation arrive.

## 4. Interrupteurs (compte A dans **Admin → Ouvertures**, B dans une autre fenêtre)

- [ ] **Fermer « Inscriptions des bénévoles »** (confirmer) → message de réussite. B recharge **Bénévoles** : bandeau « momentanément fermées », plus aucun bouton d'inscription.
- [ ] **Rouvrir** « Inscriptions des bénévoles » → B recharge : les boutons reviennent.
- [ ] **Ouvrir « Inscription au repas »** → B recharge **Infos** : bouton « S'inscrire au repas » ; B s'inscrit ; **fermer** le repas ensuite et annuler l'inscription de test.
- [ ] Refermer tout ce qui doit l'être : seuls les **bénévoles** restent ouverts.

## 5. Nettoyage

- [ ] Annuler les inscriptions de test (A et B) dans **Mes inscriptions** et décocher les présences de test.
- [ ] Supprimer le compte B (Supabase → Authentication → Users) si ce n'est plus utile.

## Ce qui est vérifié séparément (appels sans compte, par l'assistant)

Lecture des tables sans compte = 0 ligne ; vues publiques sans e-mail ; écriture refusée sans compte ; interrupteurs lus par le public ; absence de coordonnées dans la vue du programme.
