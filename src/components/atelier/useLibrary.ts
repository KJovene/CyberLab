"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_SCRIPT_PATH_LENGTH, scriptPathLang, type ScriptLang } from "@/engine/game/runActions";

export type LibraryFile = { path: string; language: ScriptLang };

/** Fichier ouvert ; `content` : contenu de l'éditeur (enregistré ou non). */
export type OpenFile = { path: string; language: ScriptLang; content: string };

export type SaveView =
  | { state: "idle" | "dirty" | "saving" | "saved" }
  | { state: "error"; message: string };

/** Enregistrement automatique : délai après la dernière frappe. */
export const SAVE_DELAY_MS = 1000;

const JSON_HEADERS = { "content-type": "application/json" };
const OFFLINE = "Serveur injoignable — vérifie ta connexion.";
const KEPT = " Tes modifications restent dans l'éditeur.";

/** Erreur du nom d'un fichier (mêmes règles que le serveur), ou `null` s'il est valide. */
export function pathError(path: string): string | null {
  if (path.trim() === "") return "Donne un nom au fichier (par exemple algos/tri.py).";
  if (scriptPathLang(path)) return null;
  if (!/\.(py|js)$/.test(path)) return "Le nom doit se terminer par .py (Python) ou .js (JavaScript).";
  return `Nom invalide : lettres, chiffres, _ . / - seulement, ${MAX_SCRIPT_PATH_LENGTH} caractères au maximum, sans « .. », sans « / » au début ni dossier vide.`;
}

/** URL d'un fichier : chaque segment encodé (le serveur les rejoint puis valide le chemin). */
const fileUrl = (path: string) => `/api/files/${path.split("/").map(encodeURIComponent).join("/")}`;

/** Message d'erreur français renvoyé par l'API (`{ error }`), sinon un message générique. */
async function errorOf(res: Response): Promise<string> {
  try {
    const body: unknown = await res.json();
    if (body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string") {
      return (body as { error: string }).error;
    }
  } catch {
    // corps absent ou illisible
  }
  return res.status === 401 ? "Ta session a expiré — reconnecte-toi." : `Erreur du serveur (code ${res.status}).`;
}

/** `fetch` qui ne lève pas : `null` si le serveur est injoignable. */
async function request(url: string, init?: RequestInit): Promise<Response | null> {
  try {
    return await fetch(url, init);
  } catch {
    return null;
  }
}

const byPath = (a: LibraryFile, b: LibraryFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

type Current = OpenFile & { saved: string };

/**
 * Bibliothèque de scripts du joueur : liste (en premier : elle crée les exemples d'une bibliothèque neuve),
 * ouverture, création, renommage, suppression et enregistrement automatique du fichier ouvert.
 * Toutes les requêtes de modification passent par une file : un enregistrement ne croise jamais un
 * renommage ou une suppression (un `PUT` tardif recréerait le fichier).
 * Un enregistrement qui échoue ne perd jamais le contenu : il reste dans l'éditeur (ou en brouillon
 * si l'on change de fichier) et repart à la frappe suivante.
 */
export function useLibrary() {
  const [files, setFiles] = useState<LibraryFile[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [current, setCurrent] = useState<OpenFile | null>(null);
  const [save, setSave] = useState<SaveView>({ state: "idle" });
  /** Fichier en cours d'ouverture : le fichier affiché n'est pas encore celui demandé. */
  const [opening, setOpening] = useState<string | null>(null);

  const currentRef = useRef<Current | null>(null);
  const drafts = useRef(new Map<string, string>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback((cur: Current | null) => {
    currentRef.current = cur;
    setCurrent(cur ? { path: cur.path, language: cur.language, content: cur.content } : null);
  }, []);

  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const p = queue.current.then(task, task);
    queue.current = p.catch(() => {});
    return p;
  }, []);

  const clearTimer = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };

  /** Enregistre le fichier ouvert s'il a changé (à appeler depuis la file). */
  const saveCurrent = useCallback(async (): Promise<boolean> => {
    const cur = currentRef.current;
    if (!cur || cur.content === cur.saved) return true;
    const { path, content } = cur;
    setSave({ state: "saving" });
    const res = await request(fileUrl(path), { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ content }) });
    if (!res?.ok) {
      const message = res ? await errorOf(res) : OFFLINE;
      if (currentRef.current?.path === path) setSave({ state: "error", message: message + KEPT });
      return false;
    }
    drafts.current.delete(path);
    const now = currentRef.current;
    if (now?.path === path) {
      now.saved = content;
      setSave(now.content === content ? { state: "saved" } : { state: "dirty" });
    }
    return true;
  }, []);

  const flush = useCallback((): Promise<boolean> => {
    clearTimer();
    return enqueue(saveCurrent);
  }, [enqueue, saveCurrent]);

  const schedule = useCallback(() => {
    clearTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      void enqueue(saveCurrent);
    }, SAVE_DELAY_MS);
  }, [enqueue, saveCurrent]);

  /** Garde en brouillon le contenu non enregistré du fichier ouvert (avant d'en ouvrir un autre). */
  const keepDraft = () => {
    const cur = currentRef.current;
    if (cur && cur.content !== cur.saved) drafts.current.set(cur.path, cur.content);
  };

  const open = useCallback(
    (path: string): Promise<void> => {
      clearTimer();
      setOpening(path);
      const task = enqueue(async () => {
        await saveCurrent();
        const res = await request(fileUrl(path));
        // Frappes pendant la lecture : enregistrées (ou gardées en brouillon) avant de changer de fichier.
        await saveCurrent();
        keepDraft();
        if (!res?.ok) {
          setSave({ state: "error", message: res ? await errorOf(res) : OFFLINE });
          return;
        }
        const file = (await res.json()) as { path: string; language: ScriptLang; content: string };
        const draft = drafts.current.get(file.path);
        show({ path: file.path, language: file.language, content: draft ?? file.content, saved: file.content });
        if (draft !== undefined) {
          setSave({ state: "dirty" });
          schedule();
        } else setSave({ state: "idle" });
      });
      // Dernière ouverture demandée terminée (réussie ou non).
      return task.finally(() => setOpening((p) => (p === path ? null : p)));
    },
    [enqueue, saveCurrent, schedule, show],
  );

  const edit = useCallback(
    (content: string) => {
      const cur = currentRef.current;
      if (!cur || cur.content === content) return;
      show({ ...cur, content });
      setSave({ state: "dirty" });
      schedule();
    },
    [schedule, show],
  );

  const create = useCallback(
    async (path: string): Promise<string | null> => {
      const invalid = pathError(path);
      if (invalid) return invalid;
      const res = await enqueue(() =>
        request("/api/files", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ path, content: "" }) }),
      );
      if (!res) return OFFLINE;
      if (!res.ok) return errorOf(res);
      setFiles((fs) => [...(fs ?? []).filter((f) => f.path !== path), { path, language: scriptPathLang(path)! }].sort(byPath));
      await open(path);
      return null;
    },
    [enqueue, open],
  );

  const rename = useCallback(
    async (from: string, to: string): Promise<string | null> => {
      const invalid = pathError(to);
      if (invalid) return invalid;
      if (from === to) return null;
      clearTimer();
      return enqueue(async () => {
        // Les modifications en attente partent sur l'ancien chemin avant le renommage.
        await saveCurrent();
        const res = await request(fileUrl(from), { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ to }) });
        if (!res) return OFFLINE;
        if (!res.ok) return errorOf(res);
        const language = scriptPathLang(to)!;
        setFiles((fs) => (fs ?? []).map((f) => (f.path === from ? { path: to, language } : f)).sort(byPath));
        const draft = drafts.current.get(from);
        if (draft !== undefined) {
          drafts.current.delete(from);
          drafts.current.set(to, draft);
        }
        const cur = currentRef.current;
        if (cur?.path === from) {
          show({ ...cur, path: to, language });
          // Contenu resté non enregistré (échec précédent) : nouvel essai sur le nouveau chemin.
          if (cur.content !== cur.saved) schedule();
        }
        return null;
      });
    },
    [enqueue, saveCurrent, schedule, show],
  );

  const remove = useCallback(
    async (path: string): Promise<string | null> => {
      // Rien à enregistrer pour un fichier supprimé : un PUT le recréerait.
      if (currentRef.current?.path === path) clearTimer();
      return enqueue(async () => {
        const res = await request(fileUrl(path), { method: "DELETE" });
        if (!res?.ok && res?.status !== 404) {
          const cur = currentRef.current;
          if (cur?.path === path && cur.content !== cur.saved) schedule();
          return res ? errorOf(res) : OFFLINE;
        }
        drafts.current.delete(path);
        setFiles((fs) => (fs ?? []).filter((f) => f.path !== path));
        if (currentRef.current?.path === path) {
          clearTimer();
          show(null);
          setSave({ state: "idle" });
        }
        return null;
      });
    },
    [enqueue, schedule, show],
  );

  /** Liste de la bibliothèque (première requête : elle crée les exemples d'une bibliothèque neuve). */
  const fetchList = useCallback(async (): Promise<{ files: LibraryFile[] } | { error: string }> => {
    const res = await request("/api/files");
    if (!res?.ok) return { error: res ? await errorOf(res) : OFFLINE };
    const { files: list } = (await res.json()) as { files: LibraryFile[] };
    return { files: list.map((f) => ({ path: f.path, language: f.language })).sort(byPath) };
  }, []);

  const applyList = useCallback(
    (r: { files: LibraryFile[] } | { error: string }) => {
      if ("error" in r) {
        setLoadError(r.error);
        return;
      }
      setLoadError(null);
      setFiles(r.files);
      if (r.files.length > 0 && !currentRef.current) void open(r.files[0].path);
    },
    [open],
  );

  const reload = useCallback(() => fetchList().then(applyList), [fetchList, applyList]);

  // Liste d'abord, puis ouvre le premier fichier. Aussi au retour sur une page gardée en mémoire
  // (cacheComponents) : liste rafraîchie, fichier ouvert conservé.
  useEffect(() => {
    let active = true;
    fetchList().then((r) => {
      if (active) applyList(r);
    });
    return () => {
      active = false;
      // Page quittée ou masquée : enregistre tout de suite ce qui attendait le délai.
      if (timer.current !== null) void flush();
    };
  }, [fetchList, applyList, flush]);

  // Fermeture de l'onglet avec des modifications non enregistrées : avertissement du navigateur.
  useEffect(() => {
    if (save.state !== "dirty" && save.state !== "saving" && save.state !== "error") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [save.state]);

  /** Fichier ouvert tel qu'il est maintenant (sans attendre un rendu) : contenu exécuté par « Exécuter ». */
  const snapshot = useCallback((): OpenFile | null => {
    const cur = currentRef.current;
    return cur ? { path: cur.path, language: cur.language, content: cur.content } : null;
  }, []);

  return { files, loadError, reload, current, opening, snapshot, save, open, edit, flush, create, rename, remove };
}

export type Library = ReturnType<typeof useLibrary>;
