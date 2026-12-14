# CyberLab — Interface v2 : thèmes, barre latérale, pleine largeur, édition mobile

Demande de l'utilisateur (10 déc. 2026), après la mise en ligne de la V1. Le travail est intégré dans
`dev`, testé par l'utilisateur, puis fusionné dans `main` (déploiement).

## Ce qui est demandé

1. **Paramètres**, avec pour commencer le **choix du thème** : plusieurs thèmes comme dans VS Code ou
   d'autres éditeurs, du noir total à fort contraste jusqu'à des thèmes clairs.
2. **Pleine largeur** sur écran d'ordinateur.
3. **Navigation en barre latérale à gauche**, réductible avec un bouton.
4. **Un survol (hover) visible sur tous les boutons** et éléments cliquables.
5. **Mobile** : la rangée de symboles s'affiche **au-dessus du clavier** quand il est ouvert, et le
   clavier **reste ouvert** quand on touche un symbole.
6. **Autocomplétion** des mots-clés Python et JavaScript dans les éditeurs.

## Décisions (prises par Claude, modifiables)

### Thèmes

- Cinq thèmes, chacun avec un nom et un aperçu dans les paramètres :
  - **CyberLab** (défaut) : le thème actuel, bleu nuit et ambre ;
  - **Noir absolu** : fond `#000000`, texte quasi blanc, accents saturés, contraste maximal ;
  - **Minuit** : sombre neutre et doux (gris anthracite), contraste moyen-fort ;
  - **Clair** : fond blanc cassé, texte encre, accents assombris ;
  - **Clair contrasté** : fond blanc, texte noir, accents très sombres.
- Les jetons restent ceux du design system (`encre`, `ardoise`, `trait`, `brume`, `papier`, `sodium`,
  `signal`, `alerte`) : chaque thème redéfinit leurs valeurs (variables CSS sous `[data-theme=…]`). Les
  rôles ne changent pas : `encre` = fond de page, `ardoise` = fond de panneau, `papier` = texte principal,
  `brume` = texte secondaire, `trait` = bordures, `sodium` = accent/action principale (texte `encre`
  dessus), `signal` = succès, `alerte` = erreur. Chaque paire utilisée atteint **4,5:1** dans chaque thème
  (tests). Aucun composant ne garde de couleur codée en dur.
- Le thème est **enregistré sur le compte** (suit l'utilisateur d'un appareil à l'autre) et mis en cache
  dans le navigateur ; un petit script avant l'affichage applique le thème sans flash.
- `color-scheme` et `theme-color` suivent le thème (barres du navigateur mobile, contrôles natifs).

### Barre latérale et pleine largeur

- Barre latérale à gauche sur tablette et ordinateur : Missions, Atelier, Paramètres, et en bas le nom du
  joueur et la déconnexion. Un bouton la réduit à une colonne d'icônes (libellés en infobulle et en
  `aria-label`) ; l'état est mémorisé.
- Sur téléphone : pas de barre permanente ; un bouton menu ouvre la navigation en tiroir par-dessus.
- Pleine largeur : les pages occupent toute la largeur disponible à droite de la barre. Les cartes de
  missions passent en grille sur grand écran ; les paragraphes de texte gardent une longueur de ligne
  lisible (≤ 80 caractères).
- L'écran de mission et l'Atelier s'étendent aussi sur toute la largeur ; la page ne défile toujours pas.

### Survol

- Tout élément cliquable (boutons, liens, onglets, cartes, fichiers de l'arborescence, touches de
  symboles) a un état de survol visible, distinct de l'état de focus, dans chaque thème.

### Édition sur mobile

- La rangée de symboles se place juste au-dessus du clavier virtuel quand il est ouvert (API
  `visualViewport`), et reste à sa place habituelle sinon.
- Toucher un symbole insère le caractère **sans retirer le focus** de l'éditeur : le clavier reste ouvert.

### Autocomplétion

- Mots-clés et fonctions natives de Python et JavaScript, plus les noms déjà présents dans le fichier.
- Utilisable au doigt (liste assez grande), à la souris et au clavier (flèches, Entrée/Tab, Échap).

## Hors périmètre

- Autres paramètres (taille de police, raccourcis…) : plus tard.
- Thème personnalisé par l'utilisateur.

## Limites connues (après revue)

- Première visite sur un nouvel appareil : thème par défaut, puis celui du compte une fois la session lue
  (cache navigateur vide). Ensuite, plus de flash.
- Autocomplétion : la liste s'ouvre à partir de 2 lettres (aussi après un point) ; pas de liste pour un
  mot déjà présent dans le fichier ni sur les lignes `import` / `from` (sauf continuation d'un import
  multi-ligne). Entrée accepte une proposition seulement quand la liste est ouverte.
- À vérifier sur un vrai téléphone : clavier qui reste ouvert en touchant un symbole (iOS, Android),
  position de la rangée de symboles au-dessus du clavier, toucher d'une proposition d'autocomplétion.
