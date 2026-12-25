import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import { importedMoment, importKindLabel, searchImportedLot } from "@/lib/services/haccp/haccp-import";
import { decisionLabel } from "@/lib/services/haccp/haccp";
import { closeReasonLabel } from "@/lib/services/haccp/stock-expiry";
import { traceUsageLabel } from "@/lib/haccp/rules";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  PageHeader,
  tableClass,
  SEARCH_INPUT,
} from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { fmtDateTime, fmtLabelTime } from "@/lib/format/date-heure";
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
  const [r, { rows: imported, incomplete }] = await Promise.all([
    searchLot(s.ctx, scope.establishmentIds, q),
    searchImportedLot(s.ctx, scope.establishmentIds, q),
  ]);
  const canAlert = hasPermission(s.ctx, "haccp.record");
  const total = r.receptions.length + r.labels.length + r.lots.length + r.preparations.length + imported.length;
  const sites = [...new Set([...r.sites, ...imported.map((x) => x.establishmentName)])].sort((a, b) =>
    a.localeCompare(b, "fr"),
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Retrouver un lot"
        description="Rappel produit ou contrôle : tapez un n° de lot ou un nom de produit. ALTAIR rassemble la livraison contrôlée, les étiquettes photographiées, les préparations faites avec le lot et le stock, de tous vos établissements accessibles."
      />
      <form method="get" action="/haccp/tracabilite/lot" className="mb-6 flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor="lot-q" className="mb-1.5 block text-meta font-medium text-fg">
            N° de lot ou produit
          </label>
          <input
            id="lot-q"
            name="q"
            {...SEARCH_INPUT}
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
        <EmptyState title="Saisissez au moins 2 caractères">
          Tapez le début du numéro de lot écrit sur l&apos;étiquette, ou le nom du produit.
        </EmptyState>
      ) : !total ? (
        <EmptyState title={`Rien trouvé pour « ${r.query} »`}>
          Le n° de lot se note au contrôle à réception, sur la photo d&apos;étiquette ou à la réception d&apos;une
          commande.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {(r.incomplete || incomplete) && (
            <Alert tone="warning" title="Trop de résultats : la liste est incomplète">
              Un site ou une livraison peut manquer. Tapez le n° de lot complet, ou choisissez un seul établissement.
            </Alert>
          )}
          <Card data-testid="lot-sites">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">
                <strong>{pluriel(sites.length, "site concerné", "sites concernés")} :</strong> {sites.join(", ")}
              </p>
              {canAlert && (
                <Link
                  href={`/haccp/alerte?lot=${encodeURIComponent(r.query)}`}
                  className="inline-flex h-11 items-center rounded-btn bg-danger px-4 text-sm font-semibold text-white"
                >
                  Lancer un rappel
                </Link>
              )}
            </div>
          </Card>
          {r.preparations.length > 0 && (
            <Card>
              <CardTitle hint="Étiquettes cuisine">{pluriel(r.preparations.length, "préparation")}</CardTitle>
              <div className="overflow-x-auto">
                <table data-cartes className={tableClass}>
                  <thead>
                    <tr>
                      <th>Faite le</th>
                      <th>Préparation</th>
                      <th>Lot</th>
                      <th>DLC</th>
                      <th>Lien avec le lot</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.preparations.map((x) => (
                      <tr key={x.id}>
                        <td className="whitespace-nowrap text-sm">
                          {fmtLabelTime(new Date(x.producedAt))}
                          <p className="text-xs text-muted">{x.establishmentName}</p>
                        </td>
                        <td data-label="Préparation">{x.productLabel}</td>
                        <td data-label="Lot" className="font-mono text-xs">
                          {x.lotNumber}
                        </td>
                        <td data-label="DLC">{fr(x.dlc)}</td>
                        <td data-label="Lien avec le lot" className="text-sm">
                          {x.link === "lot" ? (
                            <Badge tone="danger">Lot noté sur l&apos;étiquette</Badge>
                          ) : (
                            <>
                              <Badge tone="warning">À vérifier</Badge>{" "}
                              {x.link === "ingredient"
                                ? `contient « ${x.via} », faite pendant la vie du lot`
                                : "production notée sur la photo d'étiquette"}
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {r.receptions.length > 0 && (
            <Card>
              <CardTitle hint="Contrôles à réception">{pluriel(r.receptions.length, "livraison")}</CardTitle>
              <div className="overflow-x-auto">
                <table data-cartes className={tableClass}>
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
                        <td data-label="Produit">
                          {x.line.label}
                          {!x.line.conform && (
                            <>
                              {" "}
                              <Badge tone="danger">Non conforme</Badge>
                            </>
                          )}
                        </td>
                        <td data-label="Lot" className="font-mono text-xs">
                          {x.line.lotNumber ?? "—"}
                        </td>
                        <td data-label="DLC">{fr(x.line.dlc)}</td>
                        <td data-label="Fournisseur">{x.supplierName}</td>
                        <td data-label="Décision" className="text-sm">
                          {decisionLabel(x.decision)}
                        </td>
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
                <table data-cartes className={tableClass}>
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
                        <td data-label="Produit">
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
                        <td data-label="Lot" className="font-mono text-xs">
                          {x.lotNumber ?? "—"}
                        </td>
                        <td data-label="DLC">{fr(x.dlc)}</td>
                        <td data-label="Usage" className="text-sm">
                          {traceUsageLabel(x.usage)}
                        </td>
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
                <table data-cartes className={tableClass}>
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
                        <td data-label="Lot" className="font-mono text-xs">
                          {x.lotNumber ?? "—"}
                        </td>
                        <td data-label="Date limite">
                          {x.kind.toUpperCase()} {fr(x.expiresOn)}
                        </td>
                        <td data-label="Reçu le">{fr(x.receivedOn)}</td>
                        <td data-label="État">
                          {x.closedReason ? (
                            <Badge>Clos : {closeReasonLabel(x.closedReason)}</Badge>
                          ) : (
                            <Badge tone="warning">Ouvert</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {imported.length > 0 && (
            <Card>
              <CardTitle hint="Historique d'un autre logiciel">
                {pluriel(imported.length, "ligne importée", "lignes importées")}
              </CardTitle>
              <ul className="divide-y divide-border text-sm" data-imported-lots>
                {imported.map((x) => (
                  <li key={x.id} className="py-2.5">
                    <p className="font-medium text-fg">{x.item}</p>
                    <p className="text-xs text-muted">
                      {[importedMoment(x), importKindLabel(x.kind), x.detail, x.value, x.establishmentName]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
