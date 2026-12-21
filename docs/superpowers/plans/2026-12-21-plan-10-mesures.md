# Plan 10 — Mesures de l'étape 1

Mesuré le 21 décembre 2026 sur « Premier contact », versions de production des deux applications, avec le moteur du commit `f25ff6d`. Après les
dernières corrections du moteur (`609f83c`), le module pèse 326,7 Kio brut et 144,5 Kio en gzip, soit 0,7 % de plus ; les durées n'ont pas été
remesurées.

**Conclusion : continuer.** Aucun des deux points d'arrêt de la [conception](../specs/2026-12-21-refonte-rust-design.md) n'est atteint.

| Point d'arrêt | Mesuré | Marge |
|---|---|---|
| Une commande simple prend plus de 50 ms | moteur : 0,3 à 7,3 ms selon la commande, 8,6 ms au pire des 100 essais | près de 6 fois |
| Moteur entier prévu à plus de 3 Mo compressés | environ 1,1 Mo en gzip, entre 0,7 et 1,7 Mo | 1,8 fois dans le cas défavorable |

Deux réserves, qui ne changent pas la conclusion :

- **La toute première commande d'une page met 82 ms à s'afficher**, donc plus de 50 ms si l'on compte l'affichage. Le moteur n'y prend
  que 7 ms, et l'application actuelle met 109 ms. Les suivantes s'affichent en 19 à 29 ms.
- **Le module sera plus lourd que le moteur actuel** : environ 1,1 Mo prévu, contre 0,29 Mo pour tout le moteur TypeScript (gzip).
  À surveiller aux étapes 2 et 3, où la conception demande déjà de remesurer.

## Méthode

`npm run mesures` dans `frontend/` compile les deux applications, les lance avec des bases d'essai neuves et affiche les tableaux de durées et de
poids. Le code est dans `frontend/mesures/`. L'application actuelle vient d'une copie temporaire de la dernière version commitée.

**Chiffres relevés à la main**, que le script ne refait pas : la répartition du module par `twiggy`, les 7,7 Kio de contenu de mission,
les 58 Kio de moteur déjà portés, toute la projection, et le relevé du profileur sur la commande 1.

- **Machine** : Apple M1 Pro, 16 Go, macOS 26.7.3. Chromium 159.0.8154.6 sans fenêtre, celui de Playwright 1.65.2.
- **Ralentissement** : 6 fois, par `Emulation.setCPUThrottlingRate`, comme « 6x slowdown » dans les outils de développement de Chrome.
  Il ne touche que le fil principal de la page. La compilation du module en arrière-plan et le dessin gardent leur vitesse normale.
- **20 essais**, chacun dans un navigateur neuf : ni cache, ni code déjà compilé. Les deux applications passent à tour de rôle.
- **Moteur seul** : dans une page vide. Une commande compte l'exécution de la ligne et la lecture du journal, de l'invite et de l'avancement,
  que l'interface redemande après chaque commande. Le premier passage dans une fonction comprend sa compilation.
- **Page à jour** : du moment où la page reçoit la touche Entrée au changement de la page (moteur, React, mise en page).
- **Sortie peinte** : du même moment à la fin de l'image suivante. Comprend jusqu'à 17 ms d'attente de l'écran.
- **Réseau** : tout est sur la même machine, sans délai. Le temps de téléchargement réel n'est donc pas mesuré.

## Moteur seul (ms, ralenti 6 fois)

| | Rust : médiane | min – max | TypeScript : médiane | min – max |
|---|---|---|---|---|
| Chargement (fichier local, compilation, démarrage) | 20,3 | 17,9 – 23,3 | 32,6 | 31,8 – 35,0 |
| dont compilation du module | 1,7 | 0,7 – 2,9 | | |
| Partie neuve | 14,8 | 14,3 – 15,7 | 17,6 | 16,1 – 18,9 |
| Commande 1 : `cat mission.txt` | 7,3 | 6,4 – 8,6 | 9,9 | 8,6 – 11,3 |
| Commande 2 : `nmap 10.10.0.10` | 6,9 | 6,0 – 7,8 | 4,5 | 3,5 – 5,6 |
| Commande 3 : `curl` de l'accueil | 4,9 | 4,1 – 5,7 | 5,3 | 4,3 – 6,6 |
| Commande 4 : `curl -d` de connexion | 2,1 | 1,1 – 3,0 | 2,2 | 1,4 – 3,1 |
| Commande 5 : `submit` | 0,3 | 0,1 – 1,2 | 2,5 | 1,3 – 3,0 |
| Reprise de 200 actions | 60,2 | 58,4 – 64,7 | 88,8 | 86,5 – 92,7 |
| Commande 201, juste après : `cat fichier-absent` | 5,4 | 4,4 – 6,6 | 6,0 | 5,3 – 8,3 |

La compilation est courte parce que Chromium ne compile chaque fonction qu'à son premier appel : le reste se retrouve dans « partie
neuve » et dans les premières commandes.

**Pas tout à fait comparable** : le moteur TypeScript est chargé en entier (toutes les commandes, 9 missions), comme dans l'application
actuelle ; le module Rust ne contient que l'étape 1. L'avantage au chargement va donc se réduire.

## Applications entières (ms, ralenti 6 fois)

| | Nouvelle : médiane | min – max | Actuelle : médiane | min – max |
|---|---|---|---|---|
| Mission neuve jouable, depuis l'ouverture de l'adresse | 419 | 400 – 605 | 682 | 657 – 897 |
| Partie de 200 actions jouable | 624 | 605 – 792 | 919 | 894 – 1 213 |
| Commande 1, `cat mission.txt` : page à jour | 69 | 64 – 88 | 89 | 85 – 115 |
| Commande 1, `cat mission.txt` : sortie peinte | 82 | 77 – 104 | 109 | 103 – 140 |
| Commande 2, `nmap 10.10.0.10` : sortie peinte | 29 | 26 – 61 | 39 | 34 – 73 |
| Commande 3, `curl` de l'accueil : sortie peinte | 27 | 25 – 46 | 36 | 30 – 50 |
| Commande 4, `curl -d` de connexion : sortie peinte | 24 | 21 – 37 | 28 | 25 – 36 |
| Commande 5, `submit` : sortie peinte | 19 | 17 – 24 | 70 | 66 – 104 |
| Commande 201, `cat fichier-absent` après 200 actions : sortie peinte | 49 | 46 – 59 | 77 | 73 – 95 |

- **Commande 1.** Un relevé du profileur sur la nouvelle application attribue 50 à 95 ms à une seule ligne de l'interface, le défilement
  du terminal vers le bas, qui oblige le navigateur à mettre en page le premier texte du terminal. Le moteur prend 7 ms.
  Le code de cette ligne est repris de l'application actuelle, qui n'a pas été profilée.
- **Commande 201.** L'affichage ralentit avec la longueur de la partie, dans les deux applications. À 200 actions, il est juste sous
  50 ms en médiane et les dépasse dans certains essais. Le moteur n'en prend que 5.

**Pas comparable terme à terme** : l'application actuelle affiche aussi la barre latérale, l'onglet Code, la correction et, après `submit`,
le débrief. Elle prépare ses pages sur le serveur. L'écart entre les deux ne mesure donc pas Rust contre TypeScript, et il se réduira à mesure
que l'interface sera portée.

## Poids

| Kio | brut | gzip | brotli |
|---|---|---|---|
| Module Rust de l'étape 1 | 324,5 | 143,4 | 120,9 |
| Moteur TypeScript entier, minifié | 825,1 | 280,3 | 236,8 |
| Scripts et module reçus à l'ouverture de la mission, nouvelle application | 739 | | |
| Scripts reçus à l'ouverture de la mission, application actuelle | 1 615 | | |

Dans le module Rust (le contenu est la somme des textes et fichiers de la mission retrouvés dans le module, comptés à la main) :

| Part | Kio | |
|---|---|---|
| Code | 266,2 | 82 % |
| Données (textes, manuels, tables) | 55,1 | 17 % |
| dont contenu de « Premier contact » | 7,7 | 2 % |
| Reste | 3,2 | 1 % |

## Projection au moteur entier

Le moteur actuel fait 825 Kio minifiés : 492 de moteur, 186 de missions et 147 pour la bibliothèque d'expressions régulières.
L'étape 1 reprend `cat`, `nmap`, `curl`, `submit`, le serveur HTTP simulé, une partie du système de fichiers, des comptes, du shell et du
déroulé d'une partie. En comptant fichier par fichier la part reprise, cela correspond à **environ 58 Kio des 492, soit 12 %**. Le détail :
commandes et leurs manuels 18, HTTP 10, shell 7, déroulé d'une partie 9, fichiers, comptes et réseau 14. Cette part est une estimation à la
main, d'où la fourchette de 45 à 75 Kio.

La répartition du module a été relevée avec `twiggy` pendant la tâche 4 de ce plan, sur une compilation qui garde le nom des fonctions. Elle est
approximative : le code intégré dans une autre fonction est compté avec elle.

| Partie du module | Kio |
|---|---|
| Moteur | 118 |
| Bibliothèque standard et allocateur | 68 |
| Données (textes, manuels, tables) | 55 |
| JSON | 42 |
| Façade du navigateur | 30 |
| Code des missions | 4 |
| Non classé | 8 |

D'où les trois premières lignes de la projection : socle 148 (68 + 42 + 30 + 8), missions 12 (4 de code, 7,7 de contenu),
moteur 165 (118 de code, et 47 de données une fois ce contenu retiré).

| Part du module (Kio bruts) | Étape 1 | Moteur entier : bas | probable | haut | Raisonnement |
|---|---|---|---|---|---|
| Socle : bibliothèque standard, JSON, façade | 148 | 148 | 200 | 250 | presque fixe |
| Moteur : code et textes | 165 | 1 080 | 1 400 | 1 800 | proportionnel : 165 × 492 / (75, 58 ou 45) |
| Missions | 12 | 160 | 245 | 370 | 9 missions, correction et débrief compris |
| Expressions régulières | 0 | 100 | 500 | 900 | rien aujourd'hui ; dépend de la bibliothèque et des tables Unicode |
| **Total brut** | **325** | **1 490** | **2 345** | **3 320** | |
| **gzip** (44 % aujourd'hui, 50 % pour le cas haut) | **143** | **655** | **1 035** | **1 660** | |

Restent à porter : les scripts bash et le langage du shell, `awk`, `sed`, `grep`, `find`, les commandes système et de fichiers, SSH et FTP,
la correction, 8 missions.

**Incertitude.** Le calcul part de 12 % du moteur seulement, et l'étape 1 n'est pas forcément représentative : le code du shell et d'`awk` peut
donner plus de code machine. Pour dépasser 3 Mo, il faudrait pourtant que la part « moteur » soit 3,5 à 4 fois plus lourde que dans le cas probable.
Le poids des expressions régulières est la ligne la moins sûre ; il sera connu à l'étape 3.

## Non mesuré

Vrai téléphone, Safari et Firefox, temps de téléchargement sur un réseau mobile, mémoire utilisée. L'essai sur le téléphone est prévu à la bascule.
