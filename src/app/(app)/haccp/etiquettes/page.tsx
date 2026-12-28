import { StagedRows } from "@/components/ui/staged-rows";
import { lotDuCode } from "@/lib/stock/gs1";
import { badgeEtiquette } from "@/lib/haccp/etat-etiquette";
import { sortiesNotees } from "@/lib/services/haccp/haccp-sorties";
import { expiredWatchStart } from "@/lib/services/haccp/haccp-opened";
import { PRINT_MAX_LABELS } from "@/lib/haccp/print-link";
import { HACCP_DAY_CUTOFF_HOUR, serviceDay } from "@/lib/haccp/service-time";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { Settings2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { sansFicheTechnique } from "@/lib/haccp/hors-pack";
import { viewOf } from "@/lib/modules/packs";
import { hasPermission } from "@/lib/auth/permissions";
import { freePreparations, labelChoices, labelPreparers, listKitchenLabels } from "@/lib/services/haccp/kitchen-labels";
import { getHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import {
  KITCHEN_LABEL_KINDS,
  isLabelFormat,
  kitchenLabelKindLabel,
  labelDateShort,
  labelFormat,
  type KitchenLabelKind,
  shelfText,
} from "@/lib/haccp/kitchen-labels";
import { allergenLabel } from "@/lib/recipes/allergens";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader, SEARCH_INPUT } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { PhoneMore } from "@/components/ui/phone-more";
import { Pager } from "@/components/ui/pager";
import { pageDemandee } from "@/lib/format/pagination";
import { loadScope } from "../../scope-data";
import { CancelForm } from "../cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtLabelTime } from "@/lib/format/date-heure";
import { LabelForm } from "./label-form";
import { ReprintButton } from "./reprint-button";
import { cancelLabelAction } from "./actions";

export const metadata: Metadata = { title: "Étiquettes DLC" };
const frDay = (iso: string) => iso.split("-").reverse().join("/");
const fmtOf = (f: string) => (isLabelFormat(f) ? f : "62x100");
const parisHour = () =>
  Number(
    new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", hour12: false }).format(new Date()),
  );

/** Trente jours tiennent rarement en 200 étiquettes : tout est lu, cinquante lignes par page (audit 360° C01-060). */
const PAGE_SIZE = 50;

export default async function LabelsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const s = await requirePage("haccp.view");
  const dansAppli = !!storeAppFromUserAgent((await headers()).get("user-agent"));
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"),
    canManage = hasPermission(s.ctx, "haccp.manage");
  const q = typeof sp.q === "string" ? lotDuCode(sp.q.trim()).slice(0, 60) : "";
  const today = todayParis();
  // Après minuit : équipe et étiquettes du service encore en cours. Les dates imprimées restent celles du jour réel.
  const service = serviceDay(new Date());
  const [rows, choices, preparers, daySettings, free, rappel] = est
    ? await Promise.all([
        listKitchenLabels(s.ctx, est.id, { search: q || null }),
        canRecord ? labelChoices(s.ctx) : null,
        canRecord ? labelPreparers(s.ctx, est.id, service) : [],
        getHaccpDaySettings(s.ctx, est.id),
        canRecord ? freePreparations(s.ctx, est.id) : [],
        expiredWatchStart(s.ctx, est.id),
      ])
    : [[], null, [], null, [], today];
  // H-17 : plats témoins proposés seulement si l'établissement l'a choisi (traiteur, banquets) ; les anciens restent listés.
  const kinds = KITCHEN_LABEL_KINDS.filter((k) => k.code !== "temoin" || daySettings?.witnessSamples).map(
    (k) => k.code,
  );
  const kindParam =
    typeof sp.type === "string" && KITCHEN_LABEL_KINDS.some((k) => k.code === sp.type)
      ? (sp.type as KitchenLabelKind)
      : "production";
  const fiche = typeof sp.fiche === "string" && choices?.recipes.some((r) => r.id === sp.fiche) ? sp.fiche : "";
  const { page, pages, debut } = pageDemandee(sp.p, rows.length, PAGE_SIZE);
  const shown = rows.slice(debut, debut + PAGE_SIZE);
  const sorties = await sortiesNotees(
    s.ctx,
    shown.map((r) => r.traceLabelId),
  );
  const todayIds = rows.filter((r) => !r.cancelledAt && serviceDay(r.producedAt) === service).map((r) => r.id);
  // Une impression porte 100 étiquettes au plus : le bouton le dit au lieu d'en oublier en silence.
  const reprintIds = todayIds.slice(0, PRINT_MAX_LABELS);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Étiquettes DLC"
        description="Touchez le produit, vérifiez, imprimez : DLC, préparateur et allergènes viennent des fiches techniques et de la base produit. Chaque étiquette a son n° de lot et alimente la traçabilité."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            {canManage && (
              <Link
                href={`/haccp/etiquettes/conservation${est ? `?e=${est.id}` : ""}`}
                className="inline-flex h-10 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                <Settings2 className="h-4 w-4" aria-hidden /> Durées de conservation
              </Link>
            )}
            {!s.tablet && (
              <EstablishmentPicker
                action="/haccp/etiquettes"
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
          {canRecord && choices && (
            <section className="min-w-0" aria-label="Imprimer une étiquette">
              <LabelForm
                kinds={kinds}
                establishmentId={est.id}
                recipes={choices.recipes}
                items={choices.items}
                free={free}
                canManage={canManage}
                sansFiche={sansFicheTechnique(
                  viewOf(s.org!),
                  !s.tablet && hasPermission(s.ctx, "recipes.manage"),
                  dansAppli,
                )}
                today={today}
                preparers={preparers}
                me={s.tablet ? null : s.user.displayName}
                defaultService={parisHour() >= HACCP_DAY_CUTOFF_HOUR && parisHour() < 16 ? "midi" : "soir"}
                initialKind={
                  fiche && kindParam === "production"
                    ? "production"
                    : kinds.includes(kindParam)
                      ? kindParam
                      : "production"
                }
                initialRecipeId={fiche}
              />
            </section>
          )}
          <Card id="registre" className="scroll-mt-20 min-w-0">
            <CardTitle
              hint={`${q ? "3 dernières années" : "30 derniers jours"}${rows.length ? ` · ${pluriel(rows.length, "étiquette")}` : ""}`}
              action={
                todayIds.length > 1 ? (
                  <ReprintButton
                    ids={reprintIds}
                    copies={null}
                    format={fmtOf(rows.find((r) => r.id === todayIds[0])!.format)}
                    label={
                      todayIds.length > PRINT_MAX_LABELS
                        ? `Réimprimer les ${PRINT_MAX_LABELS} dernières du jour (sur ${todayIds.length})`
                        : `Réimprimer celles du jour (${todayIds.length})`
                    }
                    className="inline-flex items-center gap-1 text-meta font-medium text-accent hover:underline"
                  />
                ) : undefined
              }
            >
              {q ? `Recherche « ${q} »` : "Étiquettes imprimées"}
            </CardTitle>
            <form method="get" action="/haccp/etiquettes" className="mb-4 flex gap-2" role="search">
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
              <EmptyState title={q ? "Aucun résultat" : "Aucune étiquette imprimée ces 30 derniers jours"}>
                {q
                  ? "Essayez un autre nom ou n° de lot."
                  : "La prochaine apparaîtra ici avec son lot et sa DLC. Une plus ancienne se retrouve par la recherche."}
              </EmptyState>
            ) : (
              <PhoneMore key={page} count={shown.length} partout>
                <ul className="divide-y divide-border">
                  <StagedRows
                    first={20}
                    rows={shown.map((r) => {
                      const depasse = badgeEtiquette(
                        { ...r, sortie: (r.traceLabelId && sorties.get(r.traceLabelId)?.kind) || null },
                        today,
                        rappel,
                      );
                      return (
                        <li
                          key={r.id}
                          className={`flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:gap-3 ${r.cancelledAt ? "ligne-annulee" : ""}`}
                        >
                          <div className="min-w-0 flex-1 text-sm">
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-fg">
                              <span>{r.productLabel}</span>
                              <Badge>{kitchenLabelKindLabel(r.kind)}</Badge>
                              {depasse && <Badge tone={depasse.tone}>{depasse.t}</Badge>}
                            </p>
                            <p className="text-xs text-muted">
                              <span className="font-mono">{r.lotNumber}</span> ·{" "}
                              {r.kind === "temoin" ? "garder jusqu'au" : labelDateShort(r.kind, r.originalDateKind)}{" "}
                              <strong className="text-fg">{frDay(r.dlc)}</strong>
                              {r.kind !== "temoin" && ` (${shelfText(r)})`}
                              {r.service && ` · ${r.service}`}
                              {r.quantity && ` · ${r.quantity}`}
                              {r.supplierLot && ` · lot fournisseur ${r.supplierLot}`}
                              {r.originalDlc &&
                                ` · ${r.originalDateKind === "ddm" ? "DDM" : "DLC"} d'origine ${frDay(r.originalDlc)}`}
                            </p>
                            {r.allergens.length > 0 && (
                              <p className="text-xs">
                                <span className="text-muted">Allergènes </span>
                                <strong>{r.allergens.map(allergenLabel).join(", ")}</strong>
                              </p>
                            )}
                            <p className="text-xs text-muted">
                              {fmtLabelTime(r.producedAt)} · {r.by} · {labelFormat(r.format).label.split(" · ")[0]} ×{" "}
                              {r.copies}
                            </p>
                            {r.cancelledAt && <p className="text-xs text-danger">Annulée&nbsp;: {r.cancelReason}</p>}
                          </div>
                          {!r.cancelledAt && (
                            <div className="flex items-center justify-between gap-2 sm:shrink-0 sm:flex-row-reverse">
                              <ReprintButton
                                ids={[r.id]}
                                copies={1}
                                format={fmtOf(r.format)}
                                label="Réimprimer"
                                quoi={`${r.productLabel}, ${fmtLabelTime(r.producedAt)}`}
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
                  />
                </ul>
              </PhoneMore>
            )}
            <Pager
              className="mt-4"
              page={page}
              pages={pages}
              label="Pages du registre"
              href={(n) =>
                `/haccp/etiquettes?${new URLSearchParams({ e: est.id, ...(q ? { q } : {}), ...(n > 1 ? { p: String(n) } : {}) })}#registre`
              }
            />
          </Card>
        </div>
      )}
    </>
  );
}
