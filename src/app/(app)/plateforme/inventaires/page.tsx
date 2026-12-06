import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { platformAccess } from "@/lib/services/platform";
import { listAllInventories } from "@/lib/services/platform-inventories";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateFr, dateTimeFr } from "../tabs";

export const metadata: Metadata = { title: "Inventaires · Administration ALTAIR" };
export const dynamic = "force-dynamic";

const select = "h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-fg";

/** Inventaires de tous les comptes, en lecture (super-administrateur ou pôle Achats). */
export default async function PlatformInventoriesPage({ searchParams }: { searchParams: Promise<{ client?: string; etat?: string }> }) {
  const s = await requirePage();
  const access = await platformAccess(s.user.id);
  if (!access || !(access.admin || access.poles.includes("achats"))) notFound();
  const sp = await searchParams;
  const all = await listAllInventories(s.user.id);
  const clients = [...new Map(all.map((r) => [r.organizationId, r.organizationName])).entries()].sort((a, b) => a[1].localeCompare(b[1], "fr"));
  const rows = all.filter((r) => (!sp.client || r.organizationId === sp.client) && (!sp.etat || r.status === sp.etat));
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="inventaires" admin={access.admin} achats />
      <Card className="p-0 sm:p-0">
        <form method="get" className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <label htmlFor="inv-client" className="sr-only">Client</label>
          <select id="inv-client" name="client" defaultValue={sp.client ?? ""} className={select}>
            <option value="">Tous les clients</option>
            {clients.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <label htmlFor="inv-etat" className="sr-only">État</label>
          <select id="inv-etat" name="etat" defaultValue={sp.etat ?? ""} className={select}>
            <option value="">Tous</option>
            <option value="validated">Validés</option>
            <option value="draft">En cours</option>
          </select>
          <button type="submit" className="h-9 rounded-lg border border-border px-3 text-sm font-medium hover:border-accent hover:text-accent">Filtrer</button>
        </form>
        {rows.length === 0 ? <div className="p-4"><EmptyState title="Aucun inventaire" /></div> : (
          <div className="overflow-x-auto px-2 pb-2">
            <table className={tableClass} data-inventaires>
              <thead><tr><th>Date</th><th>Client</th><th>Établissement</th><th>Libellé</th><th className="text-right">Produits</th><th className="text-right">Valeur HT</th><th>État</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><Link href={`/plateforme/inventaires/${r.id}`} className="font-medium text-fg hover:text-accent">{dateFr(new Date(`${r.countDate}T12:00:00Z`))}</Link></td>
                    <td>{r.organizationName}</td>
                    <td className="text-muted">{r.establishmentName}</td>
                    <td className="text-muted">{r.label ?? "—"}</td>
                    <td className="num text-right">{r.lines}</td>
                    <td className="num text-right">{r.totalValue ? formatEUR(Money.of(r.totalValue)) : "—"}</td>
                    <td>{r.status === "validated" ? <Badge tone="success" title={dateTimeFr(r.validatedAt)}>Validé</Badge> : <Badge tone="info">En cours</Badge>}</td>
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
