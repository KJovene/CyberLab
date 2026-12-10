export const TARGET_IP = "10.10.1.10";
export const ATTACKER_IP = "10.10.1.2";
export const TARGET_HOSTNAME = "www.boulangerie-martin.local";
export const FLAG = "CYBERLAB{fournil_grand_ouvert}";

/** Compte d'installation jamais changé (donné par LISEZMOI.txt). */
export const DEFAULT_USER = "admin";
export const DEFAULT_PASSWORD = "admin123";
/** Compte du boulanger (donné, avec le précédent, par la sauvegarde exposée). */
export const OWNER_USER = "martin";
export const OWNER_PASSWORD = "Chouquette1987";

export const INDEX_PATH = "/var/www/html/index.html";
export const ROBOTS_PATH = "/var/www/html/robots.txt";
export const GESTION_INDEX_PATH = "/var/www/html/gestion/index.html";
export const README_PATH = "/var/www/html/gestion/LISEZMOI.txt";
export const BACKUP_PATH = "/var/www/html/sauvegardes/site-config.bak";
export const USERS_PATH = "/etc/webapp/users.conf";
export const APACHE_CONF_PATH = "/etc/apache2/apache2.conf";
export const SITE_CONF_PATH = "/etc/apache2/sites-enabled/000-default.conf";

/** Adresses web des fichiers exposés. */
export const README_URL = "/gestion/LISEZMOI.txt";
export const BACKUP_URL = "/sauvegardes/site-config.bak";
export const LOGIN_URL = "/gestion/connexion.php";

export const MISSION_TXT = `ORDRE DE MISSION - Boulangerie Martin
=====================================

Bonjour,

Je m'appelle Paul Martin, je suis boulanger. Mon neveu Julien m'a
installé un site pour que mes clients commandent leur pain en ligne et
le retirent en boutique. Un client m'a dit que « n'importe qui pourrait
entrer dans la partie gestion ». Ça m'inquiète.

Je t'AUTORISE, par écrit, à tester mon site pour vérifier. Tu ne testes
rien d'autre : sans autorisation, c'est une intrusion, et c'est puni
par la loi.

PÉRIMÈTRE AUTORISÉ
  Une seule machine : www.boulangerie-martin.local (10.10.1.10)
  Tout le reste est hors limites.

OBJECTIF
  Entrer dans l'espace de gestion du site sans qu'on te donne de mot
  de passe, et rapporter le flag CYBERLAB{...} qu'il contient.
  Ensuite, aide-moi à réparer ce qui doit l'être.

Merci !
-- Paul Martin, Boulangerie Martin
`;

export const HOSTS_FILE = `127.0.0.1 localhost
10.10.1.2 kali
10.10.1.10 ${TARGET_HOSTNAME}
`;

export const BACKUP_COMMENT = "<!-- Julien : copie de la config dans /sauvegardes/ en attendant la clé USB -->";

export const INDEX_HTML = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <title>Boulangerie Martin - Pains et viennoiseries</title>
</head>
<body>
  <header>
    <h1>Boulangerie Martin</h1>
    <p>Pains au levain, viennoiseries pur beurre et gâteaux du dimanche.</p>
  </header>
  <main>
    <h2>Commandez en ligne, retirez en boutique</h2>
    <ul>
      <li>Baguette tradition : 1,30 €</li>
      <li>Pain de campagne au levain : 4,20 €</li>
      <li>Croissant pur beurre : 1,20 €</li>
    </ul>
    <p>Ouvert du mardi au dimanche, de 7 h à 19 h 30.</p>
    <p>Commandes : commandes@boulangerie-martin.local</p>
  </main>
  <footer>
    <p>Boulangerie Martin - depuis 1987</p>
    ${BACKUP_COMMENT}
  </footer>
</body>
</html>
`;

export const ROBOTS_TXT = `User-agent: *
Disallow: /gestion/
`;

export const GESTION_INDEX_HTML = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><title>Boulangerie Martin - Gestion</title></head>
<body>
  <h1>Espace de gestion</h1>
  <form method="POST" action="/gestion/connexion.php">
    <label>Identifiant <input type="text" name="identifiant"></label>
    <label>Mot de passe <input type="password" name="motdepasse"></label>
    <button type="submit">Entrer</button>
  </form>
  <!-- GestiBoutique 2.3 - notes d'installation : voir LISEZMOI.txt -->
</body>
</html>
`;

export const README_TXT = `GestiBoutique 2.3 - Notes d'installation
========================================

Installation faite par Julien le 02/03/2025.

1. Site en ligne sur www.boulangerie-martin.local
2. Espace de gestion : http://www.boulangerie-martin.local/gestion/
3. Identifiants d'installation : ${DEFAULT_USER} / ${DEFAULT_PASSWORD}
   -> À CHANGER dès la première connexion !
4. Comptes dans /etc/webapp/users.conf (une ligne par compte)

Penser à supprimer ce fichier après l'installation.
`;

export const BACKUP_BAK = `; Configuration du site Boulangerie Martin
; Copie de sauvegarde avant la mise à jour du 14/03/2025

[site]
nom = Boulangerie Martin
adresse_web = http://www.boulangerie-martin.local
email_commandes = commandes@boulangerie-martin.local
retrait_en_boutique = oui

[gestion]
; copie de /etc/webapp/users.conf
compte_installation = ${DEFAULT_USER}:${DEFAULT_PASSWORD}
compte_patron = ${OWNER_USER}:${OWNER_PASSWORD}
`;

export const USERS_HEADER = "# Comptes de l'espace de gestion (une ligne par compte : utilisateur:mot de passe)";

export const USERS_CONF = `${USERS_HEADER}
${DEFAULT_USER}:${DEFAULT_PASSWORD}
${OWNER_USER}:${OWNER_PASSWORD}
`;

/** Extrait d'apache2.conf d'Ubuntu (non modifiable) : Indexes est actif par défaut pour tout /var/www/. */
export const APACHE_CONF = `# apache2.conf (extrait) - Ubuntu 22.04

<Directory />
	Options FollowSymLinks
	AllowOverride None
	Require all denied
</Directory>

<Directory /var/www/>
	Options Indexes FollowSymLinks
	AllowOverride None
	Require all granted
</Directory>
`;

export const SITE_CONF = `<VirtualHost *:80>
	ServerName ${TARGET_HOSTNAME}
	ServerAdmin webmaster@boulangerie-martin.local
	DocumentRoot /var/www/html

	# Julien : liste des fichiers activée pour récupérer les sauvegardes depuis le navigateur
	<Directory /var/www/html/sauvegardes>
		Options +Indexes
	</Directory>

	ErrorLog \${APACHE_LOG_DIR}/error.log
	CustomLog \${APACHE_LOG_DIR}/access.log combined
</VirtualHost>
`;

export const LOGIN_FAILED_HTML = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><title>Boulangerie Martin - Gestion</title></head>
<body>
  <h1>Espace de gestion</h1>
  <p>Identifiant ou mot de passe incorrect.</p>
  <a href="/gestion/">Réessayer</a>
</body>
</html>
`;

export function dashboardHtml(user: string): string {
  return `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><title>Boulangerie Martin - Tableau de bord</title></head>
<body>
  <h1>Tableau de bord</h1>
  <p>Bonjour ${user}.</p>
  <ul>
    <li>Commandes à préparer pour demain : 14</li>
    <li>Clients inscrits : 312</li>
  </ul>
  <p>Flag : ${FLAG}</p>
</body>
</html>
`;
}

export const TITLE = "La boulangerie en ligne";

export const SUMMARY =
  "Le site de commandes d'une boulangerie de quartier : trouve son espace de gestion caché et ce que son installateur a laissé traîner sur le serveur.";

export const BRIEFING = `Paul Martin, boulanger, a fait installer un site de commandes en ligne par son neveu. Un client lui a dit que n'importe qui pourrait entrer dans la partie « gestion ». Il t'autorise par écrit à tester une seule machine : www.boulangerie-martin.local (10.10.1.10).

Cette fois, pas de mot de passe dans la page d'accueil. Tu vas apprendre où les sites laissent fuiter des informations sans le vouloir : le fichier robots.txt, les notes d'installation oubliées, et les dossiers dont le serveur affiche la liste des fichiers.

Ton ordre de mission est dans mission.txt. Suis les objectifs un par un ; deux chemins différents mènent au flag. Et souviens-toi : on ne teste que ce qu'on a le droit de tester.`;

export const OBJECTIVE_LABELS = {
  scanner: "Scanner la machine cible",
  visiter: "Afficher la page d'accueil du site",
  gestion: "Trouver l'espace de gestion caché",
  identifiants: "Trouver des identifiants oubliés sur le serveur",
  connexion: "Te connecter à l'espace de gestion",
  flag: "Valider le flag",
};

export const GUIDES = {
  scanner: `Nouvelle mission, nouvelle cible. Commence comme un pro : lis ton ordre de mission (cat mission.txt), il fixe ton périmètre, puis découvre ce que fait la machine.

Tu connais déjà nmap : il frappe à chaque porte (port) pour voir lesquelles s'ouvrent. Avec l'option -sV, il essaie aussi de reconnaître le logiciel qui répond et sa version : une information précieuse pour la suite.`,

  visiter: `Le port 80 est ouvert : c'est le site de la boulangerie, servi par Apache, l'un des serveurs web les plus répandus au monde.

Affiche sa page d'accueil avec curl et lis tout le code, commentaires compris (entre <!-- et -->). Tu peux utiliser l'adresse IP ou le nom www.boulangerie-martin.local : ton fichier /etc/hosts fait le lien entre les deux.`,

  gestion: `La page d'accueil ne montre aucun lien vers la partie « gestion ». Pourtant, beaucoup de sites publient un petit fichier à la racine, robots.txt, qui dit aux moteurs de recherche (Google…) les pages à ne pas indexer.

Le piège : ce fichier est public. En voulant cacher une page aux moteurs de recherche, on la signale à tout le monde. Lire robots.txt est l'un des premiers réflexes d'un pentesteur.`,

  identifiants: `Tu as trouvé le formulaire de connexion. Il te manque des identifiants, et deviner au hasard n'est pas une méthode : cherche plutôt ce que l'installateur a oublié sur le serveur.

Lis le code de la page de connexion : un commentaire cite un fichier de notes d'installation. Ce genre de fichier (LISEZMOI, README, INSTALL) contient souvent les identifiants de départ. Autre piste : la page d'accueil parlait d'un dossier de sauvegardes. Quand un dossier n'a pas de page d'index, Apache peut afficher la liste de ses fichiers (« Index of »). Deux chemins, à toi de choisir.`,

  connexion: `Tu as des identifiants. Il reste à les envoyer au formulaire, comme dans l'initiation, mais cette fois lis bien le formulaire : l'attribut action dit à quelle adresse envoyer les données, et les attributs name donnent le nom exact de chaque champ.

Avec curl, l'option -d envoie les champs en POST : -d "champ1=valeur1&champ2=valeur2". Ces comptes font partie de ton périmètre autorisé.`,

  flag: `Tu es dans l'espace de gestion : commandes, clients… et le flag. En vrai, tu t'arrêterais là et tu le noterais dans ton rapport, sans rien modifier.

Valide-le avec la commande « submit » suivie du flag.`,
};

export const HINTS = {
  scanner: [
    "Comme dans l'initiation : l'outil qui découvre les ports ouverts d'une machine s'appelle nmap. L'adresse de la cible est dans mission.txt.",
    "Lance nmap sur 10.10.1.10. Ajoute -sV si tu veux voir les versions des logiciels.",
    "Tape exactement : nmap -sV 10.10.1.10",
  ] as [string, string, string],
  visiter: [
    "Le port 80 est un serveur web : demande-lui sa page d'accueil avec curl.",
    "curl suivi de l'adresse du site : http://10.10.1.10/ (ou http://www.boulangerie-martin.local/).",
    "Tape exactement : curl http://10.10.1.10/",
  ] as [string, string, string],
  gestion: [
    "Les sites indiquent aux moteurs de recherche ce qu'ils ne doivent pas indexer dans un fichier standard placé à la racine du site.",
    "Ce fichier s'appelle robots.txt : affiche http://10.10.1.10/robots.txt et regarde la ligne Disallow, puis visite le chemin qu'elle donne.",
    "Tape exactement : curl http://10.10.1.10/gestion/",
  ] as [string, string, string],
  identifiants: [
    "Relis le code de la page /gestion/ : un commentaire HTML cite un fichier laissé par l'installateur.",
    "Le fichier LISEZMOI.txt est dans le même dossier que le formulaire : http://10.10.1.10/gestion/LISEZMOI.txt (autre piste : le dossier /sauvegardes/ cité sur la page d'accueil).",
    "Tape exactement : curl http://10.10.1.10/gestion/LISEZMOI.txt",
  ] as [string, string, string],
  connexion: [
    "Le formulaire de /gestion/ envoie ses données à l'adresse de son attribut action, avec les champs nommés par les attributs name.",
    "Envoie identifiant et motdepasse en POST avec curl -d, à l'adresse http://10.10.1.10/gestion/connexion.php.",
    'Tape exactement : curl -d "identifiant=admin&motdepasse=admin123" http://10.10.1.10/gestion/connexion.php',
  ] as [string, string, string],
  flag: [
    "Le flag est dans la page obtenue après ta connexion. Il commence par CYBERLAB{.",
    "Pour valider, utilise la commande « submit » suivie du flag entier, accolades comprises.",
    `Tape exactement : submit ${FLAG}`,
  ] as [string, string, string],
};

export const PATH_LABELS = {
  defaut: "Identifiants d'installation jamais changés, donnés par un LISEZMOI.txt oublié",
  sauvegarde: "Sauvegarde de configuration exposée par la liste des fichiers d'Apache",
};

export const PATH_CATEGORIES = {
  defaut: "Identifiants par défaut",
  sauvegarde: "Sauvegarde exposée",
};

export const DEBRIEF = `Bien joué : tu es entré dans l'espace de gestion de la boulangerie sans qu'on te donne le moindre mot de passe.

LES FAILLES
Aucune n'est spectaculaire : ce sont des oublis, et c'est ce qui les rend si fréquentes.
- robots.txt annonçait à tout le monde l'adresse de l'espace de gestion (/gestion/). Ce fichier n'est pas une protection : il est public.
- Les notes d'installation (LISEZMOI.txt) sont restées en ligne, avec les identifiants de départ admin / admin123… qui n'ont jamais été changés.
- Une copie de la configuration a été rangée dans /sauvegardes/, un dossier public sans page d'index : Apache en affichait la liste des fichiers (« Index of »), et la copie contenait les mots de passe des comptes.

L'IMPACT RÉEL
Avec l'espace de gestion, un inconnu voit les commandes et les données des 312 clients, peut annuler des commandes, modifier les prix ou piéger le site pour attaquer ses visiteurs. Des robots parcourent Internet en permanence à la recherche de robots.txt bavards, de fichiers .bak et de pages « Index of » : un oubli de ce genre est trouvé en quelques jours, parfois en quelques heures.

LES BONNES PRATIQUES
- Changer tout mot de passe par défaut dès l'installation, et supprimer les comptes d'installation inutiles.
- Supprimer les notes d'installation et ne jamais laisser de sauvegarde dans un dossier publié par le serveur web.
- Désactiver la liste des fichiers d'Apache (Options -Indexes) : sous Ubuntu, elle est active par défaut.
- Ne pas compter sur robots.txt pour cacher une page : une page sensible se protège par une vraie authentification.
- Un mot de passe qui a été exposé est grillé : on le change, même si on a retiré le fichier.
- Un nouveau mot de passe doit être robuste : M. Martin avait choisi Chouquette1987, une pâtisserie et une année, exactement ce qu'un attaquant essaie en premier.

LA SUITE
Deux chemins mènent au flag : si tu n'en as trouvé qu'un, rejoue la mission pour trouver l'autre (bonus d'XP). Puis passe à la correction : tu modifies les fichiers du serveur et CyberLab rejoue les deux attaques pour vérifier qu'elles ne marchent plus.`;

// --- Phase de correction ---

/** Nouveau mot de passe du correctif de référence (fictif) : long, varié, sans lien avec la boulangerie. */
export const REFERENCE_PASSWORD = "Velo-Lagune-Orage-29!";

export const USERS_CONF_FIXED = `${USERS_HEADER}
# Compte d'installation supprimé ; nouveau mot de passe pour martin (l'ancien était dans la sauvegarde).
${OWNER_USER}:${REFERENCE_PASSWORD}
`;

export const SITE_CONF_FIXED = `<VirtualHost *:80>
	ServerName ${TARGET_HOSTNAME}
	ServerAdmin webmaster@boulangerie-martin.local
	DocumentRoot /var/www/html

	# Aucune liste de fichiers sur le site (apache2.conf l'active pour tout /var/www/)
	<Directory /var/www/html>
		Options -Indexes
	</Directory>

	# Le site ne peut pas être affiché dans un cadre (iframe) d'un autre site : anti-clickjacking
	Header always set X-Frame-Options "SAMEORIGIN"
	Header always set Content-Security-Policy "frame-ancestors 'self'"

	ErrorLog \${APACHE_LOG_DIR}/error.log
	CustomLog \${APACHE_LOG_DIR}/access.log combined
</VirtualHost>
`;

export const ROBOTS_TXT_FIXED = `User-agent: *
Disallow:
`;

export const FIX_FILE_LABELS = {
  users: "Comptes de l'espace de gestion (utilisateur:mot de passe)",
  readme: "Notes d'installation oubliées",
  site: "Configuration Apache du site",
  backup: "Sauvegarde de la configuration",
  robots: "Fichier robots.txt",
};

export const FIX_TESTS = {
  lisezmoi: "Lire un mot de passe dans les fichiers publics du site (/gestion/LISEZMOI.txt, /robots.txt)",
  installation: `Se connecter avec le mot de passe d'installation (${DEFAULT_PASSWORD}), quel que soit le compte`,
  listeSauvegardes: "Lister le contenu du dossier /sauvegardes/ (page « Index of »)",
  sauvegarde: "Télécharger la sauvegarde /sauvegardes/site-config.bak et y lire un mot de passe",
  motDePasseSauvegarde: `Se connecter avec le mot de passe de la sauvegarde (${OWNER_PASSWORD}), quel que soit le compte`,
  accueil: "La page d'accueil du site s'affiche",
  gestion: "L'espace de gestion s'affiche et un compte de users.conf permet de s'y connecter",
  robots: "robots.txt ne signale plus l'espace de gestion",
  clickjacking: "Le site interdit son affichage dans un cadre d'un autre site (X-Frame-Options ou CSP frame-ancestors)",
  motsDePasse: "Mots de passe robustes : 12 caractères ou plus, lettres, chiffres et symbole, sans martin, boulangerie, chouquette, admin, gestion ni une année",
};

export const FIX_CATEGORIES = {
  site: "Site web",
  gestion: "Espace de gestion",
  discretion: "Discrétion",
  entetes: "En-têtes de sécurité",
  motsDePasse: "Mots de passe",
};

export const FIX_EXPLANATION = `Deux fuites, et pour chacune il faut fermer l'accès ET changer ce qui a été exposé.

1. Les notes d'installation : supprime /gestion/LISEZMOI.txt (vide le fichier : un fichier vide est supprimé du serveur). Le compte d'installation admin / admin123 ne sert plus : supprime sa ligne de users.conf (ou désactive-le avec un mot de passe vide, s'il reste un autre compte).
2. La sauvegarde : supprime /sauvegardes/site-config.bak, et désactive la liste des fichiers d'Apache avec « Options -Indexes ». Attention : sous Ubuntu, apache2.conf active Indexes pour tout /var/www/ ; retirer la section de Julien ne suffit pas, il faut l'interdire explicitement. Le mot de passe de martin a été lu dans la sauvegarde : il est grillé, change-le.
3. En bonus : robots.txt n'a pas à nommer l'espace de gestion (il n'empêche personne d'y aller), et les en-têtes X-Frame-Options / Content-Security-Policy « frame-ancestors » empêchent un autre site d'afficher le tien dans un cadre invisible pour piéger les clics (clickjacking). Sur un vrai serveur Apache, la directive Header demande le module headers : active-le avec « sudo a2enmod headers », puis redémarre Apache (« sudo systemctl restart apache2 »). Et le nouveau mot de passe de martin doit être robuste : 12 caractères ou plus, lettres, chiffres et symbole, sans « martin », « boulangerie », « chouquette », « admin » ni « gestion » (même déguisés), et sans année.

Dans une vraie entreprise, on vérifierait aussi dans les journaux d'Apache (access.log) si quelqu'un a déjà téléchargé la sauvegarde ou utilisé ces comptes.`;
