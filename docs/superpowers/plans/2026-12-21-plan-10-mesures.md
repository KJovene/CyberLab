# Plan 10 — Mesures de l'étape 1

Mesuré le 21 décembre 2026 sur « Premier contact », versions de production des deux applications.

**Conclusion : continuer.** Aucun des deux points d'arrêt de la [conception](../specs/2026-12-21-refonte-rust-design.md) n'est atteint.

| Point d'arrêt | Mesuré | Marge |
|---|---|---|
| Une commande simple prend plus de 50 ms | moteur : 0,1 à 6,7 ms selon la commande, 7,8 ms au pire des 100 essais | 6 fois |
| Moteur entier prévu à plus de 3 Mo compressés | environ 1,1 Mo en gzip, entre 0,7 et 1,7 Mo | 1,8 fois dans le cas défavorable |

Deux réserves, qui ne changent pas la conclusion :

- **La toute première commande d'une page met 78 ms à s'afficher**, donc plus de 50 ms si l'on compte l'affichage. Le moteur n'y prend
  que 5 ms, et l'application actuelle met 104 ms. Les suivantes s'affichent en 18 à 28 ms.
- **Le module sera plus lourd que le moteur actuel** : environ 1,1 Mo prévu, contre 0,29 Mo pour tout le moteur TypeScript (gzip).
  À surveiller aux étapes 2 et 3, où la conception demande déjà de remesurer.

## Méthode

`npm run mesures` dans `frontend/` refait tout : compilation, trois serveurs, bases d'essai neuves, tableaux. Le code est dans
`frontend/mesures/`.

- **Machine** : Apple M1 Pro, 16 Go, macOS 26.7.3. Chromium 159.0.8154.6 sans fenêtre, celui de Playwright 1.65.2.
- **Ralentissement** : 6 fois, par `Emulation.setCPUThrottlingRate`, comme « 6x slowdown » dans les outils de développement de Chrome.
  Il ne touche que le fil principal de la page. La compilation du module en arrière-plan et le dessin gardent leur vitesse normale.
- **20 essais**, chacun dans un navigateur neuf : ni cache, ni code déjà compilé. Les deux applications passent à tour de rôle.
- **Moteur seul** : durée de l'appel, dans une page vide. Le premier passage dans une fonction comprend sa compilation.
- **Page à jour** : du moment où la page reçoit la touche Entrée au changement de la page (moteur, React, mise en page).
- **Sortie peinte** : du même moment à la fin de l'image suivante. Comprend jusqu'à 17 ms d'attente de l'écran.
- **Réseau** : tout est sur la même machine, sans délai. Le temps de téléchargement réel n'est donc pas mesuré.

## Moteur seul (ms, ralenti 6 fois)

| | Rust : médiane | min – max | TypeScript : médiane | min – max |
|---|---|---|---|---|
| Chargement (fichier local, compilation, démarrage) | 19,6 | 18,9 – 38,3 | 32,0 | 30,7 – 39,2 |
| dont compilation du module | 1,4 | 1,0 – 4,8 | | |
| Partie neuve | 14,6 | 13,3 – 24,0 | 17,3 | 16,2 – 19,2 |
| `cat mission.txt` | 4,8 | 4,3 – 5,4 | 9,8 | 8,2 – 11,0 |
| `nmap` | 6,7 | 5,6 – 7,8 | 4,1 | 3,8 – 5,0 |
| `curl` de l'accueil | 4,8 | 3,9 – 5,4 | 5,1 | 4,3 – 5,9 |
| `curl -d` de connexion | 1,8 | 1,1 – 2,4 | 2,1 | 1,2 – 2,8 |
| `submit` | 0,1 | 0,0 – 1,0 | 2,4 | 1,8 – 3,2 |
| Reprise de 200 actions | 59,6 | 58,3 – 61,7 | 87,0 | 84,8 – 89,0 |

La compilation est courte parce que Chromium ne compile chaque fonction qu'à son premier appel : le reste se retrouve dans « partie
neuve » et dans les premières commandes.

**Pas tout à fait comparable** : le moteur TypeScript est chargé en entier (toutes les commandes, 9 missions), comme dans l'application
actuelle ; le module Rust ne contient que l'étape 1. L'avantage au chargement va donc se réduire.

## Applications entières (ms, ralenti 6 fois)

| | Nouvelle : médiane | min – max | Actuelle : médiane | min – max |
|---|---|---|---|---|
| Mission neuve jouable, depuis l'ouverture de l'adresse | 400 | 395 – 621 | 651 | 639 – 714 |
| Partie de 200 actions jouable | 600 | 588 – 630 | 878 | 863 – 897 |
| Commande 1, `cat` : page à jour | 65 | 62 – 127 | 86 | 82 – 90 |
| Commande 1, `cat` : sortie peinte | 78 | 74 – 144 | 104 | 101 – 108 |
| Commande 2, `nmap` : sortie peinte | 28 | 26 – 51 | 39 | 25 – 51 |
| Commande 3, `curl` : sortie peinte | 27 | 24 – 43 | 35 | 28 – 51 |
| Commande 4, `curl -d` : sortie peinte | 22 | 21 – 28 | 36 | 25 – 40 |
| Commande 5, `submit` : sortie peinte | 18 | 16 – 23 | 68 | 64 – 104 |
| Commande 201, après une longue partie : sortie peinte | 48 | 45 – 50 | 74 | 71 – 76 |

- **Commande 1.** Un relevé du profileur sur la nouvelle application attribue 50 à 95 ms à une seule ligne de l'interface, le défilement
  du terminal vers le bas, qui oblige le navigateur à mettre en page le premier texte du terminal. Le moteur prend 5 ms.
  Le code de cette ligne est repris de l'application actuelle, qui n'a pas été profilée.
- **Commande 201.** L'affichage ralentit avec la longueur de la partie, dans les deux applications. À 200 actions, il reste sous 50 ms
  en médiane.

**Pas comparable terme à terme** : l'application actuelle affiche aussi la barre latérale, l'onglet Code, la correction et, après `submit`,
le débrief. Elle prépare ses pages sur le serveur. L'écart entre les deux ne mesure donc pas Rust contre TypeScript, et il se réduira à mesure
que l'interface sera portée.

## Poids

| Kio | brut | gzip | brotli |
|---|---|---|---|
| Module Rust de l'étape 1 | 324,5 | 143,4 | 120,9 |
| Moteur TypeScript entier, minifié | 825,0 | 280,2 | 236,7 |
| Scripts et module reçus à l'ouverture de la mission, nouvelle application | 739 | | |
| Scripts reçus à l'ouverture de la mission, application actuelle | 1 615 | | |

Dans le module Rust :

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

La répartition du module vient de l'analyse faite à la tâche 4 de ce plan.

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
