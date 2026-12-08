# CyberLab — S'arrêter, reprendre, recommencer une mission

*Date : 2026-12-08 · Statut : validé par l'utilisateur (option A) · Complète `2026-12-08-cyberlab-design.md`*

## Intention

L'utilisateur veut pouvoir **s'arrêter en cours de mission**, **reprendre une mission en cours** là où il l'a laissée, **recommencer** une mission (en cours ou déjà faite) et **commencer** une nouvelle mission, depuis la page d'accueil comme depuis l'écran de mission.

## Approches

| Approche | Compromis |
|---|---|
| **A. Sauvegarde dans le navigateur (localStorage), dès maintenant** ✅ choisie | Immédiat, sans serveur. Limité à un appareil/navigateur. Les sauvegardes seront transférées sur le compte au plan 4. |
| B. Avancer le plan 4 (comptes) | Synchronisation multi-appareils, mais beaucoup plus long avant d'avoir la fonction. |

## Conception

- **Principe : rejouer les actions.** Le moteur est déterministe. Une partie est sauvegardée comme la **liste ordonnée des actions** du joueur (commandes tapées, demandes d'indice). Reprendre = créer une `MissionRun` neuve et rejouer ces actions : monde, objectifs, indices et contenu du terminal reviennent à l'identique (seules les heures affichées par les outils peuvent différer).
- **Sauvegarde automatique** après chaque action (pas de bouton « sauvegarder »). Fermer l'onglet ne perd rien.
- **Deux informations par mission**, stockées séparément :
  - la **partie en cours** (actions + résumé : objectifs faits / total, capturée ou non, dates) ;
  - la **réussite** (date de la première réussite), conservée même quand on recommence.
- **Écran de mission** : barre en haut avec « ← Missions » (s'arrêter ; la partie est déjà sauvegardée) et « Recommencer » (confirmation en deux temps, sans boîte de dialogue native). Le bouton « Rejouer » du débrief recommence sans confirmation.
- **Page d'accueil** : chaque carte de mission affiche son état et les actions possibles :
  - jamais commencée → « Commencer » ;
  - en cours → « En cours · x/y objectifs », « Reprendre », « Recommencer » ;
  - réussie (partie terminée conservée) → « ✓ Terminée », date, « Revoir » (rouvre la partie terminée avec le débrief), « Rejouer » ;
  - réussie puis recommencée → « ✓ Terminée » + « En cours · x/y », « Reprendre », « Recommencer ».
- **Robustesse** : stockage indisponible (navigation privée) ou données illisibles → l'appli fonctionne normalement sans sauvegarde, sans erreur. Clés versionnées (`cyberlab:v1:…`) pour pouvoir migrer.
- **Hors périmètre** : synchronisation entre appareils, comptes, XP (plan 4) ; la réapparition du dernier indice affiché après une reprise (le panneau d'indice repart vide).

## Laissé au concepteur

Formulations exactes, détails de mise en page (sobres, l'identité visuelle viendra au plan 2).
