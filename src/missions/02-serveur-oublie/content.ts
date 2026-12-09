import { sshPublicKey } from "../../engine/services/ssh";

export const TARGET_IP = "10.10.3.10";
export const ATTACKER_IP = "10.10.3.2";
export const TARGET_HOSTNAME = "srv-sauvegarde.local";
export const FLAG = "CYBERLAB{cle_sous_le_paillasson}";

/** Compte de déploiement : son mot de passe suit la règle écrite dans les notes de migration. */
export const DEPLOY_USER = "deploy";
export const DEPLOY_PASSWORD = "Deploy2023!";
/** Compte FTP local du NAS du bureau, qui récupère les archives chaque nuit (mot de passe absent des fichiers publics, mais lisible une fois sur le serveur). */
export const BACKUP_USER = "sauvegarde";
export const BACKUP_PASSWORD = "Archives-Nas-58!rk";

export const VSFTPD_PATH = "/etc/vsftpd.conf";
export const SSHD_PATH = "/etc/ssh/sshd_config";
export const AUTHORIZED_KEYS_PATH = "/home/deploy/.ssh/authorized_keys";
/** Mots de passe des comptes : simulation de `passwd` (sur un vrai serveur, hachés dans /etc/shadow). */
export const PASSWORDS_PATH = "/etc/cyberlab/passwords";
export const FLAG_PATH = "/home/deploy/flag.txt";
export const INDEX_PATH = "/var/www/html/index.html";

/** Fichiers du dossier FTP anonyme (`anon_root=/srv/ftp`). */
export const ANON_ROOT = "/srv/ftp";
export const NOTES_PATH = "/srv/ftp/pub/notes-migration.txt";
export const OLD_KEY_NAME = "deploy_id_ed25519";
export const OLD_KEY_PATH = `/srv/ftp/pub/old/${OLD_KEY_NAME}`;
export const OLD_KEY_PUB_PATH = `${OLD_KEY_PATH}.pub`;

/** Ancienne clé privée de deploy (fictive), copiée dans le FTP pendant la migration et toujours autorisée. */
export const OLD_PRIVATE_KEY = `-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW
QyNTUxOQAAACCmP6mSV6jBzZemgRHsVXUbwEQVODOjfUepvEBjlrdqjQAAAJgWjfMPFo3z
DwAAAAtzc2gtZWQyNTUxOQAAACCmP6mSV6jBzZemgRHsVXUbwEQVODOjfUepvEBjlrdqjQ
AAAECdJgfjkDzUtjHKISHShnI1BiHLABctOVg1wKFOxClwpaY/qZJXqMHNl6aBEexVdRvA
RBU4M6N9R6m8QGOWt2qNAAAAFWRlcGxveUBhbmNpZW4tc2VydmV1cg==
-----END OPENSSH PRIVATE KEY-----
`;

/**
 * Clé privée actuelle de l'équipe informatique (fictive). Elle n'existe nulle part dans le monde : seul
 * le test fonctionnel s'en sert, pour vérifier que l'équipe peut toujours se connecter.
 */
export const TEAM_PRIVATE_KEY = `-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW
QyNTUxOQAAACCOWrFupdkSb76jaVK3heuAFZcHLr2IRkVJ8bLkEVlkKgAAAJgKUP6FClD+
hQAAAAtzc2gtZWQyNTUxOQAAACCOWrFupdkSb76jaVK3heuAFZcHLr2IRkVJ8bLkEVlkKg
AAAED2QPpi+v/4XXdefxXcskFei3Nz7YJSbT2vqwofcfvq045asW6l2RJvvqNpUreF64AV
lwcuvYhGRUnxsuQRWWQqAAAAFWVxdWlwZS1pdEBwb3N0ZS1hZG1pbg==
-----END OPENSSH PRIVATE KEY-----
`;

const OLD_KEY_COMMENT = "deploy@ancien-serveur";
const TEAM_KEY_COMMENT = "equipe-it@poste-admin";
export const OLD_PUBLIC_KEY_LINE = `${sshPublicKey(OLD_PRIVATE_KEY)} ${OLD_KEY_COMMENT}`;
export const TEAM_PUBLIC_KEY_LINE = `${sshPublicKey(TEAM_PRIVATE_KEY)} ${TEAM_KEY_COMMENT}`;

export const MISSION_TXT = `ORDRE DE MISSION - Cabinet Durand & Associés
=============================================

Bonjour,

Je suis Claire Durand, je dirige un cabinet d'expertise comptable de
six personnes. En faisant l'inventaire de notre réseau, on a retrouvé
une machine dont plus personne ne s'occupe : srv-sauvegarde, l'ancien
serveur de sauvegarde. Un prestataire l'a migré en 2023, puis on l'a
oublié. Il contient les archives de nos clients.

Je t'AUTORISE, par écrit, à tester cette machine et elle seule. Tout le
reste de notre réseau est hors limites : le tester sans autorisation
serait une intrusion, punie par la loi.

PÉRIMÈTRE AUTORISÉ
  Une seule machine : srv-sauvegarde.local (10.10.3.10)

OBJECTIF
  Découvrir si un inconnu pourrait entrer sur ce serveur, et rapporter
  le flag CYBERLAB{...} qui se trouve chez le compte de déploiement.
  Ensuite, aide-nous à tout refermer.

Merci,
-- Claire Durand, Cabinet Durand & Associés
`;

export const HOSTS_FILE = `127.0.0.1 localhost
10.10.3.2 kali
10.10.3.10 ${TARGET_HOSTNAME}
`;

export const NOTES_TXT = `Migration du serveur de sauvegarde - notes de Marc (prestataire)
================================================================
Juin 2023

Fait :
- Archives copiées depuis l'ancien serveur dans /home/sauvegarde/archives.
- Le NAS du bureau les récupère chaque nuit par FTP (compte local « sauvegarde »).
- Compte de déploiement : deploy, connexion en SSH. Mot de passe selon la
  règle habituelle : Deploy + l'année + « ! » (l'an dernier : Deploy2022!).
- Ancienne clé SSH de deploy rangée dans old/ pour la récupérer depuis mon
  poste. Elle est toujours autorisée sur le serveur.

À faire avant de partir :
- Fermer l'accès FTP anonyme (ouvert pour la migration).
- Supprimer old/ et retirer l'ancienne clé de authorized_keys.
- Repasser PasswordAuthentication à « no » dans sshd_config.
`;

export const VSFTPD_CONF = `# /etc/vsftpd.conf - srv-sauvegarde
#
# Run standalone with IPv6 (and IPv4) support.
listen=NO
listen_ipv6=YES
#
# Allow anonymous FTP? (Disabled by default).
# Marc, 06/2023 : ouvert le temps de la migration, à refermer ensuite.
anonymous_enable=YES
anon_root=/srv/ftp
#
# Uncomment this to allow local users to log in.
# Compte « sauvegarde » : le NAS du bureau récupère les archives chaque nuit.
local_enable=YES
#
dirmessage_enable=YES
use_localtime=YES
xferlog_enable=YES
connect_from_port_20=YES
secure_chroot_dir=/var/run/vsftpd/empty
pam_service_name=vsftpd
`;

export const SSHD_CONFIG = `# /etc/ssh/sshd_config (extrait) - Ubuntu 20.04
# See the sshd_config(5) manpage for details.

Port 22

#PermitRootLogin prohibit-password
PubkeyAuthentication yes

# Marc, 06/2023 : mots de passe autorisés le temps de la migration.
PasswordAuthentication yes
ChallengeResponseAuthentication no

UsePAM yes
X11Forwarding yes
PrintMotd no
AcceptEnv LANG LC_*
Subsystem sftp /usr/lib/openssh/sftp-server
`;

export const AUTHORIZED_KEYS = `${OLD_PUBLIC_KEY_LINE}
${TEAM_PUBLIC_KEY_LINE}
`;

export const PASSWORDS_HEADER = `# CyberLab : mots de passe des comptes de ce serveur, une ligne par compte (utilisateur:mot de passe).
# Sur un vrai serveur, on les change avec la commande passwd (ils sont stockés hachés dans /etc/shadow).
# Un mot de passe vide verrouille le compte : plus de connexion par mot de passe (ses clés SSH restent valables).`;

export const PASSWORDS = `${PASSWORDS_HEADER}
${DEPLOY_USER}:${DEPLOY_PASSWORD}
${BACKUP_USER}:${BACKUP_PASSWORD}
`;

export const ARCHIVES_INDEX = `Archives du cabinet (copiées depuis l'ancien serveur en juin 2023)
compta-2021.tar.gz
compta-2022.tar.gz
clients-2023-05.tar.gz
`;

export const INDEX_HTML = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
    <title>Apache2 Ubuntu Default Page: It works</title>
  </head>
  <body>
    <h1>Apache2 Ubuntu Default Page</h1>
    <p>It works!</p>
    <p>This is the default welcome page used to test the correct operation of the Apache2 server
    after installation on Ubuntu systems. If you can read this page, it means that the Apache HTTP
    server installed at this site is working properly. You should replace this file (located at
    /var/www/html/index.html) before continuing to operate your HTTP server.</p>
  </body>
</html>
`;

export const TITLE = "Le serveur oublié";

export const SUMMARY =
  "Un vieux serveur de sauvegarde, migré à la va-vite puis oublié : explore son FTP, découvre ce que le prestataire y a laissé, entre, puis referme tout.";

export const BRIEFING = `Claire Durand dirige un cabinet comptable. En faisant l'inventaire de son réseau, elle a retrouvé une machine que plus personne ne surveille : srv-sauvegarde, l'ancien serveur de sauvegarde, migré par un prestataire en 2023 puis oublié. Elle t'autorise par écrit à tester cette seule machine : srv-sauvegarde.local (10.10.3.10).

Cette fois, pas de site web à fouiller. Tu vas découvrir deux services très répandus sur les serveurs : FTP, pour échanger des fichiers, et SSH, pour ouvrir un terminal à distance. Et ce qu'une migration bâclée peut laisser traîner derrière elle.

Ton ordre de mission est dans mission.txt. Deux chemins différents mènent au flag. Souviens-toi : on ne teste que ce qu'on a le droit de tester.`;

export const OBJECTIVE_LABELS = {
  scanner: "Scanner le serveur",
  ftpAnonyme: "Te connecter au FTP en anonyme",
  notes: "Télécharger les notes du prestataire",
  connexion: "Te connecter au serveur avec le compte deploy",
  lireFlag: "Lire le flag sur le serveur",
  flag: "Valider le flag",
};

export const GUIDES = {
  scanner: `Lis d'abord ton ordre de mission (cat mission.txt) : il fixe ton périmètre. Puis découvre ce que fait la machine.

Tu connais nmap et son option -sV, qui reconnaît le logiciel derrière chaque port. Cette fois, il y aura plus qu'un serveur web : note bien chaque service, chacun est une porte possible.`,

  ftpAnonyme: `Le port 21 est un serveur FTP (File Transfer Protocol), ici vsftpd : un service ancien et toujours très utilisé pour échanger des fichiers. Il fait tout circuler en clair, mots de passe compris.

Beaucoup de serveurs FTP proposent un accès « anonyme » : on se connecte avec le nom anonymous (ou ftp) et n'importe quel mot de passe, par convention une adresse e-mail. Pratique pour publier des fichiers… et dangereux si on l'oublie ouvert.

Lance ftp 10.10.3.10. Le client te demande ton nom (Name), puis ton mot de passe : rien ne s'affiche pendant que tu le tapes, c'est normal.`,

  notes: `Tu es connecté : l'invite est devenue « ftp> ». Ce ne sont plus les commandes de ton terminal, mais celles du client FTP : ls liste le dossier distant, cd change de dossier, get télécharge un fichier sur ta machine.

Fais le tour du serveur. Les dossiers « pub » (public) contiennent souvent ce qu'on a voulu partager vite… et parfois ce qu'on n'aurait jamais dû.`,

  connexion: `Tu as les notes. Quitte ftp avec bye pour retrouver ton terminal, puis lis-les avec cat : le prestataire y cite un compte, la règle de son mot de passe et une vieille clé SSH.

SSH (port 22) ouvre un terminal sur le serveur. Il accepte deux façons de prouver qui tu es : un mot de passe, ou une clé privée, un fichier secret qui remplace le mot de passe (ssh -i fichier). Deux chemins, donc : appliquer la règle du mot de passe, ou récupérer la clé oubliée dans pub/old/ avec get, puis t'en servir. Sur une vraie machine, ssh refuse une clé privée que d'autres peuvent lire (« UNPROTECTED PRIVATE KEY FILE! ») : on la protège d'abord avec chmod 600 deploy_id_ed25519 (inutile ici, CyberLab ne simule pas les droits des fichiers). Le compte deploy fait partie de ton périmètre autorisé.

À la première connexion, ssh affiche l'empreinte du serveur et demande si tu lui fais confiance : réponds yes.`,

  lireFlag: `Tu es sur le serveur : l'invite affiche deploy@srv-sauvegarde. Tes commandes (ls, cat…) s'exécutent maintenant là-bas, avec les droits du compte deploy.

Regarde ce que contient le dossier personnel de deploy. En vrai, tu t'arrêterais à la preuve d'accès, sans rien modifier.`,

  flag: `Tu as le flag. Valide-le avec la commande « submit » suivie du flag (depuis le serveur, ou après exit qui te ramène sur kali).`,
};

export const HINTS = {
  scanner: [
    "Nouvelle cible, même réflexe : nmap découvre les ports ouverts. L'adresse de la machine est dans mission.txt.",
    "Lance nmap -sV sur 10.10.3.10 : -sV affiche le logiciel et la version de chaque service.",
    "Tape exactement : nmap -sV 10.10.3.10",
  ] as [string, string, string],
  ftpAnonyme: [
    "Le port 21 est un serveur FTP. Beaucoup de serveurs FTP acceptent un compte invité, sans vrai mot de passe.",
    "Connecte-toi avec ftp 10.10.3.10. À la question Name, réponds anonymous ; au mot de passe, n'importe quoi (une adresse e-mail, par convention).",
    "Tape exactement : ftp 10.10.3.10 — puis anonymous comme Name, et anonymous comme mot de passe",
  ] as [string, string, string],
  notes: [
    "À l'invite ftp>, ls liste le dossier distant et cd change de dossier. Regarde ce que contient pub/.",
    "Dans pub/ il y a des notes de migration : get les télécharge sur ta machine, dans ton dossier.",
    "Tape exactement : get pub/notes-migration.txt",
  ] as [string, string, string],
  connexion: [
    "Quitte ftp (bye) et lis les notes avec cat : elles citent un compte, la règle de son mot de passe et une vieille clé SSH rangée dans pub/old/.",
    "Deux chemins : applique la règle (Deploy + l'année de la migration + !), ou télécharge la clé (get pub/old/deploy_id_ed25519) et utilise-la avec ssh -i. À la première connexion, réponds yes.",
    "Tape exactement : ssh deploy@10.10.3.10 — puis yes, puis le mot de passe Deploy2023!",
  ] as [string, string, string],
  lireFlag: [
    "Une fois connecté, tes commandes s'exécutent sur le serveur. Liste le dossier personnel de deploy avec ls.",
    "Le flag est dans le fichier flag.txt du dossier personnel de deploy : affiche-le avec cat.",
    "Tape exactement : cat flag.txt",
  ] as [string, string, string],
  flag: [
    "Le flag commence par CYBERLAB{ et finit par }.",
    "Valide-le avec submit suivi du flag entier, accolades comprises.",
    `Tape exactement : submit ${FLAG}`,
  ] as [string, string, string],
};

export const PATH_LABELS = {
  cle: "Ancienne clé SSH oubliée dans le FTP anonyme, toujours autorisée sur le serveur",
  motDePasse: "Mot de passe déduit de la règle écrite dans les notes de migration",
};

export const PATH_CATEGORIES = {
  cle: "Clé SSH oubliée",
  motDePasse: "Mot de passe prévisible",
};

export const DEBRIEF = `Bien joué : tu es entré sur le serveur de sauvegarde du cabinet sans qu'on te donne le moindre accès.

LES FAILLES
Aucune n'est une faille logicielle : ce sont des accès temporaires de la migration que personne n'a refermés.
- L'accès FTP anonyme, ouvert « le temps de la migration », est resté ouvert : n'importe qui pouvait lister et télécharger le dossier pub/.
- Dans pub/, le prestataire a laissé ses notes : le nom du compte de déploiement et la règle de ses mots de passe (Deploy + l'année + !). Un mot de passe qui suit une règle se devine dès qu'on connaît la règle.
- Il y a aussi rangé l'ancienne clé privée SSH de deploy, toujours autorisée sur le serveur : une clé privée est un mot de passe sous forme de fichier, celui qui la possède entre.
- SSH acceptait les mots de passe, et vsftpd accepte les comptes du système (local_enable) : le mot de passe deviné ouvrait aussi le FTP.

L'IMPACT RÉEL
Un serveur de sauvegarde contient tout : comptabilité, dossiers clients, souvent des copies de bases de données. Un attaquant peut les voler discrètement, ou les détruire avant de chiffrer le reste du réseau : les rançongiciels visent d'abord les sauvegardes, pour qu'on ne puisse plus restaurer. Les serveurs oubliés sont des cibles de choix : personne ne les met à jour, personne ne lit leurs journaux.

LES BONNES PRATIQUES
- Refermer tous les accès temporaires à la fin d'une migration, avec une liste de vérification.
- Ne jamais déposer de clé privée ni de mot de passe dans un dossier partagé.
- Retirer les anciennes clés de authorized_keys : une clé se révoque comme un badge.
- Préférer les clés aux mots de passe pour SSH (PasswordAuthentication no) et interdire la connexion directe de root (PermitRootLogin no).
- Pas de mots de passe construits sur une règle (Deploy2023!) : un gestionnaire de mots de passe en génère de vraiment aléatoires.
- Changer aussi le mot de passe du compte sauvegarde, celui du NAS : une fois sur le serveur, l'intrus pouvait le lire dans /etc/cyberlab/passwords. Change-le sur le serveur et dans le NAS en même temps, sinon les sauvegardes de la nuit échouent. (Dans la correction, CyberLab le garde tel quel : son NAS simulé ne connaît que celui-là.)
- Tenir l'inventaire de ses serveurs : on ne protège pas ce qu'on a oublié.

LA SUITE
Deux chemins mènent au flag : si tu n'en as trouvé qu'un, rejoue la mission pour trouver l'autre (bonus d'XP). Puis passe à la correction : tu modifies les fichiers du serveur et CyberLab rejoue les attaques pour vérifier qu'elles ne marchent plus.`;

// --- Phase de correction ---

/** Nouveau mot de passe de deploy du correctif de référence (fictif) : long, sans lien avec l'ancienne règle. */
export const REFERENCE_PASSWORD = "Falaise-Tram-Orbite-73!";

export const VSFTPD_CONF_FIXED = VSFTPD_CONF.replace(
  "# Marc, 06/2023 : ouvert le temps de la migration, à refermer ensuite.\nanonymous_enable=YES\nanon_root=/srv/ftp",
  "# Migration terminée : accès anonyme refermé.\nanonymous_enable=NO",
);

export const SSHD_CONFIG_FIXED = SSHD_CONFIG.replace("#PermitRootLogin prohibit-password", "PermitRootLogin no").replace(
  "# Marc, 06/2023 : mots de passe autorisés le temps de la migration.\nPasswordAuthentication yes",
  "# Connexion par clé uniquement.\nPasswordAuthentication no",
);

export const AUTHORIZED_KEYS_FIXED = `${TEAM_PUBLIC_KEY_LINE}
`;

export const PASSWORDS_FIXED = `${PASSWORDS_HEADER}
${DEPLOY_USER}:${REFERENCE_PASSWORD}
${BACKUP_USER}:${BACKUP_PASSWORD}
`;

export const FIX_FILE_LABELS = {
  vsftpd: "Configuration du serveur FTP (vsftpd)",
  authorizedKeys: "Clés SSH autorisées pour le compte deploy",
  sshd: "Configuration du serveur SSH (sshd)",
  passwords: "Mots de passe des comptes (simulation de passwd)",
};

export const FIX_TESTS = {
  ftpAnonyme: "Se connecter au FTP en anonyme (anonymous ou ftp) et télécharger le contenu de pub/",
  ancienneCle: "Se connecter en SSH avec l'ancienne clé de pub/old/, quel que soit le compte",
  motDePasse: "Deviner un mot de passe avec la règle des notes (Deploy + année + !), en SSH et en FTP, quel que soit le compte",
  ftpSauvegarde: "Le NAS se connecte toujours au FTP avec le compte sauvegarde",
  sshEquipe: "SSH répond et l'équipe se connecte toujours au compte deploy avec sa clé actuelle",
  rootSsh: "Connexion directe de root en SSH interdite (PermitRootLogin no)",
  clesSeulement: "SSH n'accepte plus que les clés (PasswordAuthentication no)",
};

export const FIX_CATEGORIES = {
  ftpAnonyme: "FTP anonyme",
  ftp: "Serveur FTP",
  ssh: "Serveur SSH",
};

export const FIX_EXPLANATION = `Trois accès de la migration à refermer, sans couper ceux dont le cabinet a besoin.

1. Le FTP anonyme : dans vsftpd.conf, écris anonymous_enable=NO (absent ou mal écrit, ce réglage vaut YES). Ne supprime pas le fichier : sans lui, vsftpd ne démarre plus. Garde local_enable=YES : le NAS récupère les archives avec le compte sauvegarde.
2. L'ancienne clé : dans authorized_keys, supprime la ligne deploy@ancien-serveur, et seulement elle : la clé equipe-it@poste-admin est celle de l'équipe actuelle. Changer le commentaire en fin de ligne ne sert à rien : sshd ne regarde que la clé.
3. Le mot de passe de deploy : la règle était écrite dans les notes, il est grillé. Change-le dans /etc/cyberlab/passwords (ici, ce fichier remplace la commande passwd) pour un mot de passe long, sans « Deploy », « sauvegarde » ni année, même déguisés (D3pl0y, Déploy…). Désactiver les mots de passe dans sshd_config ne suffit pas : vsftpd accepte aussi les comptes du système, deploy pourrait encore se connecter en FTP et télécharger ses fichiers.
4. En bonus : PasswordAuthentication no (SSH par clé uniquement) et PermitRootLogin no dans sshd_config. Ne supprime pas sshd_config (sshd ne démarrerait plus), et attention aux blocs « Match » en fin de fichier : ils peuvent rouvrir ce que tu as fermé, CyberLab les compte au pire.

Dans une vraie entreprise, on vérifierait aussi dans les journaux (/var/log/auth.log, /var/log/vsftpd.log) si quelqu'un a déjà utilisé ces accès, et on supprimerait le dossier pub/old/.`;
