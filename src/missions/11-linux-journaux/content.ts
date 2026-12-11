/** Mission « Les journaux du serveur » (parcours Bases Linux, 2) : une enquête dans /var/log, sans attaque. */

export const HOST_IP = "10.10.11.10";
export const HOSTNAME = "srv-web";
export const HOME = "/home/recrue";

/** Réponse attendue : l'adresse qui compte le plus de lignes « Failed password » dans auth.log. */
export const FLAG = "198.51.100.73";

export const TICKET_PATH = `${HOME}/ticket.txt`;
/** Classement demandé par Sophie (joint au signalement envoyé à l'hébergeur). */
export const RANKING_PATH = `${HOME}/classement.txt`;
export const INVENTORY_PATH = `${HOME}/inventaire.txt`;
export const AUTH_LOG = "/var/log/auth.log";
export const SYSLOG = "/var/log/syslog";
export const ACCESS_LOG = "/var/log/nginx/access.log";
export const ERROR_LOG = "/var/log/nginx/error.log";

export const TICKET_TXT = `TICKET #2417 - Serveur web : connexions SSH suspectes
Demandé par : Sophie Marchand (gérante)
Assigné à   : toi (administration)

Bonjour,

L'hébergeur de notre serveur web (srv-web) nous signale une avalanche de
connexions SSH ratées ces dernières 24 heures. Il peut bloquer une
adresse IP pour nous, mais il veut savoir laquelle.

J'ai besoin de deux choses :
  1. le classement des adresses par nombre de connexions ratées, dans
     un fichier ~/classement.txt (je le joindrai au signalement) ;
  2. l'adresse IP qui a RATÉ LE PLUS de connexions.

Ce que je sais :
  - les journaux du serveur sont dans /var/log ;
  - chaque connexion SSH, réussie ou ratée, est notée dans
    /var/log/auth.log (une connexion ratée laisse une ligne
    « Failed password ») ;
  - la liste de nos propres machines est dans ~/inventaire.txt :
    vérifie que l'adresse n'est pas l'une des nôtres avant de répondre.

Réponds au ticket avec l'adresse seule :  submit <adresse IP>

Merci !
Sophie
`;

export const INVENTORY_TXT = `Inventaire du réseau - Atelier Lumen
====================================

Réseau du bureau : 192.168.10.0/24

192.168.10.1    box-internet       routeur du bureau
192.168.10.5    poste-admin        poste d'administration (le tien)
192.168.10.21   poste-sophie       Sophie Marchand
192.168.10.22   poste-lea          Léa Fontaine (comptabilité)
192.168.10.23   poste-marc         Marc Rivière (architecte)
192.168.10.30   nas-sauvegarde     NAS, sauvegardes de nuit
192.168.10.40   imprimante-1er     imprimante laser

Serveurs chez l'hébergeur :
10.10.11.10     srv-web            site web et extranet clients
`;

export const HOSTS_FILE = `127.0.0.1\tlocalhost
127.0.1.1\t${HOSTNAME}
${HOST_IP}\t${HOSTNAME}
`;

export const INDEX_HTML = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><title>Atelier Lumen - Architectes</title></head>
<body>
  <h1>Atelier Lumen</h1>
  <p>Architecture, rénovation et extensions, depuis 2009.</p>
</body>
</html>
`;

/**
 * Réponse de `submit` tant que le classement n'est pas enregistré (Ruling P7-R31) : la même pour une bonne et une
 * mauvaise adresse.
 */
export const SUBMIT_GATE =
  "(CyberLab) Sophie attend d'abord ton classement dans ~/classement.txt (le nombre d'échecs puis l'adresse, du plus grand au plus petit) : enregistre-le, puis réponds.";

export const TITLE = "Les journaux du serveur";

export const SUMMARY =
  "Le serveur web de l'atelier croule sous les connexions SSH ratées : fouille ses journaux avec grep, cut, awk, sort et uniq pour trouver l'adresse la plus insistante.";

export const BRIEFING = `Tu es l'administrateur d'Atelier Lumen, un cabinet d'architectes. Ce matin, Sophie, la gérante, t'a ouvert un ticket : l'hébergeur du serveur web signale une avalanche de connexions SSH ratées. Il peut bloquer une adresse, à condition de savoir laquelle.

Pas d'attaque ici : tu enquêtes, avec ton compte sur le serveur, srv-web (10.10.11.10). Ton outil, ce sont les journaux (« logs ») : des fichiers texte où le système note tout ce qui se passe. Ils font des milliers de lignes, trop pour les lire à l'œil. Tu vas apprendre à les filtrer et à les compter avec quelques commandes enchaînées par des tubes (« | »).

Commence par lire le ticket, dans ton dossier personnel. Tu peux demander un indice à tout moment.`;

export const OBJECTIVE_LABELS = {
  lireTicket: "Lire le ticket de Sophie",
  ouvrirJournal: "Ouvrir le journal des connexions",
  classement: "Classer les adresses par nombre d'échecs dans ~/classement.txt",
  inventaire: "Vérifier que l'adresse en tête ne fait pas partie de l'atelier",
  flag: "Répondre au ticket avec l'adresse",
};

export const GUIDES = {
  lireTicket: `Le ticket de Sophie est un fichier texte de ton dossier personnel. Liste ton dossier avec « ls », puis affiche le ticket avec « cat ».`,

  ouvrirJournal: `Sur Linux, les journaux sont rangés dans /var/log (« ls /var/log » pour les voir). Celui des connexions s'appelle auth.log : chaque tentative de connexion SSH y laisse une ou plusieurs lignes, avec la date, le compte visé et l'adresse IP d'où elle vient.

Un journal est long. « wc -l » compte ses lignes ; « head » en montre le début, « tail » la fin (tail -n 20 : les 20 dernières) ; « less » permet de le parcourir. Regarde à quoi ressemble une ligne « Failed password ».`,

  classement: `Il faut maintenant compter les échecs par adresse. Aucune commande ne le fait seule, mais on peut en enchaîner plusieurs avec un tube « | » : la sortie de l'une devient l'entrée de la suivante.

1. grep "Failed password" /var/log/auth.log : ne garde que les lignes d'échec.
2. awk '{print $(NF-3)}' : ne garde que l'adresse. awk découpe chaque ligne en champs séparés par des espaces ; NF est le nombre de champs, et l'adresse est toujours le 4e en partant de la fin (« from ADRESSE port NUMÉRO ssh2 »). Autre façon : grep -o "from [0-9.]*" puis cut -d" " -f2.
3. sort : trie les adresses, pour que les identiques se suivent.
4. uniq -c : fusionne les lignes identiques qui se suivent, en les comptant.
5. sort -rn : trie par nombre (-n), du plus grand au plus petit (-r).

Construis le tube pas à pas, en ajoutant une commande à la fois (et « | head » pour ne voir que le début). Quand le classement te convient, « > classement.txt » l'enregistre dans le fichier que Sophie attend. Tu peux aussi travailler par étapes : « > echecs.txt » enregistre les lignes d'échec, que tu comptes ensuite depuis ce fichier.

Sophie attend le classement complet au format de uniq -c : sur chaque ligne, le nombre d'échecs puis l'adresse, du plus grand nombre au plus petit. L'objectif se valide quand le fichier commence par les bonnes adresses avec les bons nombres : vérifie avec « head -3 classement.txt ».`,

  inventaire: `Ton classement est prêt : « head -3 classement.txt » montre les trois adresses les plus insistantes, avec leur nombre d'échecs. Avant de répondre, un enquêteur vérifie que l'adresse en tête n'est pas une machine de l'atelier : la liste est dans ~/inventaire.txt (grep cherche une adresse dans un fichier).`,

  flag: `L'adresse en tête de ton classement n'est pas une machine de l'atelier : c'est elle que l'hébergeur doit bloquer. Vérifie d'abord que ton classement est bien enregistré dans ~/classement.txt (Sophie le joint au signalement), puis réponds au ticket avec « submit » suivi de l'adresse seule (quatre nombres séparés par des points).`,
};

export const HINTS = {
  lireTicket: [
    "Le ticket est un fichier de ton dossier personnel. Quelle commande affiche le contenu d'un fichier ?",
    "« ls » liste ton dossier, « cat » affiche un fichier. Le ticket s'appelle ticket.txt.",
    "Tape exactement : cat ticket.txt",
  ] as [string, string, string],
  ouvrirJournal: [
    "Le ticket le dit : chaque connexion SSH est notée dans /var/log/auth.log. Commence par regarder quelques lignes, pas tout le fichier.",
    "« tail -n 20 fichier » affiche les 20 dernières lignes ; « grep motif fichier » ne garde que les lignes qui contiennent le motif.",
    "Tape exactement : tail -n 20 /var/log/auth.log",
  ] as [string, string, string],
  classement: [
    "Il faut garder les lignes « Failed password », en extraire l'adresse, puis compter combien de fois chaque adresse revient. sort, uniq -c et sort -rn savent trier et compter ; « > fichier » enregistre le résultat. Si l'objectif ne se valide pas, « head -3 classement.txt » doit montrer un nombre puis une adresse, du plus grand au plus petit.",
    `Le classement s'obtient en un seul tube : grep "Failed password" /var/log/auth.log | awk '{print $(NF-3)}' | sort | uniq -c | sort -rn — ajoute « > classement.txt » à la fin pour l'enregistrer.`,
    `Tape exactement : grep "Failed password" /var/log/auth.log | awk '{print $(NF-3)}' | sort | uniq -c | sort -rn > classement.txt`,
  ] as [string, string, string],
  inventaire: [
    "La liste des machines de l'atelier est dans ton dossier personnel : inventaire.txt.",
    "« head -1 classement.txt » donne l'adresse en tête ; « cat inventaire.txt » affiche la liste des machines de l'atelier : l'adresse y figure-t-elle ?",
    "Tape exactement : cat inventaire.txt",
  ] as [string, string, string],
  flag: [
    "La réponse est l'adresse IP en tête de ton classement enregistré dans ~/classement.txt (enregistre-le d'abord : Sophie le joint au signalement).",
    "Chaque ligne du classement donne le nombre d'échecs puis l'adresse (« head -1 classement.txt »). Réponds avec « submit » suivi de l'adresse seule.",
    `Tape exactement : submit ${FLAG}`,
  ] as [string, string, string],
};

export const PATH_LABELS = {
  tube: "Le classement tiré du journal en un seul tube",
  fichier: "Les échecs extraits dans un fichier, puis comptés",
};

export const PATH_CATEGORIES = {
  tube: "Analyse en un seul tube",
  fichier: "Analyse par étapes",
};

export const DEBRIEF = `Bien joué : l'hébergeur va pouvoir bloquer 198.51.100.73, l'adresse qui a raté le plus de connexions.

CE QUE TU AS APPRIS
- Les journaux : /var/log garde la trace de ce qui se passe sur la machine. auth.log note chaque connexion (réussie ou ratée), syslog les messages du système, nginx/access.log chaque visite du site.
- Filtrer : grep garde les lignes qui contiennent un motif (-c les compte, -v garde les autres, -o n'affiche que la partie trouvée).
- Découper : awk '{print $N}' ou cut -d" " -fN extraient un champ ; awk sait compter depuis la fin ($NF, $(NF-3)), utile quand les lignes n'ont pas toutes le même nombre de champs (« for root » contre « for invalid user admin »).
- Compter : sort | uniq -c | sort -rn est le classement le plus utilisé de l'administration Linux.
- Enchaîner : le tube « | » relie des petites commandes qui font chacune une seule chose ; « > fichier » enregistre le résultat. Passer par un fichier intermédiaire (> echecs.txt) permet de vérifier chaque étape.

SUR UN VRAI SYSTÈME
Ce que tu as vu est une attaque par force brute : des robots essaient des noms de comptes courants (root, admin, test…) et des mots de passe fréquents, sur toutes les adresses d'Internet, sans relâche. Les vrais serveurs en reçoivent tous les jours. Les parades : SSH par clé seulement (PasswordAuthentication no), pas de connexion directe de root, et fail2ban, un service qui lit ce même auth.log et bloque automatiquement une adresse après quelques échecs. Sur les systèmes récents, « journalctl -u ssh » lit les mêmes informations dans le journal de systemd.

Un réflexe d'enquêteur : avant d'accuser une adresse, vérifie qu'elle n'est pas à toi. 192.168.10.23 a aussi raté deux connexions : c'est le poste de Marc, qui s'est trompé de mot de passe. Bloquer une adresse de l'atelier aurait coupé un collègue.

COMMANDES À RETENIR
  ls /var/log                         les journaux de la machine
  tail -n 50 /var/log/auth.log        la fin d'un journal
  grep -c "Failed password" fichier   compter des lignes
  grep "Failed password" /var/log/auth.log | awk '{print $(NF-3)}' | sort | uniq -c | sort -rn | head
                                      le classement des adresses

LA SUITE
Deux façons d'y arriver : en un seul tube, ou par étapes avec un fichier intermédiaire. Si tu n'en as suivi qu'une, rejoue la mission pour essayer l'autre (bonus d'XP). La mission suivante te confie les droits d'un serveur partagé.`;
