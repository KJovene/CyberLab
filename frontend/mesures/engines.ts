/** Les moteurs servis seuls, sans interface, par un petit serveur : mêmes en-têtes et même réseau pour tous. */
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";

const root = fileURLToPath(new URL("../..", import.meta.url));
const assets = fileURLToPath(new URL("../dist/assets", import.meta.url));

/** Ce que la page appelle, sous la même forme pour les deux moteurs. */
export interface EngineModule {
  create(startedAt: string): unknown;
  restore(startedAt: string, actions: readonly unknown[]): unknown;
  /** Exécute une ligne, puis lit tout ce que l'interface redemande au moteur après chaque commande. */
  play(run: unknown, line: string): { stdout: string; actions: readonly unknown[] };
  /** Écrit un script dans `~/scripts` ; absent de l'étape 1. */
  write(run: unknown, path: string, content: string): void;
}

const RUST_ADAPTER = (glue: string) => `
import init, { GameSession } from "${glue}";
await init();
export const create = (startedAt) => GameSession.create("initiation", startedAt);
export const restore = (startedAt, actions) => GameSession.restore("initiation", startedAt, actions);
// Comme Game.ts. L'étape 1 n'avait ni saisie masquée, ni historique donné par le moteur.
export const play = (run, line) => {
  const { stdout } = run.execute(line);
  return { stdout, actions: run.actions(), prompt: run.prompt(), isInputMasked: run.isInputMasked?.(), state: run.state(), history: run.history?.() };
};
export const write = (run, path, content) => run.writeFile(path, content);
`;

/** Tout le moteur actuel et ses 9 missions, comme dans l'application, qui les charge d'un bloc. */
const TYPESCRIPT_ENTRY = `
import { MissionRun } from "@/engine/game/missionRun";
import { getMission } from "@/missions";
const mission = getMission("initiation");
export const create = (startedAt) => MissionRun.create(mission, { startedAt: new Date(startedAt) });
export const restore = (startedAt, actions) => MissionRun.restore(mission, actions, { startedAt: new Date(startedAt) });
// Comme useTerminal.ts, MissionScreen.tsx et useRunSync.ts.
export const play = (run, line) => {
  const { stdout } = run.execute(line);
  return { stdout, actions: [...run.actions()], prompt: run.session.prompt(), state: [run.phase(), run.objectives()] };
};
export const write = (run, path, content) => run.writeFile(path, content);
`;

/** Moteur TypeScript en un fichier minifié. `esbuild` est celui du projet actuel. */
async function bundleTypeScript(): Promise<{ code: Buffer; bytesByFile: Map<string, number> }> {
  const esbuild = createRequire(path.join(root, "package.json"))("esbuild") as {
    build(options: object): Promise<{
      outputFiles: { contents: Uint8Array }[];
      metafile: { outputs: Record<string, { inputs: Record<string, { bytesInOutput: number }> }> };
    }>;
  };
  const { outputFiles, metafile } = await esbuild.build({
    absWorkingDir: root,
    stdin: { contents: TYPESCRIPT_ENTRY, resolveDir: root, loader: "ts" },
    bundle: true,
    minify: true,
    format: "esm",
    target: "es2022",
    legalComments: "none",
    write: false,
    metafile: true,
  });
  const [{ inputs }] = Object.values(metafile.outputs);
  const bytesByFile = new Map(Object.entries(inputs).map(([file, { bytesInOutput }]) => [file, bytesInOutput]));
  return { code: Buffer.from(outputFiles[0].contents), bytesByFile };
}

export interface Engines {
  url: string;
  /** Adresse de l'adaptateur de chaque moteur. */
  scripts: { name: string; file: string; hasShell: boolean }[];
  /** Lignes d'un tableau Markdown : poids de chaque fichier. */
  sizes: string;
  close(): void;
}

const kib = (bytes: number) => `${(bytes / 1024).toFixed(1).replace(".", ",")}`;

/** Une ligne : brut, gzip, brotli, en Kio. */
const sizeRow = (name: string, bytes: Buffer) =>
  `| ${name} | ${kib(bytes.length)} | ${kib(gzipSync(bytes, { level: 9 }).length)} | ${kib(brotliCompressSync(bytes).length)} |`;

/** Octets de chaque section d'un module WebAssembly : 10 est le code, 11 les données. */
function sectionSizes(wasm: Buffer): Map<number, number> {
  const sizes = new Map<number, number>();
  let at = 8;
  while (at < wasm.length) {
    const id = wasm[at++];
    let size = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = wasm[at++];
      size += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) break;
    }
    sizes.set(id, (sizes.get(id) ?? 0) + size);
    at += size;
  }
  return sizes;
}

function describeSizes(wasm: Buffer, stage1: Buffer | null, typescript: Awaited<ReturnType<typeof bundleTypeScript>>): string {
  const sections = sectionSizes(wasm);
  const [code, data] = [sections.get(10) ?? 0, sections.get(11) ?? 0];
  const byFolder = new Map<string, number>();
  for (const [file, bytes] of typescript.bytesByFile) {
    const folder = file.split("/").slice(0, file.startsWith("src/") ? 3 : 2).join("/");
    byFolder.set(folder, (byFolder.get(folder) ?? 0) + bytes);
  }
  return [
    "| Fichier (Kio) | brut | gzip | brotli |",
    "|---|---|---|---|",
    sizeRow("moteur Rust (.wasm)", wasm),
    ...(stage1 ? [sizeRow("moteur Rust de l'étape 1", stage1)] : []),
    sizeRow("moteur TypeScript entier", typescript.code),
    "",
    `Module Rust : code ${kib(code)} Kio, données ${kib(data)} Kio, reste ${kib(wasm.length - code - data)} Kio.`,
    "Moteur TypeScript minifié, par dossier (Kio) : " + [...byFolder].map(([folder, bytes]) => `${folder} ${kib(bytes)}`).join(", ") + ".",
  ].join("\n");
}

const TYPES: Record<string, string> = { ".js": "text/javascript", ".wasm": "application/wasm", ".html": "text/html" };

/** Dossier d'un module de l'étape 1 déjà construit (`engine.js`, `engine_bg.wasm`), à mesurer sur la même machine. */
const STAGE_1 = process.env.MODULE_ETAPE_1;

export async function serveEngines(): Promise<Engines> {
  const names = readdirSync(assets);
  const [glue, module] = [names.find((name) => /^engine-.*\.js$/.test(name)), names.find((name) => name.endsWith(".wasm"))];
  if (!glue || !module) throw new Error("Moteur absent de dist/ : lance npm run build.");
  const wasm = readFileSync(path.join(assets, module));
  const typescript = await bundleTypeScript();
  const files = new Map<string, string | Buffer>([
    ["/vide.html", "<!doctype html><title>Mesures</title>"],
    ["/rust.js", RUST_ADAPTER(`/assets/${glue}`)],
    ["/typescript.js", typescript.code],
    [`/assets/${glue}`, readFileSync(path.join(assets, glue))],
    [`/assets/${module}`, wasm],
    ["/moteur.wasm", wasm],
  ]);
  const scripts = [
    { name: "Rust", file: "/rust.js", hasShell: true },
    { name: "TypeScript", file: "/typescript.js", hasShell: true },
  ];
  const stage1 = STAGE_1 ? readFileSync(path.join(STAGE_1, "engine_bg.wasm")) : null;
  if (STAGE_1 && stage1) {
    files.set("/etape-1.js", RUST_ADAPTER("/etape-1/engine.js"));
    files.set("/etape-1/engine.js", readFileSync(path.join(STAGE_1, "engine.js")));
    files.set("/etape-1/engine_bg.wasm", stage1);
    scripts.push({ name: "Rust, étape 1", file: "/etape-1.js", hasShell: false });
  }
  const server: Server = createServer((request, response) => {
    const name = request.url ?? "";
    const body = files.get(name);
    if (body === undefined) {
      response.writeHead(404).end();
      return;
    }
    // Isolation d'origine : `performance.now()` est alors précis à 5 µs, au lieu de 100 µs.
    const isolation = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };
    response.writeHead(200, { "Content-Type": TYPES[path.extname(name)], ...isolation }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, scripts, sizes: describeSizes(wasm, stage1, typescript), close: () => server.close() };
}
