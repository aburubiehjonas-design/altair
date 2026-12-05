import type { Metadata } from "next";
import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { decisionLabel, listReceptionControls } from "@/lib/services/haccp";
import { formatTemperature } from "@/lib/haccp/rules";
import { Alert, Badge, Card, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";
import { fmtDateTime } from "../ui";

export const metadata: Metadata = { title: "Contrôles à réception" };

export default async function ReceptionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const rows = await listReceptionControls(s.ctx, scope.establishmentIds, scope.period);
  const qs = new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to }).toString();
  const newHref = `/haccp/receptions/nouvelle${scope.selection !== "all" ? `?e=${scope.selection}` : ""}`;
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Contrôles à réception"
        description="Chaque livraison contrôlée : fournisseur, température, DLC, emballage, décision et action corrective."
        actions={<>
          <ScopeFilter action="/haccp/receptions" establishments={scope.establishments} selected={scope.selection} from={scope.period.from} to={scope.period.to} />
          {hasPermission(s.ctx, "haccp.export") && (<a href={`/haccp/receptions/export?${qs}`} className={`${buttonClass("secondary")} self-end`}><Download className="h-4 w-4" aria-hidden />Export CSV</a>)}
          {hasPermission(s.ctx, "haccp.record") && <Link href={newHref} className={`${buttonClass()} self-end`}><Plus className="h-4 w-4" aria-hidden />Contrôler une livraison</Link>}
        </>} />
      {scope.error && <div className="mb-4"><Alert tone="warning" title={scope.error} /></div>}
      <Card className="has-[>.border-dashed]:border-0 has-[>.border-dashed]:bg-transparent has-[>.border-dashed]:p-0 has-[>.border-dashed]:shadow-none">
        {!rows.length ? <EmptyState title="Aucun contrôle sur la période">Donnée manquante : aucune livraison contrôlée n&apos;a été enregistrée.</EmptyState> : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead><tr><th>Date et heure</th><th>Fournisseur</th><th className="text-right">Camion</th><th>Produits</th><th>Décision</th><th>Fait par</th></tr></thead>
              <tbody>
                {rows.map(({ control: c, by, establishmentName, lines, nonConformLines }) => (
                  <tr key={c.id} className={c.cancelledAt ? "opacity-50" : undefined}>
                    <td className="num whitespace-nowrap"><Link href={`/haccp/receptions/${c.id}`} className="hover:text-accent">{fmtDateTime(c.receivedAt)}</Link>{scope.establishments.length > 1 && <p className="text-[11px] text-muted">{establishmentName}</p>}</td>
                    <td><Link href={`/haccp/receptions/${c.id}`} className="hover:text-accent">{c.supplierName}</Link>{c.deliveryNote && <p className="text-[11px] text-muted">BL {c.deliveryNote}</p>}</td>
                    <td className="num text-right">{c.truckTemperature ? formatTemperature(c.truckTemperature) : <span className="text-xs text-muted">—</span>}</td>
                    <td className="text-sm">{lines}{nonConformLines > 0 && <span className="text-danger"> · {nonConformLines} non conforme(s)</span>}</td>
                    <td>{c.cancelledAt ? <Badge>annulé</Badge> : <Badge tone={c.decision === "accepte" ? "success" : c.decision === "refuse" ? "danger" : "warning"}>{decisionLabel(c.decision)}</Badge>}</td>
                    <td className="text-xs">{by}</td>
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
