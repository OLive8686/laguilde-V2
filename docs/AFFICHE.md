# Affiche : comment la mettre à jour sur le site

L'accueil (`index.html`, zone « héros ») affiche l'**affiche finale** de la convention (illustration et lettrage), avec dessous un lien pour la **télécharger en haute qualité**. Deux fichiers sont fabriqués à partir de l'image d'origine :

- la **version web** `img/affiche-2027-finale.webp` (1200 × 1697 px, environ 106 Ko), affichée sur la page ;
- le **fichier à télécharger** `img/affiche-2027-haute-qualite.jpg` (4961 × 7016 px, soit un A4 à 600 dpi ; JPEG qualité 95, environ 3,8 Mo), que le lien propose. Comparé à l'original, l'écart mesuré est de 46 dB (PSNR) : au-delà de 40 dB, la différence n'est pas visible.

## Mettre à jour (à chaque édition)

1. Garder l'image d'origine de l'affiche (PNG ou JPEG, idéalement A4 à 600 dpi) **hors du dépôt** : elle pèse 18 Mo en PNG. Un PDF ou un fichier source du graphiste est préférable si on l'a.
2. Dans un terminal, depuis la racine du dépôt (remplacer `<image>` par le chemin de l'original) :

   ```
   node tools/optimiser-affiche.js <image> img/affiche-2027-finale.webp 1200 80
   node tools/optimiser-affiche.js <image> img/affiche-2027-haute-qualite.jpg 4961 95
   ```

   - Rien à installer : le script utilise Chrome (ou Edge), déjà présent, et Node 22 ou plus.
   - Le deuxième nombre est la largeur, le troisième la qualité. Pour le JPEG, prendre la **largeur de l'original** (ne jamais agrandir). Pour le WebP, le script prévient au-delà de 250 Ko.
3. Vérifier à l'œil : texte net (adresse, partenaires), pas de bandes de couleur dans les dégradés.
4. **Scanner le QR code de l'affiche avec un téléphone** : il doit ouvrir le site.
5. Dans `index.html` : si le nom des fichiers change (par exemple pour 2028), mettre à jour `src`, `href` et `download` ; si les proportions changent, mettre à jour `width` / `height` de l'image et `aspect-ratio` dans `v2.css` ; mettre à jour le format, les dimensions et le poids affichés dans le lien (« JPEG · 4961 × 7016 px · 3,8 Mo »).
6. Si un fichier garde le même nom, incrémenter `v2.css?v=N` n'y suffit pas : renommer le fichier (ajouter l'année) ou ajouter `?v=N` à son adresse, pour contourner le cache des navigateurs.

## L'affiche porte son propre lettrage

- Le titre, la date et le lieu restent **aussi écrits en texte** à côté de l'affiche : les lecteurs d'écran ne lisent pas le texte inclus dans une image, et ce texte vient de `edition.js`. Ne pas le supprimer.
- Le texte alternatif de l'image (`alt`) décrit l'affiche **sans recopier la date ni le lieu** : ce sont des valeurs annuelles qui ne doivent être écrites qu'à un seul endroit.
- **Les dates, horaires et la salle écrits dans l'image sont figés** : l'affiche est à refaire à chaque édition (voir `docs/EDITION_2027_A_FAIRE.md`).
- Sur mobile, l'affiche s'affiche entière, **en premier**, puis le texte. Elle ne sert plus de fond plein cadre : un panneau de texte opaque aurait caché son lettrage.

## Crédit et droits

- La signature de l'artiste est visible sur l'illustration (en bas à droite) : **ne pas recadrer l'image de façon à la couper**.
- Le crédit affiché est « **Illustration : Louis Hyerlé** » (`index.html`, élément `figcaption`). Y ajouter un lien vers son portfolio si l'artiste en est d'accord.
- Autorisation : l'illustration est validée et offerte gracieusement par l'auteur (confirmé par l'association le 28/11/2026). Pour d'autres supports que le site, en reparler avec lui. Le fichier téléchargeable diffuse aussi l'affiche complète, donc les logos des partenaires qui y figurent.

## Fichiers

| Fichier | Rôle |
|---|---|
| `img/affiche-2027-finale.webp` | Version web de l'affiche finale, utilisée par le site |
| `img/affiche-2027-haute-qualite.jpg` | Fichier à télécharger (lien sous l'affiche) |
| `img/affiche-2027.webp` | Ancienne version : illustration seule, sans lettrage. N'est plus utilisée par l'accueil ; conservée (par exemple pour un partage sur les réseaux) |
| `docs/AfficheSOM27_base.jpeg` | Illustration d'origine, sans lettrage (non versionnée dans Git) |
| `tools/optimiser-affiche.js` | Script qui fabrique la version web et le JPEG |
