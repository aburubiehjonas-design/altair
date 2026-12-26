"use client";
/** Comptage d'inventaire : avancement, boutons et messages. */
import { NumberFault, numberFault } from "@/components/purchasing/number-fault";
import { Alert, Button } from "@/components/ui/primitives";
import { isNum } from "@/lib/ui/quantity-input";
import type { Calculs } from "./comptage-calculs";
import type { Comptage } from "./comptage-etat";

/** Barre du bas, toujours sous le pouce. */
export function PiedComptage({ c, k }: { c: Comptage; k: Calculs }) {
  const { rows, s, p, entries, touched, setQ, setCat } = c;
  const { counted, faulty, invalid } = k;
  return (
    <div className="sticky bottom-[var(--tabbar-h)] z-10 -mx-4 border-t border-border bg-surface/95 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6 sm:py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="num text-sm font-medium leading-tight">
            {counted} / {rows.length} <span className="hidden min-[400px]:inline">produits </span>comptés
          </p>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
            <div
              className="h-full rounded-full bg-accent transition-[width]"
              style={{ width: `${rows.length ? Math.round((counted / rows.length) * 100) : 0}%` }}
            />
          </div>
        </div>
        <div className="flex gap-2">
          <Button type="submit" name="intent" value="save" variant="secondary" disabled={p || invalid}>
            Enregistrer
          </Button>
          <Button type="submit" name="intent" value="validate" disabled={p || invalid || !counted}>
            Valider
          </Button>
        </div>
      </div>
      {faulty[0] && (
        <div className="mt-2">
          <NumberFault
            id={faulty[0].itemId}
            name={faulty[0].name}
            why={numberFault(
              Object.values(entries[faulty[0].itemId] ?? {}).find((x) => x.trim() !== "" && !isNum(x)) ?? "",
              "quantité",
            )}
            others={faulty.length - 1}
            reveal={() => {
              setQ("");
              setCat("");
            }}
          />
        </div>
      )}
      {/* Tour 83 : « Brouillon enregistré » restait affiché après une nouvelle saisie, pas encore enregistrée. */}
      {s.status === "success" && touched.size > 0 && !p && (
        <p className="mt-2 text-xs text-muted" data-count-unsaved>
          {touched.size} produit{touched.size > 1 ? "s" : ""} à enregistrer.
        </p>
      )}
      {!invalid && !counted && (
        <p className="mt-2 text-xs text-muted">Comptez au moins un produit pour pouvoir valider.</p>
      )}
      <div aria-live="polite" className="empty:hidden mt-2">
        {s.message && (s.status !== "success" || !touched.size) && (
          <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />
        )}
      </div>
    </div>
  );
}
