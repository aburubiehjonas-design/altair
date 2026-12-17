"use client";
import { useRef, useState } from "react";
import { filterSwitchGroups, HELP_GROUP, SEARCH_FROM, type SwitchGroup } from "./org-switcher-groups";

/**
 * Sélecteur de restaurant sous le logo : le choix suffit, il s'applique aussitôt. Équipe ALTAIR (v0.307) : un groupe « Aider un restaurant » liste les restaurants de la plateforme, avec une recherche quand ils sont
 * nombreux (audit admin lot 3, v0.531).
 */
export function OrgSwitcher({
  action,
  current,
  groups,
  back,
}: {
  action: (form: FormData) => Promise<void>;
  current: string;
  groups: SwitchGroup[];
  back: string;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [query, setQuery] = useState("");
  const helpCount = groups.find((g) => g.label === HELP_GROUP)?.options.length ?? 0;
  const shown = filterSwitchGroups(groups, query, current);
  return (
    <form ref={form} action={action} className="nav-extra flex min-w-0 flex-col gap-1.5 pb-1">
      {helpCount >= SEARCH_FROM && (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Chercher un restaurant à aider"
          aria-label="Chercher un restaurant à aider"
          data-org-switcher-search
          className="h-8 min-w-0 rounded-full border border-border bg-surface px-3.5 text-meta text-fg"
        />
      )}
      <input type="hidden" name="back" value={back} />
      <label htmlFor="org" className="sr-only">
        Restaurant
      </label>
      <select
        id="org"
        name="organizationId"
        defaultValue={current}
        title={helpCount ? "Aider un restaurant ou revenir à votre compte" : "Changer de restaurant ou de société"}
        data-org-switcher
        onChange={() => form.current?.requestSubmit()}
        className="h-9 min-w-0 rounded-full border border-border bg-surface pl-3.5 font-display text-meta font-semibold text-fg shadow-xs"
      >
        {shown.map((g, i) =>
          g.label ? (
            <optgroup key={i} label={g.label}>
              {g.options.map((o) => (
                <option key={o.id} value={o.id} disabled={o.disabled}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ) : (
            g.options.map((o) => (
              <option key={o.id} value={o.id} disabled={o.disabled}>
                {o.label}
              </option>
            ))
          ),
        )}
      </select>
    </form>
  );
}
