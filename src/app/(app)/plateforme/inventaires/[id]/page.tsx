import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { platformAccess } from "@/lib/services/platform/platform";
import { getPlatformInventory } from "@/lib/services/platform/platform-inventories";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateFr } from "../../tabs";

export const metadata: Metadata = { title: "Inventaire · Administration ALTAIR" };
export const dynamic = "force-dynamic";

const qty = (v: string) => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 3 });

/** Un inventaire d'un client, en lecture seule. */
export default async function PlatformInventoryPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage();
  const access = await platformAccess(s.user.id);
  if (!access || !(access.admin || access.poles.includes("achats"))) notFound();
  const { id } = await params;
  const inv = await getPlatformInventory(s.user.id, id);
  if (!inv) notFound();
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="inventaires" admin={access.admin} achats />
      <Link
        href="/plateforme/inventaires"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-accent"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Inventaires
      </Link>
      <div className="mb-4 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="font-display text-xl font-bold text-fg">
          {inv.organizationName} · {inv.establishmentName}
        </h2>
        <span className="text-sm text-muted">
          {dateFr(new Date(`${inv.countDate}T12:00:00Z`))}
          {inv.label ? ` · ${inv.label}` : ""}
        </span>
        {inv.status === "validated" ? <Badge tone="success">Validé</Badge> : <Badge tone="info">En cours</Badge>}
        <span className="num ml-auto text-lg font-semibold text-fg">
          {inv.totalValue ? `${formatEUR(Money.of(inv.totalValue))} HT` : "—"}
        </span>
      </div>
      <Card className="p-0 sm:p-0">
        {inv.items.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun produit compté" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <table className={tableClass} data-inventaire-lignes>
              <thead>
                <tr>
                  <th>Produit</th>
                  <th>Famille</th>
                  <th className="text-right">Quantité</th>
                  <th className="text-right">Prix unitaire HT</th>
                  <th className="text-right">Valeur HT</th>
                </tr>
              </thead>
              <tbody>
                {inv.items.map((l, k) => (
                  <tr key={k}>
                    <td className="font-medium text-fg">{l.name}</td>
                    <td className="text-muted">{l.family ?? l.category}</td>
                    <td className="num text-right">
                      {qty(l.quantity)} {l.unit}
                    </td>
                    <td className="num text-right">{l.unitCost ? formatEUR(Money.of(l.unitCost)) : "—"}</td>
                    <td className="num text-right">{l.value ? formatEUR(Money.of(l.value)) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
