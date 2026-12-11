# CyberLab — Comptes, sauvegarde des parties, reprise, XP et rangs

*Date : 2026-12-08 · Statut : validé — l'utilisateur a d'abord choisi la sauvegarde dans le navigateur (option A), puis préféré une session utilisateur côté serveur (« garder en mémoire avec une session utilisateur ») et délégué la V1 complète · Complète `2026-12-08-cyberlab-design.md` (§2 objectifs 1, 5, 11 ; §7.7 ; §7.8)*

## Intention

S'arrêter en cours de mission, reprendre une mission en cours, recommencer une mission (en cours ou déjà faite), commencer une mission, depuis l'accueil comme depuis l'écran de mission — avec une progression attachée au **compte** de l'utilisateur, donc retrouvée sur tous ses appareils. S'y ajoutent l'XP, les rangs et le déblocage des missions prévus par la conception.

## Approches

| Approche | Compromis |
|---|---|
| A. Sauvegarde dans le navigateur | Immédiat mais limité à un appareil ; à migrer ensuite. Écartée. |
| **B. Comptes + sauvegarde sur le serveur** ✅ | Plus long à construire ; progression sur tous les appareils, base de l'XP, des rangs et des scripts de l'Atelier. |

## Conception

- **Comptes** : inscription (pseudo, e-mail, mot de passe d'au moins 10 caractères), connexion, déconnexion. Mots de passe hachés, session en cookie httpOnly, limitation des tentatives (bibliothèque d'authentification maintenue, cf. conception §7.1). Toute l'application est réservée aux personnes connectées, sauf les pages de connexion et d'inscription.
- **Pas d'e-mail envoyé en V1** (pas de serveur d'envoi) : pas de vérification d'adresse ni de mot de passe oublié. *Choix du concepteur, à revoir lors de la mise en ligne.*
- **Une partie = la liste ordonnée des actions du joueur** (commandes, demandes d'indice). Le moteur étant déterministe, reprendre = rejouer ces actions sur un monde neuf ; monde, objectifs, indices et terminal reviennent à l'identique.
- **Le serveur rejoue lui-même les actions** pour calculer l'état (objectifs faits, flag capturé, chemins trouvés, indices utilisés). Il ne fait jamais confiance à un état envoyé par le navigateur : l'XP ne peut pas être falsifiée en modifiant une requête.
- **Sauvegarde automatique** après chaque action, sans bouton. En cas d'échec réseau, un indicateur discret le signale et la sauvegarde est retentée à l'action suivante.
- **Écran de mission** : « ← Missions » (s'arrêter), « Recommencer » (confirmation en deux temps), « Rejouer » dans le débrief.
- **Accueil (tableau de bord)** : pseudo, rang, XP et progression vers le rang suivant ; missions dans l'ordre, chacune avec son état (jamais commencée / en cours x/y / terminée) et ses actions (Commencer, Reprendre, Recommencer, Revoir, Rejouer).
- **XP** (conception §7.8) : base de la mission × facteur d'indices (−10 % par indice utilisé, plancher 50 %), meilleure partie retenue ; +25 % de la base par chemin supplémentaire découvert (union de toutes les parties) ; bonus de correction (plan 5). Rejouer ne redonne jamais deux fois la même XP.
- **Rangs** : Recrue (0), Apprenti (150), Analyste (400), Pentesteur (800), Expert (1500).
- **Déblocage** : supprimé — toutes les missions sont ouvertes dès l'inscription, sans en réussir d'autres d'abord (décision de l'utilisateur, 10 déc. 2026 ; plus de `requires`).

## Hors périmètre

Synchronisation en temps réel entre deux onglets (le dernier qui agit écrase), e-mails, comptes administrateur, suppression de compte (à prévoir avant la mise en ligne publique).
