"use client";
import { useRef, type ReactNode } from "react";
import { FormFade } from "@/components/ui/form-pending";
import { useCurseurRendu } from "@/lib/react/curseur-rendu";
import { listeAuClavier } from "@/lib/web/liste-au-clavier";
import type { SwitchGroup } from "./org-switcher-groups";

export type OrgSwitcherProps = {
  action: (form: FormData) => Promise<void>;
  current: string;
  groups: SwitchGroup[];
  back: string;
};

/** La liste elle-même, commune au client et à l'équipe ALTAIR (`children` : sa recherche, au-dessus). */
export function OrgSwitcherSelect({
  action,
  current,
  groups,
  back,
  title,
  children,
}: OrgSwitcherProps & { title: string; children?: ReactNode }) {
  const form = useRef<HTMLFormElement>(null);
  const retour = useRef<HTMLInputElement>(null);
  const { ref: liste, retenir } = useCurseurRendu("societe");
  return (
    <form ref={form} action={action} className="nav-extra flex min-w-0 flex-col gap-1.5 pb-1">
      {children}
      <FormFade />
      <input ref={retour} type="hidden" name="back" defaultValue={back} />
      <label htmlFor="org" className="sr-only">
        Restaurant
      </label>
      <select
        ref={liste}
        id="org"
        name="organizationId"
        defaultValue={current}
        title={title}
        data-org-switcher
        onKeyDown={listeAuClavier}
        onChange={() => {
          // La page regardée, pas la première ouverte : le menu n'est pas redessiné par un lien (C11-088).
          if (retour.current) retour.current.value = window.location.pathname;
          retenir();
          form.current?.requestSubmit();
        }}
        className="h-9 min-w-0 rounded-full border border-border bg-surface pl-3.5 font-display text-meta font-semibold text-fg shadow-xs"
      >
        {groups.map((g, i) =>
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
