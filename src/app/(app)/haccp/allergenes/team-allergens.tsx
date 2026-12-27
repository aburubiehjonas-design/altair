"use client";
import { trouveMots } from "@/lib/format/sans-accent";
import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { ALLERGENS, allergenLabel, type AllergenCode } from "@/lib/recipes/allergens";
import { dishStatusFor, teamAnswer, type TeamStatus } from "@/lib/haccp/allergens";
import { cn } from "@/components/ui/cn";

type Dish = {
  id: string;
  name: string;
  courseLabel: string;
  contains: AllergenCode[];
  traces: AllergenCode[];
  undeclared: string[];
};

const ORDER: TeamStatus[] = ["convient", "a_verifier", "traces", "contient"];
const PILL: Record<TeamStatus, { label: string; cls: string }> = {
  convient: { label: "Convient", cls: "bg-success text-white" },
  a_verifier: { label: "Ne pas garantir", cls: "bg-warning text-white" },
  traces: { label: "Traces possibles", cls: "bg-warning text-white" },
  contient: { label: "Ne pas servir", cls: "bg-danger text-white" },
};
/** Grandes touches pour la tablette : on coche ce que le client ne mange pas, on lit la réponse plat par plat. */
export function TeamAllergens({ dishes }: { dishes: Dish[] }) {
  const [avoid, setAvoid] = useState<AllergenCode[]>([]);
  const [q, setQ] = useState("");
  const toggle = (c: AllergenCode) => setAvoid((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c]));
  // Rangés une seule fois par nom : un allergène touché ne fait plus que regrouper les réponses (C11-134).
  const parNom = useMemo(() => {
    const nom = new Intl.Collator("fr");
    return [...dishes].sort((a, b) => nom.compare(a.name, b.name));
  }, [dishes]);
  const list = useMemo(() => parNom.filter((d) => trouveMots(d.name, q)), [parNom, q]);
  const courses = useMemo(() => {
    const montres = new Set(list.map((d) => d.courseLabel));
    return [...new Set(dishes.map((d) => d.courseLabel))].filter((c) => montres.has(c));
  }, [dishes, list]);
  const tally = avoid.length
    ? ORDER.map((st) => [st, list.filter((d) => dishStatusFor(d, avoid) === st).length] as const)
    : [];
  return (
    <div className="space-y-5" data-team-allergens>
      <fieldset className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
        <legend className="float-left mb-3 w-full text-base font-semibold">Sans&nbsp;:</legend>
        <div className="clear-both grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {ALLERGENS.map((a) => {
            const on = avoid.includes(a.code);
            return (
              <button
                key={a.code}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(a.code)}
                title={a.hint || undefined}
                className={cn(
                  "min-h-12 rounded-xl border px-3 text-sm touch-manipulation",
                  on
                    ? "border-danger bg-danger/10 font-semibold text-danger"
                    : "border-border bg-surface font-medium text-fg hover:border-border-strong hover:bg-surface-2",
                )}
              >
                {a.label}
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Chercher un plat</span>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Chercher un plat"
              className="h-12 w-full rounded-xl border border-border bg-surface pl-9 pr-3 text-base text-fg"
            />
          </label>
          {(avoid.length > 0 || q) && (
            <button
              type="button"
              onClick={() => {
                setAvoid([]);
                setQ("");
              }}
              className="inline-flex h-12 items-center gap-1.5 rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-fg hover:bg-surface-2"
            >
              <X className="h-4 w-4" aria-hidden />
              Nouveau client
            </button>
          )}
        </div>
        {avoid.length > 0 && (
          <p className="mt-3 text-sm" aria-live="polite">
            {tally.map(([st, n]) => (
              <span key={st} className="mr-3 inline-flex items-center gap-1.5">
                <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", PILL[st].cls)}>
                  {PILL[st].label}
                </span>
                <span className="num font-semibold">{n}</span>
              </span>
            ))}
          </p>
        )}
      </fieldset>
      {!list.length && <p className="text-sm text-muted">Aucun plat ne correspond à « {q} ».</p>}
      {courses.map((c) => {
        const rows = list
          .filter((d) => d.courseLabel === c)
          .map((d) => ({ d, st: dishStatusFor(d, avoid) }))
          .sort((a, b) => (avoid.length ? ORDER.indexOf(a.st) - ORDER.indexOf(b.st) : 0));
        return (
          <section key={c}>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-muted">{c}</h2>
            <ul className="grid gap-2 md:grid-cols-2">
              {rows.map(({ d, st }) => {
                const show = avoid.length > 0 || st === "a_verifier";
                return (
                  <li
                    key={d.id}
                    data-dish-status={st}
                    className={cn(
                      "rounded-2xl border bg-surface p-4 shadow-xs",
                      !avoid.length
                        ? st === "a_verifier"
                          ? "border-warning/40"
                          : "border-border"
                        : st === "contient"
                          ? "border-danger/40 bg-danger/5"
                          : st === "convient"
                            ? "border-success/40 bg-success/5"
                            : "border-warning/40 bg-warning/5",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className={cn(
                          "text-base font-semibold leading-snug",
                          avoid.length > 0 && st === "contient" && "line-through decoration-danger/60",
                        )}
                      >
                        {d.name}
                      </p>
                      {show && (
                        <span
                          className={cn(
                            "shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold",
                            PILL[st].cls,
                          )}
                        >
                          {PILL[st].label}
                        </span>
                      )}
                    </div>
                    {avoid.length > 0 && (
                      <p
                        className={cn(
                          "mt-1 text-sm font-medium",
                          st === "contient" ? "text-danger" : st === "convient" ? "text-success" : "text-warning",
                        )}
                      >
                        {teamAnswer(d, avoid)}
                      </p>
                    )}
                    <p className="mt-1.5 text-sm text-muted">
                      {d.contains.length ? (
                        <>
                          Contient&nbsp;:{" "}
                          <span className="font-semibold text-fg">{d.contains.map(allergenLabel).join(", ")}</span>
                        </>
                      ) : d.undeclared.length ? (
                        "Non renseigné"
                      ) : (
                        "Aucun allergène"
                      )}
                    </p>
                    {d.traces.length > 0 && (
                      <p className="text-sm text-muted">Traces&nbsp;: {d.traces.map(allergenLabel).join(", ")}</p>
                    )}
                    {d.undeclared.length > 0 && (
                      <p className="mt-1 text-xs text-warning">À vérifier&nbsp;: {d.undeclared.join(", ")}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
