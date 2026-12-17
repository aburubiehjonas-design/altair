"use client";
import { useRef } from "react";

export type SwitchOption = { id: string; label: string; disabled?: boolean };
export type SwitchGroup = { label: string | null; options: SwitchOption[] };

/**
 * Sélecteur de restaurant sous le logo : le choix suffit, il s'applique aussitôt. Équipe ALTAIR (v0.307) : un groupe « Clients ALTAIR » liste les restaurants de la plateforme.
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
  return (
    <form ref={form} action={action} className="nav-extra flex min-w-0 items-center gap-1.5 pb-1">
      <input type="hidden" name="back" value={back} />
      <label htmlFor="org" className="sr-only">
        Restaurant
      </label>
      <select
        id="org"
        name="organizationId"
        defaultValue={current}
        title="Changer de restaurant ou de société"
        data-org-switcher
        onChange={() => form.current?.requestSubmit()}
        className="h-9 min-w-0 flex-1 rounded-full border border-border bg-surface pl-3.5 font-display text-meta font-semibold text-fg shadow-xs"
      >
        {groups.map((g, i) =>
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
