import { deNom } from "@/lib/format/lieu";
import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { listCoolings, listCoolingMethods } from "@/lib/services/haccp/haccp-cooling";
import { analyseCooling, formatMinutes } from "@/lib/haccp/cooling";
import { coolingSummaryText, dangerExitText, degText } from "@/lib/haccp/cooling-text";
import { Badge, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { fmtDateTime, fmtTime } from "@/lib/format/date-heure";
import { CoolingChart } from "../cooling-chart";

export const metadata: Metadata = { title: "Refroidissement rapide : détail" };

/** Fiche d'un refroidissement : la courbe mesurée, chaque point avec son heure et son auteur, la réponse « zone de danger quittée en… ». */
export default async function CoolingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const { id } = await params;
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const [r] = scope.establishments.length
    ? await listCoolings(
        s.ctx,
        scope.establishments.map((e) => e.id),
        { from: "2000-01-01", to: "2100-01-01" },
        { id },
      )
    : [];
  if (!r) notFound();
  const p = r.row;
  const method = p.coolingMethodId
    ? (await listCoolingMethods(s.ctx, p.establishmentId, { includeArchived: true })).find(
        (m) => m.method.id === p.coolingMethodId,
      )?.method
    : undefined;
  const a = analyseCooling(r.curve, {
    targetTemp: p.targetTemp,
    maxMinutes: p.maxMinutes,
    checkEveryMinutes: method?.checkEveryMinutes,
    finished: p.status === "termine",
    // C01-302 : annulé, le suivi s'arrête à l'annulation ; la courbe s'allongeait chaque jour, « délai dépassé » en rouge.
    now: p.cancelledAt ?? new Date(),
  });
  const ender = r.endBy ?? r.by;
  return (
    <>
      <RestaurantFiche id={p.establishmentId} />
      <PageHeader
        eyebrow="ALTAIR HACCP · Refroidissement rapide"
        title={p.productLabel}
        meta={`${coolingSummaryText(p)} · démarré le ${fmtDateTime(p.startAt)} par ${r.by} · ${r.establishmentName}`}
        actions={
          <Link
            href={`/haccp/refroidissement?e=${p.establishmentId}`}
            className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
          >
            Retour au registre
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Card className="min-w-0">
          <CardTitle hint="Mesures réelles, à l'heure exacte">Courbe de refroidissement</CardTitle>
          <CoolingChart
            curve={r.curve}
            targetTemp={p.targetTemp ?? "10"}
            maxMinutes={p.maxMinutes ?? 120}
            nowMinutes={p.status === "en_cours" && !p.cancelledAt ? a.elapsedMinutes : null}
            label={`Courbe de refroidissement ${deNom(p.productLabel)}`}
          />
          <div className="mt-4 overflow-x-auto">
            <table data-cartes className={tableClass} data-testid="cooling-points">
              <caption className="sr-only">Mesures du refroidissement</caption>
              <thead>
                <tr>
                  <th>Heure</th>
                  <th className="text-right">T°</th>
                  <th className="text-right">Depuis le départ</th>
                  <th>Étape</th>
                  <th>Par</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="num">{fmtTime(p.startAt)}</td>
                  <td data-label="T°" data-suite="" className="num text-right">
                    {p.startTemp.replace(".", ",")} °C
                  </td>
                  <td data-vide="" className="num text-right">
                    0&nbsp;min
                  </td>
                  <td data-label="Étape" data-suite="">
                    Départ
                  </td>
                  <td data-label="Par" data-suite="par " className="text-xs">
                    {r.by}
                  </td>
                </tr>
                {r.points.map(({ point: x, by }) => (
                  <tr key={x.id} className={x.cancelledAt ? "ligne-annulee" : undefined}>
                    <td className="num">{fmtTime(x.measuredAt)}</td>
                    <td data-label="T°" data-suite="" className="num text-right">
                      {x.temperature.replace(".", ",")} °C
                    </td>
                    <td data-label="Depuis le départ" data-suite="après " className="num text-right">
                      {formatMinutes(
                        Math.round((new Date(x.measuredAt).getTime() - new Date(p.startAt).getTime()) / 60_000),
                      )}
                    </td>
                    <td data-label="Étape" data-suite="">
                      {x.note ?? "Point intermédiaire"}
                      {x.cancelledAt && (
                        <span className="block text-xs">
                          <Badge>Annulée</Badge> {x.cancelReason}
                        </span>
                      )}
                    </td>
                    <td data-label="Par" data-suite="par " className="text-xs">
                      {by}
                    </td>
                  </tr>
                ))}
                {p.endAt && p.endTemp && (
                  <tr>
                    <td className="num">{fmtTime(p.endAt)}</td>
                    <td data-label="T°" data-suite="" className="num text-right">
                      {p.endTemp.replace(".", ",")} °C
                    </td>
                    <td data-label="Depuis le départ" data-suite="après " className="num text-right">
                      {formatMinutes(
                        Math.round((new Date(p.endAt).getTime() - new Date(p.startAt).getTime()) / 60_000),
                      )}
                    </td>
                    <td data-label="Étape" data-suite="">
                      Fin
                    </td>
                    <td data-label="Par" data-suite="par " className="text-xs">
                      {ender}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
        <Card className="min-w-0 xl:self-start">
          <CardTitle>Réponse au contrôle</CardTitle>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-xs text-muted">En combien de temps le produit a quitté la zone de danger&nbsp;?</dt>
              <dd className="mt-0.5 text-base font-semibold" data-testid="cooling-answer">
                {dangerExitText(
                  p.status === "en_cours" ? { ...p, dangerExitAt: a.dangerExitAt, dangerMinutes: a.dangerMinutes } : p,
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Règle appliquée</dt>
              <dd>
                moins de {degText(p.targetTemp ?? "10")} °C en {formatMinutes(p.maxMinutes ?? 120)} au plus
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Résultat</dt>
              <dd>
                {p.cancelledAt ? (
                  <>
                    <Badge>Annulé</Badge> {p.cancelReason}
                  </>
                ) : p.conform === null ? (
                  <Badge>En cours</Badge>
                ) : p.conform ? (
                  <Badge tone="success">Conforme</Badge>
                ) : (
                  <Badge tone="danger">Non conforme</Badge>
                )}
                {a.problems.length > 0 && <p className="mt-1 text-xs text-danger">{a.problems.join(" · ")}</p>}
                {p.correctiveAction && <p className="mt-1 text-xs">Action corrective&nbsp;: {p.correctiveAction}</p>}
              </dd>
            </div>
            {a.remarks.length > 0 && (
              <div>
                <dt className="text-xs text-muted">Remarques</dt>
                <dd className="text-xs">{a.remarks.join(" · ")}</dd>
              </div>
            )}
            {p.comment && (
              <div>
                <dt className="text-xs text-muted">Commentaire</dt>
                <dd>{p.comment}</dd>
              </div>
            )}
          </dl>
          <p className="mt-3 border-t border-border pt-3 text-xs leading-relaxed text-muted">
            Heures posées par le serveur à chaque mesure. Aucun point n&apos;est calculé entre deux mesures. Un
            enregistrement ne se modifie pas&nbsp;: une erreur est annulée avec un motif et reste visible.
          </p>
        </Card>
      </div>
    </>
  );
}
