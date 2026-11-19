# Chiffres de l'édition 2026 (non nominatifs)

Relevés dans la base de production le 19/11/2026, **avant** la purge des données nominatives (`docs/PURGE_2026.md`). Ils ne contiennent aucune donnée personnelle et servent de repère pour préparer 2027.

| Indicateur | Valeur |
|---|---|
| Inscriptions actives aux tables (inscrit ou en attente) | 68 |
| Personnes différentes inscrites à au moins une table | 31 |
| Tables de jeu validées | 29 |
| Bénévolats actifs | 21 |
| Repas du samedi soir actifs | 13 |
| Présences déclarées le samedi | 54 |
| Présences déclarées le dimanche | 18 |

Méthode : requêtes de comptage sur les tables `inscriptions`, `programme`, `benevoles`, `repas` et `presences` (statuts « inscrit » ou « attente », jour « samedi » ou « dimanche »). Une même personne peut compter dans plusieurs lignes ; les inscriptions annulées ne sont pas comptées.
