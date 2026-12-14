/** Mission « Premiers pas sur le poste » (parcours Bases Linux, 1) : se repérer sans rien attaquer. */

export const HOST_IP = "10.10.10.10";
export const HOSTNAME = "poste-admin";
export const HOME = "/home/recrue";
export const FLAG = "CYBERLAB{passation_retrouvee}";

export const WELCOME_PATH = `${HOME}/bienvenue.txt`;
export const CONSIGNES_PATH = `${HOME}/.consignes`;
export const ARCHIVES = `${HOME}/archives`;
/** Le seul fichier de plus de 100 Ko : l'export oublié, plein de données clients, à supprimer. */
export const BIG_EXPORT_PATH = `${ARCHIVES}/2023/exports/export-complet-2023.csv`;
/** Le code, rangé dans un fichier caché dont le nom contient « passation » (chemin « par le nom »). */
export const HIDDEN_CODE_PATH = `${ARCHIVES}/2024/clients/divers/.code-passation`;
/** La dernière note de Julien, écrite la veille (chemin « par la date »). */
export const LAST_NOTE_DIR = `${ARCHIVES}/2025/reunions`;
export const LAST_NOTE_PATH = `${LAST_NOTE_DIR}/compte-rendu-12.txt`;

export const WELCOME_TXT = `Bienvenue chez Atelier Lumen !
==============================

Bonjour, et bienvenue dans l'équipe.

Tu remplaces Julien, notre administrateur, dont c'était hier le dernier
jour. Ce poste était le sien : il est maintenant à toi. Avant de partir,
Julien a laissé ses consignes de passation dans ton dossier personnel,
mais dans un fichier caché (son nom commence par un point). La commande
« ls » ne montre pas les fichiers cachés : « ls -a » les montre tous.

Quelques commandes pour t'y retrouver :
  pwd        où suis-je ?
  ls -la     que contient ce dossier (fichiers cachés compris) ?
  cd <dossier>   aller dans un dossier (cd .. pour remonter, cd pour revenir ici)
  cat <fichier>  afficher un fichier
  man <commande> le mode d'emploi d'une commande (man ls, man find)

Bonne installation !
-- Sophie Marchand, gérante d'Atelier Lumen
`;

export const CONSIGNES_TXT = `Consignes de passation - Julien
===============================

Salut ! Deux choses à faire en arrivant sur ce poste.

1. UN EXPORT À SUPPRIMER
   J'ai oublié un vieil export complet de la compta 2023 quelque part
   dans ~/archives : il contient les données de tous nos clients et n'a
   plus rien à faire sur ce poste. C'est le seul fichier de plus de
   100 Ko : retrouve-le avec find (regarde l'option -size dans
   « man find ») et supprime-le avec rm. Tout le reste doit rester.

2. LE CODE DE PASSATION
   Sophie te le demandera pour clore ma passation. Je l'ai rangé dans un
   fichier caché dont le nom contient « passation », quelque part sous
   ~/archives (il y a beaucoup de dossiers : find cherche par nom pour toi).
   Je l'ai aussi recopié dans la toute dernière note que j'ai écrite,
   hier : find sait aussi chercher les fichiers modifiés récemment
   (option -mtime).

   Quand tu l'as, donne-le à Sophie : submit CYBERLAB{...}

Bon courage,
Julien
`;

export const HIDDEN_CODE_TXT = `Code de passation du poste d'administration
(à donner à Sophie pour clore la passation)

${FLAG}
`;

export const LAST_NOTE_TXT = `Compte rendu - réunion de passation
===================================

Présents : Sophie, Julien.

- Les sauvegardes du serveur de fichiers tournent chaque nuit (vérifiées).
- Le site web est chez l'hébergeur, les accès sont dans le coffre-fort.
- Le poste d'administration est remis à zéro pour le remplaçant.
- Code de passation, à donner à Sophie par le remplaçant : ${FLAG}

Prochaine étape : accueil du remplaçant.
`;

export const PASSATION_TEMPLATE_TXT = `Modèle de fiche de passation
============================

Nom du partant :
Nom du remplaçant :
Accès transmis : [ ] postes  [ ] serveurs  [ ] site web
Code de passation : (à remplir par le partant, puis à ranger à l'abri)
`;

export const TITLE = "Premiers pas sur le poste";

export const SUMMARY =
  "Ton premier jour d'administrateur : prends en main le poste de ton prédécesseur, retrouve ses fichiers cachés, supprime un export oublié et récupère le code de passation.";

export const BRIEFING = `Atelier Lumen, un cabinet d'architectes de quinze personnes, vient de t'embaucher comme administrateur. Tu remplaces Julien, dont c'était hier le dernier jour, et tu hérites de son poste : poste-admin (10.10.10.10).

Pas d'attaque cette fois : c'est ta propre machine, et tu dois apprendre à t'y repérer. Où suis-je ? Que contient ce dossier ? Où est rangé ce fichier ? Sur Linux, tout passe par quelques commandes : ls, cd, cat, find, et man pour lire le mode d'emploi de chacune.

Sophie, la gérante, t'a laissé un mot de bienvenue dans ton dossier personnel. Commence par là, puis suis les objectifs. Tu peux demander un indice à tout moment.`;

export const OBJECTIVE_LABELS = {
  lireBienvenue: "Lire le mot de bienvenue",
  consignes: "Lire les consignes cachées de Julien",
  grosFichier: "Supprimer l'export oublié (plus de 100 Ko)",
  code: "Retrouver le code de passation",
  flag: "Donner le code à Sophie",
};

export const GUIDES = {
  lireBienvenue: `Ton terminal s'ouvre dans ton dossier personnel, /home/recrue (le « ~ » de l'invite est son raccourci). Sur Linux, tout est rangé dans des dossiers, à partir de la racine « / ».

« ls » liste ce que contient le dossier courant, « cat » affiche le contenu d'un fichier. Commence par lister ton dossier, puis affiche le mot de bienvenue de Sophie.`,

  consignes: `Sur Linux, un fichier dont le nom commence par un point est « caché » : « ls » ne le montre pas, pour ne pas encombrer l'affichage. Ce n'est pas une protection, juste une convention (les fichiers de configuration sont souvent cachés : .bashrc, .profile…).

L'option -a de ls (« all ») montre tout, et -l donne le détail de chaque fichier : droits, propriétaire, taille, date. On les combine : « ls -la ». Trouve le fichier de consignes de Julien, puis affiche-le.`,

  grosFichier: `Garder des données personnelles dont on n'a plus besoin, c'est prendre un risque pour rien (et la loi, le RGPD, demande de ne pas les conserver indéfiniment) : l'export de Julien doit disparaître. Mais où est-il ? Ton dossier archives contient des dizaines de dossiers : les ouvrir un par un avec cd et ls serait long. La commande « find » parcourt un dossier et tous ses sous-dossiers, et garde les fichiers qui répondent à tes critères.

Pour connaître ses critères, lis son mode d'emploi : « man find ». L'option -size garde les fichiers selon leur taille : -size +100k veut dire « plus de 100 Ko ». Une fois le fichier trouvé, supprime-le avec « rm » suivi de son chemin (Tab complète les chemins). Le déplacer ou le copier ailleurs ne compte pas : il ne doit en rester aucune copie sur le poste. Attention : rm ne passe pas par une corbeille, ce qui est supprimé l'est pour de bon.`,

  code: `Julien t'a laissé deux pistes pour le code de passation, et find sait suivre les deux.

Par le nom : -name garde les fichiers dont le nom correspond à un motif. L'étoile remplace n'importe quelle suite de caractères : -name "*passation*" trouve tous les noms qui contiennent « passation », cachés compris. Mets le motif entre guillemets, sinon le shell remplacerait l'étoile avant que find ne la voie.

Par la date : -mtime garde les fichiers selon leur date de modification, en jours. -mtime -2 veut dire « modifié il y a moins de 2 jours ». Ajoute -type f pour ne garder que les fichiers (pas les dossiers).

Une fois le bon fichier trouvé, affiche-le avec cat.`,

  flag: `Tu as le code de passation : une ligne de la forme CYBERLAB{...}. Donne-le à Sophie avec la commande « submit » suivie du code entier, accolades comprises.`,
};

export const HINTS = {
  lireBienvenue: [
    "Liste d'abord ce que contient ton dossier : la commande tient en deux lettres.",
    "« ls » liste le dossier courant ; « cat » suivi d'un nom de fichier l'affiche. Le mot de Sophie s'appelle bienvenue.txt.",
    "Tape exactement : cat bienvenue.txt",
  ] as [string, string, string],
  consignes: [
    "Les consignes de Julien sont dans ton dossier personnel, mais dans un fichier caché : « ls » seul ne le montre pas.",
    "« ls -la » montre aussi les fichiers dont le nom commence par un point. Le fichier de Julien s'appelle .consignes.",
    "Tape exactement : cat .consignes",
  ] as [string, string, string],
  grosFichier: [
    "find cherche dans un dossier et tous ses sous-dossiers. Lis « man find » : une option garde les fichiers selon leur taille.",
    "« find ~/archives -size +100k » liste les fichiers de plus de 100 Ko. Supprime ensuite celui qu'il trouve avec rm suivi de son chemin.",
    "Tape exactement : rm ~/archives/2023/exports/export-complet-2023.csv",
  ] as [string, string, string],
  code: [
    "Julien te donne deux pistes : un nom de fichier qui contient « passation », et une note écrite hier. find sait chercher par nom (-name) et par date (-mtime).",
    "« find ~/archives -name \"*passation*\" » liste les fichiers dont le nom contient « passation », cachés compris. « find ~/archives -type f -mtime -2 » liste ceux modifiés il y a moins de 2 jours.",
    "Tape exactement : cat ~/archives/2024/clients/divers/.code-passation",
  ] as [string, string, string],
  flag: [
    "Le code est dans le fichier que tu viens d'afficher. Il commence par CYBERLAB{.",
    "Pour le donner à Sophie, utilise « submit » suivi du code entier, accolades comprises.",
    `Tape exactement : submit ${FLAG}`,
  ] as [string, string, string],
};

export const PATH_LABELS = {
  parNom: "Le fichier caché, retrouvé par son nom",
  parDate: "La dernière note de Julien, retrouvée par sa date",
};

export const PATH_CATEGORIES = {
  parNom: "Recherche par nom",
  parDate: "Recherche par date",
};

export const DEBRIEF = `Bien joué : tu as pris possession du poste, et Julien peut partir tranquille.

CE QUE TU AS APPRIS
- Te repérer : pwd (où suis-je ?), ls (qu'y a-t-il ici ?), cd (aller ailleurs), cat (lire un fichier). Un chemin qui commence par « / » part de la racine ; « ~ » est ton dossier personnel ; « .. » le dossier parent.
- Les fichiers cachés : un nom qui commence par un point n'apparaît qu'avec ls -a. C'est une convention d'affichage, pas une protection : n'importe qui peut les lire s'il en a le droit.
- find : chercher dans toute une arborescence par nom (-name), par taille (-size), par date (-mtime), par type (-type f, -type d).
- man : chaque commande a son mode d'emploi. Personne ne retient toutes les options ; tout le monde sait les retrouver.

SUR UN VRAI SYSTÈME
Ces gestes sont le quotidien d'un administrateur. Retrouver un fichier oublié qui contient des données personnelles, c'est aussi de la sécurité : ce qui n'existe plus ne peut pas fuir (à condition de ne pas en laisser de copie). Les mêmes outils servent quand un disque se remplit : « df -h » (quel disque ?), « du -sh * » (quel dossier ?) puis « find / -size +500M » (quel fichier ?). Après un incident, « find / -mtime -1 » liste ce qui a été modifié depuis la veille : un réflexe d'enquêteur. Et rm ne pardonne pas : sur un serveur, on vérifie deux fois avant de supprimer, et on garde des sauvegardes.

Une remarque de sécurité : Julien avait rangé son code dans un fichier « caché ». Cacher n'est pas protéger. Ce qui doit rester secret se protège par des droits (ce sera la mission « Droits et comptes ») ou se range dans un coffre-fort de mots de passe.

COMMANDES À RETENIR
  ls -la                              tout le contenu d'un dossier, en détail
  cd chemin / cd .. / cd              se déplacer, remonter, revenir chez soi
  find ~ -name "*motif*"              chercher par nom
  find ~ -size +100k                  chercher les gros fichiers
  find ~ -type f -mtime -2            chercher ce qui a changé depuis 2 jours
  man find                            lire le mode d'emploi

LA SUITE
Deux chemins mènent au code : par son nom ou par sa date (c'est le premier des deux fichiers que tu as ouvert qui compte). Rejoue la mission pour essayer l'autre (bonus d'XP). La mission suivante t'emmène sur le serveur web de l'atelier, fouiller ses journaux.`;
