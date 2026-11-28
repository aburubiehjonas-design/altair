import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardCheck, Thermometer, Truck } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { haccpDashboard } from "@/lib/services/haccp";
import { Alert, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { BigLink, EstablishmentPicker, FreshBadge, fmtDateTime } from "./ui";

export const metadata: Metadata = { title: "HACCP" };

export default async function HaccpPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const canRecord = hasPermission(s.ctx.role, "haccp.record");
  const canManage = hasPermission(s.ctx.role, "haccp.manage");
  const all = scope.establishments.map((e) => e.id);
  const board = await haccpDashboard(s.ctx, all);
  const cur = board.find((b) => b.establishmentId === scope.selection) ?? board[0];
  const q = cur ? `?e=${cur.establishmentId}` : "";
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="HACCP du jour"
        description="Relevés de température et contrôles à réception, faits sur téléphone par l'équipe. Chaque enregistrement est horodaté, signé par son auteur et ne peut pas être modifié."
        actions={<EstablishmentPicker action="/haccp" establishments={scope.establishments} selected={scope.selection} />} />
      {!cur ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="space-y-6">
          {canRecord && (
            <div className="grid gap-3 sm:grid-cols-2">
              <BigLink href={`/haccp/releves${q}`} title="Faire les relevés de température" hint={cur.today.equipment ? `${cur.today.done}/${cur.today.expected} relevés faits aujourd'hui` : "Aucun équipement suivi"} icon={<Thermometer className="h-6 w-6" aria-hidden />} />
              <BigLink href={`/haccp/receptions/nouvelle${q}`} title="Contrôler une livraison" hint="Température, DLC, emballage, décision" icon={<Truck className="h-6 w-6" aria-hidden />} />
            </div>
          )}
          {cur.today.equipment === 0 ? (
            <EmptyState title="Aucun équipement à relever" action={canManage ? <Link href={`/haccp/equipements${q}`} className="text-sm text-accent hover:underline">Ajouter vos frigos et congélateurs</Link> : undefined}>
              Ajoutez d&apos;abord les frigos, chambres froides et congélateurs de {cur.name} avec leur plage de température.
            </EmptyState>
          ) : cur.today.missing.length ? (
            <Alert tone="warning" title={`À faire aujourd'hui : ${cur.today.expected - cur.today.done} relevé(s) sur ${cur.today.expected}`}>{cur.today.missing.join(", ")}</Alert>
          ) : (
            <Alert tone="success" title="Tous les relevés de température du jour sont faits." />
          )}
          {cur.nonConform7d > 0 && (
            <Alert tone="danger" title={`${cur.nonConform7d} non-conformité(s) sur les 7 derniers jours`}>
              <Link href={`/haccp/temperatures${q}&nc=1`} className="underline underline-offset-2">Voir les relevés hors plage</Link> · <Link href={`/haccp/receptions${q}`} className="underline underline-offset-2">Voir les réceptions</Link>
            </Alert>
          )}
          <Card>
            <CardTitle hint="Vert : dernier enregistrement de moins de 2 jours · orange : moins de 4 jours · rouge : plus de 4 jours">État des enregistrements</CardTitle>
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead><tr><th>Établissement</th><th>Relevés de température</th><th>Contrôles à réception</th><th>Aujourd&apos;hui</th></tr></thead>
                <tbody>
                  {board.map((b) => (
                    <tr key={b.establishmentId}>
                      <td className="font-medium">{b.name}</td>
                      <td><FreshBadge f={b.temperatures.freshness} />{b.temperatures.last && <p className="mt-1 text-[11px] text-muted">{fmtDateTime(b.temperatures.last)} · total {b.temperatures.total}</p>}</td>
                      <td><FreshBadge f={b.receptions.freshness} />{b.receptions.last && <p className="mt-1 text-[11px] text-muted">{fmtDateTime(b.receptions.last)} · total {b.receptions.total}</p>}</td>
                      <td className="num">{b.today.equipment ? `${b.today.done}/${b.today.expected}` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <p className="flex items-center gap-2 text-xs text-muted"><ClipboardCheck className="h-4 w-4" aria-hidden />Plan de nettoyage, check-lists, huiles de friture et traçabilité arrivent dans les prochaines mises à jour.</p>
        </div>
      )}
    </>
  );
}
