/** Mission « Transformer des données » (parcours Bases Linux, 5) : empreintes et export CSV, sans attaque. */

export const HOST_IP = "10.10.14.10";
export const HOSTNAME = "poste-admin";
export const HOME = "/home/recrue";

/** Livraison téléchargée : le dossier, et le seul fichier abîmé pendant le téléchargement (la réponse). */
export const DOWNLOADS = `${HOME}/telechargements`;
export const CORRUPTED = "coupe-aa.pdf";
export const FLAG = CORRUPTED;
export const CORRUPTED_PATH = `${DOWNLOADS}/${CORRUPTED}`;
export const SUMS_NAME = "SHA256SUMS";

/** Fichiers de la livraison, dans l'ordre de la liste d'empreintes publiée par le bureau d'études. */
export const PACKAGE = [
  "lisez-moi.txt",
  "note-de-calcul.pdf",
  "plan-fondations.pdf",
  "plan-rdc.pdf",
  "plan-etage.pdf",
  CORRUPTED,
  "details-ferraillage.pdf",
  "maquette.ifc",
];
/** Fichiers mis à jour entre l'indice B (la sauvegarde du NAS) et l'indice C (la livraison du jour). */
export const UPDATED = ["lisez-moi.txt", "note-de-calcul.pdf", "plan-rdc.pdf", "plan-etage.pdf", "maquette.ifc"];

/** Dépôt du bureau d'études (HTTP), et sauvegarde de la livraison précédente sur le NAS. */
export const DEPOT_IP = "203.0.113.40";
export const DEPOT_HOST = "depot.structura.test";
export const DEPOT_DIR = "/livraisons/tilleuls-indice-c/";
export const DEPOT_URL = `http://${DEPOT_HOST}${DEPOT_DIR}`;
export const NAS_DIR = "/mnt/nas/projets/tilleuls/structura-indice-b";

export const EXPORT_PATH = `${HOME}/export/clients.csv`;
/** Liste de diffusion demandée (une adresse par ligne). */
export const LIST_PATH = `${HOME}/liste-diffusion.txt`;
/** Compte rendu de la vérification des empreintes demandé (sortie de sha256sum -c). */
export const REPORT_PATH = `${HOME}/verification.txt`;
export const TICKET_PATH = `${HOME}/ticket.txt`;

export const TICKET_TXT = `TICKET #2452 - Livraison Structura et lettre d'information
Demandé par : Sophie Marchand (gérante)
Assigné à   : toi (administration)

Bonjour,

Deux choses aujourd'hui.

1. Le bureau d'études Structura nous a livré les plans de la Résidence
   des Tilleuls (indice C). Je les ai téléchargés dans ~/telechargements,
   avec la liste des empreintes SHA256 qu'ils publient (SHA256SUMS).
   Le téléchargement a eu un raté : avant d'envoyer les plans au
   chantier, vérifie-les tous et garde le compte rendu complet de la
   vérification dans ~/verification.txt. Remplace le fichier abîmé par
   une copie intacte : le dépôt de Structura est ici
     ${DEPOT_URL}
   et l'indice B de la livraison est sauvegardé sur le NAS, dans
     ${NAS_DIR}

2. Pour la lettre d'information de janvier, il me faut la liste de
   diffusion : l'adresse e-mail de chaque client qui a accepté de la
   recevoir (colonne lettre_info = oui), en minuscules, une par ligne,
   sans doublon, dans ~/liste-diffusion.txt. L'export du logiciel de
   facturation est dans ~/export/clients.csv (attention, il a été
   rempli à la main, certaines adresses ont été collées avec un
   « mailto: » devant).

Quand c'est fait, réponds au ticket avec le nom du fichier qui était
abîmé :  submit <nom du fichier>

Merci !
Sophie
`;

/** Réponse de `submit` avant le travail (Ruling P7-R31) : la même pour un bon et un mauvais nom. */
export const SUBMIT_GATE =
  "(CyberLab) Sophie attend d'abord le compte rendu de la vérification (~/verification.txt) et la livraison remplacée par une copie intacte : réponds une fois les deux faits.";

/**
 * Réponse de `submit` quand la livraison a été remplacée avant d'avoir été vérifiée (Ruling P7-R34) : le fichier
 * abîmé n'a jamais été identifié ; la même pour tout nom.
 */
export const SUBMIT_GATE_BLIND =
  "(CyberLab) La livraison a été remplacée avant d'avoir été vérifiée : aucun compte rendu de sha256sum -c enregistré dans ~/verification.txt ne montre le fichier abîmé. Sophie veut le nom trouvé ainsi sur la livraison reçue : recommence la mission (« Recommencer ») et enregistre la vérification avant de remplacer.";

export const TITLE = "Transformer des données";

export const SUMMARY =
  "Une livraison de plans abîmée au téléchargement et un export de clients en vrac : vérifie les fichiers avec sha256sum, remplace celui qui est abîmé, et tire une liste propre du CSV avec awk, sed, tr et sort.";

export const BRIEFING = `Tu es l'administrateur d'Atelier Lumen, sur ton poste d'administration (poste-admin, 10.10.14.10). Sophie t'a ouvert un ticket, dans ton dossier personnel : une livraison de plans à vérifier, et une liste d'adresses à tirer d'un export.

Pas d'attaque ici : tu travailles sur des données. Deux idées à retenir. Une empreinte (SHA256) est un résumé d'un fichier : le moindre caractère changé donne une empreinte complètement différente, ce qui permet de vérifier qu'un fichier est intact. Et sous Linux, des petites commandes enchaînées par des tubes (awk, sed, tr, sort…) transforment un fichier de données en ce dont tu as besoin, sans tableur.

Lis le ticket, puis suis les objectifs. Tu peux demander un indice à tout moment.`;

export const OBJECTIVE_LABELS = {
  ticket: "Lire le ticket de Sophie",
  verifier: "Vérifier les empreintes de la livraison dans ~/verification.txt",
  reparer: "Remplacer le fichier abîmé par une copie intacte",
  liste: "Tirer la liste de diffusion de l'export dans ~/liste-diffusion.txt",
  flag: "Répondre au ticket avec le nom du fichier abîmé",
};

export const GUIDES = {
  ticket: `Le ticket de Sophie est un fichier texte de ton dossier personnel : « cat ticket.txt » l'affiche.`,

  verifier: `« sha256sum fichier » calcule l'empreinte SHA256 d'un fichier : 64 caractères hexadécimaux, toujours les mêmes pour le même contenu. Le bureau d'études publie la liste des empreintes de ses fichiers dans SHA256SUMS (« cat ~/telechargements/SHA256SUMS ») : une ligne par fichier, l'empreinte puis le nom.

Comparer 8 empreintes de 64 caractères à l'œil, c'est long et risqué. « sha256sum -c SHA256SUMS » le fait pour toi : il recalcule l'empreinte de chaque fichier de la liste et écrit « OK » ou « FAILED ». Les noms de la liste sont relatifs : lance-le depuis le dossier des fichiers (« cd ~/telechargements »).

Vérifie la livraison telle que tu l'as reçue, avant de remplacer quoi que ce soit : c'est ce compte rendu qui dit quel fichier était abîmé (la réponse au ticket). Sophie veut le compte rendu complet dans ~/verification.txt : « > ~/verification.txt » l'enregistre, ou « | tee ~/verification.txt » l'enregistre tout en l'affichant.`,

  reparer: `Un fichier dont l'empreinte ne correspond pas est abîmé (ou modifié) : il faut en retrouver une copie intacte, dont l'empreinte est celle de la liste. Deux sources :
- le dépôt de Structura, d'où le fichier vient : « curl ${DEPOT_URL} » liste ses fichiers, et « curl adresse > fichier » enregistre ce qu'il télécharge ;
- la sauvegarde de l'indice B, sur le NAS (${NAS_DIR}). Attention, certains fichiers ont changé entre l'indice B et l'indice C : « cat ~/telechargements/lisez-moi.txt » dit lesquels. Avant de copier (cp), vérifie l'empreinte de la copie avec « sha256sum ».

Le compte rendu sait déjà quels fichiers sont à remplacer : « grep FAILED ~/verification.txt | cut -d: -f1 » en donne les noms, un par ligne. xargs transforme une telle liste en arguments d'une commande : avec -I{}, il lance la commande une fois par nom, en remplaçant {} par le nom.
- grep FAILED ~/verification.txt | cut -d: -f1 | xargs -I{} sha256sum ${NAS_DIR}/{} : l'empreinte de la copie de sauvegarde de chaque fichier abîmé, à comparer à la liste ;
- grep FAILED ~/verification.txt | cut -d: -f1 | xargs -I{} cp ${NAS_DIR}/{} ~/telechargements/ : les copie toutes d'un coup.

Puis relance « sha256sum -c SHA256SUMS » dans ~/telechargements : tout doit être « OK ».`,

  liste: `L'export ~/export/clients.csv est un fichier CSV : une ligne par client, des colonnes séparées par des points-virgules. « head -3 » montre l'en-tête (les noms des colonnes) et les premières lignes. Il faut, pour les clients dont la colonne lettre_info vaut oui, l'adresse e-mail, nettoyée.

Construis un tube, une étape à la fois (ajoute « | head » pour regarder le résultat) :
1. awk -F';' '$6 == "oui" {print $4}' : -F';' découpe les lignes sur les points-virgules ; la condition garde les clients d'accord, print n'affiche que la 4e colonne (l'adresse). Autre façon : grep ';oui$' puis cut -d';' -f4.
2. sed 's/^mailto://' : remplace (s) « mailto: » en début de ligne (^) par rien.
3. tr 'A-Z' 'a-z' : change chaque majuscule en minuscule.
4. sort -u : trie et retire les doublons (une même adresse écrite deux fois, avec des majuscules différentes, devient identique à l'étape 3).

Enregistre le résultat avec « > ~/liste-diffusion.txt », puis vérifie : « wc -l » compte les adresses, « grep -c mailto » doit répondre 0.`,

  flag: `Le compte rendu de la vérification (~/verification.txt) donne le nom du fichier qui était abîmé. Réponds au ticket avec « submit » suivi de ce nom, tel qu'il est écrit (avec son extension).`,
};

export const HINTS = {
  ticket: [
    "Le ticket est un fichier de ton dossier personnel. Quelle commande affiche le contenu d'un fichier ?",
    "« ls » liste ton dossier, « cat » affiche un fichier. Le ticket s'appelle ticket.txt.",
    "Tape exactement : cat ticket.txt",
  ] as [string, string, string],
  verifier: [
    "La liste SHA256SUMS donne l'empreinte attendue de chaque fichier ; sha256sum sait la comparer à celle du fichier, avec l'option -c, depuis le dossier des fichiers.",
    "Dans ~/telechargements, « sha256sum -c SHA256SUMS » vérifie tout ; « | tee ~/verification.txt » enregistre le compte rendu en l'affichant.",
    `Tape exactement : cd ~/telechargements && sha256sum -c ${SUMS_NAME} | tee ~/verification.txt`,
  ] as [string, string, string],
  reparer: [
    "Le compte rendu dit quel fichier est « FAILED ». Il en existe une copie intacte sur le dépôt de Structura (« curl adresse > fichier »), et une dans la sauvegarde du NAS, inchangée depuis l'indice B (lisez-moi.txt le dit).",
    `« grep FAILED ~/verification.txt | cut -d: -f1 » donne le nom des fichiers abîmés ; « | xargs -I{} cp ${NAS_DIR}/{} ~/telechargements/ » copie la sauvegarde de chacun. Puis vérifie de nouveau avec sha256sum -c.`,
    `Tape exactement : grep FAILED ~/verification.txt | cut -d: -f1 | xargs -I{} cp ${NAS_DIR}/{} ~/telechargements/`,
  ] as [string, string, string],
  liste: [
    "Il faut garder les clients dont la 6e colonne vaut oui, en extraire la 4e (l'adresse), retirer « mailto: », passer en minuscules et retirer les doublons. awk, sed, tr et sort savent chacun faire une de ces étapes.",
    `awk -F';' '$6 == "oui" {print $4}' ~/export/clients.csv | sed 's/^mailto://' | tr 'A-Z' 'a-z' | sort -u — ajoute « > ~/liste-diffusion.txt » à la fin pour l'enregistrer.`,
    `Tape exactement : awk -F';' '$6 == "oui" {print $4}' ~/export/clients.csv | sed 's/^mailto://' | tr 'A-Z' 'a-z' | sort -u > ~/liste-diffusion.txt`,
  ] as [string, string, string],
  flag: [
    "La réponse est le nom du fichier qui était abîmé, tel que sha256sum -c l'a écrit dans ~/verification.txt.",
    "« grep FAILED ~/verification.txt » le retrouve. Réponds avec « submit » suivi du nom seul, extension comprise.",
    `Tape exactement : submit ${FLAG}`,
  ] as [string, string, string],
};

export const PATH_LABELS = {
  depot: "Fichier abîmé téléchargé de nouveau depuis le dépôt du bureau d'études",
  sauvegarde: "Copie intacte retrouvée dans la sauvegarde du NAS",
};

export const PATH_CATEGORIES = {
  depot: "Nouveau téléchargement",
  sauvegarde: "Restauration depuis une sauvegarde",
};

export const DEBRIEF = `Bien joué : les plans partent au chantier intacts, et Sophie a sa liste de diffusion.

CE QUE TU AS APPRIS
- Une empreinte (sha256sum) résume un fichier : un seul caractère changé donne une empreinte totalement différente. Une liste d'empreintes publiée (SHA256SUMS) permet de vérifier tout un téléchargement d'un coup : sha256sum -c, lancé depuis le dossier des fichiers.
- Après une réparation, on vérifie de nouveau : une copie n'est intacte que si son empreinte est celle de la liste. La sauvegarde de l'indice B avait d'autres versions de plusieurs fichiers : seule l'empreinte dit lequel peut servir.
- Transformer des données : awk -F';' découpe des colonnes et filtre des lignes ; cut -d';' -f4 extrait une colonne ; sed 's/avant/après/' remplace ; tr 'A-Z' 'a-z' change des caractères un à un ; sort -u trie et retire les doublons. Chaque étape se vérifie avec | head avant d'ajouter la suivante.
- xargs transforme une liste en arguments : grep FAILED … | cut -d: -f1 | xargs -I{} cp sauvegarde/{} . lance une copie par fichier abîmé ; ls | xargs sha256sum calcule l'empreinte de chaque fichier listé.

SUR UN VRAI SYSTÈME
Les distributions Linux, les logiciels et les images disques publient leurs empreintes (SHA256SUMS), souvent signées avec GPG (SHA256SUMS.gpg) : l'empreinte prouve que le fichier est intact, la signature prouve que la liste vient bien de l'éditeur. Un fichier modifié par un intermédiaire malveillant aurait, lui aussi, une empreinte qui ne correspond pas : c'est la même vérification qui protège d'un téléchargement abîmé et d'un logiciel piégé. MD5 et SHA-1 ne suffisent plus pour la sécurité (on sait fabriquer deux fichiers de même empreinte) : préfère SHA-256.

Les exports « remplis à la main » sont la règle : majuscules au hasard, doublons, préfixes collés, espaces en trop. Avant d'envoyer une lettre d'information, une liste propre et sans doublon évite d'écrire deux fois au même client, et le consentement (colonne lettre_info) est une obligation (RGPD).

COMMANDES À RETENIR
  sha256sum fichier                   l'empreinte d'un fichier
  sha256sum -c SHA256SUMS             vérifier une liste d'empreintes
  curl adresse > fichier              télécharger dans un fichier
  awk -F';' '$6 == "oui" {print $4}'  filtrer et extraire des colonnes
  sed 's/^mailto://'                  remplacer un motif
  tr 'A-Z' 'a-z'                      tout en minuscules
  sort -u                             trier sans doublon
  … | xargs -I{} cp source/{} .       une commande pour chaque élément d'une liste

LA SUITE
Deux façons de retrouver une copie intacte : la télécharger de nouveau depuis le dépôt, ou la restaurer depuis la sauvegarde du NAS après avoir vérifié son empreinte. Si tu n'en as suivi qu'une, rejoue la mission pour essayer l'autre (bonus d'XP).`;
