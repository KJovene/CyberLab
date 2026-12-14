/**
 * Barre latérale réduite ou dépliée : mémorisée dans le navigateur (localStorage), propre à l'appareil.
 * Un script exécuté pendant la lecture du HTML (`SIDEBAR_SCRIPT`) l'applique avant le premier affichage :
 * pas de saut de mise en page au chargement. Ensuite, React lit la même source (`useSyncExternalStore`).
 */

export const SIDEBAR_STORAGE_KEY = "cyberlab:barre-laterale";
/** Id de la barre (tablette, ordinateur) ; l'attribut `data-reduite` y pilote l'affichage en CSS. */
export const RAIL_ID = "barre-laterale";

const COLLAPSED = "reduite";
const EXPANDED = "ouverte";

/** État en mémoire : suit le stockage, et reste utilisable si le stockage est indisponible. */
let current: boolean | null = null;
const listeners = new Set<() => void>();

function stored(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === COLLAPSED;
  } catch {
    return false;
  }
}

export function readCollapsed(): boolean {
  if (current === null) current = stored();
  return current;
}

export function setCollapsed(collapsed: boolean) {
  current = collapsed;
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? COLLAPSED : EXPANDED);
  } catch {
    // Stockage indisponible (navigation privée stricte) : l'état vaut pour cette page seulement.
  }
  for (const l of listeners) l();
}

/** Abonnement (pour `useSyncExternalStore`) ; suit aussi les changements faits dans un autre onglet. */
export function subscribeCollapsed(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== SIDEBAR_STORAGE_KEY) return;
    current = stored();
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Tests : oublie l'état en mémoire (relu depuis le stockage). */
export function resetSidebarStateForTests() {
  current = null;
  listeners.clear();
}

/**
 * Script d'avant affichage, placé juste après l'ouverture de la barre : la barre existe déjà, ses
 * enfants pas encore. Aucune donnée de l'utilisateur n'y est insérée (constantes seulement).
 */
export const SIDEBAR_SCRIPT = `try{if(localStorage.getItem(${JSON.stringify(SIDEBAR_STORAGE_KEY)})===${JSON.stringify(COLLAPSED)}){var b=document.getElementById(${JSON.stringify(RAIL_ID)});if(b)b.setAttribute("data-reduite","")}}catch(e){}`;
