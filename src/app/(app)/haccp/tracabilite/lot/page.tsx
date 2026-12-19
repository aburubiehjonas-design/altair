import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import { decisionLabel } from "@/lib/services/haccp/haccp";
import { Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { fmtDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Retrouver un lot" };
const fr = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export default async function LotSearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const q = typeof sp.q === "string" ? sp.q : "";
  const r = await searchLot(s.ctx, scope.establishmentIds, q);
  const total = r.receptions.length + r.labels.length + r.lots.length;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Retrouver un lot"
        description="Rappel produit ou contrôle : tapez un n° de lot ou un nom de produit. ALTAIR rassemble la livraison contrôlée, les étiquettes photographiées et le lot à date limite du stock, de tous vos établissements accessibles."
      />
      <form method="get" action="/haccp/tracabilite/lot" className="mb-6 flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor="lot-q" className="mb-1.5 block text-meta font-medium text-fg">
            N° de lot ou produit
          </label>
          <input
            id="lot-q"
            name="q"
            defaultValue={q}
            minLength={2}
            maxLength={60}
            className="h-11 w-full rounded-btn border border-border px-3 text-sm text-fg"
            placeholder="Ex. L2311A ou saumon"
          />
        </div>
        <button
          type="submit"
          className="h-11 rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white"
        >
          Rechercher
        </button>
      </form>
      {r.query.length < 2 ? (
        <EmptyState title="Saisissez au moins 2 caractères" />
      ) : !total ? (
        <EmptyState title={`Rien trouvé pour « ${r.query} »`}>
          Le n° de lot se note au contrôle à réception, sur la photo d&apos;étiquette ou à la réception d&apos;une
          commande.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {r.receptions.length > 0 && (
            <Card>
              <CardTitle hint="Contrôles à réception">{pluriel(r.receptions.length, "livraison")}</CardTitle>
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Reçu le</th>
                      <th>Produit</th>
                      <th>Lot</th>
                      <th>DLC</th>
                      <th>Fournisseur</th>
                      <th>Décision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.receptions.map((x) => (
                      <tr key={x.line.id}>
                        <td className="whitespace-nowrap text-sm">
                          <Link className="text-accent hover:underline" href={`/haccp/receptions/${x.controlId}`}>
                            {fmtDateTime(new Date(x.receivedAt))}
                          </Link>
                          <p className="text-xs text-muted">{x.establishmentName}</p>
                        </td>
                        <td>
                          {x.line.label}
                          {!x.line.conform && (
                            <>
                              {" "}
                              <Badge tone="danger">non conforme</Badge>
                            </>
                          )}
                        </td>
                        <td className="font-mono text-xs">{x.line.lotNumber ?? "—"}</td>
                        <td>{fr(x.line.dlc)}</td>
                        <td>{x.supplierName}</td>
                        <td className="text-sm">{decisionLabel(x.decision)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {r.labels.length > 0 && (
            <Card>
              <CardTitle hint="Photos d'étiquettes">{pluriel(r.labels.length, "étiquette")}</CardTitle>
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Prise le</th>
                      <th>Produit</th>
                      <th>Lot</th>
                      <th>DLC</th>
                      <th>Usage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.labels.map((x) => (
                      <tr key={x.id}>
                        <td className="whitespace-nowrap text-sm">
                          {fmtDateTime(new Date(x.takenAt))}
                          <p className="text-xs text-muted">{x.establishmentName}</p>
                        </td>
                        <td>
                          {x.productLabel}
                          {x.brand ? ` · ${x.brand}` : ""}
                          {x.hasPhoto ? (
                            <>
                              {" "}
                              ·{" "}
                              <Link className="text-accent hover:underline" href={`/haccp/tracabilite/photo/${x.id}`}>
                                photo
                              </Link>
                            </>
                          ) : null}
                        </td>
                        <td className="font-mono text-xs">{x.lotNumber ?? "—"}</td>
                        <td>{fr(x.dlc)}</td>
                        <td className="text-sm">{x.usage}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {r.lots.length > 0 && (
            <Card>
              <CardTitle hint="Inventaire › Dates limites">{pluriel(r.lots.length, "lot")} en stock</CardTitle>
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Produit</th>
                      <th>Lot</th>
                      <th>Date limite</th>
                      <th>Reçu le</th>
                      <th>État</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.lots.map((x) => (
                      <tr key={x.id}>
                        <td>
                          {x.item}
                          <p className="text-xs text-muted">{x.establishmentName}</p>
                        </td>
                        <td className="font-mono text-xs">{x.lotNumber ?? "—"}</td>
                        <td>
                          {x.kind.toUpperCase()} {fr(x.expiresOn)}
                        </td>
                        <td>{fr(x.receivedOn)}</td>
                        <td>
                          {x.closedReason ? (
                            <Badge>clos ({x.closedReason})</Badge>
                          ) : (
                            <Badge tone="warning">ouvert</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
