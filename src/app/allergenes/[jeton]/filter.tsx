"use client";
import { useState } from "react";
import { ALLERGENS, type AllergenCode } from "@/lib/recipes/allergens";

/** unverified : au moins un composant dont les allergènes n'ont pas été vérifiés : jamais « Convient ». */
type Dish = {
  id: string;
  name: string;
  courseLabel: string;
  contains: AllergenCode[];
  traces: AllergenCode[];
  unverified: boolean;
};
const label = (c: string) => ALLERGENS.find((a) => a.code === c)?.label ?? c;

/** Le client coche ce qu'il ne mange pas : les plats qui en contiennent passent en bas, barrés ; ceux avec des traces sont signalés. */
export function AllergenFilter({ dishes }: { dishes: Dish[] }) {
  const [avoid, setAvoid] = useState<Set<string>>(new Set());
  const toggle = (c: string) =>
    setAvoid((s) => {
      const n = new Set(s);
      if (n.has(c)) n.delete(c);
      else n.add(c);
      return n;
    });
  const status = (d: Dish) =>
    d.contains.some((c) => avoid.has(c))
      ? "non"
      : d.traces.some((c) => avoid.has(c))
        ? "traces"
        : d.unverified
          ? "verifier"
          : "ok";
  const courses = [...new Set(dishes.map((d) => d.courseLabel))];
  if (!dishes.length)
    return (
      <p className="rounded-[var(--radius-card)] border border-border bg-surface p-5 text-sm text-muted shadow-xs">
        La carte n&apos;est pas encore renseignée&nbsp;: demandez au personnel.
      </p>
    );
  return (
    <>
      <fieldset className="mb-6 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
        <legend className="float-left mb-3 w-full text-body font-semibold text-fg">Je ne mange pas&nbsp;:</legend>
        <div className="clear-both flex flex-wrap gap-2">
          {ALLERGENS.map((a) => (
            <button
              key={a.code}
              type="button"
              aria-pressed={avoid.has(a.code)}
              onClick={() => toggle(a.code)}
              className={`min-h-10 rounded-full border px-3.5 text-sm ${avoid.has(a.code) ? "border-accent bg-accent-soft font-semibold text-accent" : "border-border font-medium text-muted hover:border-border-strong hover:bg-surface-2 hover:text-fg"}`}
            >
              {a.label}
            </button>
          ))}
        </div>
      </fieldset>
      {courses.map((c) => {
        const list = dishes
          .filter((d) => d.courseLabel === c)
          .sort(
            (a, b) =>
              ["ok", "verifier", "traces", "non"].indexOf(status(a)) -
              ["ok", "verifier", "traces", "non"].indexOf(status(b)),
          );
        return (
          <section key={c} className="mb-6">
            <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-[0.16em] text-muted">{c}</h2>
            <ul className="space-y-2">
              {list.map((d) => {
                const st = avoid.size ? status(d) : null;
                return (
                  <li
                    key={d.id}
                    className={`rounded-[var(--radius-card)] border p-4 shadow-xs ${st === "non" ? "border-danger/40 bg-surface-2" : st === "traces" || st === "verifier" ? "border-warning/40 bg-surface" : "border-border bg-surface"}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className={`text-body font-semibold leading-snug text-fg ${st === "non" ? "line-through" : ""}`}
                      >
                        {d.name}
                      </p>
                      {st === "ok" && (
                        <span className="whitespace-nowrap rounded-full bg-success/12 px-2 py-0.5 text-xs font-semibold leading-4 text-success">
                          Convient
                        </span>
                      )}
                      {st === "verifier" && (
                        <span className="whitespace-nowrap rounded-full bg-warning/12 px-2 py-0.5 text-xs font-semibold leading-4 text-warning">
                          Demandez au personnel
                        </span>
                      )}
                      {st === "traces" && (
                        <span className="whitespace-nowrap rounded-full bg-warning/12 px-2 py-0.5 text-xs font-semibold leading-4 text-warning">
                          Traces possibles
                        </span>
                      )}
                      {st === "non" && (
                        <span className="whitespace-nowrap rounded-full bg-danger/12 px-2 py-0.5 text-xs font-semibold leading-4 text-danger">
                          Contient
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-muted">
                      {d.contains.length ? (
                        <>
                          Contient&nbsp;: <span className="text-fg">{d.contains.map(label).join(", ")}</span>
                        </>
                      ) : d.unverified ? (
                        ""
                      ) : (
                        "Aucun des 14 allergènes"
                      )}
                    </p>
                    {d.unverified && (
                      <p className="text-sm text-warning">
                        Allergènes non vérifiés pour un ingrédient&nbsp;: demandez au personnel.
                      </p>
                    )}
                    {d.traces.length > 0 && (
                      <p className="text-sm text-muted">Traces&nbsp;: {d.traces.map(label).join(", ")}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}
