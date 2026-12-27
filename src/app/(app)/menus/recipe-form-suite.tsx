"use client";
/** Les étapes de fabrication et les allergènes de la fiche. */

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Badge, Button } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { ALLERGENS, allergenLabel } from "@/lib/recipes/allergens";
import { type Fiche } from "./recipe-form-etat";

/** Les étapes, dans l'ordre, à déplacer ou à retirer. */
export function Etapes({ f }: { f: Fiche }) {
  const { steps, setSteps, moveStep } = f;
  return (
    <section>
      <h2 className="mb-3 text-body font-semibold text-fg">Étapes de fabrication</h2>
      <ol className="space-y-2">
        {steps.map((st, i) => (
          <li key={i} className="flex items-start gap-2">
            <span className="num mt-2 w-6 shrink-0 text-right text-sm font-semibold text-accent">{i + 1}.</span>
            <textarea
              aria-label={`Étape ${i + 1}`}
              rows={2}
              value={st}
              onChange={(e) => setSteps((s) => s.map((x, j) => (j === i ? e.target.value : x)))}
              className="min-h-10 w-full rounded-btn border border-border px-3 py-2 text-sm text-fg"
              placeholder={i === 0 ? "Ex. Tailler les échalotes en ciselé." : ""}
            />
            <div className="flex shrink-0 flex-col">
              <button
                type="button"
                aria-label={`Monter l'étape ${i + 1}`}
                onClick={() => moveStep(i, -1)}
                disabled={i === 0}
                className="grid h-6 w-10 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label={`Descendre l'étape ${i + 1}`}
                onClick={() => moveStep(i, 1)}
                disabled={i === steps.length - 1}
                className="grid h-6 w-10 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              aria-label={`Supprimer l'étape ${i + 1}`}
              onClick={() => setSteps((s) => (s.length > 1 ? s.filter((_, j) => j !== i) : [""]))}
              className="grid h-10 w-9 shrink-0 place-items-center rounded-btn text-muted hover:bg-danger/8 hover:text-danger"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ol>
      <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => setSteps((s) => [...s, ""])}>
        <Plus className="h-4 w-4" /> Ajouter une étape
      </Button>
    </section>
  );
}

/** Repris des ingrédients, et ajoutés à la main. */
export function Allergenes({ f }: { f: Fiche }) {
  const { extra, derived, total, unchecked, toggle } = f;
  return (
    <section>
      <h2 className="mb-1 text-body font-semibold text-fg">Allergènes</h2>
      <p className="mb-3 text-xs text-muted">
        Repris des fiches produits et des préparations. Cochez en plus ce qui vient de la cuisine (ex. friture commune,
        contamination possible).
      </p>
      <p className="mb-3 text-sm">
        {total.contains.length ? (
          <>
            Contient :{" "}
            {total.contains.map((c) => (
              <Badge key={c} tone="danger" className="mr-1">
                {allergenLabel(c)}
              </Badge>
            ))}
          </>
        ) : (
          !unchecked && <span className="text-muted">Aucun allergène déclaré.</span>
        )}
        {total.traces.length > 0 && (
          <span className="ml-2">
            Traces :{" "}
            {total.traces.map((c) => (
              <Badge key={c} tone="warning" className="mr-1">
                {allergenLabel(c)}
              </Badge>
            ))}
          </span>
        )}
      </p>
      {unchecked && <p className="mb-3 text-sm text-warning">{unchecked}</p>}
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead className="text-xs font-semibold text-muted">
            <tr>
              <th className="py-2 pr-4 text-left">Allergène</th>
              <th className="px-3">Contient</th>
              <th className="px-3">Traces</th>
              <th className="pl-3 text-left">Origine</th>
            </tr>
          </thead>
          <tbody>
            {ALLERGENS.map((a) => {
              const fromIng = derived.contains.includes(a.code)
                ? "contient"
                : derived.traces.includes(a.code)
                  ? "traces"
                  : null;
              return (
                <tr key={a.code} className="border-t border-border/60">
                  <td className="py-1.5 pr-4" title={a.hint}>
                    {a.label}
                  </td>
                  <td className="px-3 text-center">
                    <input
                      type="checkbox"
                      aria-label={`${a.label} : contient`}
                      className="h-5 w-5"
                      checked={extra.contains.includes(a.code) || derived.contains.includes(a.code)}
                      disabled={derived.contains.includes(a.code)}
                      onChange={() => toggle("contains", a.code)}
                    />
                  </td>
                  <td className="px-3 text-center">
                    <input
                      type="checkbox"
                      aria-label={`${a.label} : traces`}
                      className="h-5 w-5"
                      checked={extra.traces.includes(a.code) || derived.traces.includes(a.code)}
                      disabled={derived.traces.includes(a.code) || derived.contains.includes(a.code)}
                      onChange={() => toggle("traces", a.code)}
                    />
                  </td>
                  <td className={cn("pl-3 text-xs", fromIng ? "text-muted" : "text-muted")}>
                    {fromIng
                      ? "ingrédients"
                      : extra.contains.includes(a.code) || extra.traces.includes(a.code)
                        ? "ajouté à la main"
                        : ""}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
