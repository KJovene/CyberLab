"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Group, Panel, usePanelRef } from "react-resizable-panels";
import { filePathLang, scriptCommandLine, type SavedAction } from "@/engine/game/runActions";
import { MissionRun } from "@/engine/game/missionRun";
import { fixXpAvailable, mergeCapturedRun, progressXp, type CapturedRun, type MissionProgress } from "@/engine/game/scoring";
import { getMission, nextMission } from "@/missions";
import { isCodeRunnerSupported } from "@/runtime/CodeRunner";
import { useLibrary, type OpenFile } from "@/components/atelier/useLibrary";
import { TerminalView } from "@/components/terminal/Terminal";
import { useTerminal } from "@/components/terminal/useTerminal";
import { Button } from "@/components/ui/Button";
import { useSavedLayout } from "@/components/ui/panelLayout";
import { ResizeHandle } from "@/components/ui/ResizeHandle";
import { useDesktopLayout, type DesktopLayout } from "@/components/ui/useDesktopLayout";
import { CodePanel } from "./CodePanel";
import { DebriefPanel } from "./DebriefPanel";
import { FixPanel } from "./FixPanel";
import { BriefingPanel, GuidePanel } from "./MissionPanel";
import { MissionHeader } from "./MissionHeader";
import { RestartButton } from "./RestartButton";
import { SaveStatus } from "./SaveStatus";
import { useRunSync } from "./useRunSync";
import { MobileTabs, type TabId } from "./MobileTabs";
import { HintPanel, ObjectivesPanel, type HintView } from "./ObjectivesPanel";
import { launchedScript, listScripts, notFound, parseScriptLine, scriptsDir, worldScripts, wrongLanguage, type ScriptLine } from "./scriptCommand";
import { useFixEditor } from "./useFixEditor";
import { useScriptRunner, type ScriptLoad } from "./useScriptRunner";
import { useWorldScripts } from "./useWorldScripts";

/** Zone principale (ordinateur : bascule au-dessus ; mobile : onglets Terminal et Code). */
type MainView = "terminal" | "code";

const subscribeNothing = () => () => {};
const endLine = (text: string) => (text === "" || text.endsWith("\n") ? text : `${text}\n`);

type ScreenProps = {
  missionId: string;
  initialActions?: SavedAction[];
  /**
   * Date de début de la partie sauvegardée (ISO 8601, enregistrée par le serveur) : départ de l'horloge
   * simulée, la même qu'au rejeu serveur. Absente pour une partie neuve (elle commence maintenant).
   */
  startedAt?: string;
  /** La partie sauvegardée n'a pas pu être relue : rien n'est joué ni sauvegardé tant que le joueur n'a pas choisi. */
  unreadable?: boolean;
  /**
   * Progression acquise (fusion du serveur, toutes parties réussies ; `null` : jamais réussie) : le débrief
   * y ajoute la partie en cours pour les chemins trouvés et l'XP gagnée.
   */
  progress?: MissionProgress | null;
  /** Missions déjà réussies (au chargement) : « Mission suivante » du débrief. */
  completedIds?: readonly string[];
};

const NONE: readonly string[] = [];

/**
 * Partie rejouée avec la date de début retenue par le serveur : journal à rejouer et état de sa sauvegarde
 * (voir `useRunSync`).
 */
type Rebuilt = { actions: SavedAction[]; startedAt: string; savedJson: string | null; captureSaved: boolean };

/** Ce que la partie apporte à la progression si elle est capturée (mêmes données que le rejeu serveur). */
const capturedRun = (run: MissionRun): CapturedRun => ({ hintsUsed: run.hintsUsed(), paths: run.pathsAchieved(), fix: run.fixState() });

export function MissionScreen({ missionId, initialActions = [], startedAt, unreadable = false, progress = null, completedIds = NONE }: ScreenProps) {
  // Chaque « Rejouer » / « Recommencer » change la clé : tout l'état (run, terminal, onglet, indice) est recréé.
  const [runKey, setRunKey] = useState(0);
  const [blocked, setBlocked] = useState(unreadable);
  // Progression des parties précédentes : celle du serveur, puis chaque partie capturée avant « Rejouer ».
  const [earlier, setEarlier] = useState(progress);
  // Partie en cours rejouée avec la date de début du serveur (changement de clé : vue recréée).
  const [rebuilt, setRebuilt] = useState<Rebuilt | null>(null);
  // La partie ne peut être recréée que côté client (horloge) : serveur et première passe d'hydratation
  // rendent une partie neuve, puis la partie sauvegardée est rejouée une fois hydraté.
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  if (blocked) {
    return (
      <UnreadableRun
        missionId={missionId}
        hydrated={hydrated}
        onRestarted={() => {
          setBlocked(false);
          setRunKey((k) => k + 1);
        }}
      />
    );
  }
  return (
    <MissionView
      key={`${runKey}-${hydrated}`}
      missionId={missionId}
      hydrated={hydrated}
      initialActions={rebuilt ? rebuilt.actions : hydrated && runKey === 0 ? initialActions : []}
      startedAt={rebuilt ? rebuilt.startedAt : hydrated && runKey === 0 ? startedAt : undefined}
      rebuilt={rebuilt}
      earlier={earlier}
      completedIds={completedIds}
      onReplay={(record) => {
        if (record) setEarlier(record);
        setRebuilt(null);
        setRunKey((k) => k + 1);
      }}
      onRebuild={(r) => {
        setRebuilt(r);
        setRunKey((k) => k + 1);
      }}
    />
  );
}

const HINT_DURING_SCRIPT = "Indice indisponible pendant l'exécution d'un script — attends sa fin ou arrête-le (Ctrl+C).";

const RESTART_FAILED = "Impossible de recommencer — vérifie ta connexion et réessaie.";

/**
 * Partie sauvegardée illisible : état d'erreur explicite. Ni terminal ni sauvegarde automatique
 * (la sauvegarde n'est jamais écrasée d'office) ; « Recommencer » l'efface puis ouvre une partie neuve.
 */
function UnreadableRun({ missionId, hydrated, onRestarted }: { missionId: string; hydrated: boolean; onRestarted: () => void }) {
  const def = getMission(missionId);
  if (!def) throw new Error(`Mission inconnue : ${missionId}`);
  const [failed, setFailed] = useState(false);

  const restart = async () => {
    setFailed(false);
    try {
      const res = await fetch(`/api/missions/${encodeURIComponent(missionId)}/run`, { method: "DELETE" });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      setFailed(true);
      return;
    }
    onRestarted();
  };

  return (
    <div data-hydrated={hydrated} className="flex h-[100dvh] flex-col bg-encre pt-[env(safe-area-inset-top)]">
      <MissionHeader title={def.title} scope={def.scope} />
      <main className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-xl space-y-3 rounded-panel border border-alerte bg-ardoise p-4">
          <p className="text-base font-bold text-papier">Cette partie sauvegardée n&apos;a pas pu être relue.</p>
          <p className="text-base text-brume">
            Elle reste enregistrée telle quelle : rien n&apos;est effacé tant que tu ne choisis pas de recommencer. Ta
            réussite et ton XP sont conservées dans tous les cas.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <RestartButton onConfirm={restart} variant="primary" />
            <Button href="/" variant="secondary">
              Retour aux missions
            </Button>
          </div>
          {failed ? (
            <p role="alert" className="text-sm text-alerte">
              {RESTART_FAILED}
            </p>
          ) : null}
        </div>
      </main>
    </div>
  );
}

interface ViewProps {
  missionId: string;
  hydrated: boolean;
  initialActions: SavedAction[];
  /** Date de début de la partie reprise ; absente : partie neuve, commencée maintenant. */
  startedAt: string | undefined;
  /** Partie rejouée avec la date de début du serveur (sinon `null`). */
  rebuilt: Rebuilt | null;
  /** Rejoue la partie en cours avec la date de début retenue par le serveur. */
  onRebuild: (r: Rebuilt) => void;
  /** Progression des parties précédentes (serveur, puis parties rejouées dans cette page). */
  earlier: MissionProgress | null;
  completedIds: readonly string[];
  /** Nouvelle partie ; `record` : progression avec la partie quittée si elle était capturée (comptée par le serveur). */
  onReplay: (record: MissionProgress | null) => void;
}

function MissionView({ missionId, hydrated, initialActions, startedAt, rebuilt, earlier, completedIds, onReplay, onRebuild }: ViewProps) {
  const def = getMission(missionId);
  if (!def) throw new Error(`Mission inconnue : ${missionId}`);

  // Horloge simulée : même départ que le rejeu serveur (date enregistrée, ou maintenant pour une partie neuve,
  // envoyée avec ses sauvegardes et retenue par le serveur à la première).
  const [run] = useState(() => MissionRun.restore(def, initialActions, { startedAt: startedAt ? new Date(startedAt) : new Date() }));
  // Avant `useRunSync` : au démontage, le script en cours est terminé (action journalisée) pendant que la
  // sauvegarde automatique écoute encore (les nettoyages d'effets suivent l'ordre de déclaration).
  const scripts = useScriptRunner(run);
  // Même raison : le dernier brouillon de correction est enregistré au démontage, avant la sauvegarde.
  const fixEditor = useFixEditor(run);
  // Fermeture de la page : les brouillons de correction sont enregistrés puis envoyés (keepalive).
  // Date de début retenue par le serveur, différente de celle de la partie : rejouée avec elle (ci-dessous).
  const [serverStart, setServerStart] = useState<string | null>(null);
  const sync = useRunSync(run, missionId, {
    beforeExit: fixEditor.flushForExit,
    onStartedAt: setServerStart,
    resumed: rebuilt ? { savedJson: rebuilt.savedJson, captureSaved: rebuilt.captureSaved } : undefined,
  });
  const [, setVersion] = useState(0);
  const [tab, setTab] = useState<TabId>("mission");
  const [view, setView] = useState<MainView>("terminal");
  // La bibliothèque n'est chargée qu'à la première ouverture de l'onglet Code (ou à la demande du terminal).
  const [codeOpened, setCodeOpened] = useState(false);
  const [hintState, setHintState] = useState<(HintView & { objectiveId: string }) | null>(null);
  const [briefingOpen, setBriefingOpen] = useState(rebuilt === null);
  const [briefingAutoClosed, setBriefingAutoClosed] = useState(false);
  /** `null` au rendu serveur et avant l'hydratation. */
  const supported = useSyncExternalStore(subscribeNothing, isCodeRunnerSupported, () => null);
  /** Au-dessus de `lg` : sections redimensionnables (sinon onglets ; `null` aussi avant l'hydratation). */
  const desktop = useDesktopLayout();
  // Scripts bash : chaque enregistrement est copié dans ~/scripts de la machine (`useWorldScripts`).
  const savedScript = useRef<(path: string, content: string) => void>(() => {});
  // Missions Linux : l'onglet Code s'ouvre sur un script bash (exemples/bonjour.sh), les autres sur l'exemple Python.
  const lib = useLibrary({
    enabled: codeOpened,
    onSaved: (path, content) => savedScript.current(path, content),
    preferredLanguage: def.thematique === "linux" ? "bash" : undefined,
  });
  const copies = useWorldScripts(run, lib);
  useEffect(() => {
    savedScript.current = copies.saved;
  });
  /** Incrémenté par « Exécuter » : demande de focus sur le terminal (0 : aucune). */
  const [focusRequest, setFocusRequest] = useState(0);
  const terminalInput = useRef<HTMLInputElement>(null);
  /** Incrémenté par « Corriger la faille » du débrief : focus sur le titre du panneau de correction. */
  const [fixFocus, setFixFocus] = useState(0);
  const fixHeading = useRef<HTMLHeadingElement>(null);
  const term = useTerminal(run, {
    busy: scripts.busy,
    inputPrompt: scripts.inputPrompt,
    onInput: scripts.answer,
    onInterrupt: scripts.stop,
    beforeLine: copies.beforeLine,
    intercept: (line) => {
      const cmd = parseScriptLine(line, run.session);
      if (cmd) return () => runScriptLine(cmd);
      // Script bash de la bibliothèque lancé alors qu'il est absent de la machine : copié d'abord.
      const launched = launchedScript(line, run.session);
      return launched ? () => launchFromLibrary(launched, line) : null;
    },
  });

  useEffect(() => run.subscribe(() => setVersion((v) => v + 1)), [run]);

  // Le serveur rejoue la partie depuis une autre date de début (la sienne était refusée, ou la partie a été
  // recréée entre-temps) : la même partie est rejouée ici avec cette date, pour que l'heure affichée et ce
  // qui en dépend (fichiers, variables, capture) restent ceux du serveur. Après le script en cours
  // (son action n'est journalisée qu'à la fin), brouillons de correction enregistrés d'abord.
  const rebuilding = useRef(false);
  useEffect(() => {
    if (serverStart === null || scripts.busy || rebuilding.current) return;
    rebuilding.current = true;
    fixEditor.flushForExit();
    onRebuild({ actions: [...run.actions()], startedAt: serverStart, savedJson: sync.savedJson(), captureSaved: sync.captureSaved });
  }, [serverStart, scripts.busy, fixEditor, run, sync, onRebuild]);

  // Après « Exécuter » : le champ du terminal (affiché à ce rendu) reçoit le focus, Ctrl+C marche
  // aussitôt. Pointeur précis seulement : sur téléphone, le clavier virtuel s'ouvrirait.
  useEffect(() => {
    if (focusRequest > 0 && window.matchMedia?.("(pointer: fine)").matches) terminalInput.current?.focus();
  }, [focusRequest]);

  // Le titre focalisé défile en haut de la vue (panneau latéral sur ordinateur, onglet Correction sur
  // mobile) : l'éditeur suit, au lieu des objectifs rappelés au-dessus.
  useEffect(() => {
    if (fixFocus === 0) return;
    fixHeading.current?.focus({ preventScroll: true });
    fixHeading.current?.scrollIntoView?.({ block: "start" });
  }, [fixFocus]);

  /** `bash scripts/x.sh` (ou `./`, `source`) d'un script de la bibliothèque absent de la machine. */
  function launchFromLibrary(path: string, line: string) {
    void scripts.exclusive(async (signal) => {
      const r = await lib.read(path);
      if (signal.aborted) return;
      if (r.ok && r.file.language === "bash") copies.copy(path, r.file.content);
      term.resume(line);
    });
  }

  /** `python|node <fichier>` ou `ls ~/scripts` tapés dans le terminal (voir `scriptCommand.ts`). */
  function runScriptLine(cmd: ScriptLine) {
    if (cmd.kind === "ls") {
      void scripts.exclusive(async (signal) => {
        const r = await lib.list();
        if (signal.aborted) return;
        // Bibliothèque Python/JS et fichiers de la machine (scripts bash copiés, fichiers créés au terminal).
        const { cred, home } = run.session.login;
        const machine = worldScripts(run.session.world.attacker.vfs, scriptsDir(home), cred);
        const out =
          "error" in r
            ? { stdout: "", stderr: `ls: cannot access '${cmd.targets[0].arg}': ${r.error}` }
            : listScripts([...r.files.filter((f) => f.language !== "bash"), ...machine], cmd);
        term.write("stdout", out.stdout);
        term.write("stderr", endLine(out.stderr));
      });
      return;
    }
    const { command, lang, path, abs } = cmd;
    const load = async (): Promise<ScriptLoad> => {
      const fileLang = path === null ? null : filePathLang(path);
      if (path === null || fileLang === null) return { ok: false, ...notFound(command, abs) };
      if (fileLang !== lang) return { ok: false, ...wrongLanguage(command, path) };
      const r = await lib.read(path);
      if (r.ok) return { ok: true, code: r.file.content };
      if (r.missing) return { ok: false, ...notFound(command, abs) };
      return { ok: false, stderr: `(CyberLab) impossible de lire ${path} : ${r.error}`, exitCode: 1 };
    };
    void scripts.execute({ lang, file: path ?? "", load }, term.write);
  }

  function showView(v: MainView) {
    setView(v);
    setTab(v);
    if (v === "code") setCodeOpened(true);
  }

  function changeTab(t: TabId) {
    if (t === "terminal" || t === "code") showView(t);
    else setTab(t);
  }

  /**
   * « Exécuter » de l'onglet Code : la commande et la sortie s'affichent dans le terminal. Un script bash
   * est d'abord copié dans la machine, puis lancé comme une ligne tapée (`bash ~/scripts/…`, journalisée).
   */
  function runFromEditor(file: OpenFile) {
    // Script bash : version de la machine modifiée au terminal → rien n'est lancé sans le choix du joueur
    // (message dans l'onglet Code, qui reste affiché).
    if (file.language === "bash" && copies.copy(file.path, file.content) !== "copied") return;
    showView("terminal");
    setFocusRequest((n) => n + 1);
    if (file.language === "bash") {
      term.runLine(`bash ~/scripts/${file.path}`);
      return;
    }
    const lang = file.language;
    term.echo(scriptCommandLine(lang, file.path));
    void scripts.execute({ lang, file: file.path, load: async () => ({ ok: true, code: file.content }) }, term.write);
  }

  const shown = lib.current;
  const worldCopy =
    shown?.language === "bash"
      ? {
          state: copies.stateOf(shown.path, shown.content),
          error: copies.error?.path === shown.path ? copies.error.message : null,
          onCopy: () => void copies.copy(shown.path, shown.content, { replace: true }),
        }
      : null;

  const objectives = run.objectives();
  const phase = run.phase();
  // Phases « captured » et « fixed » : débrief et correction.
  const captured = phase !== "attack";
  const fixState = run.fixState();
  const thisRun = capturedRun(run);
  // Progression avec la partie en cours, fusionnée comme le serveur la fusionne à la sauvegarde.
  const record = captured ? mergeCapturedRun(def.xp, earlier, thisRun) : earlier;
  // Proposée une fois la capture enregistrée (la réussite est alors acquise côté serveur, et l'accueil la montre).
  const next = captured && sync.captureSaved ? nextMission(def.id, completedIds) : undefined;

  // Efface la sauvegarde (après l'envoi en cours) puis repart d'une partie neuve ; en cas d'échec, rien ne change.
  // La progression transmise inclut la partie quittée si elle est capturée (le serveur l'a comptée).
  const restart = async () => {
    if (!(await sync.restart())) return;
    onReplay(run.phase() === "attack" ? null : mergeCapturedRun(def.xp, earlier, capturedRun(run)));
  };
  const current = objectives.find((o) => o.current);
  // Un indice n'est montré que tant que son objectif est l'objectif courant.
  const hint = hintState && hintState.objectiveId === current?.id ? hintState : null;

  // Briefing ouvert tant qu'aucune commande n'a été tapée ; replié une seule fois ensuite.
  const typed = run.session.history.length > 0;
  if (typed && !briefingAutoClosed) {
    setBriefingAutoClosed(true);
    setBriefingOpen(false);
  }

  // Après la capture, l'onglet Objectifs devient Correction (P5-R14), si la mission en a une (le parcours
  // Bases Linux n'en a pas : l'onglet reste Objectifs).
  const correcting = captured && def.correction !== undefined;
  const activeTab: TabId = correcting && tab === "objectifs" ? "correction" : tab;
  const show = (...t: TabId[]) => (t.includes(activeTab) ? "" : "hidden lg:block");
  const openCorrection = () => {
    setTab("correction");
    setFixFocus((n) => n + 1);
  };
  const guide = captured ? undefined : current?.guide;
  const mainTab = tab === "terminal" || tab === "code";
  const busyLabel =
    scripts.status === "loading" ? "Chargement de Python… (Ctrl+C pour annuler)" : "Script en cours — Ctrl+C pour l'arrêter";

  // Zone principale (bascule Terminal / Code, terminal, éditeur) et panneau latéral : mêmes contenus en
  // onglets (sous `lg`) et en sections redimensionnables (au-dessus).
  const mainZone = (
    <>
      <div role="group" aria-label="Zone principale" className="mb-2 hidden shrink-0 gap-1 lg:flex">
        {(["terminal", "code"] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => showView(v)}
            className={`min-h-11 rounded-control border px-4 text-base transition-colors hover:bg-trait/20 hover:text-papier ${
              view === v ? "border-sodium font-bold text-papier" : "border-trait text-brume"
            }`}
          >
            {v === "terminal" ? "Terminal" : "Code"}
          </button>
        ))}
      </div>
      {captured && view === "terminal" && (
        <p className="mb-2 rounded-control border border-signal bg-ardoise px-3 py-2 text-base text-signal lg:hidden">
          {correcting
            ? "Mission accomplie ! Lis le débrief (onglet Mission), puis corrige la faille (onglet Correction)."
            : "Mission accomplie ! Lis le débrief (onglet Mission)."}
        </p>
      )}
      <div className={`min-h-0 flex-1 flex-col ${view === "terminal" ? "flex" : "hidden"}`}>
        <TerminalView t={term} busyLabel={busyLabel} inputRef={terminalInput} className="min-h-0 flex-1" />
      </div>
      {codeOpened && (
        <div className={`min-h-0 flex-1 flex-col ${view === "code" ? "flex" : "hidden"}`}>
          <CodePanel
            lib={lib}
            supported={supported}
            busy={scripts.busy}
            blocked={run.scriptBlocked()}
            world={worldCopy}
            onOpened={(f) => {
              if (f.language === "bash") copies.copy(f.path, f.content, { quiet: true });
            }}
            onRun={runFromEditor}
            onStop={scripts.stop}
            className="min-h-0 flex-1"
          />
        </div>
      )}
    </>
  );
  const sideZone = (
    <div className="space-y-4">
      {captured && (
        <div className={show("mission")}>
          <DebriefPanel
            def={def}
            xp={progressXp(def, record)}
            fixXp={fixXpAvailable(def, earlier, thisRun)}
            fixedBefore={earlier?.fixValidated ?? false}
            next={next ? { id: next.id, title: next.title } : null}
            pathsFound={record?.pathsFound ?? []}
            fixed={phase === "fixed"}
            showReference={fixState.validated || fixState.revealed}
            onOpenCorrection={def.correction ? openCorrection : undefined}
            onReplay={restart}
          />
        </div>
      )}
      <div className={show("objectifs", "correction")}>
        <ObjectivesPanel objectives={objectives} />
      </div>
      {captured ? (
        def.correction && (
          <div className={show("correction")}>
            <FixPanel def={def} run={run} editor={fixEditor} headingRef={fixHeading} />
          </div>
        )
      ) : (
        <div className={show("objectifs")}>
          <HintPanel
            hint={hint}
            canHint={!!current}
            // Pendant un script, le moteur refuse l'indice (ordre du rejeu) : le bouton le dit.
            unavailable={scripts.busy ? HINT_DURING_SCRIPT : null}
            onHint={() => {
              const h = run.requestHint();
              setHintState(h && current ? { ...h, objectiveId: current.id } : null);
            }}
          />
        </div>
      )}
      {guide && (
        <div className={show("mission")}>
          <GuidePanel guide={guide} />
        </div>
      )}
      <div className={show("mission")}>
        <BriefingPanel def={def} open={briefingOpen} onToggle={() => setBriefingOpen((o) => !o)} />
      </div>
    </div>
  );

  return (
    <div
      data-hydrated={hydrated}
      className="flex h-[100dvh] flex-col bg-encre pt-[env(safe-area-inset-top)]"
    >
      <MissionHeader
        title={def.title}
        scope={def.scope}
        actions={
          <>
            <SaveStatus status={sync.status} message={sync.message} />
            <RestartButton onConfirm={restart} />
          </>
        }
      />
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {desktop ? (
          <MissionPanels layout={desktop} main={mainZone} side={sideZone} />
        ) : (
          <>
            <div className={`relative min-h-0 min-w-0 flex-1 flex-col p-2 lg:flex lg:p-3 ${mainTab ? "flex" : "hidden"}`}>
              {mainZone}
            </div>
            <aside
              // `relative` : les éléments en position absolue (ex. textes `sr-only`) restent
              // contenus dans le panneau qui défile au lieu d'agrandir toute la page.
              // Largeur bornée (le terminal prend le reste) : lignes de texte lisibles, même à côté de la barre latérale.
              className={`relative min-h-0 flex-1 overflow-y-auto p-3 lg:block lg:w-80 lg:flex-none lg:border-l lg:border-trait xl:w-[26rem] 2xl:w-[30rem] ${mainTab ? "hidden" : ""}`}
            >
              {sideZone}
            </aside>
          </>
        )}
      </main>
      <MobileTabs tab={activeTab} onChange={changeTab} correcting={correcting} />
    </div>
  );
}

/** Identifiants des panneaux de l'écran de mission (clés de la taille mémorisée, `mission`). */
const MISSION_PANELS = ["panneau-principal", "panneau-lateral"] as const;

/** Largeurs par défaut du panneau latéral : celles de la mise en page en CSS (`lg:w-80 xl:w-[26rem] 2xl:w-[30rem]`). */
const SIDE_WIDTH: Record<DesktopLayout, string> = { lg: "20rem", xl: "26rem", "2xl": "30rem" };

/** Largeur minimale de la zone principale : ~41 colonnes de terminal une fois le remplissage retiré, quelle que soit la fenêtre. */
const MAIN_MIN_WIDTH = "26rem";

/**
 * Ordinateur (au-dessus de `lg`) : zone principale | panneau latéral, séparés par une poignée. Minimums : la
 * zone principale garde 26 rem (au moins ~40 colonnes de terminal, même à 1024 px), le panneau 16 rem (objectifs lisibles).
 * Le terminal suit la largeur de sa zone : retour à la ligne du journal, bas du journal gardé (`TerminalView`).
 */
function MissionPanels({ layout, main, side }: { layout: DesktopLayout; main: ReactNode; side: ReactNode }) {
  const saved = useSavedLayout("mission", MISSION_PANELS);
  const sidePanel = usePanelRef();
  const sideWidth = SIDE_WIDTH[layout];
  return (
    <Group
      id="panneaux-mission"
      orientation="horizontal"
      defaultLayout={saved.defaultLayout}
      onLayoutChanged={saved.onLayoutChanged}
    >
      <Panel id="panneau-principal" minSize={MAIN_MIN_WIDTH} className="relative flex min-h-0 min-w-0 flex-col p-3" style={{ overflow: "hidden" }}>
        {main}
      </Panel>
      <ResizeHandle
        label="Redimensionner le panneau latéral"
        orientation="horizontal"
        onReset={() => {
          saved.forget();
          sidePanel.current?.resize(sideWidth);
        }}
      />
      {/* `relative` : les textes `sr-only` restent contenus dans le panneau qui défile. */}
      <Panel id="panneau-lateral" panelRef={sidePanel} defaultSize={sideWidth} minSize="16rem" className="relative min-h-0">
        <aside className="p-3">{side}</aside>
      </Panel>
    </Group>
  );
}
