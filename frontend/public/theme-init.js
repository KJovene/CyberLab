// Pose le thème gardé par ce navigateur avant le premier affichage (pas d'éclair de couleur). Fichier séparé et
// bloquant, plutôt qu'un script dans la page : une politique `script-src 'self'` suffit. Clé et thème par défaut :
// ceux de src/domain/themes.ts (testé).
(function () {
  var theme = null;
  try {
    theme = localStorage.getItem("cyberlab-theme");
  } catch {
    // Stockage refusé : thème par défaut.
  }
  document.documentElement.setAttribute("data-theme", theme || "cyberlab");
})();
