import type { ReactNode } from "react";
import { Group, Panel, usePanelRef } from "react-resizable-panels";
import { useSavedLayout } from "../ui/panelLayout";
import { ResizeHandle } from "../ui/ResizeHandle";
import { useDesktopLayout, type DesktopLayout } from "../ui/useDesktopLayout";

/** Identifiants des panneaux de l'écran de mission (clés de la taille mémorisée, `mission`). */
const MISSION_PANELS = ["panneau-principal", "panneau-lateral"] as const;

/** Largeurs par défaut du panneau latéral. */
const SIDE_WIDTH: Record<DesktopLayout, string> = { lg: "20rem", xl: "26rem", "2xl": "30rem" };

/** Largeur minimale de la zone principale : ~41 colonnes de terminal une fois le remplissage retiré, quelle que soit la fenêtre. */
const MAIN_MIN_WIDTH = "26rem";

type Props = {
  main: ReactNode;
  side: ReactNode;
  /** Sous `lg`, une seule des deux zones est affichée. */
  shown: "main" | "side";
};

/** Zone principale et panneau latéral : côte à côte au-dessus de `lg`, l'un ou l'autre en dessous. */
export function MissionPanels({ main, side, shown }: Props) {
  const desktop = useDesktopLayout();
  if (desktop) return <ResizablePanels layout={desktop} main={main} side={side} />;
  return (
    <>
      <div className={`relative min-h-0 min-w-0 flex-1 flex-col p-2 ${shown === "main" ? "flex" : "hidden"}`}>{main}</div>
      {/* `relative` : les textes `sr-only` restent contenus dans le panneau qui défile au lieu d'agrandir la page. */}
      <aside className={`relative min-h-0 flex-1 overflow-y-auto p-3 ${shown === "side" ? "" : "hidden"}`}>{side}</aside>
    </>
  );
}

/**
 * Zone principale | panneau latéral, séparés par une poignée. Minimums : la zone principale garde 26 rem (au moins
 * ~40 colonnes de terminal, même à 1024 px), le panneau 16 rem (objectifs lisibles).
 */
function ResizablePanels({ layout, main, side }: { layout: DesktopLayout; main: ReactNode; side: ReactNode }) {
  const saved = useSavedLayout("mission", MISSION_PANELS);
  const sidePanel = usePanelRef();
  const sideWidth = SIDE_WIDTH[layout];
  return (
    <Group id="panneaux-mission" orientation="horizontal" defaultLayout={saved.defaultLayout} onLayoutChanged={saved.onLayoutChanged}>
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
