# Divergences acceptées

Différences entre le moteur Rust et le corpus, chacune avec sa raison. Toute différence absente de cette liste est un
défaut du moteur Rust.

## Acceptées d'avance (conception de la refonte)

| Sujet | Moteur TypeScript | Moteur Rust | Raison |
|---|---|---|---|
| Longueur d'un emoji | deux caractères (unités UTF-16) | un caractère | un emoji est un seul caractère pour le joueur |
| Ligne qui dépasse la limite de travail | s'arrête à un moment précis | peut s'arrêter un peu plus tôt ou plus tard | le compte exact dépend des détails de chaque moteur |
| Motif `grep` démesuré | refusé à partir d'un certain seuil | seuil différent | la taille du motif compilé dépend de la bibliothèque |

Aucun scénario de l'étape 1 n'en dépend : tous ses fichiers doivent être reproduits sans exception.

## Hors du corpus

| Sujet | Moteur TypeScript | Raison de l'absence |
|---|---|---|
| Option courte de `curl` qui est un emoji (`curl -🔑 …`) | le message cite la moitié de l'emoji (substitut UTF-16 isolé) | texte invalide, impossible à représenter dans une chaîne Rust |

## Constatées pendant le portage

Aucune n'apparaît dans le corpus de l'étape 1, reproduit sans exception.

| Sujet | Moteur TypeScript | Moteur Rust | Raison |
|---|---|---|---|
| Tri des noms de fichiers | par unité UTF-16 | par caractère Unicode | l'ordre ne change qu'entre un emoji et un caractère de U+E000 à U+FFFF ; celui de Rust est celui des octets, comme `LC_ALL=C` |
| Écrire un nom de plus de 255 octets dans un dossier absent | « File name too long » | « No such file or directory » | le noyau suit le chemin de gauche à droite : le dossier absent est vu d'abord |
| Écrire à travers un lien qui désigne `.` ou `..` | crée un fichier nommé `.` ou `..` | « Is a directory » | ces noms désignent toujours des dossiers |
| Créer un lien symbolique à la place de `/` | « Is a directory » | « File exists » | `ln` et le noyau disent que le nom est pris |
| Action `fix-edit` mal formée dans une sauvegarde | n'avance pas l'horloge | l'avance d'une seconde | toute action mal formée suit la même règle ; le serveur les refuse, seule une sauvegarde déjà en base pourrait en contenir |
| Liste d'un dossier web qui contient un lien cassé | erreur interne du simulateur | le lien n'est pas montré | Apache ne le montre pas non plus |

## Provisoires

Elles disparaissent quand la partie concernée est portée.

| Sujet | Moteur TypeScript | Moteur Rust |
|---|---|---|
| Actions `script`, `file-write`, `interrupt`, `fix-edit`, `fix-check`, `fix-reveal` | exécutées, ou retirées du journal si elles sont refusées | gardées à leur place dans le journal, sans effet |
| Syntaxe et commandes pas encore portées (liste dans le [README](README.md)) | exécutées | refusées, code 1, sans événement ; la ligne est journalisée |
| « ! » non protégé dans une ligne rejouée | simple caractère : le journal contient la ligne déjà développée | refusé comme en jeu, pour qu'un rejeu donne la même partie |
| Forme non portée suivie d'un guillemet jamais fermé (`cat a \| "b`) | erreur de guillemet, code 2 | la première des deux erreurs, de gauche à droite |
