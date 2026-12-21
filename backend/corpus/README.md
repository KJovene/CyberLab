# Corpus de référence

Parties jouées par le moteur TypeScript actuel (`src/engine`, `src/missions`), avec leurs résultats exacts. Le moteur
Rust doit les reproduire à l'identique, en natif et en WebAssembly. Une différence n'est acceptée que si elle est notée,
avec sa raison, dans [DIVERGENCES.md](DIVERGENCES.md).

Ces fichiers sont générés : ne les modifie pas à la main.

| Commande (à la racine du dépôt) | Effet |
|---|---|
| `npm run corpus` | rejoue les scénarios et réécrit `etape-1/` |
| `npm run corpus:check` | échoue si un fichier n'est pas à jour (aussi vérifié par `npm test`) |
| `npm run fixture:db` | refait `../fixtures/legacy.db` |

Les scénarios et ce que chacun couvre sont dans `tools/corpus/` (`scenarios.ts`, `networkScenarios.ts`, `generated.ts`).

## Format

Un fichier par scénario, décrit par le type `CorpusFile` de `tools/corpus/record.ts` :

- `startedAt` : début de la partie, départ de l'horloge simulée ;
- `steps` : pour chaque action, dans l'ordre, sa sortie (`output`), l'invite qui suit (`prompt`) et les événements
  qu'elle ajoute au journal (`events`) ;
- `final` : état de la partie, XP de cette partie seule (`xp`, 0 sans capture) et journal à sauvegarder (`actions`).

À savoir pour rejouer un fichier :

- `output` est la sortie du terminal pour une action `cmd`, l'indice pour une action `hint` (`null` s'il n'y en a plus),
  et `null` pour une action de type inconnu ou mal formée ;
- une action inconnue ou mal formée n'a aucun effet, reste à sa place dans `final.actions` et fait avancer l'horloge
  d'un pas, comme les autres. Le corpus l'obtient en restaurant la partie depuis son journal suivi de cette action ;
- une ligne vide ou blanche et un indice refusé ne vont pas dans `final.actions` et n'avancent pas l'horloge ;
- rejouer `final.actions` depuis `startedAt` redonne les mêmes événements et le même état ;
- `chunks` (dans une sortie) donne l'ordre d'affichage : les erreurs d'une commande avant sa sortie.

## Portée de l'étape 1

Mission « Premier contact », commandes `cat`, `nmap`, `curl`, `submit`, `hint`, et noms de commande inconnus. Syntaxe :
mots, guillemets simples et doubles, échappements. Les tubes, redirections, variables, motifs, accolades à développer,
`~`, `;`, `&`, commentaires et l'historique (`!!`) attendent les étapes suivantes.

## Base d'essai `../fixtures/legacy.db`

Base SQLite créée par l'application actuelle, avec ses migrations et ses empreintes de mot de passe. Elle est en lecture
seule : un test travaille toujours sur une copie. Les comptes sont fictifs ; leurs mots de passe sont dans
`tools/corpus/fixtureDb.ts`.

- Alice : « Premier contact » réussie une première fois avec un indice (progression de 90 XP), puis recommencée, à 3
  objectifs sur 5.
- Zoé : partie en cours contenant une action de type inconnu. Son mot de passe exige la normalisation NFKC.
