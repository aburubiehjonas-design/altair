"use client";
/** Étiquette à vérifier : allergènes de la fiche, ou à cocher quand il n'y en a pas. */
import { cn } from "@/components/ui/cn";
import { ALLERGENS, allergenLabel } from "@/lib/recipes/allergens";
import { fromItems } from "./etiquette-commun";
import type { FicheEtiquette, FicheProps } from "./fiche-etat";

export function AllergenesEtiquette({ f, choice, kind }: { f: FicheEtiquette } & Pick<FicheProps, "choice" | "kind">) {
  const { declares, declared, setDeclared, none, setNone } = f;
  return (
    <div>
      <p className="mb-1 text-sm font-semibold">Allergènes</p>
      {declares ? (
        <div data-label-allergens-pick>
          <p className="mb-2 text-sm text-muted">Touchez tous ceux qu&apos;elle contient.</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Allergènes de la préparation">
            {ALLERGENS.map((a) => {
              const on = declared.includes(a.code);
              return (
                <button
                  key={a.code}
                  type="button"
                  title={a.hint || undefined}
                  aria-pressed={on}
                  onClick={() => {
                    setNone(false);
                    setDeclared((d) => (on ? d.filter((c) => c !== a.code) : [...d, a.code]));
                  }}
                  className={cn(
                    "min-h-11 rounded-full border px-4 text-sm font-semibold touch-manipulation",
                    on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
                  )}
                >
                  {a.label}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={none}
              onClick={() => {
                setDeclared([]);
                setNone((v) => !v);
              }}
              className={cn(
                "min-h-11 rounded-full border border-dashed px-4 text-sm font-semibold touch-manipulation",
                none ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
              )}
            >
              Aucun des 14
            </button>
          </div>
          {declared.map((c) => (
            <input key={c} type="hidden" name="allergens" value={c} />
          ))}
          {none && <input type="hidden" name="noAllergen" value="on" />}
        </div>
      ) : choice.allergens.length ? (
        <p className="text-base font-bold uppercase">{choice.allergens.map(allergenLabel).join(", ")}</p>
      ) : (
        <p className="text-sm text-muted">
          {fromItems(kind)
            ? "Aucun déclaré dans la base produit : voir l'emballage d'origine."
            : "Aucun déclaré sur la fiche."}
        </p>
      )}
      {choice.toCheck && !declares && (!fromItems(kind) || choice.allergens.length > 0) && (
        <p className="text-sm font-medium text-warning" data-label-allergens-check>
          {fromItems(kind)
            ? "Liste à vérifier sur l'emballage d'origine."
            : "Liste à vérifier\u00a0: fiche incomplète ou produit non contrôlé."}
        </p>
      )}
      {choice.traces.length > 0 && (
        <p className="text-xs text-muted">
          Traces possibles&nbsp;: <strong>{choice.traces.map(allergenLabel).join(", ")}</strong>
        </p>
      )}
    </div>
  );
}
