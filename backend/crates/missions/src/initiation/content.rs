//! Textes de la mission, tels que le joueur les lit.

pub(super) const TITLE: &str = "Premier contact";

pub(super) const SUMMARY: &str = "Ta toute première mission : explorer le site d'une petite agence web et trouver comment entrer dans son espace d'administration.";

pub(super) const READ_ORDER_LABEL: &str = "Lire ton ordre de mission";
pub(super) const READ_ORDER_GUIDE: &str = "Avant toute chose, un pentesteur lit son ordre de mission. Ce document dit ce que tu as le droit de tester (le périmètre) et ce que tu cherches. Sans autorisation écrite, tester un système est illégal : c'est ce qui sépare un professionnel d'un pirate.

Ton terminal est une machine Linux. La commande « cat » affiche le contenu d'un fichier. Ton fichier s'appelle mission.txt et il se trouve déjà dans ton dossier personnel.";
pub(super) const READ_ORDER_HINTS: [&str; 3] = [
    "Ton ordre de mission est un fichier texte dans ton dossier personnel. Quelle commande permet d'afficher le contenu d'un fichier ?",
    "La commande « ls » liste les fichiers du dossier courant, et « cat » en affiche le contenu. Le fichier s'appelle mission.txt.",
    "Tape exactement : cat mission.txt",
];

pub(super) const SCAN_LABEL: &str = "Scanner la machine cible";
pub(super) const SCAN_GUIDE: &str = "Tu connais maintenant l'adresse de la cible : 10.10.0.10. Mais que fait cette machine ? Un ordinateur offre des services (un site web, un accès à distance...) et chacun écoute sur une « porte » numérotée, appelée port.

Un scan de ports consiste à frapper à chaque porte pour voir lesquelles s'ouvrent. C'est la première étape d'un vrai test d'intrusion : on ne peut pas attaquer ce qu'on ne connaît pas. L'outil de référence s'appelle nmap. Ne le lance que sur des machines que tu as le droit de tester, ce qui est le cas ici.";
pub(super) const SCAN_HINTS: [&str; 3] = [
    "Tu cherches les services qui tournent sur la cible. L'outil de référence pour découvrir les ports ouverts s'appelle nmap, et tu peux lire « man nmap ».",
    "nmap s'utilise simplement avec l'adresse IP de la cible, celle donnée dans ton ordre de mission.",
    "Tape exactement : nmap 10.10.0.10",
];

pub(super) const VISIT_LABEL: &str = "Afficher la page d'accueil du site";
pub(super) const VISIT_GUIDE: &str = "Le scan a révélé un port 80 ouvert : c'est un serveur web, celui du site de Studio Pixel. Ton navigateur affiche une jolie page, mais derrière elle il y a du code HTML, le « code source » de la page. Ce code est envoyé tel quel à tous les visiteurs, y compris ce que les développeurs y ont laissé par oubli.

Dans le terminal, la commande « curl » joue le rôle d'un navigateur sans interface : elle demande une page et t'affiche le code brut. Lis-le attentivement, ligne par ligne, y compris les commentaires (ils sont écrits entre <!-- et -->).";
pub(super) const VISIT_HINTS: [&str; 3] = [
    "Le port 80 est un serveur web. Il te faut un outil qui demande une page web et en affiche le contenu, comme le ferait un navigateur.",
    "Utilise « curl » suivi de l'adresse du site (http://...). Une fois la page affichée, cherche ce qui ressemble à du texte caché dans le code.",
    "Tape exactement : curl http://10.10.0.10/",
];

pub(super) const LOG_IN_LABEL: &str = "Te connecter à l'espace d'administration";
pub(super) const LOG_IN_GUIDE: &str = "Tu as vu quelque chose d'intéressant dans le code de la page : un commentaire oublié par un développeur, avec un compte de test. Un commentaire HTML n'est pas affiché à l'écran, mais il reste lisible par n'importe qui qui regarde le code source. C'est une fuite d'information, et c'est une faille réelle, très courante.

Il reste à essayer ces identifiants sur la page de connexion (/login). Un formulaire envoie ses champs avec la méthode POST. Avec curl, l'option -d permet d'envoyer des données de formulaire. Tu es autorisé à tester ce compte : il fait partie du périmètre de ta mission.";
pub(super) const LOG_IN_HINTS: [&str; 3] = [
    "Le code de la page contient un commentaire qui n'est pas censé être vu. Relis-le : il t'indique un compte et où l'utiliser (la page /login).",
    r#"Pour envoyer un formulaire avec curl, utilise l'option -d suivie de "champ=valeur&champ2=valeur2". Les champs du formulaire sont user et pass. Adresse : http://10.10.0.10/login"#,
    r#"Tape exactement : curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login"#,
];

pub(super) const FLAG_LABEL: &str = "Valider le flag";
pub(super) const FLAG_GUIDE: &str = "Bravo, tu es dans l'espace d'administration ! Tu y trouves une ligne qui commence par CYBERLAB{ : c'est le flag, la preuve de ton succès. En situation réelle, ce serait une capture d'écran ou un extrait de rapport montrant ce que tu as pu atteindre.

Valide-le avec la commande « submit » suivie du flag, pour terminer la mission.";
pub(super) const FLAG_HINTS: [&str; 3] = [
    "Le flag est dans la page que tu as obtenue après ta connexion. Il commence par CYBERLAB{.",
    "Pour valider, utilise la commande « submit » suivie du flag entier, accolades comprises.",
    "Tape exactement : submit CYBERLAB{premier_contact_reussi}",
];

pub(super) const PATH_LABEL: &str = "Identifiants oubliés dans un commentaire HTML";
pub(super) const PATH_CATEGORY: &str = "Fuite d'information";
