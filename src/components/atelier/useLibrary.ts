"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { filePathLang, MAX_SCRIPT_PATH_LENGTH, type FileLang } from "@/engine/game/runActions";

export type LibraryFile = { path: string; language: FileLang };

/** Fichier ouvert ; `content` : contenu de l'éditeur (enregistré ou non). */
export type OpenFile = { path: string; language: FileLang; content: string };

/** Lecture d'un fichier pour l'exécuter (terminal de mission). */
export type ReadResult =
  | { ok: true; file: OpenFile }
  | { ok: false; missing: true }
  | { ok: false; missing: false; error: string };

export type SaveView =
  | { state: "idle" | "dirty" | "saving" | "saved" }
  | { state: "error"; message: string };

/**
 * Conflit du fichier affiché avec la version du serveur : `stale`, modifié ailleurs (autre onglet,
 * onglet Code d'une mission) depuis la version sur laquelle portent les modifications ; `missing`,
 * supprimé ou renommé ailleurs. Rien n'est enregistré tant que le joueur n'a pas choisi.
 */
export type ConflictKind = "stale" | "missing";
export type ConflictChoice = "reload" | "overwrite";

/** Enregistrement automatique : délai après la dernière frappe. */
export const SAVE_DELAY_MS = 1000;

const JSON_HEADERS = { "content-type": "application/json" };
const OFFLINE = "Serveur injoignable — vérifie ta connexion.";
const KEPT = " Tes modifications restent dans l'éditeur.";
const STALE = "Ce fichier a été modifié ailleurs.";
const MISSING = "Ce fichier a été supprimé ou renommé ailleurs.";
/** Échecs passagers : la même requête pourra réussir plus tard (session, délai, serveur occupé). */
const TRANSIENT_STATUSES = new Set([401, 408, 429]);

/** Erreur du nom d'un fichier (mêmes règles que le serveur), ou `null` s'il est valide. */
export function pathError(path: string): string | null {
  if (path.trim() === "") return "Donne un nom au fichier (par exemple algos/tri.py).";
  if (filePathLang(path)) return null;
  if (!/\.(py|js|sh)$/.test(path)) return "Le nom doit se terminer par .py (Python), .js (JavaScript) ou .sh (script bash).";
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

/**
 * Échec d'une écriture : `conflict` (version périmée, fichier disparu), `refused` (le serveur refuse ce
 * contenu : le renvoyer tel quel échouerait encore) ou `retry` (serveur injoignable, session, 5xx).
 */
type Failure =
  | { kind: "conflict"; conflict: ConflictKind; message: string }
  | { kind: "refused" | "retry"; message: string };

async function failureOf(res: Response | null): Promise<Failure> {
  if (!res) return { kind: "retry", message: OFFLINE };
  if (res.status === 404) return { kind: "conflict", conflict: "missing", message: MISSING };
  let code: unknown;
  let error: string | null = null;
  try {
    const body: unknown = await res.json();
    if (body && typeof body === "object") {
      code = (body as { code?: unknown }).code;
      const e = (body as { error?: unknown }).error;
      if (typeof e === "string") error = e;
    }
  } catch {
    // corps absent ou illisible
  }
  if (res.status === 409 && code === "stale") return { kind: "conflict", conflict: "stale", message: error ?? STALE };
  const message =
    error ?? (res.status === 401 ? "Ta session a expiré — reconnecte-toi." : `Erreur du serveur (code ${res.status}).`);
  const refused = res.status >= 400 && res.status < 500 && !TRANSIENT_STATUSES.has(res.status);
  return { kind: refused ? "refused" : "retry", message };
}

/** Version (`updatedAt`) renvoyée par le serveur après une écriture, ou `null`. */
async function versionOf(res: Response): Promise<string | null> {
  try {
    const body: unknown = await res.json();
    const v = body && typeof body === "object" ? (body as { updatedAt?: unknown }).updatedAt : undefined;
    return typeof v === "string" && v !== "" ? v : null;
  } catch {
    return null;
  }
}

/** En-têtes d'une modification fondée sur la version `base` (`If-Match` ; aucune : pas de contrôle). */
const writeHeaders = (base: string | null, json = true): Record<string, string> => ({
  ...(json ? JSON_HEADERS : {}),
  ...(base ? { "if-match": base } : {}),
});

/** `fetch` qui ne lève pas : `null` si le serveur est injoignable. */
async function request(url: string, init?: RequestInit): Promise<Response | null> {
  try {
    return await fetch(url, init);
  } catch {
    return null;
  }
}

/**
 * Enregistre `content` dans `path`, fichier existant dont la version connue est `base` (`null` : sans
 * contrôle) ; `keepalive` : la requête survit à la fermeture de la page.
 */
const put = (path: string, content: string, base: string | null, keepalive = false) =>
  request(fileUrl(path), { method: "PUT", headers: writeHeaders(base), body: JSON.stringify({ content }), keepalive });

const byPath = (a: LibraryFile, b: LibraryFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/**
 * Fichier affiché. `saved` : contenu enregistré connu, de version `base` ; `conflict` : voir
 * `ConflictKind` ; `refused` : message du serveur qui a refusé le dernier enregistrement de ce contenu.
 */
type Current = OpenFile & { saved: string; base: string | null; conflict: ConflictKind | null; refused: string | null };

/** Brouillon : contenu non enregistré d'un fichier non affiché, fondé sur la version `base`. */
type Draft = { content: string; base: string | null; refused: string | null };

/** Brouillon vu de l'interface ; `pending` : à envoyer, ou refusé et pas encore revu par le joueur. */
type DraftView = { path: string; refused: string | null; pending: boolean };

type FileJson = { path: string; language: FileLang; content: string; updatedAt?: string };

/** Budget d'une requête `keepalive` (64 Ko pour toutes celles en cours, marge pour l'enveloppe). */
const KEEPALIVE_BUDGET_BYTES = 60_000;

/**
 * Bibliothèque de scripts du joueur : liste (en premier : elle crée les exemples d'une bibliothèque neuve),
 * ouverture, création, renommage, suppression et enregistrement automatique du fichier ouvert.
 * Toutes les requêtes de modification passent par une file : un enregistrement ne croise jamais un
 * renommage ou une suppression.
 * Le même fichier peut être ouvert ailleurs (autre onglet, onglet Code d'une mission) : chaque
 * modification envoie la version sur laquelle elle se fonde (`If-Match`) ; une version périmée ou un
 * fichier disparu met le fichier affiché en conflit (`conflict`, `resolveConflict`) au lieu d'écraser.
 * Sans modification en attente, le fichier affiché est relu au retour sur la page et quand la fenêtre
 * redevient active.
 * Un enregistrement qui échoue ne perd jamais le contenu : il reste dans l'éditeur, ou en brouillon si
 * l'on change de fichier. Les brouillons sont signalés (`unsaved`, `unsavedErrors`), renvoyés après la
 * prochaine requête réussie et au retour du réseau (sauf ceux que le serveur a refusés), et la fermeture
 * de la page les envoie (`keepalive`) ou avertit (brouillon refusé pas encore revu, conflit).
 *
 * `enabled: false` (mission, tant que l'onglet Code n'a pas été ouvert) : rien n'est chargé au montage ;
 * `read` et `list` restent utilisables (commandes du terminal).
 *
 * `onSaved` : prévenu de chaque contenu enregistré par le serveur (fichier affiché ou brouillon), dans
 * l'ordre des enregistrements (onglet Code d'une mission : copie d'un script bash dans la machine).
 *
 * `preferredLanguage` : au chargement, le premier fichier de ce langage s'ouvre (missions Linux : un script
 * bash) ; sans lui, ou sans fichier de ce langage, le premier fichier de la bibliothèque.
 */
export function useLibrary({
  enabled = true,
  onSaved,
  preferredLanguage,
}: { enabled?: boolean; onSaved?: (path: string, content: string) => void; preferredLanguage?: FileLang } = {}) {
  const savedListener = useRef(onSaved);
  useEffect(() => {
    savedListener.current = onSaved;
  });
  const [files, setFiles] = useState<LibraryFile[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [current, setCurrent] = useState<OpenFile | null>(null);
  const [save, setSave] = useState<SaveView>({ state: "idle" });
  /** Fichier en cours d'ouverture : le fichier affiché n'est pas encore celui demandé. */
  const [opening, setOpening] = useState<string | null>(null);
  /** Brouillons (fichiers non affichés dont le contenu n'a pas pu être enregistré). */
  const [draftViews, setDraftViews] = useState<DraftView[]>([]);
  /** Le fichier affiché a des modifications pas encore enregistrées. */
  const [currentDirty, setCurrentDirty] = useState(false);
  const [conflict, setConflict] = useState<ConflictKind | null>(null);

  const currentRef = useRef<Current | null>(null);
  /** Liste déjà reçue au moins une fois (les exemples d'une bibliothèque neuve existent alors). */
  const listed = useRef(false);
  /** Brouillons : uniquement des fichiers non affichés (le fichier affiché est suivi par `currentRef`). */
  const drafts = useRef(new Map<string, Draft>());
  /**
   * Brouillons refusés que le joueur a revus (rouverts dans l'éditeur, avec le message du refus) :
   * chemin → contenu revu. Ils n'arment plus l'avertissement de fermeture (renvoyés, ils échoueraient encore).
   */
  const acknowledged = useRef(new Map<string, string>());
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
    setConflict(cur?.conflict ?? null);
  }, []);

  const syncDrafts = useCallback(() => {
    setDraftViews(
      [...drafts.current]
        .map(([path, d]) => ({ path, refused: d.refused, pending: !d.refused || acknowledged.current.get(path) !== d.content }))
        .sort((a, b) => (a.path < b.path ? -1 : 1)),
    );
  }, []);

  const setDraft = useCallback(
    (path: string, draft: Draft | undefined) => {
      if (draft === undefined) drafts.current.delete(path);
      else drafts.current.set(path, draft);
      syncDrafts();
    },
    [syncDrafts],
  );

  /** Le joueur a revu `content`, refusé pour `path` (ou n'a plus rien de refusé à revoir : `undefined`). */
  const acknowledge = useCallback(
    (path: string, content: string | undefined) => {
      if (content === undefined) acknowledged.current.delete(path);
      else acknowledged.current.set(path, content);
      syncDrafts();
    },
    [syncDrafts],
  );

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

  /** `content` est enregistré pour `path`, en version `base` : brouillon retiré, fichier affiché marqué enregistré. */
  const markSaved = useCallback(
    (path: string, content: string, base: string | null) => {
      savedListener.current?.(path, content);
      const draft = drafts.current.get(path);
      if (draft?.content === content) setDraft(path, undefined);
      else if (draft) setDraft(path, { ...draft, base });
      const now = currentRef.current;
      if (now?.path === path) {
        now.saved = content;
        now.base = base;
        now.refused = null;
        setCurrentDirty(now.content !== content);
        setSave(now.content === content ? { state: "saved" } : { state: "dirty" });
      }
    },
    [setDraft],
  );

  /**
   * Renvoie les brouillons (à appeler depuis la file). Un brouillon refusé (trop gros, modifié ou
   * supprimé ailleurs…) reste signalé avec le message du serveur et n'est plus renvoyé tel quel ; les
   * suivants partent quand même. Serveur injoignable : arrêt, nouvel essai plus tard.
   */
  const retryDrafts = useCallback(async (): Promise<void> => {
    for (const [path, draft] of [...drafts.current]) {
      if (drafts.current.get(path) !== draft || draft.refused) continue;
      const res = await put(path, draft.content, draft.base);
      if (res?.ok) {
        markSaved(path, draft.content, await versionOf(res));
        continue;
      }
      const failure = await failureOf(res);
      if (failure.kind === "retry") return;
      if (drafts.current.get(path) === draft) setDraft(path, { ...draft, refused: failure.message });
    }
  }, [markSaved, setDraft]);

  /**
   * Échec de l'enregistrement de `content` pour `path` (normal, ou `keepalive` alors que la page est
   * restée ouverte). Fichier affiché : conflit (le contenu reste dans l'éditeur, rien ne part avant le
   * choix du joueur) ou erreur affichée (nouvel essai au retour du réseau, sauf contenu refusé).
   * Brouillon de ce contenu : signalé avec le message du serveur, sauf échec passager (renvoyé plus tard).
   */
  const saveFailed = useCallback(
    (path: string, content: string, failure: Failure) => {
      const now = currentRef.current;
      if (now?.path === path) {
        if (failure.kind === "conflict") show({ ...now, conflict: failure.conflict, refused: null });
        else now.refused = failure.kind === "refused" ? failure.message : null;
        setSave({ state: "error", message: failure.message + KEPT });
        return;
      }
      const draft = drafts.current.get(path);
      if (failure.kind !== "retry" && draft?.content === content && !draft.refused) setDraft(path, { ...draft, refused: failure.message });
    },
    [setDraft, show],
  );

  /** Enregistre le fichier ouvert s'il a changé (à appeler depuis la file) ; jamais pendant un conflit. */
  const saveCurrent = useCallback(async (): Promise<boolean> => {
    const cur = currentRef.current;
    if (!cur || cur.content === cur.saved) return true;
    if (cur.conflict) return false;
    const { path, content, base } = cur;
    setSave({ state: "saving" });
    const res = await put(path, content, base);
    if (res?.ok) {
      markSaved(path, content, await versionOf(res));
      // Le serveur répond de nouveau : les brouillons restés en attente repartent (à la suite dans la file).
      if (drafts.current.size > 0) void enqueue(retryDrafts);
      return true;
    }
    saveFailed(path, content, await failureOf(res));
    return false;
  }, [enqueue, markSaved, retryDrafts, saveFailed]);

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
    if (!cur) return;
    if (cur.content === cur.saved) {
      setDraft(cur.path, undefined);
      return;
    }
    const refused = cur.conflict ? (cur.conflict === "stale" ? STALE : MISSING) : cur.refused;
    setDraft(cur.path, { content: cur.content, base: cur.base, refused });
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
        const cur = currentRef.current;
        const unsaved = drafts.current.has(path) || (cur?.path === path && cur.content !== cur.saved);
        // Fichier disparu mais modifications non enregistrées : montrées en conflit (recréer ou abandonner).
        if (!res?.ok && !(res?.status === 404 && unsaved)) {
          // Le fichier affiché reste affiché (pas de brouillon) : ses modifications restent suivies.
          setSave({ state: "error", message: res ? await errorOf(res) : OFFLINE });
          return;
        }
        const file = res.ok ? ((await res.json()) as FileJson) : null;
        keepDraft();
        const draft = drafts.current.get(path);
        if (draft !== undefined) setDraft(path, undefined);
        if (!file) {
          show({ path, language: filePathLang(path)!, content: draft!.content, saved: "", base: null, conflict: "missing", refused: null });
          setSave({ state: "error", message: MISSING + KEPT });
          acknowledge(path, draft!.content);
        } else {
          const next: Current = {
            path: file.path,
            language: file.language,
            content: file.content,
            saved: file.content,
            base: file.updatedAt || null,
            conflict: null,
            refused: null,
          };
          if (draft !== undefined && draft.content !== file.content) {
            next.content = draft.content;
            // Modifié ailleurs depuis la version du brouillon : rien ne part avant le choix du joueur.
            if (draft.base !== next.base) next.conflict = "stale";
            else next.refused = draft.refused;
          }
          show(next);
          if (next.conflict || next.refused) {
            setSave({ state: "error", message: (next.conflict ? STALE : next.refused) + KEPT });
            acknowledge(path, next.content);
          } else if (next.content !== next.saved) {
            setSave({ state: "dirty" });
            schedule();
          } else setSave({ state: "idle" });
        }
        if (drafts.current.size > 0) void enqueue(retryDrafts);
      });
      // Dernière ouverture demandée terminée (réussie ou non).
      return task.finally(() => setOpening((p) => (p === path ? null : p)));
    },
    [acknowledge, enqueue, keepDraft, retryDrafts, saveCurrent, schedule, setDraft, show],
  );

  const edit = useCallback(
    (content: string) => {
      const cur = currentRef.current;
      if (!cur || cur.content === content) return;
      // Contenu modifié : un refus précédent ne vaut plus pour lui.
      show({ ...cur, content, refused: null });
      // Conflit : le contenu reste suivi, rien ne part avant le choix du joueur.
      if (cur.conflict) return;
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
      setFiles((fs) => [...(fs ?? []).filter((f) => f.path !== path), { path, language: filePathLang(path)! }].sort(byPath));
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
        const known = currentRef.current?.path === from ? currentRef.current.base : (drafts.current.get(from)?.base ?? null);
        const res = await request(fileUrl(from), { method: "PATCH", headers: writeHeaders(known), body: JSON.stringify({ to }) });
        if (!res) return OFFLINE;
        if (!res.ok) return (await failureOf(res)).message;
        const version = (await versionOf(res)) ?? known;
        const language = filePathLang(to)!;
        setFiles((fs) => (fs ?? []).map((f) => (f.path === from ? { path: to, language } : f)).sort(byPath));
        const draft = drafts.current.get(from);
        if (draft !== undefined) {
          setDraft(from, undefined);
          setDraft(to, { ...draft, base: version });
        }
        const cur = currentRef.current;
        if (cur?.path === from) {
          show({ ...cur, path: to, language, base: version });
          // Contenu resté non enregistré (échec précédent) : nouvel essai sur le nouveau chemin.
          if (cur.content !== cur.saved && !cur.conflict) schedule();
        }
        return null;
      });
    },
    [enqueue, saveCurrent, schedule, setDraft, show],
  );

  /** Liste de la bibliothèque (première requête : elle crée les exemples d'une bibliothèque neuve). */
  const fetchList = useCallback(async (): Promise<{ files: LibraryFile[] } | { error: string }> => {
    const res = await request("/api/files");
    if (!res?.ok) return { error: res ? await errorOf(res) : OFFLINE };
    const { files: list } = (await res.json()) as { files: LibraryFile[] };
    listed.current = true;
    return { files: list.map((f) => ({ path: f.path, language: f.language })).sort(byPath) };
  }, []);

  /**
   * Liste du serveur complétée des fichiers qui n'y sont plus (supprimés ou renommés ailleurs) mais
   * dont des modifications ne sont pas enregistrées ici : le joueur peut les rouvrir, recréer ou abandonner.
   */
  const withUnsaved = useCallback((list: LibraryFile[]): LibraryFile[] => {
    const cur = currentRef.current;
    const extra = [...drafts.current.keys()];
    if (cur && (cur.content !== cur.saved || cur.conflict)) extra.push(cur.path);
    const known = new Set(list.map((f) => f.path));
    const missing = [...new Set(extra)].filter((p) => !known.has(p));
    return missing.length === 0 ? list : [...list, ...missing.map((path) => ({ path, language: filePathLang(path)! }))].sort(byPath);
  }, []);

  const applyList = useCallback(
    (r: { files: LibraryFile[] } | { error: string }) => {
      if ("error" in r) {
        setLoadError(r.error);
        return;
      }
      setLoadError(null);
      setFiles(withUnsaved(r.files));
      const first = r.files.find((f) => f.language === preferredLanguage) ?? r.files[0];
      if (first && !currentRef.current) void open(first.path);
    },
    [open, withUnsaved, preferredLanguage],
  );

  const reload = useCallback(() => fetchList().then(applyList), [fetchList, applyList]);

  /**
   * Relit le fichier affiché s'il n'a rien de non enregistré (retour sur la page, fenêtre de nouveau
   * active) : une modification faite ailleurs (autre onglet, onglet Code d'une mission) apparaît au lieu
   * d'être écrasée par la prochaine frappe. Disparu ailleurs : fermé, la liste est relue.
   */
  const refreshCurrent = useCallback(
    (): Promise<void> =>
      enqueue(async () => {
        const cur = currentRef.current;
        if (!cur || cur.content !== cur.saved || cur.conflict) return;
        const res = await request(fileUrl(cur.path));
        const now = currentRef.current;
        if (!now || now.path !== cur.path || now.content !== now.saved || now.conflict) return;
        if (res?.status === 404) {
          show(null);
          setSave({ state: "idle" });
          void reload();
          return;
        }
        if (!res?.ok) return;
        const file = (await res.json()) as FileJson;
        const base = file.updatedAt || null;
        if (base === now.base && file.content === now.content) return;
        show({ ...now, content: file.content, saved: file.content, base, refused: null });
        setSave({ state: "idle" });
      }),
    [enqueue, reload, show],
  );

  /**
   * Conflit du fichier affiché : `reload` reprend la version enregistrée (`missing` : abandonne les
   * modifications, le fichier n'existant plus) ; `overwrite` enregistre la version de l'éditeur à la
   * place (`missing` : recrée le fichier). Renvoie un message d'erreur, ou `null`.
   */
  const resolveConflict = useCallback(
    (choice: ConflictChoice): Promise<string | null> =>
      enqueue(async (): Promise<string | null> => {
        const cur = currentRef.current;
        if (!cur?.conflict) return null;
        const { path, language } = cur;
        const fail = async (res: Response | null) => {
          const failure = await failureOf(res);
          const now = currentRef.current;
          if (now?.path === path && failure.kind === "conflict") show({ ...now, conflict: failure.conflict });
          setSave({ state: "error", message: failure.message + KEPT });
          return failure.message;
        };
        if (choice === "reload") {
          if (cur.conflict === "missing") {
            clearTimer();
            show(null);
            setSave({ state: "idle" });
            acknowledge(path, undefined);
            setFiles((fs) => (fs ?? []).filter((f) => f.path !== path));
            return null;
          }
          const res = await request(fileUrl(path));
          if (!res?.ok) return fail(res);
          const file = (await res.json()) as FileJson;
          if (currentRef.current?.path !== path) return null;
          show({ path, language, content: file.content, saved: file.content, base: file.updatedAt || null, conflict: null, refused: null });
          setSave({ state: "idle" });
          acknowledge(path, undefined);
          return null;
        }
        const content = cur.content;
        const res =
          cur.conflict === "missing"
            ? await request("/api/files", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ path, content }) })
            : await put(path, content, null);
        if (!res?.ok) {
          // Recréation impossible car un fichier porte de nouveau ce nom : c'est un conflit « modifié ailleurs ».
          if (cur.conflict === "missing" && res?.status === 409) {
            const now = currentRef.current;
            if (now?.path === path) show({ ...now, conflict: "stale" });
            setSave({ state: "error", message: STALE + KEPT });
            return STALE;
          }
          return fail(res);
        }
        const base = await versionOf(res);
        if (cur.conflict === "missing") {
          setFiles((fs) => [...(fs ?? []).filter((f) => f.path !== path), { path, language }].sort(byPath));
        }
        acknowledge(path, undefined);
        const now = currentRef.current;
        if (now?.path === path) {
          show({ ...now, saved: content, base, conflict: null, refused: null });
          if (now.content === content) setSave({ state: "saved" });
          else {
            setSave({ state: "dirty" });
            schedule();
          }
        }
        return null;
      }),
    [acknowledge, enqueue, schedule, show],
  );

  const remove = useCallback(
    async (path: string): Promise<string | null> => {
      // Rien à enregistrer pour un fichier supprimé : un PUT le recréerait.
      if (currentRef.current?.path === path) clearTimer();
      return enqueue(async () => {
        const known = currentRef.current?.path === path ? currentRef.current.base : (drafts.current.get(path)?.base ?? null);
        const res = await request(fileUrl(path), { method: "DELETE", headers: writeHeaders(known, false) });
        if (!res?.ok && res?.status !== 404) {
          const cur = currentRef.current;
          if (cur?.path === path && cur.content !== cur.saved && !cur.conflict) schedule();
          const failure = await failureOf(res);
          // Modifié ailleurs : la version enregistrée est rechargée (si rien n'est en cours ici) avant de décider.
          if (failure.kind === "conflict" && cur?.path === path) void refreshCurrent();
          return failure.message;
        }
        if (drafts.current.has(path)) setDraft(path, undefined);
        acknowledge(path, undefined);
        setFiles((fs) => (fs ?? []).filter((f) => f.path !== path));
        if (currentRef.current?.path === path) {
          clearTimer();
          show(null);
          setSave({ state: "idle" });
        }
        return null;
      });
    },
    [acknowledge, enqueue, refreshCurrent, schedule, setDraft, show],
  );

  // Liste d'abord, puis ouvre le premier fichier. Aussi au retour sur une page gardée en mémoire
  // (cacheComponents) : liste rafraîchie, fichier ouvert conservé et relu s'il n'a rien de non enregistré.
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    if (currentRef.current) void refreshCurrent();
    fetchList().then((r) => {
      if (active) applyList(r);
    });
    return () => {
      active = false;
      // Page quittée ou masquée : enregistre tout de suite ce qui attendait le délai.
      if (timer.current !== null) void flush();
    };
  }, [enabled, fetchList, applyList, flush, refreshCurrent]);

  /**
   * Page fermée ou masquée : envoie tout de suite le fichier affiché et les brouillons non enregistrés
   * avec `keepalive` (la requête survit à la fermeture). Vrai si tout a pu partir ; faux si une requête
   * de la file est en cours (l'ordre ne serait plus garanti) ou si le budget `keepalive` est dépassé.
   */
  const sendOnExit = useCallback((): boolean => {
    // Brouillons refusés : un nouvel envoi échouerait encore ; ils avertissent tant qu'ils n'ont pas été revus.
    const pending: [string, string, string | null][] = [...drafts.current]
      .filter(([, d]) => !d.refused)
      .map(([path, d]) => [path, d.content, d.base]);
    const unseen = [...drafts.current].some(([path, d]) => d.refused && acknowledged.current.get(path) !== d.content);
    const cur = currentRef.current;
    const dirty = cur !== null && cur.content !== cur.saved;
    // Fichier affiché en conflit : rien ne part sans le choix du joueur, la fermeture avertit.
    if (cur && dirty && !cur.conflict) pending.push([cur.path, cur.content, cur.base]);
    const blocked = unseen || (dirty && cur.conflict !== null);
    const todo = pending.filter(([path, content]) => exitSending.current.get(path) !== content);
    if (todo.length === 0) return !blocked;
    if (busy.current > 0) return false;
    clearTimer();
    let budget = KEEPALIVE_BUDGET_BYTES;
    let complete = !blocked;
    const sends: Promise<void>[] = [];
    for (const [path, content, base] of todo) {
      const size = new TextEncoder().encode(JSON.stringify({ content })).length;
      if (size > budget) {
        complete = false;
        continue;
      }
      budget -= size;
      exitSending.current.set(path, content);
      sends.push(
        // Page restée ouverte (onglet masqué puis repris…) : la réponse est traitée comme celle d'un
        // enregistrement normal (conflit affiché, brouillon refusé signalé, nouvel essai), jamais ignorée.
        put(path, content, base, true).then(async (res) => {
          if (exitSending.current.get(path) === content) exitSending.current.delete(path);
          if (res?.ok) markSaved(path, content, await versionOf(res));
          else saveFailed(path, content, await failureOf(res));
        }),
      );
    }
    // Dans la file : les requêtes suivantes partent après celles-ci.
    if (sends.length > 0) void enqueue(() => Promise.all(sends));
    return complete;
  }, [enqueue, markSaved, saveFailed]);

  const armed = currentDirty || draftViews.some((d) => d.pending);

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
      else void refreshCurrent();
    };
    // Fenêtre de nouveau active : le fichier affiché a pu être modifié ailleurs (autre onglet).
    const onFocus = () => void refreshCurrent();
    const onOnline = () => {
      void flush();
      void enqueue(retryDrafts);
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onFocus);
    };
  }, [enqueue, flush, refreshCurrent, retryDrafts, sendOnExit]);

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
      setFiles(withUnsaved(r.files));
    }
    return r;
  }, [fetchList, withUnsaved]);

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
      const language = filePathLang(path);
      if (draft !== undefined && language) return { ok: true, file: { path, language, content: draft.content } };
      const res = await enqueue(() => request(fileUrl(path)));
      if (res?.status === 404) return { ok: false, missing: true };
      if (!res?.ok) return { ok: false, missing: false, error: res ? await errorOf(res) : OFFLINE };
      const file = (await res.json()) as OpenFile;
      return { ok: true, file: { path: file.path, language: file.language, content: file.content } };
    },
    [enqueue, list],
  );

  const draftPaths = draftViews.map((d) => d.path);
  /** Fichiers dont des modifications n'ont pas pu être enregistrées (brouillons, ou fichier affiché en échec). */
  const unsaved =
    save.state === "error" && currentDirty && current ? [...draftPaths, current.path].sort() : draftPaths;
  /** Brouillons refusés par le serveur : chemin → message (bulle et nom accessible dans l'arborescence). */
  const unsavedErrors = Object.fromEntries(draftViews.flatMap((d) => (d.refused ? [[d.path, d.refused]] : [])));

  return {
    files,
    loadError,
    reload,
    current,
    opening,
    unsaved,
    unsavedErrors,
    conflict,
    resolveConflict,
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
