import { typedNumber } from "@/lib/format/nombre-saisi";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { COURSES, getRecipe } from "@/lib/services/purchasing/recipes";
import { D, PORTION_UNIT, convertQuantity, formatQuantity, grossQuantity } from "@/lib/finance";
import { kitchenQty } from "@/lib/recipes/kitchen-quantity";
import { KeepAwake } from "@/components/pwa/keep-awake";
import { SheetCheck, SheetReset } from "./sheet-check";
import { allergenLabel } from "@/lib/recipes/allergens";
import { Badge, Button, Input, PageHeader } from "@/components/ui/primitives";
import { PrintButton } from "@/components/ui/print-button";
import { frDecimal } from "../../recipe-data";

export const metadata: Metadata = { title: "Fiche de fabrication" };

export default async function ProductionSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("recipes.view");
  const { id } = await params;
  const sp = await searchParams;
  const data = await getRecipe(s.ctx, id);
  if (!data) notFound();
  const { recipe: r, lines, allergens } = data;
  const base = new D(r.portions);
  const raw = typeof sp.portions === "string" ? typedNumber(sp.portions, "") : "";
  const wanted = /^\d{1,5}(\.\d{1,2})?$/.test(raw) && new D(raw).gt(0) ? new D(raw) : base;
  /** Nombre demandé mais illisible : le dire, au lieu d'afficher la recette de base comme si c'était la bonne. */
  const unread = raw !== "" && wanted === base;
  const factor = wanted.div(base);
  const sheet = `${r.id}|${wanted.toString()}`;
  const course = COURSES.find((c) => c.code === r.course)?.label ?? r.course;

  // Portions de la préparation à produire pour une ligne (lien vers sa propre fiche de fabrication).
  const subPortions = async (subId: string, q: D, unit: string): Promise<string | null> => {
    if (unit === PORTION_UNIT) return q.toDecimalPlaces(2, D.ROUND_UP).toString();
    const sub = await getRecipe(s.ctx, subId);
    if (!sub?.recipe.yieldQuantity || !sub.recipe.yieldUnit) return null;
    try {
      return convertQuantity(q, unit, sub.recipe.yieldUnit)
        .div(sub.recipe.yieldQuantity)
        .times(sub.recipe.portions)
        .toDecimalPlaces(2, D.ROUND_UP)
        .toString();
    } catch {
      return null;
    }
  };
  const rows = await Promise.all(
    lines.map(async (l) => {
      const q = new D(grossQuantity(l.line.quantity, l.line.wastePct)).times(factor);
      const net = l.line.wastePct ? new D(l.line.quantity).times(factor) : null;
      return { l, q, net, link: l.kind === "recipe" ? await subPortions(l.line.subRecipeId!, q, l.line.unit) : null };
    }),
  );

  return (
    <div className="mx-auto max-w-3xl">
      <KeepAwake />
      <div className="print:hidden">
        <PageHeader
          eyebrow="Fiche de fabrication"
          title={r.name}
          meta={`${course} · recette de base pour ${frDecimal(r.portions)} portion${base.gt(1) ? "s" : ""}`}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <PrintButton />
              <Link href={`/menus/${r.id}`} className="text-sm text-muted hover:text-fg">
                ← Fiche technique
              </Link>
            </div>
          }
        />
        <form className="mb-6 flex flex-wrap items-end gap-2" action={`/menus/${r.id}/fabrication`}>
          <div>
            <label htmlFor="f-portions" className="mb-1.5 block text-xs font-medium text-muted">
              Produire pour
            </label>
            <div className="flex items-center gap-2">
              <Input
                id="f-portions"
                name="portions"
                inputMode="decimal"
                defaultValue={frDecimal(wanted.toString())}
                className="w-24"
              />
              <span className="text-sm text-muted">portions</span>
            </div>
          </div>
          <Button type="submit" variant="secondary">
            Recalculer
          </Button>
          {unread && (
            <p className="basis-full text-xs text-danger" role="alert" data-portions-fault>
              Nombre de portions illisible (ex. 40). La fiche est affichée pour la recette de base.
            </p>
          )}
        </form>
      </div>

      <article className="rounded-[var(--radius-card)] border border-border bg-surface p-6 print:border-0 print:bg-white print:p-0 print:text-black">
        <header className="mb-5 border-b border-border pb-3 print:border-black/30">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent print:text-black">
            Fiche de fabrication · {course}
          </p>
          <h1 className="text-2xl font-semibold">{r.name}</h1>
          <p className="mt-1 text-sm text-muted print:text-black">
            Pour{" "}
            <strong className="text-fg print:text-black">
              {frDecimal(wanted.toString())} portion{wanted.gt(1) ? "s" : ""}
            </strong>
            {!factor.eq(1) && ` (recette de base × ${formatQuantity(factor.toDecimalPlaces(3, D.ROUND_HALF_UP))})`}
            {r.yieldQuantity && ` · rendement ${kitchenQty(new D(r.yieldQuantity).times(factor), r.yieldUnit!)}`}
          </p>
        </header>

        <section className="mb-6">
          <h2 className="mb-2 text-lead font-semibold">Ingrédients</h2>
          {!rows.length ? (
            <p className="text-sm text-muted">Aucun ingrédient.</p>
          ) : (
            <ul className="divide-y divide-border/60 print:divide-black/20">
              {rows.map(({ l, q, net, link }) => (
                <li key={l.line.id} className="flex items-center justify-between gap-4 py-2 text-body">
                  <span className="flex items-center gap-2">
                    <SheetCheck sheet={sheet} mark={l.line.id} />
                    <span>
                      <label htmlFor={`fab-${l.line.id}`}>{l.name}</label>
                      {l.kind === "recipe" && (
                        <>
                          {" "}
                          <Badge className="print:hidden">préparation</Badge>
                          {link && (
                            <Link
                              href={`/menus/${l.line.subRecipeId}/fabrication?portions=${link}`}
                              className="ml-2 text-xs text-accent underline underline-offset-2 print:hidden"
                            >
                              sa fiche
                            </Link>
                          )}
                        </>
                      )}
                    </span>
                  </span>
                  <span className="num whitespace-nowrap text-right font-semibold">
                    {kitchenQty(q, l.line.unit)}
                    {net && (
                      <span className="block text-xs font-normal text-muted print:text-black">
                        brut · net {kitchenQty(net, l.line.unit)} (perte {frDecimal(l.line.wastePct!)} %)
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <SheetReset sheet={sheet} />

        {r.steps.length > 0 && (
          <section className="mb-6">
            <h2 className="mb-2 text-lead font-semibold">Étapes</h2>
            <ol className="space-y-2">
              {r.steps.map((st, i) => (
                <li key={i} className="flex gap-3 text-body">
                  <SheetCheck sheet={sheet} mark={`etape-${i + 1}`} />
                  <label htmlFor={`fab-etape-${i + 1}`} className="whitespace-pre-line">
                    <span className="num mr-2 font-semibold text-accent print:text-black">{i + 1}.</span>
                    {st}
                  </label>
                </li>
              ))}
            </ol>
          </section>
        )}

        <section className="mb-6">
          <h2 className="mb-2 text-lead font-semibold">Allergènes</h2>
          {!allergens.contains.length && !allergens.traces.length ? (
            <p className="text-sm">Aucun allergène déclaré.</p>
          ) : (
            <div className="space-y-1 text-body">
              {allergens.contains.length > 0 && (
                <p>
                  <strong>Contient :</strong> {allergens.contains.map(allergenLabel).join(", ")}
                </p>
              )}
              {allergens.traces.length > 0 && (
                <p>
                  <strong>Traces possibles :</strong> {allergens.traces.map(allergenLabel).join(", ")}
                </p>
              )}
            </div>
          )}
        </section>

        {r.method && (
          <section>
            <h2 className="mb-2 text-lead font-semibold">Notes, dressage, conservation</h2>
            <p className="whitespace-pre-line text-body">{r.method}</p>
          </section>
        )}
      </article>
    </div>
  );
}
