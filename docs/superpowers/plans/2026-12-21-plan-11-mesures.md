# Plan 11 — Mesures de l'étape 2

Mesuré le 24 décembre 2026 sur « Premier contact », versions de production des deux applications, avec le moteur du commit `f06eaa3`. L'étape 1
a été remesurée sur la même machine, avec le module du commit `f25ff6d`, celui des [mesures de l'étape 1](2026-12-21-plan-10-mesures.md).

**Conclusion : continuer.** Aucun des deux points d'arrêt de la [conception](../specs/2026-12-21-refonte-rust-design.md) n'est atteint, mais la
marge du premier a beaucoup diminué.

| Point d'arrêt | Mesuré | Marge |
|---|---|---|
| Une commande simple prend plus de 50 ms | moteur : 1,3 à 33,9 ms en médiane selon la commande, 38,8 ms au pire des 120 essais | 1,3 fois au pire |
| Moteur entier prévu à plus de 3 Mo compressés | environ 1,15 Mo en gzip, entre 0,8 et 1,8 Mo | 1,7 fois dans le cas défavorable |

Comme à l'étape 1, le premier point d'arrêt est jugé sur le temps du moteur. Trois réserves :

- **La première commande coûte 33,9 ms au moteur, contre 9,7 ms à l'étape 1** sur la même machine. La même commande refaite prend 1,3 ms :
  presque tout ce temps est très probablement la compilation des fonctions du shell par le navigateur, à leur premier
  appel. Vérifié dans Node seulement.
- **Affichage compris, trois commandes simples dépassent 50 ms** : la première (88,6 ms), le premier `curl` (51,4 ms) et la commande 201 (99,8 ms).
  L'application actuelle met plus longtemps dans les trois cas (99,5, 56,1 et 133 ms).
- **Le module sera plus lourd que le moteur actuel** : environ 1,15 Mo prévu, contre 0,29 Mo pour tout le moteur TypeScript (gzip).

## Méthode

Celle de l'étape 1 : `npm run mesures` dans `frontend/`, 20 essais, chacun dans un navigateur neuf, les applications à tour de rôle.
`MODULE_ETAPE_1=dossier` ajoute le module de l'étape 1, construit à part. Les définitions de « moteur seul », « page à jour » et « sortie peinte »
n'ont pas changé, sauf un point : l'interface relit maintenant aussi l'historique et la saisie masquée après chaque commande, et c'est compté.

- **Machine** : PC, Intel Core i7-9700K, Ubuntu 24.04 dans WSL2 sous Windows 11. Chromium 159.0.8154.6 sans fenêtre.
- **Aucun téléphone** : tout vient de ce PC, fil principal de la page ralenti 6 fois. Rien d'autre ne tournait dans WSL ; les programmes ouverts
  côté Windows n'ont pas été contrôlés.
- **Ce n'est pas la machine de l'étape 1** (un Mac M1 Pro). Le même module de l'étape 1 est ici 1,2 à 1,8 fois plus lent pour toute mesure de
  plus de 2 ms. Ne pas comparer ces tableaux à ceux du plan 10 : la colonne « étape 1 » ci-dessous sert à cela.
- **Lignes ajoutées**, dans une partie où le script est déjà écrit et dans cet ordre :
  - tube : `cat /etc/passwd | cat -n | cat -A` ;
  - boucle : `for i in {1..100}; do echo "tour $i"; done` ;
  - script : `bash scripts/rapport.sh`, 50 lignes (`frontend/mesures/rapport.sh`) : boucles, tests, calculs, `$(…)`, tubes, `curl`.

**Chiffres que le script ne refait pas** : la répartition du module, la part portée et la projection.

## Moteur seul (ms, ralenti 6 fois)

| | Étape 2 : médiane | min – max | Étape 1 : médiane | min – max | TypeScript : médiane | min – max |
|---|---|---|---|---|---|---|
| Chargement (fichier local, compilation, démarrage) | 48,6 | 45,8 – 57,6 | 37,1 | 33,4 – 44,0 | 56,3 | 54,2 – 67,7 |
| Partie neuve | 34,6 | 32,6 – 36,6 | 19,0 | 16,9 – 20,1 | 32,6 | 29,8 – 48,7 |
| Commande 1 : `cat mission.txt` | 33,9 | 32,2 – 38,8 | 9,7 | 8,2 – 12,9 | 19,0 | 16,8 – 28,6 |
| Commande 2 : `nmap 10.10.0.10` | 6,8 | 5,6 – 7,8 | 10,5 | 9,5 – 11,8 | 6,8 | 5,9 – 14,2 |
| Commande 3 : `curl` de l'accueil | 10,2 | 9,3 – 12,8 | 6,1 | 5,6 – 8,1 | 8,3 | 6,5 – 12,5 |
| Commande 4 : `curl -d` de connexion | 3,7 | 2,4 – 5,8 | 2,9 | 1,7 – 5,2 | 3,8 | 3,1 – 8,6 |
| Commande 5 : `submit` | 2,8 | 1,3 – 4,1 | 1,2 | 0,1 – 1,8 | 4,3 | 2,8 – 8,5 |
| Commande 6 : la commande 1, refaite | 1,3 | 0,2 – 3,5 | 0,9 | 0,1 – 1,7 | 1,3 | 0,2 – 2,1 |
| Tube de 3 commandes | 33,1 | 31,4 – 39,4 | | | 22,8 | 20,4 – 26,9 |
| Boucle de 100 tours | 13,9 | 12,5 – 17,3 | | | 23,9 | 21,7 – 27,7 |
| Script de 50 lignes | 48,7 | 45,2 – 54,8 | | | 95,6 | 89,1 – 151 |
| Reprise de 200 actions (celles de l'étape 1) | 140 | 136 – 146 | 88,5 | 85,4 – 100 | 184 | 172 – 223 |
| Commande 201, juste après : `cat fichier-absent` | 15,1 | 13,4 – 18,6 | 7,7 | 6,1 – 9,1 | 9,6 | 8,2 – 12,0 |
| Reprise de 200 actions du shell | 849 | 831 – 1 093 | | | 1 153 | 1 130 – 1 237 |

La « reprise du shell » rejoue l'écriture du script, puis 199 lignes : le tube, la boucle et le script à tour de rôle. C'est un cas chargé, pas
une partie ordinaire.

- **Premiers appels.** Le tube est la première ligne de sa partie : il paie la même compilation que la commande 1. Dans Node, sans ralentissement,
  le premier `cat` passe de 4,9 à 0,3 ms si le module est compilé en entier d'avance (`--no-wasm-lazy-compilation`). Non essayé dans Chromium.
- **Si la marge devenait trop faible**, la première piste est donc de faire compiler ces fonctions pendant l'ouverture de la mission. Rien n'est
  fait en ce sens aujourd'hui.
- **Une fois lancé**, le moteur Rust est plus rapide que l'actuel sur la boucle, le script et les deux reprises. Il est plus lent sur les
  premières commandes, le tube et la commande 201.

## Applications entières (ms, ralenti 6 fois)

| | Nouvelle : médiane | min – max | Actuelle : médiane | min – max |
|---|---|---|---|---|
| Mission neuve jouable, depuis l'ouverture de l'adresse | 649 | 629 – 700 | 1 251 | 1 228 – 1 669 |
| Partie de 200 actions jouable | 1 002 | 977 – 1 156 | 1 646 | 1 615 – 1 895 |
| Commande 1, `cat mission.txt` : page à jour | 71,1 | 68,4 – 91,8 | 67,8 | 63,7 – 84,4 |
| Commande 1, `cat mission.txt` : sortie peinte | 88,6 | 82,7 – 110 | 99,5 | 95,8 – 145 |
| Commande 2, `nmap 10.10.0.10` : sortie peinte | 40,0 | 36,6 – 59,1 | 66,1 | 57,5 – 99,9 |
| Commande 3, `curl` de l'accueil : sortie peinte | 51,4 | 44,2 – 72,7 | 56,1 | 48,5 – 84,0 |
| Commande 4, `curl -d` de connexion : sortie peinte | 34,3 | 30,9 – 58,2 | 48,0 | 44,0 – 66,0 |
| Commande 5, `submit` : sortie peinte | 31,4 | 28,9 – 45,0 | 106 | 102 – 143 |
| Commande 201, `cat fichier-absent` après 200 actions : sortie peinte | 99,8 | 93,9 – 127 | 133 | 127 – 144 |
| Tube de 3 commandes : sortie peinte | 72,9 | 68,7 – 77,1 | 86,0 | 78,9 – 134 |
| Boucle de 100 tours : sortie peinte | 47,3 | 43,8 – 54,0 | 78,9 | 75,2 – 91,7 |
| Script de 50 lignes : sortie peinte | 78,7 | 71,9 – 87,2 | 155 | 149 – 205 |

- **Commande 201.** Le moteur en prend 15 ms ; le reste est l'interface et l'affichage, qui ralentissent avec la longueur de la partie, dans les
  deux applications. À reprendre quand l'interface sera portée.
- L'interface de l'étape 1 n'a pas été remesurée ici : seul son moteur l'a été.
- **Pas comparable terme à terme**, pour la même raison qu'à l'étape 1 : l'application actuelle affiche plus de choses.

## Poids

| Kio | brut | gzip | brotli |
|---|---|---|---|
| Module Rust de l'étape 2 | 818,5 | 356,3 | 291,9 |
| Module Rust de l'étape 1, reconstruit sur ce PC | 324,6 | 144,3 | 120,9 |
| Moteur TypeScript entier, minifié | 825,1 | 281,3 | 236,7 |
| Scripts et module reçus à l'ouverture de la mission, nouvelle application | 1 235 | | |
| Scripts reçus à l'ouverture de la mission, application actuelle | 1 670 | | |

Répartition relevée sur une compilation qui garde le nom des fonctions, par un petit programme qui additionne la taille de chaque fonction. Sur le
module de l'étape 1, il retrouve les chiffres de `twiggy` à 6 Kio près. Le code intégré dans une autre fonction est compté avec elle.

| Partie du module (Kio) | Étape 1 | Étape 2 |
|---|---|---|
| Code du moteur | 117 | 475 |
| dont shell, monde simulé, commandes | 3, 24, 36 | 140, 130, 127 |
| Bibliothèque standard et allocateur | 73 | 129 |
| Données (textes, manuels, tables) | 55 | 116 |
| JSON | 36 | 37 |
| Façade du navigateur | 32 | 44 |
| Code des missions | 4 | 5 |
| Non classé et reste du fichier | 8 | 13 |

## Projection au moteur entier

**Part portée : environ 197 Kio des 492 du moteur TypeScript, soit 40 %**, contre 58 à l'étape 1. Estimation à la main, au nombre de lignes quand
un fichier n'est porté qu'en partie, d'où la fourchette de 170 à 225 Kio. Le détail : commandes 73, shell 62, monde simulé 36, déroulé d'une
partie 12, HTTP 10, réseau et événements 4.

Ce que l'étape 2 apprend sur la projection de l'étape 1 :

- **Moteur : confirmé.** 583 Kio de code et de textes pour 197 portés, soit 3,0 Kio par Kio de TypeScript, contre 2,8 à l'étape 1.
- **Socle : sous-estimé.** Il était supposé presque fixe, à 148 Kio. Il en fait 223, surtout parce que les fonctions de la bibliothèque standard
  sont recopiées pour chaque type du moteur. Il est maintenant projeté avec la même pente : 75 Kio de plus pour 139 Kio portés.

| Part du module (Kio bruts) | Étape 2 | Moteur entier : bas | probable | haut | Raisonnement |
|---|---|---|---|---|---|
| Socle : bibliothèque standard, JSON, façade | 223 | 335 | 380 | 475 | grandit avec le moteur |
| Moteur : code et textes | 583 | 1 275 | 1 455 | 1 690 | proportionnel : 583 × 492 / (225, 197 ou 170) |
| Missions | 12 | 160 | 245 | 370 | repris de l'étape 1 : toujours une seule mission |
| Expressions régulières | 0 | 100 | 500 | 900 | repris de l'étape 1 : toujours rien de porté |
| **Total brut** | **818** | **1 870** | **2 580** | **3 435** | |
| **gzip** (43,5 % aujourd'hui, 50 % pour le cas haut) | **356** | **815** | **1 120** | **1 720** | |

Le cas probable passe de 1 035 à 1 120 Kio en gzip, le cas haut de 1 660 à 1 720. Pour dépasser 3 Mo, la part « moteur » devrait être 3 à
4 fois plus lourde que dans le cas probable.

Restent à porter : `awk`, `sed`, `grep`, `find`, les autres commandes de texte, de fichiers et du système, SSH et FTP, la correction, 8 missions.
Les expressions régulières restent la ligne la moins sûre ; leur poids sera connu à l'étape 3, où la conception demande de remesurer.

## Non mesuré

Vrai téléphone, Safari et Firefox, temps de téléchargement sur un réseau mobile, mémoire utilisée. L'essai sur le téléphone est prévu à la bascule.
