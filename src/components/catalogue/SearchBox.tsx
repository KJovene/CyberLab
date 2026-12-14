"use client";

import { useId, useRef } from "react";
import { MAX_QUERY_LENGTH } from "@/catalogue/search";
import { CloseIcon, SearchIcon } from "@/components/shell/icons";

type Props = {
  value: string;
  onChange: (value: string) => void;
};

/**
 * Champ de recherche du catalogue : les résultats suivent la frappe (le parent écrit l'adresse avec un
 * léger délai). Entrée ne recharge rien et referme le clavier du téléphone ; la croix vide le champ.
 */
export function SearchBox({ value, onChange }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <form
      role="search"
      aria-label="Recherche de missions"
      className="relative min-w-0 flex-1"
      onSubmit={(e) => {
        e.preventDefault();
        input.current?.blur();
      }}
    >
      <label htmlFor={id} className="sr-only">
        Rechercher une mission
      </label>
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-brume" />
      <input
        ref={input}
        id={id}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={MAX_QUERY_LENGTH}
        placeholder="nmap, journaux, droits…"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="search"
        // Croix native masquée : celle du champ a un survol et un nom.
        className="block min-h-11 w-full rounded-control border border-trait bg-encre pr-11 pl-10 text-base text-papier transition-colors placeholder:text-brume hover:border-brume [&::-webkit-search-cancel-button]:appearance-none"
      />
      {value !== "" ? (
        <button
          type="button"
          aria-label="Effacer la recherche"
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
          className="absolute top-1/2 right-0 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-control text-brume transition-colors hover:bg-trait/20 hover:text-papier"
        >
          <CloseIcon className="size-5" />
        </button>
      ) : null}
    </form>
  );
}
