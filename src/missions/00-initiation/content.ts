export const TARGET_IP = "10.10.0.10";
export const ATTACKER_IP = "10.10.0.2";
export const FLAG = "CYBERLAB{premier_contact_reussi}";
export const TEST_USER = "webadmin";
export const TEST_PASSWORD = "Pixel2024!";

export const INDEX_PATH = "/var/www/html/index.html";
export const USERS_PATH = "/etc/webapp/users.conf";

export const HTML_COMMENT = "<!-- TODO: retirer avant la mise en prod - compte de test : webadmin / Pixel2024! -->";

export const MISSION_TXT = `ORDRE DE MISSION - Studio Pixel
================================

Bienvenue, recrue.

Studio Pixel est une petite agence web. Elle vient de refaire son site et
elle voudrait savoir si un inconnu pourrait s'y introduire. Elle t'a donc
AUTORISÉ, par écrit, à tester son site. C'est ce qui fait la différence
entre un pentest et une intrusion : sans autorisation, on n'attaque rien.

PÉRIMÈTRE AUTORISÉ
  Une seule machine : web01.studiopixel.local (10.10.0.10)
  Tout le reste est hors limites.

OBJECTIF
  Trouver un moyen d'entrer dans l'espace d'administration du site, puis
  rapporter le flag. Un flag est une phrase secrète de la forme
  CYBERLAB{...} : le trouver prouve que tu as réussi.

PAR OÙ COMMENCER ?
  - Tape « help » pour voir les commandes disponibles.
  - Tape « man <commande> » pour lire le mode d'emploi d'une commande
    (par exemple « man nmap »).
  - Avance pas à pas. Le panneau des objectifs te guide.

Quand tu as le flag, valide-le avec :  submit CYBERLAB{...}

Bonne chance !
-- La direction technique de Studio Pixel
`;

export const HOSTS_FILE = `127.0.0.1 localhost
10.10.0.2 kali
10.10.0.10 web01.studiopixel.local
`;

export const INDEX_HTML = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <title>Studio Pixel - Agence web</title>
</head>
<body>
  <header>
    <h1>Studio Pixel</h1>
    <p>Sites web, identité visuelle et petites idées qui font de l'effet.</p>
  </header>
  <main>
    <h2>Nos services</h2>
    <ul>
      <li>Création de sites vitrines</li>
      <li>Boutiques en ligne</li>
      <li>Maintenance et hébergement</li>
    </ul>
    <p>Une question ? Écris-nous : contact@studiopixel.local</p>
  </main>
  <footer>
    <a href="/login">Espace administration</a>
    ${HTML_COMMENT}
  </footer>
</body>
</html>
`;

export const LOGIN_FORM_HTML = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><title>Studio Pixel - Connexion</title></head>
<body>
  <h1>Espace administration</h1>
  <form method="POST" action="/login">
    <label>Utilisateur <input type="text" name="user"></label>
    <label>Mot de passe <input type="password" name="pass"></label>
    <button type="submit">Se connecter</button>
  </form>
</body>
</html>
`;

export const LOGIN_FAILED_HTML = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><title>Studio Pixel - Connexion</title></head>
<body>
  <h1>Espace administration</h1>
  <p>Identifiants invalides</p>
  <a href="/login">Réessayer</a>
</body>
</html>
`;

export function adminPageHtml(user: string): string {
  return `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><title>Studio Pixel - Administration</title></head>
<body>
  <h1>Tableau de bord</h1>
  <p>Bienvenue, ${user}.</p>
  <p>Flag : ${FLAG}</p>
</body>
</html>
`;
}

export const USERS_CONF = `${TEST_USER}:${TEST_PASSWORD}\n`;

export const TITLE = "Premier contact";

export const SUMMARY =
  "Ta toute première mission : explorer le site d'une petite agence web et trouver comment entrer dans son espace d'administration.";

export const BRIEFING = `Studio Pixel, une petite agence web, vient de refaire son site. Elle veut savoir si un inconnu pourrait y entrer, et elle t'en donne l'autorisation officielle pour une seule machine : web01.studiopixel.local (10.10.0.10).

Ton rôle : celui d'un pentesteur, un professionnel qui attaque un système avec l'accord de son propriétaire pour trouver ses failles avant les vrais pirates. C'est la règle d'or du métier : on ne teste QUE ce qu'on est autorisé à tester.

Tu disposes d'un terminal (une machine Kali Linux). Commence par lire ton ordre de mission, puis suis les objectifs un par un. Tu peux demander un indice à tout moment.`;

export const OBJECTIVE_LABELS = {
  lireOrdre: "Lire ton ordre de mission",
  scanner: "Scanner la machine cible",
  visiter: "Afficher la page d'accueil du site",
  connexion: "Te connecter à l'espace d'administration",
  flag: "Valider le flag",
};

export const GUIDES = {
  lireOrdre: `Avant toute chose, un pentesteur lit son ordre de mission. Ce document dit ce que tu as le droit de tester (le périmètre) et ce que tu cherches. Sans autorisation écrite, tester un système est illégal : c'est ce qui sépare un professionnel d'un pirate.

Ton terminal est une machine Linux. La commande « cat » affiche le contenu d'un fichier. Ton fichier s'appelle mission.txt et il se trouve déjà dans ton dossier personnel.`,

  scanner: `Tu connais maintenant l'adresse de la cible : 10.10.0.10. Mais que fait cette machine ? Un ordinateur offre des services (un site web, un accès à distance...) et chacun écoute sur une « porte » numérotée, appelée port.

Un scan de ports consiste à frapper à chaque porte pour voir lesquelles s'ouvrent. C'est la première étape d'un vrai test d'intrusion : on ne peut pas attaquer ce qu'on ne connaît pas. L'outil de référence s'appelle nmap. Ne le lance que sur des machines que tu as le droit de tester, ce qui est le cas ici.`,

  visiter: `Le scan a révélé un port 80 ouvert : c'est un serveur web, celui du site de Studio Pixel. Ton navigateur affiche une jolie page, mais derrière elle il y a du code HTML, le « code source » de la page. Ce code est envoyé tel quel à tous les visiteurs, y compris ce que les développeurs y ont laissé par oubli.

Dans le terminal, la commande « curl » joue le rôle d'un navigateur sans interface : elle demande une page et t'affiche le code brut. Lis-le attentivement, ligne par ligne, y compris les commentaires (ils sont écrits entre <!-- et -->).`,

  connexion: `Tu as vu quelque chose d'intéressant dans le code de la page : un commentaire oublié par un développeur, avec un compte de test. Un commentaire HTML n'est pas affiché à l'écran, mais il reste lisible par n'importe qui qui regarde le code source. C'est une fuite d'information, et c'est une faille réelle, très courante.

Il reste à essayer ces identifiants sur la page de connexion (/login). Un formulaire envoie ses champs avec la méthode POST. Avec curl, l'option -d permet d'envoyer des données de formulaire. Tu es autorisé à tester ce compte : il fait partie du périmètre de ta mission.`,

  flag: `Bravo, tu es dans l'espace d'administration ! Tu y trouves une ligne qui commence par CYBERLAB{ : c'est le flag, la preuve de ton succès. En situation réelle, ce serait une capture d'écran ou un extrait de rapport montrant ce que tu as pu atteindre.

Valide-le avec la commande « submit » suivie du flag, pour terminer la mission.`,
};

export const HINTS = {
  lireOrdre: [
    "Ton ordre de mission est un fichier texte dans ton dossier personnel. Quelle commande permet d'afficher le contenu d'un fichier ?",
    "La commande « ls » liste les fichiers du dossier courant, et « cat » en affiche le contenu. Le fichier s'appelle mission.txt.",
    "Tape exactement : cat mission.txt",
  ] as [string, string, string],
  scanner: [
    "Tu cherches les services qui tournent sur la cible. L'outil de référence pour découvrir les ports ouverts s'appelle nmap, et tu peux lire « man nmap ».",
    "nmap s'utilise simplement avec l'adresse IP de la cible, celle donnée dans ton ordre de mission.",
    "Tape exactement : nmap 10.10.0.10",
  ] as [string, string, string],
  visiter: [
    "Le port 80 est un serveur web. Il te faut un outil qui demande une page web et en affiche le contenu, comme le ferait un navigateur.",
    "Utilise « curl » suivi de l'adresse du site (http://...). Une fois la page affichée, cherche ce qui ressemble à du texte caché dans le code.",
    "Tape exactement : curl http://10.10.0.10/",
  ] as [string, string, string],
  connexion: [
    "Le code de la page contient un commentaire qui n'est pas censé être vu. Relis-le : il t'indique un compte et où l'utiliser (la page /login).",
    "Pour envoyer un formulaire avec curl, utilise l'option -d suivie de \"champ=valeur&champ2=valeur2\". Les champs du formulaire sont user et pass. Adresse : http://10.10.0.10/login",
    'Tape exactement : curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
  ] as [string, string, string],
  flag: [
    "Le flag est dans la page que tu as obtenue après ta connexion. Il commence par CYBERLAB{.",
    "Pour valider, utilise la commande « submit » suivie du flag entier, accolades comprises.",
    "Tape exactement : submit CYBERLAB{premier_contact_reussi}",
  ] as [string, string, string],
};

export const PATH_LABEL = "Identifiants oubliés dans un commentaire HTML";
export const PATH_CATEGORY = "Fuite d'information";

export const DEBRIEF = `Bien joué, tu as capturé ton premier flag !

LA FAILLE
Les identifiants d'un compte de test étaient écrits dans un commentaire HTML de la page d'accueil, avec la mention « à retirer avant la mise en prod ». Personne ne l'a retiré. Un commentaire HTML n'apparaît pas à l'écran, mais il fait partie du code envoyé à chaque visiteur : n'importe qui peut le lire avec « curl » ou « afficher le code source ». C'est une fuite d'information.

L'IMPACT RÉEL
Avec ce seul compte, un inconnu accède à l'espace d'administration : il peut modifier le site, y glisser du code malveillant, lire des données de clients ou s'en servir comme point d'appui pour attaquer le reste du réseau. Ce genre d'oubli est très fréquent, et des attaquants le cherchent automatiquement sur des milliers de sites.

LES BONNES PRATIQUES
- Ne jamais mettre de secrets (mots de passe, clés, comptes de test) dans du code envoyé au navigateur, même « temporairement ».
- Relire le code avant toute mise en production, et automatiser des contrôles qui repèrent les secrets oubliés.
- Changer immédiatement un mot de passe qui a été exposé, même quelques minutes.
- Supprimer les comptes de test en production, et ne pas réutiliser le même mot de passe ailleurs.

LA SUITE
Le déroulé de ta mission est :  lire l'ordre, scanner, lire le code source, se connecter. C'est le cœur d'un test d'intrusion : reconnaissance, analyse, exploitation. Ces étapes peuvent aussi s'automatiser avec un script : dans l'onglet Code, l'exemple exemples/requete_http.js demande la page d'accueil avec fetch, comme curl, et « node exemples/requete_http.js » le lance depuis le terminal. À toi maintenant de réparer cette faille dans la phase de correction : tu modifies les fichiers du site, et CyberLab rejoue l'attaque pour vérifier qu'elle ne marche plus. Et retiens la règle d'or : on ne teste que ce qu'on est autorisé à tester.`;

// --- Phase de correction ---

/** Page d'accueil corrigée : le commentaire oublié est retiré, le reste de la page est intact. */
export const INDEX_HTML_FIXED = INDEX_HTML.replace(`    ${HTML_COMMENT}\n`, "");

/** Nouveau mot de passe du correctif de référence (fictif) : long, varié, sans lien avec l'entreprise. */
export const REFERENCE_PASSWORD = "Lanterne-Corail-58!";
export const USERS_CONF_FIXED = `${TEST_USER}:${REFERENCE_PASSWORD}\n`;

export const FIX_FILE_LABELS = {
  index: "Page d'accueil du site",
  users: "Comptes de l'espace d'administration (utilisateur:mot de passe)",
};

export const FIX_TESTS = {
  commentaire: "Lire un mot de passe dans le code source de la page d'accueil",
  compteExpose: `Se connecter avec le mot de passe exposé (${TEST_PASSWORD}), quel que soit le compte`,
  accueil: "La page d'accueil du site s'affiche",
  connexionAdmin: "Un compte de l'espace d'administration permet toujours de se connecter",
  motDePasseRobuste: "Mot de passe robuste : 12 caractères ou plus, lettres, chiffres et symbole, sans le nom de l'entreprise (studio, pixel), celui du compte (admin) ni une année",
};

export const FIX_CATEGORIES = {
  site: "Site web",
  admin: "Espace d'administration",
  motsDePasse: "Mots de passe",
};

export const FIX_EXPLANATION = `Deux gestes ferment cette faille, et il faut les deux.

1. Retirer le commentaire de la page d'accueil (index.html). Un secret n'a rien à faire dans du code envoyé au navigateur : tout visiteur peut le lire.
2. Changer le mot de passe exposé (users.conf). Il a pu être lu par n'importe qui depuis la mise en ligne du site : même une fois le commentaire retiré, quelqu'un a pu le noter. Un mot de passe exposé est un mot de passe grillé.

Le compte webadmin sert vraiment à administrer le site : on le garde, avec un nouveau mot de passe robuste (12 caractères ou plus, lettres, chiffres et symboles, sans le nom de l'entreprise ni celui du compte, même déguisés, et sans année). Dans une vraie entreprise, on supprimerait aussi les comptes de test et on vérifierait dans les journaux du serveur si l'ancien mot de passe a été utilisé.`;
