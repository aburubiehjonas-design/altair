import { DansLeVolet } from "@/components/ui/dans-le-volet";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { correctiveCounts, listCorrectiveActions } from "@/lib/services/haccp/haccp-corrective";
import { gapEquipment } from "@/lib/services/compliance/maintenance-gaps";
import { falseReadingGaps } from "@/lib/services/haccp/haccp-false-gaps";
import { correctiveSourceHref, correctiveSourceLabel } from "@/lib/haccp/automation";
import { Ailleurs } from "@/components/ui/ailleurs";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import {
  closeCorrectiveActionAction,
  closeFalseGapsAction,
  decideCorrectiveActionAction,
  reportCorrectiveActionAction,
} from "../auto-actions";
import { IMMEDIATE_ACTIONS, immediateActionLabel, proposalValidated, splitSteps } from "@/lib/haccp/corrective-text";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { insecable } from "@/lib/format/espaces";
import { pluriel } from "@/lib/format/pluriel";
import { Pager } from "@/components/ui/pager";
import { pageDemandee } from "@/lib/format/pagination";
import { fmtDateTime } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Actions correctives HACCP" };

/** Vingt écarts par page : la liste entière dépassait 130 000 px et s'arrêtait à 500 sans le dire (audit 360° C01-061). */
const PAGE_SIZE = 20;

export default async function CorrectivePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const status = sp.vue === "closes" ? "closes" : "ouvertes";
  const canRecord = hasPermission(s.ctx, "haccp.record");
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const counts = est ? await correctiveCounts(s.ctx, est.id) : { ouvertes: 0, closes: 0 };
  const { page, pages, debut } = pageDemandee(sp.p, counts[status], PAGE_SIZE);
  const rows = est ? await listCorrectiveActions(s.ctx, [est.id], { status, limit: PAGE_SIZE, offset: debut }) : [];
  const falseGaps =
    est && canManage && status === "ouvertes" ? new Set(await falseReadingGaps(s.ctx, est.id)) : new Set<string>();
  const broken =
    est &&
    status === "ouvertes" &&
    hasPermission(s.ctx, "maintenance.report") &&
    hasPermission(s.ctx, "maintenance.view")
      ? await gapEquipment(
          s.ctx,
          est.id,
          rows.map((r) => r.action),
        )
      : null;
  const tab = (v: string, label: string) => (
    <Link
      href={`/haccp/actions-correctives?e=${est?.id ?? ""}${v === "ouvertes" ? "" : `&vue=${v}`}`}
      aria-current={status === v ? "page" : undefined}
      className={`rounded-btn border px-3 py-1.5 text-sm ${status === v ? "border-accent text-fg" : "border-border text-muted hover:text-fg"}`}
    >
      {label}
    </Link>
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Actions correctives"
        description="Chaque écart arrive ici tout seul. L'équipe dit ce qui a été fait, un responsable valide. Rien n'est jamais effacé."
        actions={
          <EstablishmentPicker
            action="/haccp/actions-correctives"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
          <div id="registre" className="scroll-mt-20 space-y-4">
            <div className="flex gap-2">
              {tab("ouvertes", counts.ouvertes ? `À traiter (${counts.ouvertes})` : "À traiter")}
              {tab("closes", counts.closes ? `Closes (${counts.closes})` : "Closes")}
            </div>
            <Ailleurs
              here={est.id}
              restaurants={scope.establishments}
              count={async (id) => (await correctiveCounts(s.ctx, id)).ouvertes}
              label={(n) => `${pluriel(n, "écart")} à traiter`}
              href={(id) => `/haccp/actions-correctives?e=${id}`}
            />
            {falseGaps.size > 0 && (
              <Card data-false-gaps>
                <CardTitle>{pluriel(falseGaps.size, "écart ouvert", "écarts ouverts")} à tort</CardTitle>
                <p className="mb-3 text-sm text-muted">
                  ALTAIR a signalé des relevés incomplets alors que tous les relevés de ces jours sont au registre. Le
                  défaut est corrigé. Ces écarts restent au registre, clos à votre nom avec l&apos;explication.
                </p>
                <ActionForm
                  action={closeFalseGapsAction}
                  hidden={{ establishmentId: est.id }}
                  submit={falseGaps.size > 1 ? "Clore ces écarts" : "Clore cet écart"}
                />
              </Card>
            )}
            {!rows.length ? (
              <EmptyState title={status === "closes" ? "Aucune action close" : "Aucun écart à traiter"}>
                {status === "closes"
                  ? "Les actions closes apparaîtront ici avec l'action menée."
                  : "Le prochain écart détecté ou signalé arrivera ici."}
              </EmptyState>
            ) : (
              rows.map(({ action: a, closedByName, createdByName, proposedByName }, i) => (
                <Card key={a.id} role="group" aria-label={`${a.title}, ${fmtDateTime(new Date(a.detectedAt))}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-fg">{insecable(a.title)}</p>
                      <p className="text-xs text-muted">
                        {correctiveSourceLabel(a.source)} · détecté le {fmtDateTime(new Date(a.detectedAt))}
                        {createdByName ? ` par ${createdByName}` : " automatiquement"}
                      </p>
                    </div>
                    {a.closedAt ? (
                      <Badge tone="success">Close</Badge>
                    ) : a.proposedAt ? (
                      <Badge tone="warning">À valider</Badge>
                    ) : (
                      <Badge tone="danger">À traiter</Badge>
                    )}
                  </div>
                  {a.detail && <Detail text={a.detail} />}
                  {correctiveSourceHref(a.source, a.sourceId) && (
                    <Link
                      href={correctiveSourceHref(a.source, a.sourceId)!}
                      className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
                    >
                      {a.source === "liste_controle" ? "Voir la liste remplie" : "Voir le refroidissement"}
                    </Link>
                  )}
                  {broken?.has(a.id) && <Breakdown est={est.id} gap={broken.get(a.id)!} />}
                  {a.closedAt ? (
                    <p className="mt-3 rounded-xl border border-border bg-surface-2/60 p-3 text-sm">
                      <span className="font-medium">Action menée&nbsp;:</span> {a.actionTaken}
                      <span className="block text-xs text-muted">
                        {proposedByName && proposalValidated(a)
                          ? `Faite par ${proposedByName}, validée par `
                          : "Close par "}
                        {closedByName ?? "—"} · {fmtDateTime(new Date(a.closedAt))}
                      </span>
                    </p>
                  ) : a.proposedAt ? (
                    <div className="mt-3 space-y-3">
                      <p className="rounded-xl border border-border bg-surface-2/60 p-3 text-sm">
                        {immediateActionLabel(a.immediateAction) && (
                          <span className="font-medium">{immediateActionLabel(a.immediateAction)} : </span>
                        )}
                        {a.proposedAction}
                        <span className="block text-xs text-muted">
                          {proposedByName ?? "—"} · {fmtDateTime(new Date(a.proposedAt))}
                        </span>
                      </p>
                      {canManage ? (
                        <div className="flex flex-wrap items-start gap-3">
                          <ActionForm
                            action={decideCorrectiveActionAction}
                            hidden={{ id: a.id, decision: "valider", lue: a.proposedAt?.toISOString() ?? "" }}
                            submit="Valider et clore"
                          />
                          <details>
                            <summary className="cursor-pointer py-2 text-sm text-muted">Refuser</summary>
                            <DansLeVolet>
                              <ActionForm
                                action={decideCorrectiveActionAction}
                                hidden={{ id: a.id, decision: "refuser", lue: a.proposedAt?.toISOString() ?? "" }}
                                submit="Refuser"
                                className="mt-2"
                              >
                                <Input
                                  name="note"
                                  required
                                  minLength={5}
                                  maxLength={500}
                                  aria-label="Pourquoi"
                                  placeholder="Pourquoi ? (ex. produits à jeter)"
                                />
                              </ActionForm>
                            </DansLeVolet>
                          </details>
                        </div>
                      ) : (
                        <p className="text-sm text-muted">En attente du responsable.</p>
                      )}
                    </div>
                  ) : (
                    canRecord && (
                      // C01-036 : le premier écart est prêt à remplir, les suivants s'ouvrent d'un toucher (page de 7 900 px avant).
                      <details open={i === 0} className="group mt-3" data-corrective-fold>
                        <summary className="inline-flex min-h-11 w-full cursor-pointer list-none items-center justify-between gap-2 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-accent hover:bg-surface-2 group-open:!hidden sm:w-auto [&::-webkit-details-marker]:hidden">
                          Dire ce qui a été fait
                          <span aria-hidden>▾</span>
                        </summary>
                        <DansLeVolet ouvert={i === 0}>
                          <ActionForm
                            action={closeCorrectiveActionAction}
                            hidden={{ id: a.id }}
                            submit={canManage ? "Clore l'écart" : "Envoyer au responsable"}
                            className="space-y-3"
                          >
                            {a.refusalNote && (
                              <p className="rounded-xl border border-danger/40 bg-danger/5 p-3 text-sm text-danger">
                                Refusé&nbsp;: {a.refusalNote}
                              </p>
                            )}
                            <fieldset>
                              <legend className="mb-2 text-sm font-medium text-fg">Ce qui a été fait</legend>
                              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                                {IMMEDIATE_ACTIONS.map((m, n) => (
                                  <label key={m.code} className="cursor-pointer">
                                    <input
                                      type="radio"
                                      name="immediateAction"
                                      value={m.code}
                                      required={n === 0}
                                      className="peer sr-only"
                                    />
                                    <span className="flex h-full min-h-11 items-center rounded-btn border border-border px-3 py-1.5 leading-snug text-sm text-fg peer-checked:border-accent peer-checked:bg-accent/10 peer-checked:font-medium peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                                      {m.label}
                                    </span>
                                  </label>
                                ))}
                              </div>
                            </fieldset>
                            <div>
                              <Label htmlFor={`ca-${a.id}`} required>
                                En quelques mots
                              </Label>
                              <Input
                                id={`ca-${a.id}`}
                                name="actionTaken"
                                required
                                minLength={10}
                                maxLength={1000}
                                placeholder="Ex. 4 barquettes jetées"
                              />
                            </div>
                          </ActionForm>
                        </DansLeVolet>
                      </details>
                    )
                  )}
                </Card>
              ))
            )}
            <Pager
              page={page}
              pages={pages}
              label="Pages des actions correctives"
              href={(n) =>
                `/haccp/actions-correctives?${new URLSearchParams({
                  e: est.id,
                  ...(status === "closes" ? { vue: "closes" } : {}),
                  ...(n > 1 ? { p: String(n) } : {}),
                })}#registre`
              }
            />
          </div>
          {canRecord && (
            <Card className="xl:self-start">
              <CardTitle>Signaler un écart</CardTitle>
              <ActionForm
                uneFois
                action={reportCorrectiveActionAction}
                hidden={{ establishmentId: est.id }}
                submit="Enregistrer l'écart"
                reset
              >
                <div>
                  <Label htmlFor="ca-title" required>
                    Écart constaté
                  </Label>
                  <Input
                    id="ca-title"
                    name="title"
                    required
                    maxLength={200}
                    placeholder="Ex. colis ouvert à la livraison"
                  />
                </div>
                <div>
                  <Label htmlFor="ca-detail">Précisions</Label>
                  <Input id="ca-detail" name="detail" maxLength={1000} />
                </div>
              </ActionForm>
              <p className="mt-3 text-xs text-muted">
                Les mesures à prendre et les délais restent à définir dans votre plan de maîtrise sanitaire, à valider
                par un professionnel.
              </p>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

/** Appareil en panne : le réparateur se demande d'ici, équipement déjà choisi, ou la panne en cours s'ouvre (C06-143). */
function Breakdown({ est, gap }: { est: string; gap: { equipmentId: string; issueId: string | null } }) {
  return (
    <Link
      href={
        gap.issueId
          ? `/maintenance/pannes/${gap.issueId}`
          : `/maintenance/panne?${new URLSearchParams({ e: est, eq: gap.equipmentId, quoi: "Température hors plage" })}`
      }
      className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
      data-gap-breakdown={gap.issueId ? "en-cours" : "a-signaler"}
    >
      {gap.issueId ? "Panne déjà signalée : la suivre" : "L'appareil est en panne ? Le signaler"}
    </Link>
  );
}

/** Consignes numérotées (« 1. … 2. … ») en vraie liste : dans l'urgence, un pavé ne se lit pas (C01-037). */
function Detail({ text }: { text: string }) {
  const { intro, steps } = splitSteps(
    // Écarts d'avant la v0.1770 : « Maintenance » ne correspond plus à aucune page.
    text.replace("en cas de panne, déclarez-la dans Maintenance.", "si l'appareil est en panne, signalez-le."),
  );
  return (
    <div className="mt-2 text-sm text-muted" data-ecart-detail>
      <p>{insecable(intro)}</p>
      {steps.length > 0 && (
        <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-fg">
          {steps.map((x) => (
            <li key={x}>{insecable(x)}</li>
          ))}
        </ol>
      )}
    </div>
  );
}
