"use client";
import { useRef } from "react";
import { Store } from "lucide-react";

export type RestaurantOption = { value: string; label: string };
export type RestaurantGroup = { label: string; options: RestaurantOption[] };

/**
 * Bouton « Restaurant » des applications des stores (v0.333) : un gérant de groupe passe d'un restaurant à l'autre avec un
 * seul compte. Le choix s'applique aussitôt et reste retenu.
 */
export function RestaurantSwitcher({ action, current, groups, back }: { action: (form: FormData) => Promise<void>; current: string; groups: RestaurantGroup[]; back: string }) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={action} className="flex min-w-[6.5rem] items-center" data-restaurant-switcher>
      <input type="hidden" name="back" value={back} />
      <label className="flex h-9 w-full min-w-0 max-w-[60vw] items-center overflow-hidden gap-1.5 rounded-full border border-border bg-surface pl-3 pr-1 shadow-xs sm:max-w-xs">
        <Store className="h-4 w-4 shrink-0 text-muted" aria-hidden />
        <span className="sr-only">Restaurant</span>
        <select name="restaurant" defaultValue={current} title="Changer de restaurant" onChange={() => form.current?.requestSubmit()}
          className="h-8 min-w-0 flex-1 truncate border-0 bg-transparent pr-6 font-display text-[13px] font-semibold text-fg focus:ring-0">
          {groups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
    </form>
  );
}
