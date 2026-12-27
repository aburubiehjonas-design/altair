import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import { StagedRows } from "@/components/ui/staged-rows";
import { AskForm } from "@/components/ui/ask-form";
import { unitCount } from "@/lib/format/quantite";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getInventory, lastPricesUnchecked, listItems } from "@/lib/services/purchasing/stock";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { lateOrders } from "@/lib/services/purchasing/orders-lecture";
import { EXPENSE_CATEGORIES, Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardTitle,
  EmptyState,
  PageHeader,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import type { CountRow } from "./comptage-commun";
import { CountForm } from "./count-form";
import { KeptSendLeft } from "@/components/purchasing/kept-sends";
import { inventoryGroupLabel, inventoryGroupOf, inventoryTotals } from "@/lib/stock/inventory-groups";
import { deleteDraftAction } from "../../actions";
import { totalsByZone, zoneOptions } from "@/lib/stock/storage-zones";

export const metadata: Metadata = { title: "Inventaire" };
const day = (d: string) => d.split("-").reverse().join("/");
const catLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label ?? c;

export default async function InventoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ import?: string }>;
}) {
  const s = await requirePage("stock.view");
  const { id } = await params;
  const imported = (await searchParams).import === "1";
  const data = await unlessOtherEstablishment(getInventory(s.ctx, id));
  if (data === OTHER)
    return <OtherEstablishment what="inventaire" back="/stocks/inventaires" backLabel="Mes inventaires" />;
  if (!data) notFound();
  const { inv, lines } = data;
  const draft = inv.status === "draft";
  const canManage = hasPermission(s.ctx, "stock.manage");
  let rows: CountRow[] = [];
  let zones: string[] = [];
  let late: Awaited<ReturnType<typeof lateOrders>> = [];
  if (draft && canManage) {
    // Compté puis archivé : il reste à l'écran, sinon sa valeur entrait dans l'inventaire sans que personne ne la voie.
    const items = await listItems(
      s.ctx,
      undefined,
      lines.map((l) => l.line.itemId),
    );
    zones = zoneOptions(items.map((i) => i.storageZone));
    const [prices, levels] = await Promise.all([
      lastPricesUnchecked(
        s.ctx,
        [inv.establishmentId],
        inv.countDate,
        items.map((i) => i.id),
        undefined,
        { currentUnit: true },
      ),
      stockLevels(s.ctx, inv.establishmentId, { asOf: inv.countDate, theoretical: true, includeArchived: true }),
    ]);
    late = await lateOrders(s.ctx, [inv.establishmentId]);
    const theo = new Map(levels.map((l) => [l.item.id, l.quantity]));
    // Attendu selon les ventes (stock compté − consommation théorique des ventes × fiches), seulement pour un produit couvert.
    const expected = new Map(
      levels.map((l) => [
        l.item.id,
        l.theoretical?.covered && l.theoretical.quantity !== null ? l.theoretical.quantity : null,
      ]),
    );
    const counted = new Map(lines.map((l) => [l.line.itemId, l.line.quantity]));
    rows = items.map((i) => ({
      itemId: i.id,
      name: i.archivedAt ? `${i.name} (archivé)` : i.name,
      unit: i.unit,
      category: inventoryGroupOf(i.category),
      categoryLabel: inventoryGroupLabel(inventoryGroupOf(i.category)),
      family: i.family,
      zone: i.storageZone,
      packLabel: i.packLabel,
      packSize: i.packSize,
      quantity: counted.get(i.id) ?? "",
      theoretical: theo.get(i.id)?.toString() ?? null,
      expected: expected.get(i.id)?.toString() ?? null,
      unitPrice: prices.get(i.id)?.price.toString() ?? null,
      lastPrice: prices.has(i.id) ? `${formatUnitPrice(prices.get(i.id)!.price)} / ${i.unit}` : null,
      barcode: i.barcode,
    }));
  }
  return (
    <>
      <RestaurantFiche id={inv.establishmentId} />
      <PageHeader
        eyebrow="Inventaire"
        title={`${data.establishmentName} · ${day(inv.countDate)}`}
        description={inv.label ?? undefined}
        actions={
          <div className="flex items-center gap-3">
            {draft ? <Badge tone="warning">Brouillon</Badge> : <Badge tone="success">Validé</Badge>}
            <LienIci href="/stocks/inventaires" className="text-sm text-muted hover:text-fg max-sm:hidden">
              ← Inventaires
            </LienIci>
          </div>
        }
      />
      {!draft && <KeptSendLeft kind="inventaire" id={inv.id} />}
      {draft && canManage ? (
        <Card>
          <CardTitle>Comptage</CardTitle>
          <div className="mb-4 space-y-2">
            {imported && <Alert tone="success" title="Inventaire importé : vérifiez puis validez." />}
            {late.length > 0 && (
              <Alert
                tone="warning"
                title={`${late.length} commande${late.length > 1 ? "s" : ""} pas encore réceptionnée${late.length > 1 ? "s" : ""}`}
              >
                <LienIci href="/achats/commandes?statut=ouvertes" className="underline underline-offset-2">
                  Réceptionner avant de compter
                </LienIci>
              </Alert>
            )}
          </div>
          {!rows.length ? (
            <EmptyState
              title="Aucun produit à compter"
              action={
                <Link href="/stocks/produits/nouveau" className="text-sm text-accent underline underline-offset-2">
                  Créer un produit
                </Link>
              }
            >
              Créez vos produits (ou déposez la mercuriale d&apos;un fournisseur) pour pouvoir les compter.
            </EmptyState>
          ) : (
            <CountForm id={inv.id} rows={rows} zones={zones} />
          )}
          <AskForm
            action={deleteDraftAction}
            confirmLabel="Supprimer"
            message="Supprimer ce comptage ? Toutes les quantités déjà comptées sont perdues, pour toute l'équipe."
            className="mt-6 border-t border-border pt-4"
          >
            <input type="hidden" name="id" value={inv.id} />
            <Button type="submit" variant="ghost" size="sm">
              Supprimer ce brouillon
            </Button>
          </AskForm>
        </Card>
      ) : (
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
              <Alert tone="info" title="Inventaire en cours de saisie" />
            </div>
          )}
          {!lines.length ? (
            <EmptyState title="Aucune ligne">Aucun produit n&apos;a été compté dans cet inventaire.</EmptyState>
          ) : (
            (() => {
              const t = inventoryTotals(lines.map((l) => ({ category: l.category, value: l.line.value })));
              return (
                <>
                  <div
                    className="mb-5 grid gap-3"
                    style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 9.5rem), 1fr))" }}
                    data-inventory-totals
                  >
                    <div className="rounded-2xl border border-accent/30 bg-accent-soft px-4 py-3" data-total="complet">
                      <p className="text-xs font-semibold uppercase tracking-wider text-accent">
                        Total de l&apos;inventaire
                      </p>
                      <p className="num mt-1 text-lg font-bold">{formatEUR(t.total)} HT</p>
                      <p className="text-xs text-muted">
                        {lines.length} produit{lines.length > 1 ? "s" : ""}
                      </p>
                    </div>
                    {t.groups.map((g) => (
                      <div
                        key={g.code}
                        className="rounded-2xl border border-border bg-surface px-4 py-3"
                        data-total={g.code}
                      >
                        <p className="text-xs font-semibold uppercase tracking-wider text-muted">{g.label}</p>
                        <p className="num mt-1 text-lg font-bold">{g.lines ? `${formatEUR(g.value)} HT` : "—"}</p>
                        <p className="text-xs text-muted">
                          {g.hint}
                          {g.missing ? ` · ${g.missing} sans prix` : ""}
                        </p>
                      </div>
                    ))}
                  </div>
                  {(() => {
                    const z = totalsByZone(lines.map((l) => ({ zone: l.zone, value: l.line.value })));
                    return z.length > 1 || (z[0] && z[0].zone !== "Sans zone") ? (
                      <div className="mb-5 flex flex-wrap gap-2" data-zone-totals>
                        {z.map((x) => (
                          <span
                            key={x.zone}
                            className="rounded-full border border-border bg-surface px-3 py-1.5 text-meta"
                            data-zone={x.zone}
                          >
                            {x.zone}{" "}
                            <span className="num font-semibold">
                              {x.value ? formatEUR(x.value) : "Donnée manquante"}
                            </span>
                          </span>
                        ))}
                      </div>
                    ) : null;
                  })()}
                  <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                    {!draft &&
                      (["xlsx", "pdf"] as const).map((format) => (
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
                              <th className="text-left text-xs font-semibold uppercase tracking-wider text-accent">
                                {g.label}
                              </th>
                              <th colSpan={3} className="max-md:hidden" aria-hidden />
                              <th className="num text-right text-sm">{formatEUR(g.value)}</th>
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
                                        {l.line.unitCost ? ` × ${formatUnitPrice(l.line.unitCost)}` : ""} ·{" "}
                                        {catLabel(l.category)}
                                      </span>
                                    </td>
                                    <td className="text-xs text-muted max-md:hidden">{catLabel(l.category)}</td>
                                    <td className="num text-right max-md:hidden">
                                      {unitCount(l.line.quantity, l.unit)}
                                    </td>
                                    <td className="num text-right max-md:hidden">
                                      {l.line.unitCost ? formatUnitPrice(l.line.unitCost) : "—"}
                                    </td>
                                    <td className="num text-right">
                                      {l.line.value ? formatEUR(Money.of(l.line.value)) : "—"}
                                    </td>
                                  </tr>
                                ))}
                            />
                          </tbody>
                        ))}
                    </table>
                  </div>
                </>
              );
            })()
          )}
          <p className="mt-3 text-xs text-muted">
            Valeur = quantité × coût unitaire HT retenu à la validation selon la méthode de valorisation de
            l&apos;organisation (dernier prix, CUMP ou FIFO), arrondie au centime par ligne.
          </p>
        </Card>
      )}
    </>
  );
}
