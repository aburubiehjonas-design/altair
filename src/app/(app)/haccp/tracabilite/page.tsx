import type { Metadata } from "next";
import { lotDuCode } from "@/lib/stock/gs1";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { receptionChoices } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { UNIDENTIFIED_TRACE_LABEL } from "@/lib/services/haccp/haccp-trace";
import { tracePage } from "@/lib/services/haccp/haccp-trace-lecture";
import { dateTapeePassee } from "@/lib/haccp/date-passee";
import { TRACE_USAGES, traceUsageLabel } from "@/lib/haccp/rules";
import { ALLERGENS, allergenLabel } from "@/lib/recipes/allergens";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader, SEARCH_INPUT } from "@/components/ui/primitives";
import { PhoneMore } from "@/components/ui/phone-more";
import { Pager } from "@/components/ui/pager";
import { loadScope } from "../../scope-data";
import { cancelTraceAction } from "../actions";
import { expiredWatchStart } from "@/lib/services/haccp/haccp-opened";
import { sortiesNotees } from "@/lib/services/haccp/haccp-sorties";
import { CancelForm } from "../cancel-form";
import { RemettreBouton, SortieBoutons } from "../sortie-boutons";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtLabelTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { TraceForm } from "./trace-form";
import { TracePhotos } from "./photo-picker";
import { BurstForm } from "./burst-form";

export const metadata: Metadata = { title: "Traçabilité" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
/** Date limite demandée par une ligne « Entamés et préparations » ; sans produit cherché ou illisible : aucune. */
const dlcDemandee = (q: string, v: string | string[] | undefined): string | null =>
  q && typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) && new Date(`${v}T00:00:00Z`).toJSON()?.slice(0, 10) === v
    ? v
    : null;
const frDate = (iso: string) => iso.split("-").reverse().join("/");

/** Une page à la fois : un mois de photos dépasse vite la centaine de lignes (audit 360° C01-060). */
const PAGE_SIZE = 50;

function RegistreVide({ q, dlc }: { q: string; dlc: string | null }) {
  if (dlc)
    return (
      <EmptyState title="Plus rien à vérifier">
        Toutes les étiquettes à cette date sont notées « Fini » ou « Jeté ».
      </EmptyState>
    );
  return (
    <EmptyState title={q ? "Aucun résultat" : "Aucune étiquette ces 30 derniers jours"}>
      {q
        ? "Autre nom, n° de lot ou fournisseur ? La recherche porte sur les 3 dernières années."
        : "Une étiquette plus ancienne se retrouve par la recherche."}
    </EmptyState>
  );
}

export default async function TracePage({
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
  const q = typeof sp.q === "string" ? lotDuCode(sp.q.trim()).slice(0, 80) : "";
  // Venu d'une ligne « Entamés et préparations » : les mêmes étiquettes, sans celles déjà finies ou d'une autre date (tour 216).
  const dlc = dlcDemandee(q, sp.dlc);
  const today = todayParis();
  const period = { from: minus(today, q ? 3 * 365 : 30), to: today };
  const completerId = typeof sp.completer === "string" ? sp.completer : null;
  const [registre, choices, rappel] = est
    ? await Promise.all([
        tracePage(s.ctx, est.id, period, {
          search: q || null,
          page: sp.p,
          size: PAGE_SIZE,
          completeId: completerId,
          enCuisineDlc: dlc,
        }),
        canRecord ? receptionChoices(s.ctx) : null,
        expiredWatchStart(s.ctx, est.id),
      ])
    : [null, null, today];
  const sorties = await sortiesNotees(
    s.ctx,
    (registre?.rows ?? []).map((t) => t.id),
  );
  // H-08 (audit v0.429) : la rafale d'abord, la photo tout de suite ; le détail se complète plus tard.
  const mode = sp.mode === "detaillee" ? "detaillee" : "rafale";
  const { rows: shown = [], total = 0, pending = 0, page = 1, pages = 1, toComplete = null } = registre ?? {};
  const tab = (m: string, label: string) => (
    <Link
      href={`/haccp/tracabilite?e=${est?.id}&mode=${m}`}
      aria-current={mode === m && !toComplete ? "page" : undefined}
      className={`inline-flex min-h-11 flex-1 items-center justify-center rounded-btn border px-3 py-2 text-center text-sm font-medium leading-snug ${mode === m && !toComplete ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg"}`}
    >
      {label}
    </Link>
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Traçabilité"
        description="Photo de chaque étiquette : en cas d'alerte, le lot se retrouve en quelques secondes (règlement (CE) n° 178/2002, art. 18)."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <LienIci
              href="/haccp/tracabilite/lot"
              className="order-last inline-flex h-11 items-center rounded-btn border border-border px-3 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"
            >
              Retrouver un lot
            </LienIci>
            <EstablishmentPicker
              action="/haccp/tracabilite"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
          </div>
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          {canRecord && choices && (
            <Card className="min-w-0 xl:self-start">
              {toComplete ? (
                <>
                  <CardTitle
                    hint={`Photographiée le ${fmtLabelTime(toComplete.takenAt)} par ${toComplete.by}`}
                    action={
                      <Link
                        href={`/haccp/tracabilite?e=${est.id}`}
                        className="inline-flex min-h-11 items-center text-sm text-accent hover:underline"
                      >
                        Fermer
                      </Link>
                    }
                  >
                    Compléter l&apos;étiquette
                  </CardTitle>
                  <TraceForm
                    key={toComplete.id}
                    complete={{ id: toComplete.id, usage: toComplete.usage, photoIds: toComplete.photoIds }}
                    establishmentId={est.id}
                    usages={TRACE_USAGES}
                    allergens={ALLERGENS}
                    items={choices.items.map((i) => i.name)}
                    suppliers={choices.suppliers.map((x) => x.name)}
                  />
                </>
              ) : (
                <>
                  <CardTitle>Photo étiquette</CardTitle>
                  <div className="mb-4 flex gap-2" role="group" aria-label="Mode de saisie">
                    {tab("rafale", "Rafale")}
                    {tab("detaillee", "Avec le produit")}
                  </div>
                  {mode === "rafale" ? (
                    <BurstForm establishmentId={est.id} usages={TRACE_USAGES} />
                  ) : (
                    <TraceForm
                      establishmentId={est.id}
                      usages={TRACE_USAGES}
                      allergens={ALLERGENS}
                      items={choices.items.map((i) => i.name)}
                      suppliers={choices.suppliers.map((x) => x.name)}
                    />
                  )}
                </>
              )}
            </Card>
          )}
          <Card id="registre" className="scroll-mt-20 min-w-0 xl:self-start">
            <CardTitle
              hint={
                dlc
                  ? `DLC ${frDate(dlc)}, encore en cuisine${total ? ` · ${pluriel(total, "étiquette")}` : ""}`
                  : q
                    ? `3 dernières années${total ? ` · ${pluriel(total, "étiquette")}` : ""}`
                    : `30 derniers jours${pending ? ` · ${pending} à identifier` : ""}`
              }
            >
              {q ? `Recherche « ${q} »` : "Étiquettes enregistrées"}
            </CardTitle>
            <form method="get" action="/haccp/tracabilite" className="mb-4 flex gap-2" role="search">
              <input type="hidden" name="e" value={est.id} />
              {mode === "detaillee" && <input type="hidden" name="mode" value={mode} />}
              <input
                name="q"
                {...SEARCH_INPUT}
                defaultValue={q}
                maxLength={80}
                aria-label="Rechercher un produit ou un lot"
                placeholder="Produit, n° de lot, fournisseur…"
                className="h-11 min-w-0 flex-1 rounded-btn border border-border px-3 text-sm text-fg"
              />
              <button
                type="submit"
                className="h-11 rounded-btn border border-border px-4 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"
              >
                Rechercher
              </button>
            </form>
            {dlc && (
              <Link
                href={`/haccp/tracabilite?${new URLSearchParams({ e: est.id, q })}#registre`}
                className="mb-2 inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-2"
                data-trace-toutes
              >
                Voir toutes ses étiquettes
              </Link>
            )}
            {!total ? (
              <RegistreVide q={q} dlc={dlc} />
            ) : (
              <PhoneMore key={page} count={shown.length} partout>
                <ul className="divide-y divide-border">
                  {shown.map((t) => {
                    const sortie = t.cancelledAt ? null : sorties.get(t.id);
                    const quoi = `${t.productLabel}, ${fmtLabelTime(t.takenAt)}`;
                    // Encore suivi par ALTAIR : entamé, préparé ou décongelé, et pas périmé depuis des jours.
                    const suivi = !t.cancelledAt && t.usage !== "reception" && !!t.dlc && t.dlc >= rappel;
                    return (
                      <li key={t.id} className={`flex gap-3 py-3 ${t.cancelledAt ? "ligne-annulee" : ""}`}>
                        <div className="min-w-0 flex-1 text-sm">
                          <p className="font-medium">
                            {t.productLabel}
                            {t.brand && <span className="font-normal text-muted"> · {t.brand}</span>}
                          </p>
                          <p className="text-xs text-muted">
                            {[
                              t.lotNumber && `Lot ${t.lotNumber}`,
                              t.dlc && `DLC ${frDate(t.dlc)}`,
                              t.supplierName,
                              t.weight,
                            ]
                              .filter(Boolean)
                              .join(" · ") || "Lot et DLC : donnée manquante"}
                          </p>
                          <p className="mt-1 flex flex-wrap gap-1">
                            <Badge>{traceUsageLabel(t.usage)}</Badge>
                            {/* Comparée au jour de l'étiquette : un produit consommé depuis n'est pas signalé. */}
                            {!t.cancelledAt && dateTapeePassee(t.dlc, todayParis(new Date(t.takenAt))) && (
                              <Badge tone="danger">Date déjà passée ce jour-là</Badge>
                            )}
                            {t.productionName && (
                              <Badge tone="accent" className="max-w-full !whitespace-normal">
                                {t.productionName}
                              </Badge>
                            )}
                            {(t.allergens ?? []).map((a) => (
                              <Badge key={a} tone="warning">
                                {allergenLabel(a)}
                              </Badge>
                            ))}
                          </p>
                          <p className="mt-1 text-xs text-muted">
                            {fmtLabelTime(t.takenAt)} · {t.by}
                            {t.comment && ` · ${t.comment}`}
                          </p>
                          {sortie && (
                            <p className="mt-1 text-xs text-muted" data-sortie-notee>
                              <Badge>{sortie.kind === "jete" ? "Jeté" : "Fini"}</Badge> le {fmtLabelTime(sortie.at)} ·{" "}
                              {sortie.by}
                            </p>
                          )}
                          {t.cancelledAt && (
                            <p className="text-xs">
                              <Badge>Annulé</Badge> {t.cancelReason}
                            </p>
                          )}
                          {canRecord && suivi && !sortie && (
                            <div className="mt-2 flex">
                              <SortieBoutons ids={[t.id]} quoi={quoi} />
                            </div>
                          )}
                          {t.photoIds.length > 0 && (
                            <TracePhotos
                              id={t.id}
                              photoIds={t.photoIds}
                              label={t.productLabel}
                              canEdit={canRecord && !t.cancelledAt}
                            />
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-x-3 sm:flex-row-reverse sm:items-center">
                          {canRecord && !t.cancelledAt && t.productLabel === UNIDENTIFIED_TRACE_LABEL && (
                            <Link
                              href={`/haccp/tracabilite?e=${est.id}&completer=${t.id}`}
                              aria-label={`Compléter la photo du ${fmtLabelTime(t.takenAt)}`}
                              className="inline-flex h-11 items-center rounded-btn border border-accent px-3 text-sm font-semibold text-accent hover:bg-accent-soft"
                            >
                              Compléter
                            </Link>
                          )}
                          {canRecord && sortie && <RemettreBouton id={t.id} quoi={quoi} />}
                          {canManage && !t.cancelledAt && (
                            <CancelForm id={t.id} action={cancelTraceAction} quoi={quoi} />
                          )}
                          {/* Sans photo, le bouton « + Photo » se range à droite : la ligne perd un tiers de sa hauteur (C01-036). */}
                          {!t.photoIds.length && (
                            <TracePhotos
                              id={t.id}
                              photoIds={[]}
                              label={t.productLabel}
                              canEdit={canRecord && !t.cancelledAt}
                            />
                          )}
                        </div>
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
                `/haccp/tracabilite?${new URLSearchParams({ e: est.id, ...(q ? { q } : {}), ...(dlc ? { dlc } : {}), ...(n > 1 ? { p: String(n) } : {}) })}#registre`
              }
            />
          </Card>
        </div>
      )}
    </>
  );
}
