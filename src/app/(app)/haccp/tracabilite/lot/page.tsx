import { deLieu } from "@/lib/format/lieu";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { searchLot, unidentifiedPhotos } from "@/lib/services/haccp/haccp-lot-search";
import { UNIDENTIFIED_TRACE_LABEL } from "@/lib/services/haccp/haccp-trace";
import { importedMoment, importKindLabel, searchImportedLot } from "@/lib/services/haccp/haccp-import";
import { decisionLabel } from "@/lib/services/haccp/haccp-livraisons";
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
import { MapPin } from "lucide-react";
import { LotPlace } from "@/components/haccp/lot-place";
import { PhoneMore } from "@/components/ui/phone-more";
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
  // Un rappel concerne tous les restaurants : celui retenu dans l'en-tête ne limite pas la recherche (C08-189).
  const scope = await loadScope(s.ctx, { ...sp, e: sp.e ?? "all" }, { allowAll: true });
  const only =
    scope.establishments.length > 1 && scope.selection !== "all"
      ? scope.establishments.find((x) => x.id === scope.selection)
      : undefined;
  const q = typeof sp.q === "string" ? sp.q : "";
  const [r, { rows: imported, incomplete }, photos] = await Promise.all([
    searchLot(s.ctx, scope.establishmentIds, q),
    searchImportedLot(s.ctx, scope.establishmentIds, q),
    q.trim().length < 2 ? [] : unidentifiedPhotos(s.ctx, scope.establishmentIds),
  ]);
  const canAlert = hasPermission(s.ctx, "haccp.record");
  const total = r.receptions.length + r.labels.length + r.lots.length + r.preparations.length + imported.length;
  const sites = [...new Set([...r.sites, ...imported.map((x) => x.establishmentName)])].sort((a, b) =>
    a.localeCompare(b, "fr"),
  );
  const sections = [
    { id: "lot-preparations", n: r.preparations.length, label: pluriel(r.preparations.length, "préparation") },
    { id: "lot-livraisons", n: r.receptions.length, label: pluriel(r.receptions.length, "livraison") },
    { id: "lot-etiquettes", n: r.labels.length, label: pluriel(r.labels.length, "étiquette") },
    { id: "lot-stock", n: r.lots.length, label: `${pluriel(r.lots.length, "lot")} en stock` },
    { id: "lot-importes", n: imported.length, label: pluriel(imported.length, "ligne importée", "lignes importées") },
  ].filter((x) => x.n > 0);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Retrouver un lot"
        description={`Rappel produit ou contrôle : tapez un n° de lot ou un nom de produit. ALTAIR rassemble la livraison contrôlée, les étiquettes photographiées, les préparations faites avec le lot et le stock, ${only ? `${deLieu(only.name)}` : "de tous vos établissements accessibles"}.`}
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
      {only && r.query.length >= 2 && <LotPlace name={only.name} query={r.query} />}
      {photos.length > 0 && (
        <div className="mb-6" data-photos-a-identifier>
          <Alert tone="warning" title="Des photos d'étiquettes n'ont pas de lot écrit">
            La recherche ne peut pas les lire. Regardez-les aussi&nbsp;:{" "}
            {photos.map((p, i) => (
              <span key={p.establishmentId}>
                {i > 0 && ", "}
                <Link
                  className="font-medium text-accent underline"
                  href={`/haccp/tracabilite?${new URLSearchParams({ e: p.establishmentId, q: UNIDENTIFIED_TRACE_LABEL })}#registre`}
                >
                  {pluriel(p.n, "photo")}
                  {scope.establishments.length > 1 ? ` (${p.establishmentName})` : ""}
                </Link>
              </span>
            ))}
            .
          </Alert>
        </div>
      )}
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
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-danger/10 text-danger">
                  <MapPin className="h-5 w-5" aria-hidden />
                </span>
                <div className="min-w-0">
                  <h2 className="text-lead font-semibold leading-snug text-fg">
                    {pluriel(sites.length, "site concerné", "sites concernés")}
                  </h2>
                  <p className="mt-0.5 text-sm text-muted">{sites.join(", ")}</p>
                </div>
              </div>
              {canAlert && (
                <Link
                  href={`/haccp/alerte?lot=${encodeURIComponent(r.query)}`}
                  className="inline-flex h-11 items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white hover:brightness-110 max-sm:w-full"
                >
                  Lancer un rappel
                </Link>
              )}
            </div>
            {sections.length > 1 && (
              <nav aria-label="Résultats trouvés" className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
                {sections.map((x) => (
                  <a
                    key={x.id}
                    href={`#${x.id}`}
                    className="inline-flex h-9 items-center rounded-full border border-border bg-surface px-3 text-meta font-semibold text-fg hover:border-border-strong hover:bg-surface-2"
                  >
                    {x.label}
                  </a>
                ))}
              </nav>
            )}
          </Card>
          {r.preparations.length > 0 && (
            <Card id="lot-preparations" className="scroll-mt-24">
              <CardTitle hint="Étiquettes cuisine">{pluriel(r.preparations.length, "préparation")}</CardTitle>
              <PhoneMore count={r.preparations.length} step={10} partout>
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
                          <td data-label="Lot">
                            <span className="font-mono text-xs">{x.lotNumber}</span>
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
              </PhoneMore>
            </Card>
          )}
          {r.receptions.length > 0 && (
            <Card id="lot-livraisons" className="scroll-mt-24">
              <CardTitle hint="Contrôles à réception">{pluriel(r.receptions.length, "livraison")}</CardTitle>
              <PhoneMore count={r.receptions.length} step={10} partout>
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
                          <td data-label="Lot">
                            <span className="font-mono text-xs">{x.line.lotNumber ?? "—"}</span>
                          </td>
                          <td data-label="DLC">{fr(x.line.dlc)}</td>
                          <td data-label="Fournisseur">{x.supplierName}</td>
                          <td data-label="Décision" className="text-sm">
                            {x.decision === "accepte" ? (
                              decisionLabel(x.decision)
                            ) : (
                              <Badge tone={x.decision === "refuse" ? "danger" : "warning"}>
                                {decisionLabel(x.decision)}
                              </Badge>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </PhoneMore>
            </Card>
          )}
          {r.labels.length > 0 && (
            <Card id="lot-etiquettes" className="scroll-mt-24">
              <CardTitle hint="Photos d'étiquettes">{pluriel(r.labels.length, "étiquette")}</CardTitle>
              <PhoneMore count={r.labels.length} step={10} partout>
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
                          <td data-label="Lot">
                            <span className="font-mono text-xs">{x.lotNumber ?? "—"}</span>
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
              </PhoneMore>
            </Card>
          )}
          {r.lots.length > 0 && (
            <Card id="lot-stock" className="scroll-mt-24">
              <CardTitle hint="Inventaire › Dates limites">{pluriel(r.lots.length, "lot")} en stock</CardTitle>
              <PhoneMore count={r.lots.length} step={10} partout>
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
                          <td data-label="Lot">
                            <span className="font-mono text-xs">{x.lotNumber ?? "—"}</span>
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
              </PhoneMore>
            </Card>
          )}
          {imported.length > 0 && (
            <Card id="lot-importes" className="scroll-mt-24">
              <CardTitle hint="Historique d'un autre logiciel">
                {pluriel(imported.length, "ligne importée", "lignes importées")}
              </CardTitle>
              <PhoneMore count={imported.length} step={10} partout>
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
              </PhoneMore>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
