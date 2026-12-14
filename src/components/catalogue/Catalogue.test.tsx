import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { Activity } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MISSIONS, trackHistory } from "./testing";

vi.mock("next/navigation", async () => {
  const React = await import("react");
  const { subscribeAddress } = await import("./testing");
  return {
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () => {
      const search = React.useSyncExternalStore(subscribeAddress, () => window.location.search);
      return React.useMemo(() => new URLSearchParams(search), [search]);
    },
  };
});

import { Catalogue, NAVIGATION_GRACE_MS, TYPING_DELAY_MS } from "./Catalogue";

let restoreHistory: () => void;
beforeEach(() => {
  window.history.replaceState(null, "", "/missions");
  restoreHistory = trackHistory();
});
afterEach(() => {
  cleanup();
  restoreHistory();
  vi.restoreAllMocks();
});

const renderAt = (search = "") => {
  window.history.replaceState(null, "", `/missions${search}`);
  return render(<Catalogue missions={MISSIONS} completedOn={{ "linux-reperes": "08/12/2026" }} />);
};

const search = () => screen.getByRole("searchbox", { name: "Rechercher une mission" });
const status = () => screen.getByRole("status");
const cardTitles = () => screen.queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const address = () => window.location.search;

/** Ouvre la liste déroulante d'un critère (barre de filtres de l'ordinateur). */
async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
  return screen.getByRole("group", { name });
}

describe("Catalogue", () => {
  it("sans recherche ni filtre : sections des parcours (avec progression) puis des thématiques", () => {
    renderAt();
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual(["Premiers pas", "Bases Linux"]);
    const linux = screen.getByRole("region", { name: "Bases Linux" });
    expect(within(linux).getByText("2/6")).toBeInTheDocument();
    // Ancre des liens « Voir le parcours » de l'accueil.
    expect(linux).toHaveAttribute("id", "parcours-bases-linux");
    expect(within(linux).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Premiers pas sur le poste",
      "Les journaux du serveur",
      "Droits et comptes",
      "Processus et services",
      "Transformer des données",
      "Automatiser",
    ]);
    expect(within(screen.getByRole("region", { name: "Premiers pas" })).getByText("0/3")).toBeInTheDocument();
    expect(status()).toHaveTextContent("9 missions");
    expect(status()).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByRole("button", { name: "Effacer les filtres" })).toBeNull();
  });

  it("missions hors parcours : une section par thématique, après les parcours", () => {
    const outside = { ...MISSIONS[1], id: "atelier-curl", title: "Atelier curl", order: 30, format: "outil" as const };
    window.history.replaceState(null, "", "/missions");
    render(<Catalogue missions={[...MISSIONS, outside]} completedOn={{}} />);
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual(["Premiers pas", "Bases Linux", "Web"]);
    expect(within(screen.getByRole("region", { name: "Web" })).getByRole("heading", { level: 3 })).toHaveTextContent("Atelier curl");
  });

  it("section de thématique longue : 6 cartes, « Voir toutes les missions Web » applique le filtre (nouvelle entrée)", async () => {
    const user = userEvent.setup();
    const outside = Array.from({ length: 8 }, (_, i) => ({ ...MISSIONS[1], id: `web-${i + 1}`, title: `Web ${i + 1}`, order: 30 + i }));
    window.history.replaceState(null, "", "/missions");
    render(<Catalogue missions={[...MISSIONS, ...outside]} completedOn={{}} />);
    const section = screen.getByRole("region", { name: "Web" });
    expect(within(section).getAllByRole("heading", { level: 3 })).toHaveLength(6);
    // Les parcours restent complets.
    expect(within(screen.getByRole("region", { name: "Bases Linux" })).getAllByRole("heading", { level: 3 })).toHaveLength(6);
    const push = vi.spyOn(window.history, "pushState");
    await user.click(within(section).getByRole("link", { name: "Voir toutes les missions Web" }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(address()).toBe("?thematique=web");
    // Liste plate : les 8 missions hors parcours et la boulangerie (parcours Premiers pas).
    expect(screen.queryByRole("region", { name: "Web" })).toBeNull();
    expect(cardTitles()).toHaveLength(9);
    expect(status()).toHaveTextContent("9 missions");
    // Le lien a disparu : le focus va sur la pastille qui défait le filtre.
    await waitFor(() => expect(screen.getByRole("button", { name: "Retirer le filtre Web" })).toHaveFocus());
    // Une frappe juste après n'est pas tenue pour une navigation : son écriture différée a lieu.
    await user.type(search(), "web 1");
    await waitFor(() => expect(address()).toBe("?q=web%201&thematique=web"));
  });

  it("saisie : résultats pendant la frappe, nombre annoncé, adresse remplacée (pas d'entrée d'historique)", async () => {
    const user = userEvent.setup();
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    renderAt();
    await user.type(search(), "nmap");
    // Liste plate, par pertinence, sans attendre l'adresse.
    expect(screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent)).not.toContain("Premiers pas");
    expect(cardTitles()).toEqual(["Premier contact", "La boulangerie en ligne", "Le serveur oublié"]);
    expect(status()).toHaveTextContent("3 missions");
    await waitFor(() => expect(address()).toBe("?q=nmap"));
    expect(push).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Effacer les filtres" })).toBeInTheDocument();
  });

  it("filtre coché : adresse poussée (nouvelle entrée), critères combinés en « et »", async () => {
    const user = userEvent.setup();
    const push = vi.spyOn(window.history, "pushState");
    renderAt();
    const thematique = await openMenu(user, "Thématique");
    const linux = within(thematique).getByRole("checkbox", { name: /Linux et système/ });
    expect(linux.closest("label")).toHaveTextContent("6");
    // Seules les thématiques présentes sont proposées.
    expect(within(thematique).queryByRole("checkbox", { name: /Windows/ })).toBeNull();
    await user.click(linux);
    expect(push).toHaveBeenCalledTimes(1);
    expect(address()).toBe("?thematique=linux");
    expect(linux).toBeChecked();
    // Le focus reste sur la case (la page n'est pas remontée).
    expect(linux).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: /^Thématique/ })).toHaveFocus();

    const niveau = await openMenu(user, "Niveau");
    await user.click(within(niveau).getByRole("checkbox", { name: /Débutant/ }));
    expect(address()).toBe("?thematique=linux&niveau=1");
    expect(cardTitles()).toEqual(["Premiers pas sur le poste"]);
    expect(status()).toHaveTextContent("1 mission");
  });

  it("filtre de statut : écrit « a-faire » pour les missions à faire", async () => {
    const user = userEvent.setup();
    renderAt();
    const statut = await openMenu(user, "Statut");
    await user.click(within(statut).getByRole("checkbox", { name: /À faire/ }));
    expect(address()).toBe("?statut=a-faire");
    expect(cardTitles()).toHaveLength(6);
  });

  it("Effacer les filtres : vide la recherche et les critères, sections de retour", async () => {
    const user = userEvent.setup();
    renderAt("?q=journaux&thematique=linux");
    expect(search()).toHaveValue("journaux");
    await user.click(screen.getByRole("button", { name: "Effacer les filtres" }));
    expect(address()).toBe("");
    expect(search()).toHaveValue("");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Premiers pas", "Bases Linux"]);
    expect(screen.queryByRole("button", { name: "Effacer les filtres" })).toBeNull();
  });

  it("aucun résultat : message qui l'explique et bouton pour effacer", async () => {
    const user = userEvent.setup();
    renderAt();
    await user.type(search(), "kerberos");
    expect(status()).toHaveTextContent("Aucune mission");
    expect(screen.getByText(/Aucune mission ne correspond/)).toBeInTheDocument();
    // Un seul « Effacer les filtres » : celui du message.
    await user.click(screen.getByRole("button", { name: "Effacer les filtres" }));
    expect(search()).toHaveValue("");
    expect(status()).toHaveTextContent("9 missions");
  });

  it("mots vides tapés (« le », puis « le s ») : sections conservées, puis résultats du préfixe « s »", async () => {
    const user = userEvent.setup();
    renderAt();
    await user.type(search(), "le");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Premiers pas", "Bases Linux"]);
    expect(status()).toHaveTextContent("9 missions");
    await user.type(search(), " s");
    expect(status()).not.toHaveTextContent("Aucune mission");
    expect(cardTitles()).toContain("Le serveur oublié");
  });

  it("adresse fabriquée : valeurs inconnues ignorées ; un filtre sans mission reste effaçable", async () => {
    const user = userEvent.setup();
    renderAt("?niveau=9&thematique=xx,web&q=");
    expect(cardTitles()).toEqual(["La boulangerie en ligne"]);
    cleanup();
    renderAt("?niveau=4");
    expect(screen.getByText(/Aucune mission ne correspond/)).toBeInTheDocument();
    // La valeur choisie reste rappelée (et retirable) ; un seul bouton pour tout effacer.
    expect(screen.getByRole("button", { name: "Retirer le filtre Expert" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Effacer les filtres" }));
    expect(address()).toBe("");
    expect(status()).toHaveTextContent("9 missions");
  });

  it("valeurs actives rappelées en pastilles, chacune retirable", async () => {
    const user = userEvent.setup();
    renderAt("?thematique=linux&niveau=1");
    await user.click(screen.getByRole("button", { name: "Retirer le filtre Débutant" }));
    expect(address()).toBe("?thematique=linux");
    expect(screen.queryByRole("button", { name: "Retirer le filtre Débutant" })).toBeNull();
  });

  it("bouton Retour : l'état précédent revient, recherche comprise", async () => {
    const user = userEvent.setup();
    renderAt();
    await user.type(search(), "linux");
    await waitFor(() => expect(address()).toBe("?q=linux"));
    const thematique = await openMenu(user, "Thématique");
    await user.click(within(thematique).getByRole("checkbox", { name: /Découverte/ }));
    expect(address()).toBe("?q=linux&thematique=decouverte");
    expect(screen.getByText(/Aucune mission ne correspond/)).toBeInTheDocument();
    // Nouvelle recherche sur cette entrée (remplacée, pas ajoutée).
    await user.keyboard("{Escape}");
    await user.clear(search());
    await user.type(search(), "web");
    await waitFor(() => expect(address()).toBe("?q=web&thematique=decouverte"));

    await act(async () => {
      const popped = new Promise((r) => window.addEventListener("popstate", r, { once: true }));
      window.history.back();
      await popped;
    });
    expect(address()).toBe("?q=linux");
    expect(search()).toHaveValue("linux");
    expect(cardTitles()).toHaveLength(6);
    expect(within(await openMenu(user, "Thématique")).getByRole("checkbox", { name: /Découverte/ })).not.toBeChecked();
  });

  it("frappe en cours : l'adresse écrite avec retard n'efface pas ce qui vient d'être tapé", async () => {
    const user = userEvent.setup();
    renderAt();
    await user.type(search(), "jour");
    await waitFor(() => expect(address()).toBe("?q=jour"));
    await user.type(search(), "naux");
    expect(search()).toHaveValue("journaux");
    await waitFor(() => expect(address()).toBe("?q=journaux"));
    expect(search()).toHaveValue("journaux");
  });

  it("recherche pas encore écrite : un clic (lien, navigation) l'écrit d'abord dans l'adresse", async () => {
    const user = userEvent.setup();
    renderAt();
    const seen: string[] = [];
    const elsewhere = document.createElement("a");
    elsewhere.href = "#ailleurs";
    elsewhere.textContent = "Ailleurs";
    elsewhere.addEventListener("click", (e) => {
      e.preventDefault();
      seen.push(window.location.search);
    });
    document.body.append(elsewhere);
    try {
      await user.type(search(), "journaux");
      expect(address()).toBe("");
      await user.click(elsewhere);
      // Écrite avant que le lien ne réagisse : l'écriture différée ne peut plus annuler sa navigation.
      expect(seen).toEqual(["?q=journaux"]);
      // Plus rien en attente.
      await new Promise((r) => setTimeout(r, 300));
      expect(address()).toBe("?q=journaux");
    } finally {
      elsewhere.remove();
    }
  });

  it("navigation lancée par un lien : une frappe pendant qu'elle attend le serveur n'écrit pas l'adresse", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderAt();
      const link = document.createElement("a");
      link.href = "/atelier";
      link.textContent = "Atelier";
      // Comme `<Link>` : la navigation est confiée au routeur (pas de chargement de page).
      link.addEventListener("click", (e) => e.preventDefault());
      document.body.append(link);
      try {
        await user.click(link);
        await user.type(search(), "web");
        // Résultats immédiats, comme toujours.
        expect(cardTitles()).toContain("La boulangerie en ligne");
        await act(async () => vi.advanceTimersByTime(TYPING_DELAY_MS * 2));
        // Écrite maintenant, elle annulerait la navigation en cours.
        expect(address()).toBe("");
        // Navigation abandonnée (aucune page n'est venue) : la recherche en attente est écrite aussitôt.
        await act(async () => vi.advanceTimersByTime(NAVIGATION_GRACE_MS));
        expect(address()).toBe("?q=web");
        // Puis l'écriture différée reprend normalement.
        await user.type(search(), "s");
        await act(async () => vi.advanceTimersByTime(TYPING_DELAY_MS * 2));
        expect(address()).toBe("?q=webs");
      } finally {
        link.remove();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("Retour avant l'écriture différée : rien n'est écrit ensuite, l'entrée retrouvée garde sa recherche", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      window.history.replaceState(null, "", "/missions?q=reseau");
      window.history.pushState(null, "", "/missions");
      render(<Catalogue missions={MISSIONS} completedOn={{}} />);
      await user.type(search(), "web");
      expect(address()).toBe("");
      await act(async () => {
        const popped = new Promise((r) => window.addEventListener("popstate", r, { once: true }));
        window.history.back();
        await popped;
      });
      expect(address()).toBe("?q=reseau");
      // Le délai de frappe passe : aucune écriture en attente ne vient remplacer l'entrée retrouvée.
      const replace = vi.spyOn(window.history, "replaceState");
      await act(async () => vi.advanceTimersByTime(TYPING_DELAY_MS * 3));
      expect(replace).not.toHaveBeenCalled();
      expect(address()).toBe("?q=reseau");
      expect(search()).toHaveValue("reseau");
    } finally {
      vi.useRealTimers();
    }
  });

  it("lien qui ne quitte pas la page (nouvel onglet, autre site) : l'écriture différée continue", async () => {
    const user = userEvent.setup();
    renderAt();
    const links = [
      Object.assign(document.createElement("a"), { href: "/atelier", target: "_blank", textContent: "Nouvel onglet" }),
      Object.assign(document.createElement("a"), { href: "https://example.org/", textContent: "Autre site" }),
    ];
    for (const a of links) {
      a.addEventListener("click", (e) => e.preventDefault());
      document.body.append(a);
    }
    try {
      for (const a of links) await user.click(a);
      await user.type(search(), "web");
      await waitFor(() => expect(address()).toBe("?q=web"));
    } finally {
      for (const a of links) a.remove();
    }
  });

  it("recherche sans résultat ni filtre choisi : pas de rangée vide sous la barre de filtres", async () => {
    const user = userEvent.setup();
    const { container } = renderAt();
    await user.type(search(), "kerberos");
    expect(screen.getByText(/Aucune mission ne correspond/)).toBeInTheDocument();
    expect(container.querySelector("[data-filtres-choisis]")).toBeNull();
    // Avec des résultats, la rangée porte « Effacer les filtres ».
    await user.clear(search());
    await user.type(search(), "web");
    expect(container.querySelector("[data-filtres-choisis]")).toContainElement(screen.getByRole("button", { name: "Effacer les filtres" }));
  });

  it("adresse avec ancre (« Voir le parcours » de l'accueil) : la section du parcours est amenée à l'écran", () => {
    const scrolled: Element[] = [];
    // jsdom n'a pas `scrollIntoView`.
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      renderAt("#parcours-bases-linux");
      expect(scrolled).toEqual([screen.getByRole("region", { name: "Bases Linux" })]);
      cleanup();
      scrolled.length = 0;
      // Ancre inconnue ou absente : rien ne bouge.
      renderAt("#ailleurs");
      cleanup();
      renderAt();
      expect(scrolled).toEqual([]);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("ancre mal formée (`#%zz`) : aucune erreur, rien ne bouge", () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      expect(() => renderAt("#%zz")).not.toThrow();
      expect(status()).toHaveTextContent("9 missions");
      expect(scrolled).toEqual([]);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("ancre traitée une fois par entrée d'historique : pas de saut au Retour, de nouveau par un lien", async () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    const page = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Catalogue missions={MISSIONS} completedOn={{}} />
      </Activity>
    );
    try {
      // Next garde toujours un objet dans l'état d'historique.
      window.history.replaceState({ __NA: true }, "", "/missions#parcours-bases-linux");
      let { rerender } = render(page("visible"));
      expect(scrolled).toEqual(["parcours-bases-linux"]);
      // Next garde la page quittée (une mission ouverte), masquée, et la réaffiche au Retour sur la même entrée
      // d'historique : la position de défilement revient seule, sans saut vers la section.
      await act(async () => rerender(page("hidden")));
      await act(async () => rerender(page("visible")));
      expect(scrolled).toEqual(["parcours-bases-linux"]);
      // Rechargement de cette entrée : pas de saut non plus (l'entrée garde la marque).
      cleanup();
      ({ rerender } = render(page("visible")));
      expect(scrolled).toEqual(["parcours-bases-linux"]);
      // Nouvelle entrée par un lien (« Voir le parcours » de l'accueil, même ancre) : on y retourne.
      await act(async () => rerender(page("hidden")));
      window.history.pushState({ __NA: true }, "", "/missions#parcours-bases-linux");
      await act(async () => rerender(page("visible")));
      expect(scrolled).toEqual(["parcours-bases-linux", "parcours-bases-linux"]);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("marque de l'ancre : l'état de Next est conservé à côté d'elle, l'adresse ne change pas", () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    try {
      const next = { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: ["", { children: ["missions", {}] }], nonce: 7 } };
      window.history.replaceState(next, "", "/missions#parcours-bases-linux");
      render(<Catalogue missions={MISSIONS} completedOn={{}} />);
      expect(scrolled).toEqual(["parcours-bases-linux"]);
      expect(window.history.state).toEqual({ ...next, cyberlabAncreTraitee: "parcours-bases-linux" });
      expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe("/missions#parcours-bases-linux");
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("marque de l'ancre : sans objet dans l'état d'historique, défilement sans rien écrire", () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    try {
      window.history.replaceState(null, "", "/missions#parcours-bases-linux");
      const replace = vi.spyOn(window.history, "replaceState");
      render(<Catalogue missions={MISSIONS} completedOn={{}} />);
      expect(scrolled).toEqual(["parcours-bases-linux"]);
      expect(replace).not.toHaveBeenCalled();
      expect(window.history.state).toBeNull();
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("champ de recherche limité à 100 caractères", () => {
    renderAt();
    expect(search()).toHaveAttribute("maxlength", "100");
  });
});
