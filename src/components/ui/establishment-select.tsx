"use client";
import { FormPending } from "@/components/ui/form-pending";
import { useRef } from "react";
import { Store } from "lucide-react";
import { listeAuClavier } from "@/lib/web/liste-au-clavier";
import { vueGardee } from "@/lib/web/vue-gardee";

/**
 * Choix de l'établissement HACCP en un geste (H-05, audit HACCP v0.429) : il s'applique dès qu'on le change, sans bouton
 * « Afficher ». Sans JavaScript, le bouton reste proposé.
 * HX-29 : largeur bornée par son conteneur (et non 80 % de l'écran) : la bordure droite n'est plus coupée au téléphone.
 */
export function EstablishmentSelect({
  action,
  establishments,
  selected,
  keep,
}: {
  action: string;
  establishments: { id: string; name: string }[];
  selected: string;
  keep?: Record<string, string>;
}) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={form}
      method="get"
      action={action}
      className="establishment-picker flex min-w-0 max-w-full items-center"
      data-establishment-picker
    >
      <FormPending />
      {/* Choix fait ici : retenu pour tous les modules (UX-10, lot 2c), pas seulement pour cette page. */}
      <input type="hidden" name="choix" value="1" />
      {Object.entries(keep ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <label className="flex min-h-11 min-w-0 max-w-full items-center gap-1.5 overflow-hidden rounded-full border border-border bg-surface pl-3 pr-1 shadow-xs focus-within:border-accent focus-within:ring-2 focus-within:ring-accent sm:max-w-xs">
        <Store className="h-4 w-4 shrink-0 text-muted" aria-hidden />
        <span className="sr-only">Établissement</span>
        <select
          id="h-e"
          name="e"
          defaultValue={selected}
          onKeyDown={listeAuClavier}
          onChange={() => {
            const f = form.current;
            if (!f) return;
            // Période, onglet et filtre affichés : gardés pour l'autre restaurant.
            f.querySelectorAll("[data-vue]").forEach((x) => x.remove());
            if (window.location.pathname === action)
              for (const [k, v] of vueGardee(action, new URLSearchParams(window.location.search))) {
                const x = Object.assign(document.createElement("input"), { type: "hidden", name: k, value: v });
                x.dataset.vue = "";
                f.append(x);
              }
            f.requestSubmit();
          }}
          className="h-10 min-w-0 flex-1 truncate border-0 bg-transparent pr-7 text-sm font-semibold text-fg focus:ring-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </label>
      {/* Audit total v0.700 AX-07 (v0.702) : en-tête sur « Tous les restaurants » et page qui n'en montre qu'un : la phrase
          (affichée par globals.css seulement dans ce cas) dit lequel commande ici. */}
      <span className="one-at-a-time ml-2 hidden text-xs text-muted" data-one-at-a-time>
        Cette page montre un seul restaurant
      </span>
      <noscript>
        <button
          type="submit"
          className="ml-2 h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold"
        >
          Afficher
        </button>
      </noscript>
    </form>
  );
}
