"use client";
import { useEffect, useRef, useState } from "react";
import { pluriel } from "@/lib/format/pluriel";
import { useCurseurRendu } from "@/lib/react/curseur-rendu";
import { listeAuClavier } from "@/lib/web/liste-au-clavier";
import { filterSwitchGroups, HELP_GROUP, SEARCH_FROM, type SwitchGroup } from "./org-switcher-groups";

/**
 * Sélecteur de restaurant sous le logo : le choix suffit, il s'applique aussitôt. Équipe ALTAIR (v0.307) : un groupe « Aider un restaurant » liste les restaurants de la plateforme, avec une recherche quand ils sont
 * nombreux (audit admin lot 3, v0.532). Au-delà de SWITCH_LIMIT restaurants, la recherche interroge le serveur (C14-041).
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
  const { ref: liste, retenir } = useCurseurRendu("societe");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ q: string; group: SwitchGroup | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const help = groups.find((g) => g.label === HELP_GROUP);
  const helpCount = help?.options.length ?? 0;
  const remote = !!help?.more;
  const q = query.trim();
  useEffect(() => {
    if (!remote || !q) return;
    const stop = new AbortController();
    const wait = setTimeout(async () => {
      try {
        const r = await fetch(`/api/plateforme/restaurants?q=${encodeURIComponent(q)}`, { signal: stop.signal });
        if (!r.ok) throw new Error(String(r.status));
        const { group } = (await r.json()) as { group: SwitchGroup | null };
        setFound({ q, group });
        setFailed(false);
      } catch {
        if (!stop.signal.aborted) setFailed(true);
      }
    }, 250);
    return () => {
      clearTimeout(wait);
      stop.abort();
    };
  }, [remote, q]);
  const ready = remote && !!q && found?.q === q;
  const shown = ready
    ? [...groups.filter((g) => g !== help), ...(found.group ? [found.group] : [])]
    : filterSwitchGroups(groups, query, current);
  const shownHelp = shown.find((g) => g.label === HELP_GROUP);
  const status =
    !remote || !q
      ? null
      : failed
        ? "Recherche impossible. Vérifiez la connexion, puis réessayez."
        : !ready
          ? "Recherche…"
          : shownHelp
            ? `${pluriel(shownHelp.options.length, "restaurant trouvé", "restaurants trouvés")}${shownHelp.more ? " ou plus, précisez le nom" : ""} : choisissez dans la liste.`
            : "Aucun restaurant ne correspond.";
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
      {remote && (
        <p className={status ? "px-1 text-xs text-muted" : "sr-only"} role="status">
          {status}
        </p>
      )}
      <input type="hidden" name="back" value={back} />
      <label htmlFor="org" className="sr-only">
        Restaurant
      </label>
      <select
        ref={liste}
        id="org"
        name="organizationId"
        defaultValue={current}
        title={helpCount ? "Aider un restaurant ou revenir à votre compte" : "Changer de restaurant ou de société"}
        data-org-switcher
        onKeyDown={listeAuClavier}
        onChange={() => {
          retenir();
          form.current?.requestSubmit();
        }}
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
              {g.more && <option disabled>Autres restaurants : tapez le nom au-dessus</option>}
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
