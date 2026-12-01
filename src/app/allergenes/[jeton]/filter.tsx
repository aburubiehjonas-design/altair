"use client";
import { useState } from "react";
import { ALLERGENS, type AllergenCode } from "@/lib/recipes/allergens";

type Dish = { id: string; name: string; courseLabel: string; contains: AllergenCode[]; traces: AllergenCode[] };
const label = (c: string) => ALLERGENS.find((a) => a.code === c)?.label ?? c;

/** Le client coche ce qu'il ne mange pas : les plats qui en contiennent passent en bas, barrés ; ceux avec des traces sont signalés. */
export function AllergenFilter({ dishes }: { dishes: Dish[] }) {
  const [avoid, setAvoid] = useState<Set<string>>(new Set());
  const toggle = (c: string) => setAvoid((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  const status = (d: Dish) => d.contains.some((c) => avoid.has(c)) ? "non" : d.traces.some((c) => avoid.has(c)) ? "traces" : "ok";
  const courses = [...new Set(dishes.map((d) => d.courseLabel))];
  if (!dishes.length) return <p className="rounded-xl border border-border bg-surface p-4 text-sm">La carte n&apos;est pas encore renseignée : demandez au personnel.</p>;
  return (
    <>
      <fieldset className="mb-6 rounded-2xl border border-border bg-surface p-4">
        <legend className="px-1 text-sm font-medium text-fg">Je ne mange pas :</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {ALLERGENS.map((a) => (
            <button key={a.code} type="button" aria-pressed={avoid.has(a.code)} onClick={() => toggle(a.code)}
              className={`min-h-10 rounded-full border px-3 text-sm ${avoid.has(a.code) ? "border-accent bg-accent-soft font-medium text-fg" : "border-border text-muted"}`}>{a.label}</button>
          ))}
        </div>
      </fieldset>
      {courses.map((c) => {
        const list = dishes.filter((d) => d.courseLabel === c).sort((a, b) => ["ok", "traces", "non"].indexOf(status(a)) - ["ok", "traces", "non"].indexOf(status(b)));
        return (
          <section key={c} className="mb-6">
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{c}</h2>
            <ul className="space-y-2">
              {list.map((d) => {
                const st = avoid.size ? status(d) : null;
                return (
                  <li key={d.id} className={`rounded-xl border bg-surface p-3 ${st === "non" ? "border-danger/40 opacity-60" : st === "traces" ? "border-warning/50" : "border-border"}`}>
                    <div className="flex items-start justify-between gap-2">
                      <p className={`font-medium text-fg ${st === "non" ? "line-through" : ""}`}>{d.name}</p>
                      {st === "ok" && <span className="rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">Convient</span>}
                      {st === "traces" && <span className="rounded-full bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning">Traces possibles</span>}
                      {st === "non" && <span className="rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger">Contient</span>}
                    </div>
                    <p className="mt-1 text-sm text-muted">{d.contains.length ? <>Contient : <span className="text-fg">{d.contains.map(label).join(", ")}</span></> : "Aucun des 14 allergènes déclaré"}</p>
                    {d.traces.length > 0 && <p className="text-sm text-muted">Traces : {d.traces.map(label).join(", ")}</p>}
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
