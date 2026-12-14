"use client";

import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/Button";
import { pathError, type LibraryFile } from "./useLibrary";

export type TreeNode =
  | { kind: "folder"; name: string; path: string; children: TreeNode[] }
  | { kind: "file"; name: string; path: string; language: LibraryFile["language"] };

/** Étiquette de langage affichée à droite de chaque fichier. */
const LANGUAGE_LABELS: Record<LibraryFile["language"], string> = { python: "Python", js: "JS", bash: "Bash" };

const compare = (a: TreeNode, b: TreeNode) =>
  a.kind !== b.kind ? (a.kind === "folder" ? -1 : 1) : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/** Arborescence à partir des chemins : dossiers d'abord, puis fichiers, par ordre alphabétique. */
export function buildTree(files: LibraryFile[]): TreeNode[] {
  const root: TreeNode[] = [];
  for (const f of files) {
    const parts = f.path.split("/");
    let level = root;
    parts.slice(0, -1).forEach((name, i) => {
      const path = parts.slice(0, i + 1).join("/");
      let folder = level.find((n): n is Extract<TreeNode, { kind: "folder" }> => n.kind === "folder" && n.name === name);
      if (!folder) {
        folder = { kind: "folder", name, path, children: [] };
        level.push(folder);
      }
      level = folder.children;
    });
    level.push({ kind: "file", name: parts[parts.length - 1], path: f.path, language: f.language });
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort(compare);
    for (const n of nodes) if (n.kind === "folder") sort(n.children);
  };
  sort(root);
  return root;
}

const field =
  "min-h-11 w-full min-w-0 rounded-control border border-trait bg-encre px-3 font-mono text-base text-papier placeholder:text-brume";

/** Champ de nom en ligne (création, renommage) : Entrée valide, Échap annule, erreur affichée dessous. */
function NameField({
  label,
  initial = "",
  submitLabel,
  onSubmit,
  onCancel,
}: {
  label: string;
  initial?: string;
  submitLabel: string;
  onSubmit: (name: string) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errorId = useId();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const name = value.trim();
    const invalid = pathError(name);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    const failure = await onSubmit(name);
    setBusy(false);
    setError(failure);
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <form onSubmit={submit} onKeyDown={onKeyDown} className="grid gap-2 py-1">
      <input
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="dossier/nom.py"
        autoFocus
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="done"
        className={field}
      />
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-alerte">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {submitLabel}
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          Annuler
        </Button>
      </div>
    </form>
  );
}

type Props = {
  files: LibraryFile[];
  /** Chemin du fichier ouvert. */
  current: string | null;
  onOpen: (path: string) => void;
  /** Champ de création affiché (bouton « Nouveau fichier » de la barre d'actions). */
  creating: boolean;
  /** Chaque action renvoie un message d'erreur, ou `null` si elle a réussi. */
  onCreate: (path: string) => Promise<string | null>;
  onCancelCreate: () => void;
  onRename: (from: string, to: string) => Promise<string | null>;
  onDelete: (path: string) => Promise<string | null>;
  /** Fichiers dont des modifications n'ont pas pu être enregistrées. */
  unsaved?: readonly string[];
  /** Message du serveur pour ceux dont l'enregistrement a été refusé (bulle et nom accessible). */
  unsavedErrors?: Readonly<Record<string, string>>;
};

/** Bibliothèque du joueur : dossiers repliables, fichier ouvert, création, renommage et suppression. */
export function FileTree({
  files,
  current,
  onOpen,
  creating,
  onCreate,
  onCancelCreate,
  onRename,
  onDelete,
  unsaved = [],
  unsavedErrors = {},
}: Props) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const tree = buildTree(files);

  const toggle = (path: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  async function remove(path: string) {
    const failure = await onDelete(path);
    setConfirmDelete(null);
    setActionError(failure);
  }

  /** Actions du fichier ouvert : renommer, supprimer (confirmation en deux temps). */
  function fileActions(path: string) {
    if (renaming === path) {
      return (
        <NameField
          label={`Nouveau nom de ${path}`}
          initial={path}
          submitLabel="Renommer"
          onSubmit={async (to) => {
            const failure = await onRename(path, to);
            if (!failure) setRenaming(null);
            return failure;
          }}
          onCancel={() => setRenaming(null)}
        />
      );
    }
    if (confirmDelete === path) {
      return (
        <div role="group" aria-label="Confirmer la suppression" className="flex flex-wrap items-center gap-2 py-1">
          <span className="text-base text-papier">Supprimer {path} ?</span>
          <Button variant="danger" onClick={() => remove(path)}>
            Oui, supprimer
          </Button>
          <Button onClick={() => setConfirmDelete(null)}>Annuler</Button>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap gap-1 pb-1">
        <Button
          variant="ghost"
          aria-label={`Renommer ${path}`}
          onClick={() => {
            setActionError(null);
            setRenaming(path);
          }}
        >
          Renommer
        </Button>
        <Button
          variant="ghost"
          aria-label={`Supprimer ${path}`}
          className="hover:text-alerte"
          onClick={() => {
            setActionError(null);
            setConfirmDelete(path);
          }}
        >
          Supprimer
        </Button>
      </div>
    );
  }

  function renderNodes(nodes: TreeNode[], depth: number) {
    return (
      <ul className="grid">
        {nodes.map((n) => {
          const indent = { paddingLeft: `${depth * 1}rem` };
          if (n.kind === "folder") {
            const open = !collapsed.has(n.path);
            return (
              <li key={`d:${n.path}`}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => toggle(n.path)}
                  style={indent}
                  className="flex min-h-11 w-full items-center gap-2 rounded-control pr-2 text-left text-base text-brume hover:bg-trait/20 hover:text-papier"
                >
                  <span aria-hidden="true" className="inline-block w-4 text-center font-mono">
                    {open ? "▾" : "▸"}
                  </span>
                  <span className="truncate">{n.name}</span>
                </button>
                {open ? renderNodes(n.children, depth + 1) : null}
              </li>
            );
          }
          const isCurrent = n.path === current;
          const isUnsaved = unsaved.includes(n.path);
          const refused = isUnsaved ? unsavedErrors[n.path] : undefined;
          return (
            <li key={`f:${n.path}`}>
              <button
                type="button"
                aria-label={isUnsaved ? `${n.path}, non enregistré${refused ? ` : ${refused}` : ""}` : n.path}
                title={refused}
                aria-current={isCurrent ? "true" : undefined}
                onClick={() => onOpen(n.path)}
                style={indent}
                className={`flex min-h-11 w-full items-center gap-2 rounded-control border-l-2 pr-2 text-left font-mono text-base transition-colors ${
                  isCurrent ? "border-sodium bg-trait/25 text-papier hover:bg-trait/40" : "border-transparent text-brume hover:bg-trait/20 hover:text-papier"
                }`}
              >
                <span aria-hidden="true" className="w-4 shrink-0" />
                <span className="truncate">{n.name}</span>
                {isUnsaved ? (
                  <span className="flex shrink-0 items-center gap-1 text-sm text-alerte">
                    <span aria-hidden="true" className="size-2 rounded-full bg-alerte" />
                    non enregistré
                  </span>
                ) : null}
                <span className="ml-auto shrink-0 text-sm text-brume">{LANGUAGE_LABELS[n.language]}</span>
              </button>
              {isCurrent ? <div style={{ paddingLeft: `${depth + 1.5}rem` }}>{fileActions(n.path)}</div> : null}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <nav aria-label="Fichiers" className="grid gap-2">
      {creating ? (
        <NameField
          key="create"
          label="Nom du nouveau fichier"
          submitLabel="Créer"
          onSubmit={onCreate}
          onCancel={onCancelCreate}
        />
      ) : null}
      {actionError ? (
        <p role="alert" className="text-sm text-alerte">
          {actionError}
        </p>
      ) : null}
      {files.length === 0 ? (
        <p className="text-base text-brume">Aucun fichier pour l&apos;instant. Crée ton premier script avec « Nouveau fichier ».</p>
      ) : (
        renderNodes(tree, 0)
      )}
    </nav>
  );
}
