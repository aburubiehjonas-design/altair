"use client";
import { useRef, type ComponentProps } from "react";
import { useSearchParams } from "next/navigation";
import { Store } from "lucide-react";
import { FormFade } from "@/components/ui/form-pending";
import { useCurseurRendu } from "@/lib/react/curseur-rendu";
import { restaurantAffiche } from "@/lib/web/establishment-choice";
import { listeAuClavier } from "@/lib/web/liste-au-clavier";

export type RestaurantOption = { value: string; label: string };
export type RestaurantGroup = { label: string; options: RestaurantOption[] };

/**
 * Bouton « Restaurant » des applications des stores (v0.333) : un gérant de groupe passe d'un restaurant à l'autre avec un
 * seul compte. Le choix s'applique aussitôt et reste retenu.
 */
/** Site (audit UX lot 2c, UX-10) : le même bouton dans l'en-tête ; `compact` le resserre au téléphone. */
export function RestaurantSwitcher(props: ComponentProps<typeof Liste>) {
  // L'en-tête n'est pas redessiné par un lien : sans cette lecture, il gardait l'ancien restaurant sur les données d'un
  // autre (audit 360°, C11-086). `key` : la liste repart du bon choix.
  const adresse = useSearchParams();
  const current = restaurantAffiche(
    adresse.get("e"),
    props.current,
    props.groups.flatMap((g) => g.options.map((o) => o.value)),
    adresse.get("ici"),
  );
  return <Liste key={current} {...props} current={current} />;
}

function Liste({
  action,
  current,
  groups,
  back,
  compact = false,
}: {
  action: (form: FormData) => Promise<void>;
  current: string;
  groups: RestaurantGroup[];
  back: string;
  compact?: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  const vue = useRef<HTMLInputElement>(null);
  const retour = useRef<HTMLInputElement>(null);
  const { ref: liste, retenir } = useCurseurRendu("restaurant");
  return (
    <form
      ref={form}
      action={action}
      className={`flex items-center ${compact ? "hidden min-w-0 max-w-36 md:max-w-56 sm:flex" : "min-w-[min(6.5rem,100%)]"}`}
      data-restaurant-switcher
      data-current-all={current === "e:all" ? "true" : "false"}
    >
      <FormFade />
      <input ref={retour} type="hidden" name="back" defaultValue={back} />
      <input ref={vue} type="hidden" name="vue" defaultValue="" />
      <label className="flex h-9 pointer-coarse:h-11 w-full min-w-0 max-w-[60vw] items-center overflow-hidden gap-1.5 rounded-full border border-border bg-surface pl-3 pr-1 shadow-xs sm:max-w-xs">
        <Store className="h-4 w-4 shrink-0 text-muted" aria-hidden />
        <span className="sr-only">Restaurant</span>
        <select
          ref={liste}
          name="restaurant"
          defaultValue={current}
          title="Changer de restaurant"
          onKeyDown={listeAuClavier}
          onChange={() => {
            // Lus au moment du choix : l'en-tête n'est pas redessiné par un lien, `back` est la première page ouverte
            // (audit 360°, C11-088 : on y était ramené au lieu de rester sur la page regardée).
            if (retour.current) retour.current.value = window.location.pathname;
            if (vue.current) vue.current.value = window.location.pathname + window.location.search;
            retenir();
            form.current?.requestSubmit();
          }}
          className="h-8 min-w-0 flex-1 truncate border-0 bg-transparent pr-6 font-display text-meta font-semibold text-fg focus:ring-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {groups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
    </form>
  );
}
