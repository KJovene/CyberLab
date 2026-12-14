// Génère les icônes de CyberLab à partir du logo (mêmes tracés que src/components/ui/Logo.tsx,
// vérifié par src/components/ui/Logo.test.tsx) : onglet (icon.svg, favicon.ico), iPhone/iPad
// (apple-icon.png) et écran d'accueil (public/icons/, référencées par src/app/manifest.ts).
// Les fichiers produits sont versionnés : relancer `node scripts/generate-icons.mjs` après
// une modification du logo.
import { writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const PATHS = {
  corners: "M5 11V5h6M21 5h6v6M27 21v6h-6M11 27H5v-6",
  chevron: "M9 11.5l5 4.5-5 4.5",
  cursor: { x: 17.5, y: 11, width: 5.5, height: 10, rx: 0.75 },
};

// Couleurs du thème d'origine (Encre, Brume, Papier, Sodium) : l'icône ne suit pas le thème choisi.
const ENCRE = "#0F1B2D";
const BRUME = "#A9B7C9";
const PAPIER = "#E8EDF3";
const SODIUM = "#F2A93B";

/**
 * SVG de l'icône. `radius` : coins arrondis du fond (0 = carré plein, pour Apple et Android qui
 * découpent eux-mêmes) ; `scale` : taille du symbole dans le carré (marge des icônes « maskable »).
 */
export function iconSvg({ radius = 7, scale = 1 } = {}) {
  const { corners, chevron, cursor } = PATHS;
  const offset = (32 - 32 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="${radius}" fill="${ENCRE}"/>
  <g transform="translate(${offset} ${offset}) scale(${scale})">
    <path d="${corners}" fill="none" stroke="${BRUME}" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="${chevron}" fill="none" stroke="${PAPIER}" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="${cursor.x}" y="${cursor.y}" width="${cursor.width}" height="${cursor.height}" rx="${cursor.rx}" fill="${SODIUM}"/>
  </g>
</svg>
`;
}

/** Fichier ICO contenant des images PNG (accepté par tous les navigateurs actuels). */
export function icoFromPngs(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]);
}

async function png(sharp, svg, size) {
  return sharp(Buffer.from(svg), { density: Math.ceil((72 * size) / 32) * 2 })
    .resize(size, size)
    .png()
    .toBuffer();
}

async function main() {
  const { default: sharp } = await import("sharp");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const app = join(root, "src/app");
  const icons = join(root, "public/icons");
  await mkdir(icons, { recursive: true });

  const rounded = iconSvg();
  const square = iconSvg({ radius: 0 });
  // Zone sûre des icônes « maskable » : 80 % central.
  const maskable = iconSvg({ radius: 0, scale: 0.8 });

  await writeFile(join(app, "icon.svg"), rounded);
  await writeFile(
    join(app, "favicon.ico"),
    icoFromPngs(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(sharp, rounded, size) })))),
  );
  await writeFile(join(app, "apple-icon.png"), await png(sharp, square, 180));
  await writeFile(join(icons, "icon-192.png"), await png(sharp, rounded, 192));
  await writeFile(join(icons, "icon-512.png"), await png(sharp, rounded, 512));
  await writeFile(join(icons, "icon-maskable-512.png"), await png(sharp, maskable, 512));
  console.log("Icônes générées.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
