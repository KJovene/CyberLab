import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible_Mono, Atkinson_Hyperlegible_Next } from "next/font/google";
import { Suspense } from "react";
import { THEME_COLORS, themeScript } from "@/components/settings/theme-script";
import { ThemeSync } from "@/components/settings/ThemeSync";
import { DEFAULT_THEME } from "@/lib/themes";
import "./globals.css";

const atkinson = Atkinson_Hyperlegible_Next({
  variable: "--font-atkinson",
  subsets: ["latin"],
  display: "swap",
});

const atkinsonMono = Atkinson_Hyperlegible_Mono({
  variable: "--font-atkinson-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "CyberLab",
  description: "Apprends la cybersécurité en pratiquant : des missions guidées dans un terminal simulé, sans rien risquer.",
};

/**
 * `theme-color` : celle du thème par défaut, remplacée par le script d'avant affichage et à chaque changement
 * de thème. Pas de `colorScheme` ici : la propriété CSS `color-scheme` de chaque thème (globals.css) décide.
 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: THEME_COLORS[DEFAULT_THEME],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // `suppressHydrationWarning` : le script d'avant affichage pose `data-theme` sur <html> avant l'hydratation.
    <html
      lang="fr"
      className={`${atkinson.variable} ${atkinsonMono.variable} h-full bg-encre antialiased`}
      suppressHydrationWarning
    >
      <head>
        {/* Thème appliqué avant le premier affichage (pas de flash). Les pages n'ont pas de CSP script-src. */}
        <script dangerouslySetInnerHTML={{ __html: themeScript() }} />
      </head>
      <body className="min-h-full bg-encre text-papier">
        <Suspense fallback={null}>
          <ThemeSync />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
