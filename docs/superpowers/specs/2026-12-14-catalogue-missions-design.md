# Catalogue de missions — conception

Projet 2 de la suite « avant de merger » (après le terminal Linux, avant les missions par thème et par outil).
Proposition de l'assistant validée par l'utilisateur le 14 déc. (« Oui, approche A »).

## Intention

CyberLab va accueillir beaucoup de missions, sur de nombreux sujets et à plusieurs niveaux. L'utilisateur
veut retrouver facilement une mission : par sujet, par outil, par niveau, ou en tapant un mot. Il veut des
thématiques bien définies qui couvrent ce qui existe et ce qui viendra, et nous a laissé choisir la méthode.
Aucune mission n'est jamais verrouillée (décision antérieure de l'utilisateur).

## Objectifs

1. Chaque mission est classée selon cinq critères :
   - **Thématique** (une seule) parmi une liste fixe :
     `decouverte` « Découverte », `linux` « Linux et système », `reseau` « Réseau », `web` « Web »,
     `crypto` « Mots de passe et cryptographie », `traces` « Analyse de traces »,
     `programmation` « Programmation et automatisation », `windows` « Windows et Active Directory »,
     `defense` « Défense et durcissement ». Chaque thématique a une phrase de description.
     Le mot « thématique » est utilisé dans l'interface pour ne pas confondre avec les thèmes visuels.
   - **Niveau** : 1 Débutant, 2 Intermédiaire, 3 Avancé, 4 Expert (aujourd'hui 1 à 3 ; 4 ajouté).
   - **Format** : `scenario` « Scénario » (une histoire complète : attaque puis correction, ou mission
     d'administration) ou `outil` « Atelier outil » (centré sur un outil et son usage poussé).
   - **Étiquettes** (outils et notions, plusieurs par mission) tirées d'un vocabulaire contrôlé : chaque
     étiquette a un identifiant, un libellé affiché, un type (`outil` ou `notion`) et des synonymes pour la
     recherche (ex. « sqli » → injection SQL). Le vocabulaire vit dans un seul fichier.
   - **Statut** (par joueur, déjà calculé côté serveur) : « À faire » (`nouvelle`), « En cours », « Terminée ».
2. **Parcours** : suites ordonnées de missions, chacune avec un identifiant, un titre, une description et la
   liste ordonnée de ses missions. Une mission appartient à zéro ou un parcours. Parcours initiaux :
   « Premiers pas » (initiation, boulangerie, serveur oublié) et « Bases Linux » (les 6 missions Linux).
3. **Page Missions** (`/missions`) :
   - champ de recherche en haut, résultats mis à jour pendant la frappe ;
   - filtres par thématique, niveau, format, outil (étiquettes de type outil), notion, statut ; au sein
     d'un critère les valeurs se combinent en « ou », entre critères en « et » ;
   - seules les valeurs présentes dans au moins une mission sont proposées (pas de filtre « Windows » vide) ;
     chaque valeur affiche son nombre de missions ;
   - bouton « Effacer les filtres » ; le nombre de résultats est annoncé (lecteurs d'écran compris) ;
   - sans recherche ni filtre : sections par parcours (dans leur ordre, progression « 2/6 »), puis une section
     par thématique pour les missions hors parcours ;
   - avec recherche ou filtre : liste plate des résultats, triée par pertinence s'il y a une recherche,
     sinon par niveau puis par ordre ;
   - aucun résultat : message qui explique et propose d'effacer les filtres ;
   - la recherche et les filtres sont dans l'adresse (`?q=…&thematique=web,reseau&niveau=1,2&format=outil&outil=nmap&notion=…&statut=a-faire`)
     : le bouton Retour, le rechargement et un lien partagé les conservent ; une valeur inconnue dans
     l'adresse est ignorée ;
   - sur téléphone : les filtres s'ouvrent dans un panneau qui monte du bas, avec « Voir N missions ».
4. **Recherche** dans le navigateur, sur le titre, le résumé, la thématique, les libellés et synonymes des
   étiquettes ; insensible aux accents et à la casse, préfixes acceptés (« nma » trouve nmap), tolérance aux
   petites fautes de frappe sur les mots d'au moins 5 lettres.
5. **Carte de mission** : titre, résumé, thématique, niveau (libellé et pastilles sur 4), format, jusqu'à
   4 étiquettes, statut, XP, et le parcours s'il y en a un (« Bases Linux · 3/6 »).
6. **Accueil** (`/`) : résumé du joueur (inchangé), « Reprendre » (missions en cours, les plus récentes
   d'abord, au plus 3), « Tes parcours » (progression de chaque parcours, lien vers la prochaine mission non
   terminée) et un lien « Toutes les missions ». Un nouveau joueur voit « Premiers pas » mis en avant.
   *Choix de l'assistant :* la grille complète des missions quitte l'accueil (elle vit sur `/missions`) ;
   un bloc vide est masqué (rien en cours → pas de « Reprendre ») ; un parcours terminé reste affiché, marqué
   terminé ; quand toutes les missions sont terminées, l'accueil affiche le message « tout terminé » actuel
   de `PlayerSummary`. « Nouveau joueur » = aucune mission commencée ni terminée (toutes à l'état
   `nouvelle`). « Reprendre » s'appuie sur la date de dernière mise à jour de la partie (à exposer dans le
   tableau de bord).
7. **Barre latérale** : Accueil, Missions, Atelier, Paramètres. « Missions » est actif sur `/missions` et
   `/missions/<id>`.
8. **Garde-fous** : un test refuse toute mission dont la thématique, le niveau, le format, une étiquette ou le
   parcours sont inconnus ou absents, et tout parcours qui cite une mission inexistante ou une mission déjà
   dans un autre parcours.

## Non-objectifs

- Pas de catalogue en base de données ni de recherche côté serveur (approche B écartée).
- Pas de prérequis ni de verrouillage, pas de recommandation personnalisée.
- Pas de durée estimée ni de note des missions pour l'instant.
- Pas de nouvelles missions dans ce projet (projet 3).

## Approches

- **A (retenue)** : les critères sont déclarés dans le fichier de chaque mission ; vocabulaire, thématiques
  et parcours dans des fichiers dédiés ; filtrage et recherche dans le navigateur. Instantané, tient quelques
  centaines de missions, vérifié par les tests.
- **B (écartée)** : catalogue en base et recherche côté serveur — utile seulement pour des milliers de
  missions ou des missions créées depuis l'interface.

## Contraintes

- Interface en français, tutoiement ; survol et focus visibles sur tout élément interactif ; mobile de
  premier rang (iPhone 14, iPad dans les e2e) ; 13 thèmes visuels (les couleurs viennent des jetons).
- Le champ `domain` actuel est remplacé par la thématique ; le comportement qui en dépend reste identique :
  les missions de thématique `linux` n'ont pas de phase de correction et ouvrent l'onglet Code sur un
  exemple bash. `difficulty` devient le niveau (1 à 4) ; les XP de chaque mission ne changent pas.
- Les anciennes sauvegardes et la progression ne changent pas (aucune migration : le catalogue ne vit que
  dans le code).

## Classement des 9 missions actuelles

| Mission | Thématique | Niveau | Format | Parcours |
|---|---|---|---|---|
| Initiation | decouverte | 1 | scenario | Premiers pas (1) |
| Boulangerie | web | 1 | scenario | Premiers pas (2) |
| Serveur oublié | reseau | 2 | scenario | Premiers pas (3) |
| Linux 1 à 6 | linux | niveau actuel | scenario | Bases Linux (1 à 6) |

Les étiquettes de chaque mission sont choisies d'après son contenu (commandes et notions réellement
pratiquées).

## Laissé au constructeur

Bibliothèque de recherche (ou code maison) si elle respecte l'objectif 4 ; présentation visuelle des filtres
(liste déroulante, pastilles…) dans le style actuel ; libellé de l'icône Accueil ; nombre de colonnes de
la grille ; étiquettes précises de chaque mission actuelle.
