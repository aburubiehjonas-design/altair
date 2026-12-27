import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import { ReceptionDraftDone } from "../reception-form";
import { RetourApresReception } from "@/components/haccp/retour-apres-reception";
import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { decisionLabel, savedLineReasons } from "@/lib/services/haccp/haccp-livraisons";
import { getReceptionControl } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { recalledLots } from "@/lib/services/haccp/haccp-alerts";
import { formatTemperature, receptionCategoryLabel, receptionGoodsLabel } from "@/lib/haccp/rules";
import { Alert, Badge, Card, CardTitle, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { PrintButton } from "@/components/ui/print-button";
import { cancelReceptionAction } from "../../actions";
import { CancelForm } from "../../cancel-form";
import { fmtDateTime } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Contrôle à réception" };
const day = (d: string) => d.split("-").reverse().join("/");

export default async function ReceptionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const { id } = await params;
  const sp = await searchParams;
  let r;
  try {
    r = await getReceptionControl(s.ctx, id);
  } catch (e) {
    if (e instanceof HaccpError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const c = r.control;
  const rappeles = c.cancelledAt
    ? []
    : await recalledLots(
        s.ctx,
        r.lines.map((l) => l.lotNumber),
      );
  return (
    <>
      <RestaurantFiche id={c.establishmentId} />
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title={`Réception ${c.supplierName}`}
        meta={
          <>
            <Badge
              className="mr-2"
              tone={c.decision === "accepte" ? "success" : c.decision === "refuse" ? "danger" : "warning"}
            >
              {decisionLabel(c.decision)}
            </Badge>
            {`${r.establishmentName} · ${fmtDateTime(c.receivedAt)} · contrôlé par ${r.by}`}
          </>
        }
        actions={
          <>
            <PrintButton pdf={`/haccp/receptions/${c.id}/pdf`} />
            <LienIci
              href="/haccp/receptions"
              className="inline-flex min-h-11 items-center text-sm text-muted hover:text-fg"
            >
              Tous les contrôles
            </LienIci>
          </>
        }
      />
      {sp.ok === "1" && (
        <div className="mb-4">
          <Alert
            tone={c.decision === "accepte" ? "success" : "warning"}
            title={
              c.decision === "accepte"
                ? "Contrôle enregistré."
                : `Contrôle enregistré : ${decisionLabel(c.decision).toLowerCase()}.`
            }
          />
          <RetourApresReception liste={`/haccp/receptions?e=${c.establishmentId}`} />
          {!c.replacesId && <ReceptionDraftDone establishmentId={c.establishmentId} />}
        </div>
      )}
      {c.cancelledAt && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title={`${r.replacedById ? "Contrôle corrigé" : "Contrôle annulé"} le ${fmtDateTime(c.cancelledAt)}`}
          >
            {c.cancelReason}
            {r.replacedById && (
              <>
                {" "}
                ·{" "}
                <Link className="underline" href={`/haccp/receptions/${r.replacedById}`}>
                  Voir la version corrigée
                </Link>
              </>
            )}
          </Alert>
        </div>
      )}
      {rappeles.length > 0 && (
        <div className="mb-4" data-reception-recalled>
          <Alert
            tone="danger"
            title={`${rappeles.length > 1 ? "Lots rappelés" : "Lot rappelé"} par le fournisseur : ${rappeles.join(", ")}`}
          >
            Ne pas utiliser, mettre à part et prévenir le responsable.
          </Alert>
        </div>
      )}
      {c.replacesId && (
        <div className="mb-4">
          <Alert tone="info" title="Cette réception corrige un contrôle précédent.">
            <Link className="underline" href={`/haccp/receptions/${c.replacesId}`}>
              Voir la version d&apos;origine
            </Link>
          </Alert>
        </div>
      )}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[2fr_1fr] xl:items-start">
        <Card>
          <CardTitle>{c.goods.length ? "Températures relevées" : "Produits contrôlés"}</CardTitle>
          {!r.lines.length ? (
            <p className="text-sm text-muted">Aucune température à relever (produits secs).</p>
          ) : (
            <div className="overflow-x-auto">
              <table data-cartes className={tableClass}>
                <thead>
                  <tr>
                    <th>Produit</th>
                    <th className="text-right">Température</th>
                    <th>DLC</th>
                    <th>Lot</th>
                    <th>Contrôle</th>
                  </tr>
                </thead>
                <tbody>
                  {r.lines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        {l.label}
                        {receptionCategoryLabel(l.category) !== l.label && (
                          <p className="text-xs text-muted">{receptionCategoryLabel(l.category)}</p>
                        )}
                      </td>
                      <td data-label="Température" className="num text-right">
                        {l.temperature ? formatTemperature(l.temperature) : "—"}
                        {l.tempMax && <p className="text-xs text-muted">max {formatTemperature(l.tempMax)}</p>}
                      </td>
                      <td data-label="DLC" data-vide={l.dlc ? undefined : ""} className="num">
                        {l.dlc ? day(l.dlc) : "—"}
                      </td>
                      <td data-label="Lot" data-vide={l.lotNumber ? undefined : ""} className="text-xs">
                        {l.lotNumber ?? "—"}
                      </td>
                      <td data-label="Contrôle">
                        {l.conform ? <Badge tone="success">Conforme</Badge> : <Badge tone="danger">Non conforme</Badge>}
                        {savedLineReasons(l, c.receivedAt).map((why) => (
                          <p key={why} className="text-xs text-danger">
                            {why}
                          </p>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card>
          <CardTitle>Livraison</CardTitle>
          <dl className="space-y-2 text-sm [&_dd]:min-w-0 [&_dd]:[overflow-wrap:anywhere] [&_dt]:shrink-0">
            {c.goods.length > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Produits livrés</dt>
                <dd>{c.goods.map(receptionGoodsLabel).join(", ")}</dd>
              </div>
            )}
            {c.declaredConform !== null && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">État déclaré</dt>
                <dd>
                  {c.declaredConform ? (
                    <Badge tone="success">Conforme</Badge>
                  ) : (
                    <Badge tone="danger">Non conforme</Badge>
                  )}
                </dd>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Bon de livraison</dt>
              <dd>{c.deliveryNote ?? "—"}</dd>
            </div>
            {c.truckTemperature && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Température du camion</dt>
                <dd className="num">{formatTemperature(c.truckTemperature)}</dd>
              </div>
            )}
            {(c.vehicleClean !== null || !c.goods.length) && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Camion propre</dt>
                <dd>{c.vehicleClean === null ? "Non vérifié" : c.vehicleClean ? "Oui" : "Non"}</dd>
              </div>
            )}
            {c.problem && (
              <div>
                <dt className="text-muted">Problème constaté</dt>
                <dd>{c.problem}</dd>
              </div>
            )}
            {c.correctiveAction && (
              <div>
                <dt className="text-muted">Action corrective</dt>
                <dd>{c.correctiveAction}</dd>
              </div>
            )}
            {c.comment && (
              <div>
                <dt className="text-muted">Commentaire</dt>
                <dd>{c.comment}</dd>
              </div>
            )}
          </dl>
          {r.hasPhoto && (
            <a
              href={`/haccp/receptions/${c.id}/photo`}
              target="_blank"
              rel="noopener"
              className="mt-4 block"
              data-reception-photo-view
            >
              <Img
                src={`/haccp/receptions/${c.id}/photo`}
                alt="Photo du bon de livraison"
                className="max-h-72 w-full rounded-xl border border-border object-cover"
              />
            </a>
          )}
          {hasPermission(s.ctx, "haccp.record") && !c.cancelledAt && (
            <Link
              href={`/haccp/receptions/nouvelle?corrige=${c.id}`}
              className={`${buttonClass("secondary")} mt-4 w-full justify-center print:hidden`}
            >
              Corriger cette réception
            </Link>
          )}
          {hasPermission(s.ctx, "haccp.manage") && !c.cancelledAt && (
            <div className="mt-4 print:hidden">
              <CancelForm id={c.id} action={cancelReceptionAction} label="Annuler ce contrôle" />
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
