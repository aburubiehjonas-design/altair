/** Partie en lecture de la page Inventaire (découpée au tour 125 de l'audit 360°, chantier 12). */
import { StagedRows } from "@/components/ui/staged-rows";
import { pluriel } from "@/lib/format/pluriel";
import { unitCount } from "@/lib/format/quantite";
import Link from "next/link";
import { Download } from "lucide-react";
import { EXPENSE_CATEGORIES, Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import { Alert, Card, CardTitle, EmptyState, buttonClass, tableClass } from "@/components/ui/primitives";
import { inventoryGroupOf, inventoryTotals } from "@/lib/stock/inventory-groups";
import { totalsByZone } from "@/lib/stock/storage-zones";
import type { Inventaire } from "./comptage-donnees";

type Lignes = Inventaire["lines"];
type Totaux = ReturnType<typeof inventoryTotals>;

const catLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label ?? c;

/** C12-236 : un total dont aucun produit n'a de prix n'est pas « 0,00 € ». */
const montant = (m: Money, inconnu: boolean, unite = "") => (inconnu ? "Donnée manquante" : `${formatEUR(m)}${unite}`);

/** Total de l'inventaire, puis par groupe de produits. */
function Totaux({ lines, t }: { lines: Lignes; t: Totaux }) {
  return (
    <div
      className="mb-5 grid gap-3"
      style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 9.5rem), 1fr))" }}
      data-inventory-totals
    >
      <div className="rounded-2xl border border-accent/30 bg-accent-soft px-4 py-3" data-total="complet">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Total de l&apos;inventaire</p>
        <p className="num mt-1 text-lg font-bold">
          {montant(
            t.total,
            t.groups.every((g) => g.lines === g.missing),
            " HT",
          )}
        </p>
        <p className="text-xs text-muted">
          {lines.length} produit{lines.length > 1 ? "s" : ""}
        </p>
      </div>
      {t.groups.map((g) => (
        <div key={g.code} className="rounded-2xl border border-border bg-surface px-4 py-3" data-total={g.code}>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">{g.label}</p>
          <p className="num mt-1 text-lg font-bold">{g.lines ? montant(g.value, g.lines === g.missing, " HT") : "—"}</p>
          <p className="text-xs text-muted">
            {g.hint}
            {g.missing ? ` · ${g.missing} sans prix` : ""}
          </p>
        </div>
      ))}
    </div>
  );
}

/** Valeur par zone de rangement, quand il y en a. */
function Zones({ lines }: { lines: Lignes }) {
  const z = totalsByZone(lines.map((l) => ({ zone: l.zone, value: l.line.value })));
  return z.length > 1 || (z[0] && z[0].zone !== "Sans zone") ? (
    <div className="mb-5 flex flex-wrap gap-2" data-zone-totals>
      {z.map((x) => (
        <span
          key={x.zone}
          className="rounded-full border border-border bg-surface px-3 py-1.5 text-meta"
          data-zone={x.zone}
        >
          {x.zone} <span className="num font-semibold">{x.value ? formatEUR(x.value) : "Donnée manquante"}</span>
        </span>
      ))}
    </div>
  ) : null;
}

/** Chaque produit compté, par groupe. */
function Articles({ lines, t, draft }: { lines: Lignes; t: Totaux; draft: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className={tableClass}>
        <thead>
          <tr>
            <th>Article</th>
            <th className="max-md:hidden">Catégorie</th>
            <th className="text-right max-md:hidden">Quantité</th>
            <th className="text-right max-md:hidden">Coût unitaire HT</th>
            <th className="text-right">Valeur HT</th>
          </tr>
        </thead>
        {t.groups
          .filter((g) => g.lines)
          .map((g) => (
            <tbody key={g.code}>
              <tr className="bg-surface-2">
                <th className="text-left text-xs font-semibold uppercase tracking-wider text-accent">{g.label}</th>
                <th colSpan={3} className="max-md:hidden" aria-hidden />
                <th className="num text-right text-sm">{draft ? "" : montant(g.value, g.lines === g.missing)}</th>
              </tr>
              <StagedRows
                first={40}
                rows={lines
                  .filter((l) => inventoryGroupOf(l.category) === g.code)
                  .map((l) => (
                    <tr key={l.line.id}>
                      <td>
                        {l.name}
                        <span className="num block text-xs text-muted md:hidden">
                          {unitCount(l.line.quantity, l.unit)}
                          {l.line.unitCost ? ` × ${formatUnitPrice(l.line.unitCost)}` : ""} · {catLabel(l.category)}
                        </span>
                      </td>
                      <td className="text-xs text-muted max-md:hidden">{catLabel(l.category)}</td>
                      <td className="num text-right max-md:hidden">{unitCount(l.line.quantity, l.unit)}</td>
                      <td className="num text-right max-md:hidden">
                        {l.line.unitCost ? formatUnitPrice(l.line.unitCost) : "—"}
                      </td>
                      <td className="num text-right">
                        {l.line.value ? formatEUR(Money.of(l.line.value)) : draft ? "—" : "Donnée manquante"}
                      </td>
                    </tr>
                  ))}
              />
            </tbody>
          ))}
      </table>
    </div>
  );
}

/** Inventaire en lecture : totaux, exports, produits comptés. */
export function StockCompte({ data: { inv, lines } }: { data: Inventaire }) {
  const draft = inv.status === "draft";
  const t = inventoryTotals(lines.map((l) => ({ category: l.category, value: l.line.value })));
  return (
    <Card>
      <CardTitle
        hint={
          inv.validatedAt
            ? `Validé le ${inv.validatedAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}`
            : undefined
        }
        action={
          inv.totalValue ? (
            <span className="num text-lead font-bold tracking-[-0.02em] text-fg">
              {formatEUR(Money.of(inv.totalValue))} HT
            </span>
          ) : undefined
        }
      >
        Stock compté
      </CardTitle>
      {draft && (
        <div className="mb-4">
          <Alert tone="info" title="Inventaire en cours de saisie">
            {lines.length > 0 && `${pluriel(lines.length, "produit compté", "produits comptés")}. `}La valeur se calcule
            à la validation.
          </Alert>
        </div>
      )}
      {!lines.length ? (
        <EmptyState title="Aucune ligne">Aucun produit n&apos;a été compté dans cet inventaire.</EmptyState>
      ) : (
        <>
          {/* Les coûts se figent à la validation : avant, un total de brouillon ne vaudrait rien. */}
          {!draft && (
            <>
              <Totaux lines={lines} t={t} />
              <Zones lines={lines} />
              <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                {(["xlsx", "pdf"] as const).map((format) => (
                  <a
                    key={format}
                    href={`/stocks/inventaires/${inv.id}/export?format=${format}`}
                    className={buttonClass("secondary", "sm")}
                    data-inventory-export={format}
                  >
                    <Download className="h-4 w-4" aria-hidden /> {format === "pdf" ? "PDF" : "Excel"}
                  </a>
                ))}
                <Link
                  href={`/stocks/ratio-matiere?e=${inv.establishmentId}&fin=${inv.id}`}
                  className="font-medium text-accent hover:underline"
                >
                  Ratio matière →
                </Link>
              </div>
            </>
          )}
          <Articles lines={lines} t={t} draft={draft} />
        </>
      )}
      <p className="mt-3 text-xs text-muted">
        Valeur = quantité × coût unitaire HT retenu à la validation selon la méthode de valorisation de
        l&apos;organisation (dernier prix, CUMP ou FIFO), arrondie au centime par ligne.
      </p>
    </Card>
  );
}
