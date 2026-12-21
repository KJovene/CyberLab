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

Aucune.
