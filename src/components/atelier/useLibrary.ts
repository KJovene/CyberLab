"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_SCRIPT_PATH_LENGTH, scriptPathLang, type ScriptLang } from "@/engine/game/runActions";

export type LibraryFile = { path: string; language: ScriptLang };

/** Fichier ouvert ; `content` : contenu de l'éditeur (enregistré ou non). */
export type OpenFile = { path: string; language: ScriptLang; content: string };

/** Lecture d'un fichier pour l'exécuter (terminal de mission). */
export type ReadResult =
  | { ok: true; file: OpenFile }
  | { ok: false; missing: true }
  | { ok: false; missing: false; error: string };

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

/** Enregistre `content` dans `path` (`keepalive` : la requête survit à la fermeture de la page). */
const put = (path: string, content: string, keepalive = false) =>
  request(fileUrl(path), { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ content }), keepalive });

const byPath = (a: LibraryFile, b: LibraryFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

type Current = OpenFile & { saved: string };

/** Budget d'une requête `keepalive` (64 Ko pour toutes celles en cours, marge pour l'enveloppe). */
const KEEPALIVE_BUDGET_BYTES = 60_000;

/**
 * Bibliothèque de scripts du joueur : liste (en premier : elle crée les exemples d'une bibliothèque neuve),
 * ouverture, création, renommage, suppression et enregistrement automatique du fichier ouvert.
 * Toutes les requêtes de modification passent par une file : un enregistrement ne croise jamais un
 * renommage ou une suppression (un `PUT` tardif recréerait le fichier).
 * Un enregistrement qui échoue ne perd jamais le contenu : il reste dans l'éditeur, ou en brouillon si
 * l'on change de fichier. Les brouillons sont signalés (`unsaved`), renvoyés après la prochaine requête
 * réussie et au retour du réseau, et la fermeture de la page les envoie (`keepalive`) ou avertit.
 *
 * `enabled: false` (mission, tant que l'onglet Code n'a pas été ouvert) : rien n'est chargé au montage ;
 * `read` et `list` restent utilisables (commandes du terminal).
 */
export function useLibrary({ enabled = true }: { enabled?: boolean } = {}) {
  const [files, setFiles] = useState<LibraryFile[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [current, setCurrent] = useState<OpenFile | null>(null);
  const [save, setSave] = useState<SaveView>({ state: "idle" });
  /** Fichier en cours d'ouverture : le fichier affiché n'est pas encore celui demandé. */
  const [opening, setOpening] = useState<string | null>(null);
  /** Chemins des brouillons (fichiers non affichés dont le contenu n'a pas pu être enregistré). */
  const [draftPaths, setDraftPaths] = useState<string[]>([]);
  /** Le fichier affiché a des modifications pas encore enregistrées. */
  const [currentDirty, setCurrentDirty] = useState(false);

  const currentRef = useRef<Current | null>(null);
  /** Liste déjà reçue au moins une fois (les exemples d'une bibliothèque neuve existent alors). */
  const listed = useRef(false);
  /** Brouillons : uniquement des fichiers non affichés (le fichier affiché est suivi par `currentRef`). */
  const drafts = useRef(new Map<string, string>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** Tâches de la file pas encore terminées. */
  const busy = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Contenus déjà confiés à une requête `keepalive` (pas de second envoi au `pagehide`). */
  const exitSending = useRef(new Map<string, string>());

  const show = useCallback((cur: Current | null) => {
    currentRef.current = cur;
    setCurrent(cur ? { path: cur.path, language: cur.language, content: cur.content } : null);
    setCurrentDirty(cur !== null && cur.content !== cur.saved);
  }, []);

  const setDraft = useCallback((path: string, content: string | undefined) => {
    if (content === undefined) drafts.current.delete(path);
    else drafts.current.set(path, content);
    setDraftPaths([...drafts.current.keys()].sort());
  }, []);

  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    busy.current++;
    const p = queue.current.then(task, task);
    queue.current = p
      .catch(() => {})
      .finally(() => {
        busy.current--;
      });
    return p;
  }, []);

  const clearTimer = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };

  /** `content` est enregistré pour `path` : brouillon retiré, fichier affiché marqué enregistré. */
  const markSaved = useCallback(
    (path: string, content: string) => {
      if (drafts.current.get(path) === content) setDraft(path, undefined);
      const now = currentRef.current;
      if (now?.path === path) {
        now.saved = content;
        setCurrentDirty(now.content !== content);
        setSave(now.content === content ? { state: "saved" } : { state: "dirty" });
      }
    },
    [setDraft],
  );

  /** Renvoie les brouillons (à appeler depuis la file) ; s'arrête au premier échec, gardé pour plus tard. */
  const retryDrafts = useCallback(async (): Promise<void> => {
    for (const [path, content] of [...drafts.current]) {
      if (drafts.current.get(path) !== content) continue;
      const res = await put(path, content);
      if (!res?.ok) return;
      markSaved(path, content);
    }
  }, [markSaved]);

  /** Enregistre le fichier ouvert s'il a changé (à appeler depuis la file). */
  const saveCurrent = useCallback(async (): Promise<boolean> => {
    const cur = currentRef.current;
    if (!cur || cur.content === cur.saved) return true;
    const { path, content } = cur;
    setSave({ state: "saving" });
    const res = await put(path, content);
    if (!res?.ok) {
      const message = res ? await errorOf(res) : OFFLINE;
      if (currentRef.current?.path === path) setSave({ state: "error", message: message + KEPT });
      return false;
    }
    markSaved(path, content);
    // Le serveur répond de nouveau : les brouillons restés en attente repartent (à la suite dans la file).
    if (drafts.current.size > 0) void enqueue(retryDrafts);
    return true;
  }, [enqueue, markSaved, retryDrafts]);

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

  /** Le fichier affiché va être remplacé : son contenu non enregistré devient un brouillon (ou plus rien). */
  const keepDraft = useCallback(() => {
    const cur = currentRef.current;
    if (cur) setDraft(cur.path, cur.content !== cur.saved ? cur.content : undefined);
  }, [setDraft]);

  const open = useCallback(
    (path: string): Promise<void> => {
      clearTimer();
      setOpening(path);
      const task = enqueue(async () => {
        await saveCurrent();
        const res = await request(fileUrl(path));
        // Frappes pendant la lecture : enregistrées avant de changer de fichier.
        await saveCurrent();
        if (!res?.ok) {
          // Le fichier affiché reste affiché (pas de brouillon) : ses modifications restent suivies.
          setSave({ state: "error", message: res ? await errorOf(res) : OFFLINE });
          return;
        }
        const file = (await res.json()) as { path: string; language: ScriptLang; content: string };
        keepDraft();
        const draft = drafts.current.get(file.path);
        if (draft !== undefined) setDraft(file.path, undefined);
        show({ path: file.path, language: file.language, content: draft ?? file.content, saved: file.content });
        if (draft !== undefined) {
          setSave({ state: "dirty" });
          schedule();
        } else setSave({ state: "idle" });
        if (drafts.current.size > 0) void enqueue(retryDrafts);
      });
      // Dernière ouverture demandée terminée (réussie ou non).
      return task.finally(() => setOpening((p) => (p === path ? null : p)));
    },
    [enqueue, keepDraft, retryDrafts, saveCurrent, schedule, setDraft, show],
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
          setDraft(from, undefined);
          setDraft(to, draft);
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
    [enqueue, saveCurrent, schedule, setDraft, show],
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
        if (drafts.current.has(path)) setDraft(path, undefined);
        setFiles((fs) => (fs ?? []).filter((f) => f.path !== path));
        if (currentRef.current?.path === path) {
          clearTimer();
          show(null);
          setSave({ state: "idle" });
        }
        return null;
      });
    },
    [enqueue, schedule, setDraft, show],
  );

  /** Liste de la bibliothèque (première requête : elle crée les exemples d'une bibliothèque neuve). */
  const fetchList = useCallback(async (): Promise<{ files: LibraryFile[] } | { error: string }> => {
    const res = await request("/api/files");
    if (!res?.ok) return { error: res ? await errorOf(res) : OFFLINE };
    const { files: list } = (await res.json()) as { files: LibraryFile[] };
    listed.current = true;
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
    if (!enabled) return;
    let active = true;
    fetchList().then((r) => {
      if (active) applyList(r);
    });
    return () => {
      active = false;
      // Page quittée ou masquée : enregistre tout de suite ce qui attendait le délai.
      if (timer.current !== null) void flush();
    };
  }, [enabled, fetchList, applyList, flush]);

  /**
   * Page fermée ou masquée : envoie tout de suite le fichier affiché et les brouillons non enregistrés
   * avec `keepalive` (la requête survit à la fermeture). Vrai si tout a pu partir ; faux si une requête
   * de la file est en cours (l'ordre ne serait plus garanti) ou si le budget `keepalive` est dépassé.
   */
  const sendOnExit = useCallback((): boolean => {
    const pending: [string, string][] = [...drafts.current];
    const cur = currentRef.current;
    if (cur && cur.content !== cur.saved) pending.push([cur.path, cur.content]);
    const todo = pending.filter(([path, content]) => exitSending.current.get(path) !== content);
    if (todo.length === 0) return true;
    if (busy.current > 0) return false;
    clearTimer();
    let budget = KEEPALIVE_BUDGET_BYTES;
    let complete = true;
    const sends: Promise<void>[] = [];
    for (const [path, content] of todo) {
      const size = new TextEncoder().encode(JSON.stringify({ content })).length;
      if (size > budget) {
        complete = false;
        continue;
      }
      budget -= size;
      exitSending.current.set(path, content);
      sends.push(
        put(path, content, true).then((res) => {
          if (exitSending.current.get(path) === content) exitSending.current.delete(path);
          if (res?.ok) markSaved(path, content);
        }),
      );
    }
    // Dans la file : les requêtes suivantes partent après celles-ci.
    if (sends.length > 0) void enqueue(() => Promise.all(sends));
    return complete;
  }, [enqueue, markSaved]);

  const armed = currentDirty || draftPaths.length > 0;

  // Fermeture de l'onglet avec des modifications non enregistrées : envoi `keepalive`, sinon avertissement.
  useEffect(() => {
    if (!armed) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (sendOnExit()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [armed, sendOnExit]);

  // Mobile : la page peut disparaître sans `beforeunload` ; `pagehide` / onglet masqué envoient aussi.
  // Retour du réseau : nouvel essai du fichier affiché et des brouillons.
  useEffect(() => {
    const onHide = () => {
      if (!sendOnExit()) {
        void flush();
        void enqueue(retryDrafts);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onHide();
    };
    const onOnline = () => {
      void flush();
      void enqueue(retryDrafts);
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [enqueue, flush, retryDrafts, sendOnExit]);

  /** Fichier ouvert tel qu'il est maintenant (sans attendre un rendu) : contenu exécuté par « Exécuter ». */
  const snapshot = useCallback((): OpenFile | null => {
    const cur = currentRef.current;
    return cur ? { path: cur.path, language: cur.language, content: cur.content } : null;
  }, []);

  /** Liste rafraîchie (sans ouvrir de fichier) : `ls ~/scripts` du terminal de mission. */
  const list = useCallback(async (): Promise<{ files: LibraryFile[] } | { error: string }> => {
    const r = await fetchList();
    if (!("error" in r)) {
      setLoadError(null);
      setFiles(r.files);
    }
    return r;
  }, [fetchList]);

  /**
   * Contenu d'un fichier à exécuter, sans l'ouvrir : celui de l'éditeur (même non enregistré) ou d'un
   * brouillon s'il y en a un, sinon celui du serveur (lu après les enregistrements en attente). La
   * bibliothèque est listée d'abord si elle ne l'a jamais été (création des exemples).
   */
  const read = useCallback(
    async (path: string): Promise<ReadResult> => {
      if (!listed.current) {
        const r = await list();
        if ("error" in r) return { ok: false, missing: false, error: r.error };
      }
      const cur = currentRef.current;
      if (cur?.path === path) return { ok: true, file: { path, language: cur.language, content: cur.content } };
      const draft = drafts.current.get(path);
      const language = scriptPathLang(path);
      if (draft !== undefined && language) return { ok: true, file: { path, language, content: draft } };
      const res = await enqueue(() => request(fileUrl(path)));
      if (res?.status === 404) return { ok: false, missing: true };
      if (!res?.ok) return { ok: false, missing: false, error: res ? await errorOf(res) : OFFLINE };
      const file = (await res.json()) as OpenFile;
      return { ok: true, file: { path: file.path, language: file.language, content: file.content } };
    },
    [enqueue, list],
  );

  /** Fichiers dont des modifications n'ont pas pu être enregistrées (brouillons, ou fichier affiché en échec). */
  const unsaved =
    save.state === "error" && currentDirty && current ? [...draftPaths, current.path].sort() : draftPaths;

  return {
    files,
    loadError,
    reload,
    current,
    opening,
    unsaved,
    snapshot,
    read,
    list,
    save,
    open,
    edit,
    flush,
    create,
    rename,
    remove,
  };
}

export type Library = ReturnType<typeof useLibrary>;
