import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { HaccpError, decisionLabel, getReceptionControl } from "@/lib/services/haccp";
import { formatTemperature, receptionCategoryLabel } from "@/lib/haccp/rules";
import { Alert, Badge, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { PrintButton } from "@/components/ui/print-button";
import { cancelReceptionAction } from "../../actions";
import { CancelForm } from "../../cancel-form";
import { fmtDateTime } from "../../ui";

export const metadata: Metadata = { title: "Contrôle à réception" };
const day = (d: string) => d.split("-").reverse().join("/");

export default async function ReceptionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.view");
  const { id } = await params;
  const sp = await searchParams;
  let r;
  try { r = await getReceptionControl(s.ctx, id); } catch (e) { if (e instanceof HaccpError) notFound(); throw e; }
  const c = r.control;
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title={`Réception ${c.supplierName}`} description={`${r.establishmentName} · ${fmtDateTime(c.receivedAt)} · contrôlé par ${r.by}`}
        actions={<><PrintButton /><Link href="/haccp/receptions" className="text-sm text-muted hover:text-fg">Tous les contrôles</Link></>} />
      {sp.ok === "1" && <div className="mb-4"><Alert tone="success" title="Contrôle enregistré." /></div>}
      {c.cancelledAt && <div className="mb-4"><Alert tone="warning" title={`Contrôle annulé le ${fmtDateTime(c.cancelledAt)}`}>{c.cancelReason}</Alert></div>}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[2fr_1fr]">
        <Card>
          <CardTitle>Produits contrôlés</CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead><tr><th>Produit</th><th className="text-right">Température</th><th>DLC</th><th>Lot</th><th>Contrôle</th></tr></thead>
              <tbody>
                {r.lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.label}<p className="text-[11px] text-muted">{receptionCategoryLabel(l.category)}</p></td>
                    <td className="num text-right">{l.temperature ? formatTemperature(l.temperature) : "—"}{l.tempMax && <p className="text-[11px] text-muted">max {formatTemperature(l.tempMax)}</p>}</td>
                    <td className="num">{l.dlc ? day(l.dlc) : "—"}</td>
                    <td className="text-xs">{l.lotNumber ?? "—"}</td>
                    <td>{l.conform ? <Badge tone="success">Conforme</Badge> : <Badge tone="danger">Non conforme</Badge>}
                      {!l.packagingOk && <p className="text-[11px] text-danger">Emballage abîmé</p>}{!l.labelOk && <p className="text-[11px] text-danger">Étiquetage absent ou illisible</p>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card className="xl:self-start">
          <CardTitle>Livraison</CardTitle>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-muted">Décision</dt><dd><Badge tone={c.decision === "accepte" ? "success" : c.decision === "refuse" ? "danger" : "warning"}>{decisionLabel(c.decision)}</Badge></dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">Bon de livraison</dt><dd>{c.deliveryNote ?? "—"}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">Température du camion</dt><dd className="num">{c.truckTemperature ? formatTemperature(c.truckTemperature) : "—"}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">Camion propre</dt><dd>{c.vehicleClean === null ? "Non vérifié" : c.vehicleClean ? "Oui" : "Non"}</dd></div>
            {c.correctiveAction && <div><dt className="text-muted">Action corrective</dt><dd>{c.correctiveAction}</dd></div>}
            {c.comment && <div><dt className="text-muted">Commentaire</dt><dd>{c.comment}</dd></div>}
          </dl>
          {r.hasPhoto && (
            <a href={`/haccp/receptions/${c.id}/photo`} target="_blank" rel="noopener" className="mt-4 block" data-reception-photo-view>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/haccp/receptions/${c.id}/photo`} alt="Photo de la livraison" className="max-h-72 w-full rounded-xl border border-border object-cover" />
            </a>
          )}
          {hasPermission(s.ctx, "haccp.manage") && !c.cancelledAt && <div className="mt-4 print:hidden"><CancelForm id={c.id} action={cancelReceptionAction} label="Annuler ce contrôle" /></div>}
        </Card>
      </div>
    </>
  );
}
