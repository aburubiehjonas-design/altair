import type { Metadata } from "next";
import { lotDuCode } from "@/lib/stock/gs1";
import Link from "next/link";
import { Settings2, Snowflake } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { shelfText } from "@/lib/haccp/kitchen-labels";
import { etatDecongelation, urgentsDAbord, type EtatDecongelation } from "@/lib/haccp/etat-etiquette";
import { expiredWatchStart } from "@/lib/services/haccp/haccp-opened";
import { sortiesNotees } from "@/lib/services/haccp/haccp-sorties";
import { RemettreBouton, SortieBoutons } from "../sortie-boutons";
import { listKitchenLabels } from "@/lib/services/haccp/kitchen-labels";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader, SEARCH_INPUT } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { CancelForm } from "../cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtLabelTime } from "@/lib/format/date-heure";
import { ReprintButton } from "../etiquettes/reprint-button";
import { cancelLabelAction } from "../etiquettes/actions";
import { PhoneMore } from "@/components/ui/phone-more";
import { Pager } from "@/components/ui/pager";
import { pageDemandee } from "@/lib/format/pagination";

export const metadata: Metadata = { title: "Décongélation" };
const frDay = (iso: string) => iso.split("-").reverse().join("/");
const ETAT: Record<EtatDecongelation, { t: string; tone: "danger" | "warning" | "neutral" | "success" } | null> = {
  annulee: null,
  fini: { t: "Fini", tone: "neutral" },
  jete: { t: "Jeté", tone: "neutral" },
  "a-jeter": { t: "Date dépassée : jeter", tone: "danger" },
  "dernier-jour": { t: "Dernier jour", tone: "warning" },
  demain: { t: "Demain dernier jour", tone: "neutral" },
  "en-cours": { t: "En cours", tone: "success" },
  passee: { t: "Date passée", tone: "neutral" },
};

/** Tout le registre est lu, cinquante lignes par page (audit 360° C01-060). */
const PAGE_SIZE = 50;

/**
 * Registre de décongélation (v0.399) : chaque produit mis à décongeler a son étiquette (lot, date limite J+n, préparateur)
 * imprimée depuis l'étiqueteuse ; ce registre la reprend sans autre saisie. Annulation avec motif seulement.
 */
export default async function ThawPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"),
    canManage = hasPermission(s.ctx, "haccp.manage");
  const q = typeof sp.q === "string" ? lotDuCode(sp.q.trim()).slice(0, 60) : "";
  const today = todayParis();
  const [etiquettes, rappel] = est
    ? await Promise.all([
        listKitchenLabels(s.ctx, est.id, { search: q || null, kind: "decongelation", days: q ? undefined : 90 }),
        expiredWatchStart(s.ctx, est.id),
      ])
    : [[], today];
  const sorties = await sortiesNotees(
    s.ctx,
    etiquettes.map((r) => r.traceLabelId),
  );
  const registre = etiquettes.map((r) => ({
    ...r,
    sortie: (r.traceLabelId && sorties.get(r.traceLabelId)?.kind) || null,
  }));
  const rows = q ? registre : urgentsDAbord(registre, today, rappel);
  const { page, pages, debut } = pageDemandee(sp.p, rows.length, PAGE_SIZE);
  const shown = rows.slice(debut, debut + PAGE_SIZE);
  const aJeter = rows.filter((r) => etatDecongelation(r, today, rappel) === "a-jeter").length;
  const live = rows.filter((r) => !r.cancelledAt && !r.sortie && r.dlc >= today);
  const qs = est ? `?e=${est.id}` : "";
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Décongélation"
        description="Au froid (0 à +4 °C). Jamais recongeler. Le registre se remplit tout seul."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            {canManage && (
              <Link
                href={`/haccp/etiquettes/conservation${qs}#decongelation`}
                className="inline-flex h-10 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                <Settings2 className="h-4 w-4" aria-hidden /> Durées J+n
              </Link>
            )}
            {!s.tablet && (
              <EstablishmentPicker
                action="/haccp/decongelation"
                establishments={scope.establishments}
                selected={est?.id ?? ""}
              />
            )}
          </div>
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          {canRecord && (
            <Link
              href={`/haccp/etiquettes?type=decongelation&e=${est.id}`}
              data-thaw-start
              className="flex items-center gap-4 rounded-2xl bg-accent px-5 py-4 text-white shadow-sm touch-manipulation hover:bg-accent-strong"
            >
              <Snowflake className="h-8 w-8 shrink-0" aria-hidden />
              <span>
                <span className="block text-lg font-bold">Mettre un produit à décongeler</span>
                <span className="block text-sm text-white/85">Produit · prénom · imprimer</span>
              </span>
            </Link>
          )}
          <Card id="registre" className="scroll-mt-20 min-w-0">
            <CardTitle
              hint={
                q
                  ? "3 dernières années"
                  : `${aJeter ? `${aJeter} à jeter · ` : ""}${live.length} en cours · 90 derniers jours`
              }
            >
              {q ? `Recherche « ${q} »` : "Registre de décongélation"}
            </CardTitle>
            <form method="get" action="/haccp/decongelation" className="mb-4 flex gap-2" role="search">
              <input type="hidden" name="e" value={est.id} />
              <input
                name="q"
                {...SEARCH_INPUT}
                defaultValue={q}
                maxLength={60}
                aria-label="Rechercher un produit ou un lot"
                placeholder="Produit, n° de lot…"
                className="h-11 min-w-0 flex-1 rounded-btn border border-border px-3 text-sm text-fg"
              />
              <button
                type="submit"
                className="h-11 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                Rechercher
              </button>
            </form>
            {!rows.length ? (
              <EmptyState title={q ? "Aucun résultat" : "Aucune décongélation enregistrée"}>
                {q ? "Autre nom ou n° de lot ?" : null}
              </EmptyState>
            ) : (
              <PhoneMore key={page} count={shown.length} partout>
                <ul className="divide-y divide-border" data-thaw-list>
                  {shown.map((r) => {
                    const etat = etatDecongelation(r, today, rappel);
                    const state = ETAT[etat];
                    return (
                      <li
                        key={r.id}
                        className={`flex flex-wrap items-start gap-3 py-3 ${r.cancelledAt ? "ligne-annulee" : ""}`}
                        data-thaw-row
                      >
                        <div className="min-w-0 flex-1 text-sm">
                          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-fg">
                            <span>
                              {r.productLabel}
                              {r.quantity && <span className="font-normal text-muted"> · {r.quantity}</span>}
                            </span>
                            {state && <Badge tone={state.tone}>{state.t}</Badge>}
                          </p>
                          <p className="text-xs text-muted">
                            Mis à décongeler le {fmtLabelTime(r.producedAt)} · à consommer jusqu&apos;au{" "}
                            <strong className="text-fg">{frDay(r.dlc)}</strong> ({shelfText(r)})
                          </p>
                          <p className="text-xs text-muted">
                            <span className="font-mono">{r.lotNumber}</span> · {r.by}
                            {r.supplierLot && ` · lot fournisseur ${r.supplierLot}`}
                            {r.originalDlc &&
                              ` · ${r.originalDateKind === "ddm" ? "DDM" : "DLC"} d'origine ${frDay(r.originalDlc)}`}
                          </p>
                          {r.cancelledAt && <p className="text-xs text-danger">Annulée&nbsp;: {r.cancelReason}</p>}
                        </div>
                        {!r.cancelledAt && (
                          <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row-reverse sm:items-center sm:gap-4">
                            {canRecord && r.traceLabelId && (etat === "a-jeter" || etat === "dernier-jour") && (
                              <SortieBoutons
                                ids={[r.traceLabelId]}
                                quoi={`${r.productLabel}, ${fmtLabelTime(r.producedAt)}`}
                              />
                            )}
                            {canRecord && r.traceLabelId && r.sortie && (
                              <RemettreBouton
                                id={r.traceLabelId}
                                quoi={`${r.productLabel}, ${fmtLabelTime(r.producedAt)}`}
                              />
                            )}
                            <ReprintButton
                              ids={[r.id]}
                              copies={1}
                              format={r.format === "62x29" || r.format === "102x152" ? r.format : "62x100"}
                              label="Réimprimer"
                              className="inline-flex h-10 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                            />
                            {canManage && (
                              <CancelForm
                                id={r.id}
                                action={cancelLabelAction}
                                quoi={`${r.productLabel}, ${fmtLabelTime(r.producedAt)}`}
                              />
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </PhoneMore>
            )}
            <Pager
              className="mt-4"
              page={page}
              pages={pages}
              label="Pages du registre"
              href={(n) =>
                `/haccp/decongelation?${new URLSearchParams({ e: est.id, ...(q ? { q } : {}), ...(n > 1 ? { p: String(n) } : {}) })}#registre`
              }
            />
          </Card>
        </div>
      )}
    </>
  );
}
