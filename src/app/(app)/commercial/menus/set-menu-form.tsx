"use client";
import { useActionState, useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import { D, Money, formatEUR } from "@/lib/finance";
import { COURSE_PRESETS, MAX_CHOICES, MAX_COURSES, formulaCost } from "@/lib/set-menus/costing";
import { MENU_CATEGORIES, OCCASIONS, suggestedDates } from "@/lib/set-menus/rules";
import { IDLE } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { Alert, Card, Input, Label, Select } from "@/components/ui/primitives";
import { saveSetMenuAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

type Line = { label: string; description: string; unitPriceTtc: string; vatRate: string };
type Choice = { recipeId: string; supplementTtc: string };
type Course = { label: string; choices: Choice[] };
type RecipeOption = { id: string; name: string; course: string | null; cost: string | null };
/** Étape de la formule → catégorie de fiche proposée en premier. */
const COURSE_CODE: Record<string, string> = {
  entrée: "entree",
  entree: "entree",
  plat: "plat",
  dessert: "dessert",
  boisson: "boisson",
};
const money = (v: string) => {
  try {
    const x = v.replace(/[\s€]/g, "").replace(",", ".");
    return x && /^\d+(\.\d{1,2})?$/.test(x) ? Money.of(x) : null;
  } catch {
    return null;
  }
};
export interface SetMenuFormValue {
  establishmentId: string;
  name: string;
  category: string;
  occasion: string;
  description: string;
  lines: Line[];
  minGuests: string;
  maxGuests: string;
  availableFrom: string;
  availableTo: string;
  recipeIds: string[];
  active: boolean;
  courses: Course[];
}
const area = "min-h-32 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm";
const VAT = ["10", "20", "5.5", "0"];
const PRESETS: Line[] = [
  { label: "Menu entrée, plat, dessert", description: "", unitPriceTtc: "", vatRate: "10" },
  { label: "Forfait boissons sans alcool", description: "", unitPriceTtc: "", vatRate: "10" },
  { label: "Accord mets et vins", description: "", unitPriceTtc: "", vatRate: "20" },
];

export function SetMenuForm({
  id,
  initial,
  establishments,
  recipes,
  today,
}: {
  id: string | null;
  initial: SetMenuFormValue;
  establishments: { id: string; name: string }[];
  recipes: RecipeOption[];
  today: string;
}) {
  const [v, setV] = useState(initial);
  const [state, action, pending] = useActionState(saveSetMenuAction, IDLE);
  const actionSubmit = useKeptSubmit(state, action);
  const set = <K extends keyof SetMenuFormValue>(k: K, x: SetMenuFormValue[K]) => setV((o) => ({ ...o, [k]: x }));
  const setLine = (i: number, patch: Partial<Line>) =>
    setV((o) => ({ ...o, lines: o.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const perPerson = useMemo(() => {
    try {
      const ok = v.lines.filter((l) => l.unitPriceTtc.trim());
      return ok.length
        ? ok.reduce(
            (s: Money, l) => s.add(Money.of(l.unitPriceTtc.replace(/[\s€]/g, "").replace(",", "."))),
            Money.of("0"),
          )
        : null;
    } catch {
      return null;
    }
  }, [v.lines]);
  const dated = suggestedDates(v.occasion, today);
  const setCourse = (i: number, patch: Partial<Course>) =>
    setV((o) => ({ ...o, courses: o.courses.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const setChoice = (i: number, k: number, patch: Partial<Choice>) =>
    setCourse(i, { choices: v.courses[i]!.choices.map((x, j) => (j === k ? { ...x, ...patch } : x)) });
  /** Aperçu du coût de la formule (mêmes règles que le serveur) : fourchette, marge et food cost des combinaisons extrêmes. */
  const preview = useMemo(() => {
    const costs = new Map(recipes.map((r) => [r.id, r.cost ? Money.of(r.cost) : null]));
    const courses = v.courses.map((c) => ({
      label: c.label,
      choices: c.choices
        .filter((x) => x.recipeId)
        .map((x) => ({ recipeId: x.recipeId, supplementTtc: money(x.supplementTtc)?.toFixed() ?? "0" })),
    }));
    if (!courses.some((c) => c.choices.length)) return null;
    const food = v.lines.filter((l) => l.vatRate === "10" || l.vatRate === "5.5");
    const priceHt = food
      .reduce((s: Money, l) => {
        const m = money(l.unitPriceTtc);
        return m ? s.add(m.div(new D(1).plus(new D(l.vatRate).div(100)))) : s;
      }, Money.of("0"))
      .round();
    return formulaCost(courses, costs, priceHt, food[0]?.vatRate ?? "10");
  }, [v.courses, v.lines, recipes]);
  const payload = JSON.stringify({
    ...v,
    occasion: v.occasion || null,
    lines: v.lines.filter((l) => l.label.trim() || l.unitPriceTtc.trim()),
    courses: v.courses
      .map((c) => ({ label: c.label.trim(), choices: c.choices.filter((x) => x.recipeId) }))
      .filter((c) => c.label && c.choices.length),
    recipeIds: [],
  });

  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-6">
      <input type="hidden" name="payload" value={payload} />
      {id && <input type="hidden" name="id" value={id} />}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <h2 className="mb-4 text-body font-semibold text-fg">Menu</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="m-name" required>
                Nom
              </Label>
              <Input
                id="m-name"
                required
                maxLength={120}
                value={v.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder="Ex. Menu Saint-Valentin, Menu séminaire"
              />
            </div>
            <div>
              <Label htmlFor="m-cat">Catégorie</Label>
              <Select id="m-cat" value={v.category} onChange={(e) => set("category", e.target.value)}>
                {MENU_CATEGORIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </Select>
              <p className="mt-1 text-xs text-muted">{MENU_CATEGORIES.find((c) => c.code === v.category)?.hint}</p>
            </div>
            {establishments.length > 1 && (
              <div>
                <Label htmlFor="m-est">Établissement</Label>
                <Select id="m-est" value={v.establishmentId} onChange={(e) => set("establishmentId", e.target.value)}>
                  {establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div>
              <Label htmlFor="m-occ">Occasion</Label>
              <Select
                id="m-occ"
                value={v.occasion}
                onChange={(e) => {
                  const occasion = e.target.value;
                  const d = suggestedDates(occasion, today);
                  setV((o) => ({
                    ...o,
                    occasion,
                    ...(d && !o.availableFrom && !o.availableTo ? { availableFrom: d.from, availableTo: d.to } : {}),
                    ...(occasion && o.category === "carte" ? { category: "evenement" } : {}),
                  }));
                }}
              >
                <option value="">Aucune</option>
                {OCCASIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="m-desc">Composition (visible par les clients des groupes)</Label>
              <textarea
                id="m-desc"
                maxLength={2000}
                value={v.description}
                onChange={(e) => set("description", e.target.value)}
                className={area}
                placeholder={"Ex. Coupe de champagne\nFoie gras maison\nFilet de bœuf, gratin\nBûche du chef"}
              />
            </div>
          </div>
        </Card>
        <Card className="min-w-0">
          <h2 className="mb-4 text-body font-semibold text-fg">Quand et pour qui</h2>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="m-from" required={v.category === "evenement"}>
                Proposé du
              </Label>
              <Input
                id="m-from"
                type="date"
                value={v.availableFrom}
                onChange={(e) => set("availableFrom", e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="m-to" required={v.category === "evenement"}>
                au
              </Label>
              <Input id="m-to" type="date" value={v.availableTo} onChange={(e) => set("availableTo", e.target.value)} />
            </div>
            {dated && (dated.from !== v.availableFrom || dated.to !== v.availableTo) && (
              <button
                type="button"
                className="col-span-2 h-11 rounded-btn border border-dashed border-border-strong px-3 text-left text-xs font-medium text-muted hover:border-accent hover:bg-accent-soft hover:text-accent lg:h-8"
                onClick={() => setV((o) => ({ ...o, availableFrom: dated.from, availableTo: dated.to }))}
              >
                Utiliser les dates de l&apos;occasion : {dated.from.split("-").reverse().join("/")}
                {dated.to !== dated.from ? ` au ${dated.to.split("-").reverse().join("/")}` : ""}
              </button>
            )}
            <p className="col-span-2 text-xs text-muted">
              Sans dates, le menu est proposé toute l&apos;année. Avec des dates, il s&apos;active et se termine tout
              seul.
            </p>
            <div>
              <Label htmlFor="m-min">Convives minimum</Label>
              <Input
                id="m-min"
                type="number"
                inputMode="numeric"
                min={1}
                value={v.minGuests}
                onChange={(e) => set("minGuests", e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="m-max">Convives maximum</Label>
              <Input
                id="m-max"
                type="number"
                inputMode="numeric"
                min={1}
                value={v.maxGuests}
                onChange={(e) => set("maxGuests", e.target.value)}
              />
            </div>
            <label className="col-span-2 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={v.active} onChange={(e) => set("active", e.target.checked)} />
              Menu actif (proposé aux demandes de groupe)
            </label>
          </div>
        </Card>
      </div>

      <Card className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-body font-semibold text-fg">
            Prix par personne{" "}
            <span className="text-sm font-normal text-muted">(lignes reprises dans le devis, TTC)</span>
          </h2>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="h-11 rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-xs font-semibold lg:h-8"
                onClick={() =>
                  setV((o) => ({
                    ...o,
                    lines: [...o.lines.filter((l) => l.label.trim() || l.unitPriceTtc.trim()), p].slice(0, 10),
                  }))
                }
              >
                + {p.label}
              </button>
            ))}
          </div>
        </div>
        <ul className="space-y-3">
          {v.lines.map((l, i) => (
            <li key={i} className="rounded-xl border border-border bg-surface-2/60 p-3 sm:p-4" data-menu-line={i}>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 sm:grid-cols-[1fr_140px_120px_auto]">
                <div className="col-span-3 sm:col-span-1">
                  <Label htmlFor={`ml-${i}-label`}>Désignation</Label>
                  <Input
                    id={`ml-${i}-label`}
                    maxLength={160}
                    value={l.label}
                    onChange={(e) => setLine(i, { label: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor={`ml-${i}-price`}>Prix TTC / pers.</Label>
                  <Input
                    id={`ml-${i}-price`}
                    inputMode="decimal"
                    value={l.unitPriceTtc}
                    onChange={(e) => setLine(i, { unitPriceTtc: e.target.value })}
                    placeholder="45,00"
                  />
                </div>
                <div>
                  <Label htmlFor={`ml-${i}-vat`}>TVA</Label>
                  <Select
                    id={`ml-${i}-vat`}
                    value={l.vatRate}
                    onChange={(e) => setLine(i, { vatRate: e.target.value })}
                  >
                    {VAT.map((r) => (
                      <option key={r} value={r}>
                        {r.replace(".", ",")} %
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex items-end justify-end">
                  <button
                    type="button"
                    aria-label="Supprimer la ligne"
                    disabled={v.lines.length === 1}
                    className="grid h-11 w-11 place-items-center rounded-btn border border-border bg-surface text-danger shadow-xs hover:border-danger/40 hover:bg-danger/8 disabled:opacity-30 lg:h-9 lg:w-9"
                    onClick={() => setV((o) => ({ ...o, lines: o.lines.filter((_, j) => j !== i) }))}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </div>
                <div className="col-span-3 sm:col-span-4">
                  <Input
                    aria-label="Détail de la ligne"
                    maxLength={500}
                    value={l.description}
                    onChange={(e) => setLine(i, { description: e.target.value })}
                    placeholder="Détail (facultatif), repris dans le devis"
                  />
                </div>
              </div>
            </li>
          ))}
        </ul>
        {v.lines.length < 10 && (
          <button
            type="button"
            className="mt-3 h-11 rounded-btn border border-dashed border-border-strong px-4 text-sm font-medium text-muted hover:border-accent hover:bg-accent-soft hover:text-accent lg:h-9"
            onClick={() =>
              setV((o) => ({
                ...o,
                lines: [...o.lines, { label: "", description: "", unitPriceTtc: "", vatRate: "10" }],
              }))
            }
          >
            + Ajouter une ligne
          </button>
        )}
        <p className="mt-3 text-sm">
          Prix par personne :{" "}
          <span className="num font-semibold" data-menu-per-person>
            {perPerson ? formatEUR(perPerson) : "—"}
          </span>{" "}
          TTC
        </p>
      </Card>

      {recipes.length > 0 && (
        <Card className="min-w-0" data-formula-courses>
          <h2 className="mb-1 text-body font-semibold text-fg">Composition et coût de la formule</h2>
          <p className="mb-3 text-meta leading-snug text-muted">
            Une étape par moment du repas (entrée, plat, dessert…). Mettez plusieurs plats dans une étape quand le
            client choisit, avec un supplément si un plat coûte plus cher : ALTAIR calcule le coût du choix le moins
            cher au plus cher, et la marge de chaque cas.
          </p>
          <ol className="space-y-3">
            {v.courses.map((c, i) => {
              const code = COURSE_CODE[c.label.trim().toLowerCase()] ?? null;
              const first = code ? recipes.filter((r) => r.course === code) : [];
              const others = recipes.filter((r) => !first.includes(r));
              const cc = preview?.courses.find((x) => x.label === c.label);
              return (
                <li key={i} className="rounded-xl border border-border bg-surface-2/60 p-3 sm:p-4" data-course={i}>
                  <div className="mb-2 flex flex-wrap items-end gap-2">
                    <div className="min-w-40 flex-1">
                      <Label htmlFor={`mc-${i}`}>Étape</Label>
                      <Input
                        id={`mc-${i}`}
                        list="course-presets"
                        maxLength={60}
                        value={c.label}
                        onChange={(e) => setCourse(i, { label: e.target.value })}
                        placeholder="Entrée"
                      />
                    </div>
                    {cc?.min && cc.max && (
                      <span className="num pb-2 text-xs text-muted">
                        {cc.min.equals(cc.max) ? (
                          formatEUR(cc.min)
                        ) : (
                          <>
                            {formatEUR(cc.min)} à {formatEUR(cc.max)}
                          </>
                        )}
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Retirer l'étape ${c.label || i + 1}`}
                      className="grid h-11 w-11 place-items-center rounded-btn border border-border bg-surface text-danger shadow-xs hover:border-danger/40 hover:bg-danger/8 lg:h-9 lg:w-9"
                      onClick={() => setV((o) => ({ ...o, courses: o.courses.filter((_, j) => j !== i) }))}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                  <ul className="space-y-2">
                    {c.choices.map((x, k) => {
                      const r = recipes.find((y) => y.id === x.recipeId);
                      return (
                        <li key={k} className="grid grid-cols-[1fr_110px_auto] items-end gap-2" data-course-choice>
                          <div className="min-w-0">
                            <Label htmlFor={`mc-${i}-${k}`}>{k === 0 ? "Plat" : "ou"}</Label>
                            <Select
                              id={`mc-${i}-${k}`}
                              value={x.recipeId}
                              onChange={(e) => setChoice(i, k, { recipeId: e.target.value })}
                            >
                              <option value="">Choisir une fiche technique</option>
                              {first.length > 0 && (
                                <optgroup label={c.label}>
                                  {first.map((y) => (
                                    <option key={y.id} value={y.id}>
                                      {y.name}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              <optgroup label={first.length ? "Autres fiches" : "Fiches techniques"}>
                                {others.map((y) => (
                                  <option key={y.id} value={y.id}>
                                    {y.name}
                                  </option>
                                ))}
                              </optgroup>
                            </Select>
                            <span className="mt-0.5 block text-xs text-muted">
                              {x.recipeId
                                ? r?.cost
                                  ? `coût ${formatEUR(Money.of(r.cost))}`
                                  : "coût : Donnée manquante"
                                : ""}
                            </span>
                          </div>
                          <div>
                            <Label htmlFor={`mc-${i}-${k}-sup`}>Supplément TTC</Label>
                            <Input
                              id={`mc-${i}-${k}-sup`}
                              inputMode="decimal"
                              value={x.supplementTtc}
                              onChange={(e) => setChoice(i, k, { supplementTtc: e.target.value })}
                              placeholder="0,00"
                            />
                            <span className="mt-0.5 block text-xs">&nbsp;</span>
                          </div>
                          <button
                            type="button"
                            aria-label="Retirer ce plat"
                            className="mb-5 grid h-11 w-11 place-items-center rounded-btn border border-border bg-surface text-danger shadow-xs hover:border-danger/40 hover:bg-danger/8 lg:h-9 lg:w-9"
                            onClick={() => setCourse(i, { choices: c.choices.filter((_, j) => j !== k) })}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {c.choices.length < MAX_CHOICES && (
                    <button
                      type="button"
                      className="mt-2 h-11 rounded-btn border border-dashed border-border-strong px-3 text-xs font-medium text-muted hover:border-accent hover:bg-accent-soft hover:text-accent lg:h-8"
                      onClick={() => setCourse(i, { choices: [...c.choices, { recipeId: "", supplementTtc: "" }] })}
                    >
                      + {c.choices.length ? "Ajouter un plat au choix" : "Ajouter un plat"}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
          <datalist id="course-presets">
            {COURSE_PRESETS.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          {v.courses.length < MAX_COURSES && (
            <div className="mt-3 flex flex-wrap gap-2">
              {COURSE_PRESETS.filter((p) => !v.courses.some((c) => c.label === p))
                .slice(0, 4)
                .map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="h-11 rounded-btn border border-dashed border-border-strong px-3 text-xs font-medium text-muted hover:border-accent hover:bg-accent-soft hover:text-accent lg:h-8"
                    onClick={() => setV((o) => ({ ...o, courses: [...o.courses, { label: p, choices: [] }] }))}
                  >
                    + {p}
                  </button>
                ))}
              <button
                type="button"
                className="h-11 rounded-btn border border-dashed border-border-strong px-3 text-xs font-medium text-muted hover:border-accent hover:bg-accent-soft hover:text-accent lg:h-8"
                onClick={() => setV((o) => ({ ...o, courses: [...o.courses, { label: "", choices: [] }] }))}
              >
                + Autre étape
              </button>
            </div>
          )}
          {preview && (
            <dl
              className="mt-4 grid gap-x-6 gap-y-1 rounded-xl bg-surface-2/60 p-3 text-sm text-fg sm:grid-cols-2 sm:p-4"
              data-formula-preview
            >
              <dt className="text-muted">Coût matière par personne</dt>
              <dd className="num text-right font-medium">
                {preview.costMin && preview.costMax ? (
                  preview.costMin.equals(preview.costMax) ? (
                    formatEUR(preview.costMin)
                  ) : (
                    <>
                      {formatEUR(preview.costMin)} à {formatEUR(preview.costMax)}
                    </>
                  )
                ) : (
                  "Donnée manquante"
                )}
              </dd>
              <dt className="text-muted">Coût moyen (choix à parts égales)</dt>
              <dd className="num text-right">{preview.costAvg ? formatEUR(preview.costAvg) : "Donnée manquante"}</dd>
              <dt className="text-muted">Marge brute par personne (HT)</dt>
              <dd className="num text-right">
                {preview.marginMin && preview.marginMax && !preview.priceHt.isZero() ? (
                  preview.marginMin.equals(preview.marginMax) ? (
                    formatEUR(preview.marginMin)
                  ) : (
                    <>
                      {formatEUR(preview.marginMin)} à {formatEUR(preview.marginMax)}
                    </>
                  )
                ) : (
                  "—"
                )}
              </dd>
              <dt className="text-muted">Coût nourriture</dt>
              <dd className="num text-right">
                {preview.foodCostWorstPct && !preview.priceHt.isZero()
                  ? `${preview.foodCostBestPct && preview.foodCostBestPct !== preview.foodCostWorstPct ? `${preview.foodCostBestPct.replace(".", ",")} à ` : ""}${preview.foodCostWorstPct.replace(".", ",")} %`
                  : "—"}
              </dd>
              {preview.missing.length > 0 && (
                <dd className="text-xs text-warning sm:col-span-2">
                  {pluriel(preview.missing.length, "fiche")} sans coût calculable (prix d&apos;achat manquant) : la
                  fourchette reste « Donnée manquante ».
                </dd>
              )}
            </dl>
          )}
        </Card>
      )}

      <div className="space-y-2">
        <button
          type="submit"
          disabled={pending}
          className="inline-flex h-11 items-center justify-center rounded-btn bg-accent px-6 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "Enregistrement…" : id ? "Enregistrer le menu" : "Créer le menu"}
        </button>
        <div aria-live="polite">
          {state.status === "error" && state.message && <Alert tone="danger" title={state.message} />}
        </div>
      </div>
    </form>
  );
}
