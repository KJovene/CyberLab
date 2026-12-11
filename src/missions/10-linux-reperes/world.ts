import type { Host, World } from "../../engine/world/types";
import { installPrograms } from "../shared/linuxSystem";
import { Vfs } from "../../engine/world/vfs";
import {
  ARCHIVES,
  BIG_EXPORT_PATH,
  CONSIGNES_PATH,
  CONSIGNES_TXT,
  HIDDEN_CODE_PATH,
  HIDDEN_CODE_TXT,
  HOME,
  HOST_IP,
  HOSTNAME,
  LAST_NOTE_DIR,
  LAST_NOTE_PATH,
  LAST_NOTE_TXT,
  PASSATION_TEMPLATE_TXT,
  WELCOME_PATH,
  WELCOME_TXT,
} from "./content";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const CLIENTS = ["DUPONT", "GARNIER", "LEROY", "MOREAU", "FAURE", "BLANC", "ROUSSEL", "PERRIN", "CHEVALIER", "MERCIER"];
const PROJETS = ["Maison individuelle", "Extension", "Rénovation", "Véranda", "Garage", "Surélévation", "Aménagement combles"];

/** Export comptable de 2023 (CSV, ≈ 150 Ko) : contenu fixe, construit sans hasard. */
function bigExport(): string {
  const lines = ["date;client;projet;montant_ht;statut"];
  for (let i = 0; i < 2600; i++) {
    const month = String(1 + (i % 12)).padStart(2, "0");
    const day = String(1 + ((i * 7) % 28)).padStart(2, "0");
    const amount = (800 + ((i * 7919) % 24000)).toFixed(2);
    lines.push(`2023-${month}-${day};${CLIENTS[(i * 3) % CLIENTS.length]};${PROJETS[(i * 5) % PROJETS.length]};${amount};${i % 9 === 0 ? "en attente" : "payée"}`);
  }
  return `${lines.join("\n")}\n`;
}

function facture(n: number): string {
  const client = CLIENTS[n % CLIENTS.length];
  return `Atelier Lumen - Facture 2023-${String(n).padStart(3, "0")}\nClient : ${client}\nProjet : ${PROJETS[n % PROJETS.length]}\nMontant HT : ${(1200 + n * 315).toFixed(2)} EUR\nStatut : payée\n`;
}

function compteRendu(n: number): string {
  const sujets = ["planning des chantiers", "renouvellement des licences", "sauvegardes", "nouveaux postes", "site web", "imprimante du 1er étage"];
  return `Compte rendu - réunion d'équipe n°${n}\n=================================\n\nSujet principal : ${sujets[n % sujets.length]}.\nRien à signaler côté informatique.\n`;
}

/** Fichiers du poste (dossier personnel du joueur). */
function homeFiles(): Record<string, string> {
  const files: Record<string, string> = {
    [WELCOME_PATH]: WELCOME_TXT,
    [CONSIGNES_PATH]: CONSIGNES_TXT,
    [`${HOME}/.bashrc`]: "# ~/.bashrc: executed by bash(1) for non-login shells.\n\nHISTCONTROL=ignoreboth\nHISTSIZE=1000\nHISTFILESIZE=2000\n",
    [`${HOME}/.profile`]: "# ~/.profile: executed by the command interpreter for login shells.\nif [ -n \"$BASH_VERSION\" ]; then\n    . \"$HOME/.bashrc\"\nfi\n",
    [`${HOME}/Documents/contacts.txt`]: "Sophie Marchand (gérante) : poste 201\nLéa Fontaine (comptabilité) : poste 204\nHébergeur du site : support, ticket en ligne\n",
    [`${HOME}/Documents/procedures/nouvel-arrivant.txt`]: "Arrivée d'un salarié : créer son compte, lui remettre son badge, l'ajouter au groupe « equipe ».\n",
    [`${HOME}/Documents/procedures/sauvegardes.txt`]: "Sauvegarde du serveur de fichiers chaque nuit à 2 h 30 (script /opt/sauvegarde/sauvegarde.sh).\n",
    [BIG_EXPORT_PATH]: bigExport(),
    [`${ARCHIVES}/2023/exports/export-clients-2023.csv`]: `client;ville\n${CLIENTS.map((c, i) => `${c};${["Lyon", "Annecy", "Grenoble", "Chambéry"][i % 4]}`).join("\n")}\n`,
    [`${ARCHIVES}/2024/clients/dupont/plan-maison.txt`]: "Plan de la maison Dupont : version 3, validée par le client.\n",
    [`${ARCHIVES}/2024/clients/dupont/devis.txt`]: "Devis Dupont : 18 400 EUR HT, signé.\n",
    [`${ARCHIVES}/2024/clients/garnier/plan-extension.txt`]: "Extension Garnier : 32 m², permis déposé.\n",
    [`${ARCHIVES}/2024/clients/garnier/devis.txt`]: "Devis Garnier : 41 900 EUR HT, en négociation.\n",
    [`${ARCHIVES}/2024/clients/divers/adresses.txt`]: "Adresses des chantiers en cours : voir le tableau partagé.\n",
    [HIDDEN_CODE_PATH]: HIDDEN_CODE_TXT,
    [`${ARCHIVES}/2024/modeles/passation-modele.txt`]: PASSATION_TEMPLATE_TXT,
    [`${ARCHIVES}/2024/modeles/devis-modele.txt`]: "Modèle de devis : en-tête, prestations, montant HT, TVA, total TTC.\n",
    [`${ARCHIVES}/2025/inventaire/postes.txt`]: "poste-admin  Debian 12  administration\nposte-01     Windows 11  accueil\nposte-02     Windows 11  architecte\n",
    [`${ARCHIVES}/2025/inventaire/imprimantes.txt`]: "imprimante-1er  laser couleur\nimprimante-rdc  traceur A0\n",
    [LAST_NOTE_PATH]: LAST_NOTE_TXT,
  };
  for (let n = 1; n <= 6; n++) files[`${ARCHIVES}/2023/factures/facture-2023-${String(n).padStart(3, "0")}.txt`] = facture(n);
  for (let n = 1; n <= 11; n++) files[`${LAST_NOTE_DIR}/compte-rendu-${String(n).padStart(2, "0")}.txt`] = compteRendu(n);
  return files;
}

/**
 * Poste d'administration d'Atelier Lumen : la machine du joueur. Les dates de modification sont posées
 * par rapport au début de la partie (l'horloge ne sert qu'à elles) : tout est ancien, sauf le mot de
 * bienvenue (ce matin), les consignes et la dernière note de Julien (hier). `find -mtime` trouve donc
 * les mêmes fichiers quelle que soit la date de la partie.
 */
export function createReperesWorld(clock: () => Date): World {
  const now = clock().getTime();
  const vfs = Vfs.fromRecord(homeFiles(), ["/etc", "/opt", "/srv", "/var/log"]);
  // Tout le dossier personnel est ancien (de 9 à 400 jours), dans un ordre fixe.
  vfs.tree(HOME).forEach((path, i) => vfs.setAttrs(path, { mtime: new Date(now - (9 + ((i * 37) % 390)) * DAY - ((i * 7) % 20) * HOUR) }));
  const at = (path: string, ago: number) => vfs.setAttrs(path, { mtime: new Date(now - ago) });
  at(BIG_EXPORT_PATH, 410 * DAY);
  // Une réunion par mois : les comptes rendus 1 à 11 se suivent dans le temps.
  for (let n = 1; n <= 11; n++) at(`${LAST_NOTE_DIR}/compte-rendu-${String(n).padStart(2, "0")}.txt`, ((12 - n) * 30 + 3) * DAY + 5 * HOUR);
  at(HIDDEN_CODE_PATH, 96 * DAY);
  at(HOME, 2 * HOUR);
  at(WELCOME_PATH, 2 * HOUR);
  at(CONSIGNES_PATH, 23 * HOUR);
  // Écrire la note a aussi modifié son dossier, comme sur un vrai système.
  at(LAST_NOTE_PATH, 21 * HOUR);
  at(LAST_NOTE_DIR, 21 * HOUR);

  installPrograms(vfs, new Date(now - 120 * 86_400_000));

  const host: Host = {
    ip: HOST_IP,
    hostname: HOSTNAME,
    os: "Debian GNU/Linux 12 (bookworm)",
    up: true,
    vfs,
    services: [],
    accounts: [],
  };
  return { hosts: [host], attacker: host, clock };
}
