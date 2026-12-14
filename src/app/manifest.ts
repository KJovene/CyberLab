import type { MetadataRoute } from "next";

/** Ajout à l'écran d'accueil (téléphone, tablette) : nom, couleurs et icônes de CyberLab. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CyberLab",
    short_name: "CyberLab",
    description: "Apprends la cybersécurité en pratiquant : des missions guidées dans un terminal simulé, sans rien risquer.",
    lang: "fr",
    start_url: "/",
    display: "standalone",
    background_color: "#0F1B2D",
    theme_color: "#0F1B2D",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
