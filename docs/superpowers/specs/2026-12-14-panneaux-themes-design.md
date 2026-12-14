# Sections redimensionnables et nouveaux thèmes — conception courte

Validée par l'utilisateur le 14 déc. (« Oui vas y »). Premier des deux chantiers demandés ; le second
(catalogue de missions : thèmes, sections, filtres, recherche, niveaux) a sa propre conception.

## Intention

L'utilisateur veut régler lui-même la place de chaque zone de travail sur ordinateur, et choisir parmi des
thèmes proches de ceux qu'il aime dans VS Code (dont un noir pur façon « Pitch Black »).

## Objectifs

1. **Atelier** (ordinateur et tablette en largeur, à partir du point de rupture `lg` où l'écran n'est plus en
   onglets) : poignées entre la liste des fichiers, la zone de code et la sortie. La sortie garde sa
   disposition actuelle (en bas en `lg`, à droite en `xl`) ; chaque disposition a ses propres tailles.
2. **Missions** (même condition) : poignée entre la zone principale (terminal / code) et le panneau latéral
   (objectifs, briefing, correction).
3. Pour chaque poignée : glisser à la souris ou au doigt, double-clic pour revenir à la taille par défaut,
   flèches du clavier quand la poignée a le focus (rôle `separator`, libellé en français), survol et focus
   visibles comme tous les boutons. Tailles minimales pour qu'aucune zone ne disparaisse (le contenu reste
   utilisable : arborescence lisible, au moins ~40 colonnes de terminal, sortie d'au moins quelques lignes).
4. Tailles mémorisées dans le navigateur (`localStorage`), par écran (Atelier, mission) et par disposition ;
   pas d'enregistrement côté compte. Les tailles par défaut reproduisent la mise en page actuelle.
5. **8 nouveaux thèmes**, ajoutés aux 5 existants (13 en tout) :
   - sombres : Pitch Black (noir pur `#000`, contrastes forts), One Dark, Dracula, Monokai, Tokyo Night, Nord ;
   - clairs : GitHub clair, Solarized clair.
   Inspirés des palettes publiques de ces thèmes VS Code (thèmes libres) ; les noms affichés reprennent le
   thème d'inspiration.
6. Chaque thème colore toute l'interface, l'éditeur de code (coloration syntaxique propre au thème :
   mots-clés, chaînes, nombres, commentaires, fonctions, types) et le terminal. Les 5 thèmes actuels gardent
   leur apparence (leur coloration syntaxique actuelle devient leur jeu de couleurs de code).
7. Contrastes vérifiés par les tests pour chaque thème, comme aujourd'hui (texte principal et secondaire,
   accent avec texte `encre` dessus, succès, erreur ; couleurs de code lisibles sur le fond de l'éditeur).
8. Page Paramètres : les 13 thèmes restent lisibles et faciles à parcourir (groupés « Sombres » / « Clairs »,
   aperçu de chaque thème).

## Non-objectifs

- Pas de redimensionnement sur téléphone : les onglets actuels restent.
- Pas de thème personnalisable par l'utilisateur, pas d'import de thème VS Code.
- Pas de changement de base de données : la colonne `theme` est un texte, une valeur inconnue retombe sur le
  thème par défaut.

## Approche retenue

- Redimensionnement : bibliothèque `react-resizable-panels` (accessible, clavier, sauvegarde intégrée),
  plutôt qu'un code maison. Choix de l'assistant.
- Thèmes : on étend le système actuel (`src/lib/themes.ts`, `src/components/ui/tokens.ts`,
  `[data-theme]` dans `src/app/globals.css`) avec des jetons de couleurs de code, au lieu d'une deuxième
  mécanique de thèmes.

## Laissé au constructeur

Valeurs exactes des palettes (fidèles aux thèmes d'inspiration, ajustées pour passer les contrastes), tailles
par défaut et minimales précises, présentation des aperçus dans la page Paramètres, choix entre `autoSaveId`
de la bibliothèque ou un stockage maison.
