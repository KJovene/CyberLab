# CyberLab — Identité visuelle et UX mobile (étape 2)

*Date : 2026-12-08 · Statut : décidé par le concepteur (l'utilisateur a délégué les choix de la V1 et testera à la fin) · Complète `2026-12-08-cyberlab-design.md` §8.4*

## Sujet, public, rôle

- **Sujet** : un laboratoire d'entraînement au test d'intrusion, où chaque mission est un *engagement* autorisé contre une entreprise fictive.
- **Public** : un débutant francophone, souvent sur téléphone.
- **Rôle premier de l'interface** : faire du terminal un poste de travail lisible et confortable, et rappeler en permanence le cadre légal (le périmètre autorisé).

## Ce qu'on évite (et pourquoi)

Le cliché des applis « hacker » : fond noir + vert fluo, police Matrix, effets glitch. C'est illisible longtemps, ça enseigne une esthétique plutôt qu'un métier, et ça ressemble à tout le reste. CyberLab ressemble plutôt à une **salle d'opérations de nuit** : calme, sombre mais pas noire, un seul accent chaud.

## Jetons

**Couleurs**

| Nom | Hex | Rôle |
|---|---|---|
| Encre | `#0F1B2D` | fond de l'application |
| Ardoise | `#17263C` | surfaces (panneaux, terminal) |
| Trait | `#5D7290` | bordures, texte secondaire (sur Ardoise : contraste suffisant pour du texte ≥ 14 px en gras ; sinon utiliser Brume) |
| Brume | `#A9B7C9` | texte secondaire courant |
| Papier | `#E8EDF3` | texte principal |
| Sodium | `#F2A93B` | accent unique : curseur, objectif courant, action principale, périmètre |
| Signal | `#6CCB9F` | réussite : objectif fait, mission accomplie |
| Alerte | `#F07167` | erreurs (stderr, formulaires) |

Toutes les paires texte/fond utilisées doivent atteindre WCAG AA (4.5:1 pour le texte courant). Sodium sert de fond aux boutons principaux avec un texte Encre.

**Typographie** : une seule famille, conçue pour la lisibilité (pertinent pour un public débutant et le mobile) :
- **Atkinson Hyperlegible Next** pour l'interface ;
- **Atkinson Hyperlegible Mono** pour le terminal, l'éditeur, les adresses IP, les commandes citées et les titres de mission.
- Échelle : 14 / 16 / 18 / 22 / 28 / 36 px ; texte courant 16 px (jamais moins de 16 px dans les champs, pour éviter le zoom iOS) ; interlignage 1.5 pour le texte, 1.35 pour le terminal ; lignes ≤ 75 caractères dans les panneaux de texte.
- Pas de capitales pour les étiquettes, pas de mot mis en couleur dans les titres.

**Formes** : rayon 6 px pour les contrôles, 10 px pour les panneaux ; pas d'ombres portées, la hiérarchie vient des surfaces (Encre → Ardoise) et des bordures Trait.

## Principes

1. **Une seule audace : le bandeau de périmètre.** Pendant une mission, une bande fine en haut de l'écran affiche « Périmètre autorisé : 10.10.0.10 » (bord gauche hachuré Sodium). C'est l'élément qu'on retient, et il enseigne la règle d'or. Tout le reste est calme.
2. **Le terminal est la pièce maîtresse** : fond Ardoise, texte Papier, invite en Sodium, stderr en Alerte, curseur Sodium, aucune décoration autour.
3. **La structure est de l'information** : numérotation seulement pour ce qui est une vraie séquence (objectifs d'une mission, ordre des missions sur l'accueil).
4. **Mouvement** : uniquement en réponse à une action (ouvrir un panneau, objectif qui passe à « fait » : une courte transition de couleur). `prefers-reduced-motion` respecté.
5. **Focus clavier visible partout** (anneau Sodium 2 px).

## Mises en page

**Écran de mission, ordinateur (≥ 1024 px)**

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ← Missions   Premier contact            ▨ Périmètre autorisé : 10.10.0.10 │
├───────────────────────────────────────────────┬──────────────────────────┤
│ terminal (Ardoise)                            │ Objectifs (1 → 5)        │
│                                               │ Guide de l'objectif      │
│                                               │ [Demander un indice]     │
│                                               │ ▸ Briefing (repliable)   │
│ recrue@kali:~$ _                              │                          │
└───────────────────────────────────────────────┴──────────────────────────┘
```

Les objectifs et le guide passent avant le briefing (le bouton d'indice ne doit plus être sous la ligne de flottaison). Le briefing est ouvert tant qu'aucune commande n'a été tapée, replié ensuite.

**Écran de mission, mobile (< 1024 px)** : bandeau de périmètre compact sous l'en-tête, un panneau à la fois, onglets en bas. La barre de touches apparaît sur tout appareil tactile (`pointer: coarse`), quelle que soit la largeur (iPad compris).

**Accueil** : liste verticale des missions dans l'ordre (la séquence justifie la numérotation « Mission 0, 1, 2… »), alignée à gauche, chaque mission avec son domaine, sa difficulté et son état.

## UX mobile du terminal (repris des relectures du plan 1)

- Barre de touches selon `pointer: coarse` au lieu de la largeur ; `pointerdown` limité au pointeur principal.
- Complétion : après `|`, le mot suivant se complète comme une commande.
- Puces de suggestion dans un `role="group"` étiqueté.
- Historique d'affichage limité aux 2 000 dernières lignes.
