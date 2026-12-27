"use client";
import { useState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { VoletKeyboard } from "@/components/ui/dialog-keyboard";
import {
  setOfferHiddenRestaurantsAction,
  setSupplierHiddenRestaurantsAction,
} from "@/app/(app)/plateforme/achats/actions";

/**
 * « Masquer » d'une référence de la Base Achats (v0.262, demande du porteur du 08/12/2026) : cocher les restaurants pour
 * lesquels ce prix est masqué dans Commander ; les autres continuent de le voir. Même choix pour un fournisseur de la base
 * entier (kind « supplier », v0.288) : masqué, il disparaît de chez ces restaurants.
 */
export function OfferHiddenRestaurants({
  offerId,
  clients,
  hidden,
  label,
  kind = "offer",
}: {
  offerId: string;
  clients: { id: string; name: string }[];
  hidden: string[];
  label: string;
  kind?: "offer" | "supplier";
}) {
  const [checked, setChecked] = useState(() => new Set(hidden));
  const n = hidden.length;
  const toggleAll = (on: boolean) => setChecked(on ? new Set(clients.map((c) => c.id)) : new Set());
  return (
    <details
      className="relative text-left"
      {...(kind === "supplier"
        ? { "data-supplier-hidden-restaurants": label }
        : { "data-offer-hidden-restaurants": "" })}
    >
      <summary className="min-h-7 cursor-pointer list-none content-center text-xs font-medium text-muted hover:text-fg hover:underline">
        {n ? `Masqué pour ${n}/${clients.length}` : "Masquer…"}
      </summary>
      <div
        className="fixed inset-x-4 top-[15vh] z-50 mx-auto max-h-[80dvh] max-w-sm overflow-y-auto rounded-2xl border border-border bg-surface p-4 text-sm shadow-float"
        role="dialog"
        aria-label="Masquer pour certains restaurants"
      >
        <VoletKeyboard />
        <div className="flex items-start justify-between gap-3">
          <p className="font-semibold">
            {kind === "supplier" ? (
              <>Masquer le fournisseur « {label} » pour :</>
            ) : (
              <>Masquer « {label} » dans Commander pour :</>
            )}
          </p>
          <button
            type="button"
            aria-label="Fermer"
            onClick={(e) => ((e.currentTarget.closest("details") as HTMLDetailsElement).open = false)}
            className="text-lg leading-none text-muted hover:text-fg"
          >
            ×
          </button>
        </div>
        <div className="mt-2 flex gap-3 text-xs">
          <button type="button" onClick={() => toggleAll(true)} className="font-medium text-accent hover:underline">
            Tous
          </button>
          <button type="button" onClick={() => toggleAll(false)} className="font-medium text-accent hover:underline">
            Aucun
          </button>
        </div>
        <ActionForm
          action={kind === "supplier" ? setSupplierHiddenRestaurantsAction : setOfferHiddenRestaurantsAction}
          submit="Enregistrer"
          hidden={{ id: offerId }}
          className="mt-2 space-y-3"
          buttonClass="h-9 rounded-lg bg-accent px-3 text-xs font-semibold text-white"
        >
          {clients.length ? (
            <ul className="max-h-64 space-y-1.5 overflow-y-auto">
              {clients.map((c) => (
                <li key={c.id}>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="org"
                      value={c.id}
                      checked={checked.has(c.id)}
                      className="h-4 w-4 accent-[var(--accent)]"
                      onChange={(e) =>
                        setChecked((s) => {
                          const x = new Set(s);
                          if (e.target.checked) x.add(c.id);
                          else x.delete(c.id);
                          return x;
                        })
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                    <span className={checked.has(c.id) ? "text-xs font-semibold text-warning" : "text-xs text-muted"}>
                      {checked.has(c.id) ? "Masqué" : "Visible"}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">Aucun restaurant abonné à Achats pour l&apos;instant.</p>
          )}
        </ActionForm>
      </div>
    </details>
  );
}
