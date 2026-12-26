import { RestaurantFiche } from "@/components/ui/lien-ici";
import Link from "next/link";
import { AddFold } from "@/components/ui/add-fold";
import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import {
  MaintenanceError,
  canCorrectIssue,
  equipmentForCorrection,
  issuesTakenBy,
  listInterventions,
} from "@/lib/services/compliance/maintenance";
import { issueNotes, pastRepairs } from "@/lib/services/compliance/maintenance-suivi";
import { whoToCall } from "@/lib/services/compliance/maintenance-contacts";
import { issueRepairs } from "@/lib/services/compliance/maintenance-repairs";
import { INTERVENTION_KINDS, ISSUE_SEVERITIES, issueSeverityLabel, issueStatusLabel } from "@/lib/ops/rules";
import {
  INVOICE_SOURCES,
  ISSUE_STAGES,
  isPremises,
  pdfAmounts,
  quoteStatusLabel,
  skippedStages,
} from "@/lib/maintenance/rules";
import { Money, formatEUR } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import {
  CorrectIssueForm,
  DecideQuoteForm,
  DetachInvoiceForm,
  InterventionForm,
  InvoiceForm,
  IssueStatusForm,
  PickPennylaneInvoice,
  QuoteForm,
  ReleaseQuoteForm,
} from "../../forms";
import { addIssueNoteAction } from "../../actions";
import { LongList } from "../../../administratif/long-list";
import { InterventionList } from "../../intervention-list";

import { Check, Phone } from "lucide-react";
import { telHref } from "@/lib/administratif/directory";
import { linkButton } from "../../../administratif/admin-shell";

export const metadata: Metadata = { title: "Panne" };
const fr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "date inconnue");
const amounts = (ht: string | null, ttc: string | null) =>
  [ht && `${formatEUR(Money.of(ht))} HT`, ttc && `${formatEUR(Money.of(ttc))} TTC`].filter(Boolean).join(" · ") ||
  "Donnée manquante";

/** Le montant saisi n'est pas celui du PDF joint : dit avant de valider un devis ou de payer. */
function PdfGap({ kept, read }: { kept: Parameters<typeof pdfAmounts>[0]; read: unknown }) {
  const gap = pdfAmounts(kept, read);
  if (!gap || gap === "lus") return null;
  return (
    <p className="text-xs text-warning" data-pdf-gap>
      Montant saisi différent du PDF, qui indique {amounts(gap.ht, gap.ttc)}. Vérifiez-le.
    </p>
  );
}

/** Avancement de la panne : une seule barre au téléphone avec l'étape en toutes lettres, chaque étape nommée au-delà. */
function Stages({ stage, closed, skipped }: { stage: string; closed: boolean; skipped: ReadonlySet<string> }) {
  const at = ISSUE_STAGES.findIndex((x) => x.code === stage);
  const next = closed ? undefined : ISSUE_STAGES.slice(at + 1).find((x) => !skipped.has(x.code));
  return (
    <div className="mb-6" data-stage={stage}>
      <p className="mb-2 text-sm sm:hidden" aria-hidden>
        <span className="font-semibold text-fg">{ISSUE_STAGES[at]?.label}</span>
        <span className="text-muted">
          {" "}
          · étape {at + 1} sur {ISSUE_STAGES.length}
          {next && `, ensuite : ${next.label.toLowerCase()}`}
        </span>
      </p>
      <ol className="grid grid-cols-5 gap-1.5 sm:gap-2" aria-label="Étapes de la panne">
        {ISSUE_STAGES.map((st, i) => {
          const no = i < at && skipped.has(st.code),
            done = !no && (i < at || (i === at && closed)),
            now = i === at && !closed;
          return (
            <li key={st.code} aria-current={i === at ? "step" : undefined} data-skipped={no || undefined}>
              <span
                aria-hidden
                className={`block h-1.5 rounded-full ${done ? "bg-success" : now ? "bg-accent" : "bg-border"}`}
              />
              <span
                className={`mt-2 flex items-center gap-1 text-xs max-sm:sr-only ${now ? "font-semibold text-fg" : done ? "font-medium text-success" : "text-muted"}`}
              >
                {done && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                {st.label}
                {no && " : non"}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export default async function IssuePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("maintenance.view");
  const { id } = await params;
  const sp = await searchParams;
  let data;
  try {
    data = await issueRepairs(s.ctx, id);
  } catch (e) {
    if (e instanceof MaintenanceError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const { issue, costs, quotes, invoices, validated, suggestions, stage, closed, waitingInvoice } = data;
  const canManage = hasPermission(s.ctx, "maintenance.manage"),
    canApprove = hasPermission(s.ctx, "maintenance.approve");
  const canCorrect = canCorrectIssue(s.ctx, issue);
  const [interventions, others, callable, taken, notes, past] = await Promise.all([
    listInterventions(s.ctx, issue.establishmentId, { issueId: issue.id }),
    canCorrect ? equipmentForCorrection(s.ctx, issue.id) : [],
    issue.status !== "resolu" && !issue.retired ? whoToCall(s.ctx, issue, validated?.repairer ?? null) : [],
    issuesTakenBy(s.ctx, [issue]).then((m) => m.get(issue.id)),
    issueNotes(s.ctx, [issue.id]).then((m) => m.get(issue.id) ?? []),
    // Les locaux réunissent tout : une ampoule n'éclaire pas une fuite.
    isPremises({ name: issue.equipmentName, kind: issue.equipmentKind }) ? [] : pastRepairs(s.ctx, issue),
  ]);
  const active = invoices.find((i) => !i.cancelledAt) ?? null;
  const today = todayParis();
  // L'équipe ne voit pas les devis : rien n'est dit d'eux.
  const skipped = costs ? skippedStages(data) : new Set<string>();
  const pending = quotes.filter((q) => q.status === "a_valider");
  return (
    <>
      <RestaurantFiche id={issue.establishmentId} />
      {!hasPermission(s.ctx, "compliance.view") && (
        // L'équipe n'a pas le menu Administratif, donc pas de fil d'Ariane.
        <Link
          href={`/administratif/pannes?e=${issue.establishmentId}`}
          className="mb-1 inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline lg:min-h-8"
        >
          ‹ Pannes et entretien
        </Link>
      )}
      <PageHeader
        title={issue.title}
        meta={`${issue.equipmentName} · signalée le ${fmtDateTime(issue.reportedAt)} par ${issue.by}`}
      />
      {sp.ok === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Panne signalée. La direction et les responsables maintenance sont prévenus." />
        </div>
      )}

      <div className={costs ? undefined : "max-w-3xl"}>
        <Stages stage={stage} closed={closed} skipped={skipped} />
      </div>
      {closed && issue.status === "resolu" && (
        <div className="mb-4">
          <Alert
            tone="success"
            title={
              active
                ? "Panne clôturée : réparée et facture rattachée."
                : "Panne clôturée : réparée, aucun devis validé (pas de facture attendue)."
            }
          />
        </div>
      )}
      {costs && waitingInvoice && (
        <div className="mb-4">
          <Alert tone="info" title="Réparée : facture du réparateur attendue.">
            Elle se rattache toute seule dès qu&apos;elle arrive dans Pennylane (même réparateur, montant proche du
            devis validé). Vous pouvez aussi déposer le PDF ci-dessous.
          </Alert>
        </div>
      )}

      {issue.status !== "resolu" && issue.retired && (
        <div className="mb-4">
          <Alert tone="info" title="Cet équipement a été retiré : sa panne n'est plus rappelée." />
        </div>
      )}
      <div className={costs ? "grid grid-cols-1 items-start gap-6 xl:grid-cols-2" : "max-w-3xl"}>
        <div className="min-w-0 space-y-6">
          <Card className="min-w-0">
            <CardTitle>Panne</CardTitle>
            <p className="mb-2 flex flex-wrap gap-2">
              <Badge
                tone={issue.severity === "bloquant" ? "danger" : issue.severity === "genant" ? "warning" : "neutral"}
              >
                {issueSeverityLabel(issue.severity)}
              </Badge>
              <Badge tone={issue.status === "resolu" ? "success" : "neutral"}>{issueStatusLabel(issue.status)}</Badge>
            </p>
            {taken && (
              <p className="mb-3 text-sm" data-taken-by>
                Prise en charge par {taken.by} le {fmtDateTime(taken.at)}
              </p>
            )}
            {notes.length > 0 && (
              <ul className="mb-3 space-y-1.5" data-issue-notes>
                {notes.map((n) => (
                  <li key={n.id} className="break-words text-sm">
                    <span className="font-medium">{n.text}</span>{" "}
                    <span className="text-xs text-muted">
                      {n.by}, le {fmtDateTime(n.at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {issue.description && <p className="mb-3 whitespace-pre-line text-sm">{issue.description}</p>}
            {issue.hasPhoto && (
              <a href={`/maintenance/photo/${issue.id}`} target="_blank" rel="noopener">
                <Img
                  src={`/maintenance/photo/${issue.id}`}
                  alt="Photo de la panne"
                  className="mb-3 max-h-72 rounded-xl border border-border"
                />
              </a>
            )}
            {issue.status === "resolu" && (
              <p className="text-sm text-success">
                Réparée le {fr(todayParis(issue.resolvedAt!))} : {issue.resolution}
              </p>
            )}
            {canManage && (
              <div className="mt-4">
                <IssueStatusForm id={issue.id} status={issue.status} />
              </div>
            )}
            {canManage && issue.status !== "resolu" && (
              <div className="mt-3">
                <AddFold label="Donner une nouvelle à l'équipe">
                  <ActionForm action={addIssueNoteAction} hidden={{ id: issue.id }} submit="Noter" reset>
                    <Label htmlFor="iss-n" required>
                      Nouvelle
                    </Label>
                    <Input
                      id="iss-n"
                      name="note"
                      required
                      minLength={3}
                      maxLength={300}
                      placeholder="Réparateur attendu jeudi à 14 h"
                    />
                  </ActionForm>
                </AddFold>
              </div>
            )}
            {canCorrect && (
              <div className="mt-2">
                <CorrectIssueForm issue={issue} equipment={others} severities={ISSUE_SEVERITIES} />
              </div>
            )}
          </Card>

          {issue.status !== "resolu" && !issue.retired && (
            <Card className="min-w-0" data-who-to-call>
              <CardTitle>Qui appeler</CardTitle>
              {issue.warrantyUntil && issue.warrantyUntil >= today && (
                <div className="mb-3">
                  <Alert
                    tone="info"
                    title={`Sous garantie jusqu'au ${fr(issue.warrantyUntil)} : demandez la prise en charge avant de payer.`}
                  />
                </div>
              )}
              {callable.length ? (
                <ul className="space-y-3">
                  {callable.map((c) => (
                    <li key={c.name} className="flex flex-wrap items-center gap-x-6 gap-y-2">
                      <span className="min-w-0 break-words text-sm">
                        <span className="font-medium">{c.name}</span>
                        <span className="block text-xs text-muted">{c.why}</span>
                      </span>
                      {c.phone ? (
                        <a href={telHref(c.phone)} className={linkButton()}>
                          <Phone className="h-4 w-4" aria-hidden />
                          Appeler le {c.phone}
                        </a>
                      ) : (
                        <span className="text-xs text-muted">Numéro : donnée manquante</span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm">Aucun dépanneur noté pour cet équipement.</p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                <Link
                  href={`/administratif/pannes/${issue.equipmentId}`}
                  className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline lg:min-h-8"
                >
                  {canManage && !issue.servicePartner ? "Noter le dépanneur" : "Fiche de l'équipement"}
                </Link>
              </div>
            </Card>
          )}
          {past.length > 0 && (
            <Card className="min-w-0" data-past-repairs>
              <CardTitle hint={issue.equipmentName}>Déjà réparé ({past.length})</CardTitle>
              <LongList
                first={3}
                rows={past.map((x) => (
                  <li key={x.id}>
                    <Link href={`/maintenance/pannes/${x.id}`} className="block py-2.5 text-sm hover:text-accent">
                      <span className="block break-words font-medium">{x.title}</span>
                      <span className="block break-words text-xs text-muted">
                        {fr(x.resolvedAt && todayParis(x.resolvedAt))} : {x.resolution ?? "Donnée manquante"}
                      </span>
                    </Link>
                  </li>
                ))}
              />
            </Card>
          )}
          <Card className="min-w-0">
            <CardTitle>Interventions</CardTitle>
            {interventions.length > 0 && (
              <div className="mb-4">
                <InterventionList rows={interventions} costs={costs} manage={canManage} />
              </div>
            )}
            {active && interventions.some((x) => x.i.costHt && !x.i.cancelledAt) && (
              <p className="mb-3 text-xs text-muted">
                Le coût de ces interventions n&apos;est pas compté : la facture rattachée fait foi.
              </p>
            )}
            {canManage ? (
              <AddFold label="Noter une intervention">
                <InterventionForm
                  equipment={[{ id: issue.equipmentId, name: issue.equipmentName }]}
                  kinds={INTERVENTION_KINDS}
                  issueId={issue.id}
                  repaired={issue.status === "resolu"}
                  today={today}
                  defaultKind="curative"
                />
              </AddFold>
            ) : (
              !interventions.length && <p className="text-sm text-muted">Aucune intervention enregistrée.</p>
            )}
          </Card>
        </div>
        {costs && (
          <div className="min-w-0 space-y-6">
            <Card id="devis" className="min-w-0 scroll-mt-24" data-quotes>
              <CardTitle
                hint={
                  validated
                    ? `Validé : ${validated.repairer}`
                    : pending.length && issue.status !== "resolu"
                      ? "En attente de validation"
                      : undefined
                }
              >
                Devis du réparateur
              </CardTitle>
              {!quotes.length && <p className="mb-3 text-sm text-muted">Aucun devis reçu.</p>}
              {quotes.length > 0 && (
                <ul className="mb-4 divide-y divide-border text-sm">
                  {quotes.map((q) => (
                    <li key={q.id} className="py-3" data-quote={q.status}>
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{q.repairer}</span>
                        {q.status === "a_valider" && issue.status === "resolu" ? (
                          <Badge tone="neutral">Sans suite, panne réparée</Badge>
                        ) : (
                          <Badge
                            tone={q.status === "valide" ? "success" : q.status === "refuse" ? "danger" : "warning"}
                          >
                            {quoteStatusLabel(q.status)}
                          </Badge>
                        )}
                        <span className="num">{amounts(q.amountHt, q.amountTtc)}</span>
                      </p>
                      <p className="text-xs text-muted">
                        Reçu le {fr(q.receivedOn)}
                        {q.quoteRef && ` · n° ${q.quoteRef}`}
                        {q.note && ` · ${q.note}`}
                        {q.hasDocument && (
                          <>
                            {" "}
                            ·{" "}
                            <a
                              href={`/maintenance/document/devis/${q.id}`}
                              target="_blank"
                              rel="noopener"
                              className="text-accent hover:underline"
                            >
                              voir le devis
                            </a>
                          </>
                        )}
                        {pdfAmounts(q, q.extracted) === "lus" && " · montants lus dans le PDF"}
                      </p>
                      <PdfGap kept={q} read={q.extracted} />
                      {q.status !== "a_valider" && q.decidedAt && (
                        <p className="text-xs text-muted">
                          {quoteStatusLabel(q.status)} le {fmtDateTime(q.decidedAt)}
                          {q.decidedBy && ` par ${q.decidedBy}`}
                          {q.decisionNote && ` : ${q.decisionNote}`}
                        </p>
                      )}
                      {q.status === "a_valider" && canApprove && issue.status !== "resolu" && (
                        <div className="mt-2">
                          <DecideQuoteForm id={q.id} />
                        </div>
                      )}
                      {q.status === "valide" && canApprove && !active && (
                        <ReleaseQuoteForm id={q.id} repaired={issue.status === "resolu"} />
                      )}
                      {q.status === "a_valider" && !canApprove && issue.status !== "resolu" && (
                        <>
                          <p className="mt-1 text-xs text-muted">En attente de la direction.</p>
                          {canManage && <ReleaseQuoteForm id={q.id} withdraw />}
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {canManage && issue.status !== "resolu" && !validated && (
                <AddFold label={quotes.length ? "Ajouter un autre devis" : "Ajouter le devis du réparateur"}>
                  <QuoteForm issueId={issue.id} today={today} defaultRepairer={quotes[0]?.repairer ?? null} />
                </AddFold>
              )}
            </Card>

            <Card id="facture" className="min-w-0 scroll-mt-24" data-invoice>
              <CardTitle hint="La facture fait foi pour le coût de la panne">Facture</CardTitle>
              {active ? (
                <div className="text-sm" data-invoice-attached={active.source}>
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{active.repairer ?? "Réparateur non renseigné"}</span>
                    <span className="num">{amounts(active.amountHt, active.amountTtc)}</span>
                    <Badge tone="success">
                      {INVOICE_SOURCES[active.source] ?? active.source}
                      {active.auto ? " · automatique" : ""}
                    </Badge>
                  </p>
                  <p className="text-xs text-muted">
                    Facture {active.invoiceNumber ? `n° ${active.invoiceNumber} ` : ""}du {fr(active.invoiceDate)}
                    {active.hasDocument && (
                      <>
                        {" "}
                        ·{" "}
                        <a
                          href={`/maintenance/document/facture/${active.id}`}
                          target="_blank"
                          rel="noopener"
                          className="text-accent hover:underline"
                        >
                          voir la facture
                        </a>
                      </>
                    )}
                  </p>
                  <PdfGap kept={active} read={active.extracted} />
                  {active.matchReason && (
                    <p className="text-xs text-muted">
                      {active.auto ? "Rattachée automatiquement : " : ""}
                      {active.matchReason}.
                    </p>
                  )}
                  {active.amountHt === null && (
                    <p className="text-xs text-warning">
                      Montant HT non fourni par la facture : elle n&apos;est pas dans les coûts HT de l&apos;année.
                    </p>
                  )}
                  {canManage && (
                    <div className="mt-3">
                      <DetachInvoiceForm id={active.id} />
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <p className="mb-3 text-sm text-muted">
                    {validated
                      ? "Pas encore de facture. Elle se rattache automatiquement dès qu'elle arrive dans Pennylane (même réparateur, montant à 10 % près du devis validé)."
                      : "Pas de facture. Une fois le devis validé, la facture Pennylane du réparateur se rattache automatiquement."}
                  </p>
                  {suggestions.length > 0 && (
                    <div className="mb-4" data-suggestions>
                      <p className="mb-1.5 text-meta font-medium text-fg">
                        Factures Pennylane qui pourraient correspondre
                      </p>
                      <ul className="divide-y divide-border text-sm">
                        {suggestions.map((x) => (
                          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                            <span className="min-w-0">
                              <span className="font-medium">{x.thirdParty ?? "?"}</span>{" "}
                              <span className="num">{amounts(x.amountHt, x.amountTtc)}</span>
                              {x.number && <span className="text-xs text-muted"> · n° {x.number}</span>}
                              <span className="block text-xs text-muted">{x.reason}</span>
                            </span>
                            <PickPennylaneInvoice
                              issueId={issue.id}
                              recordId={x.id}
                              label={`${x.thirdParty ?? ""} ${x.number ?? ""}`}
                            />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {canManage && (
                    <AddFold label="Déposer ou saisir la facture">
                      <InvoiceForm issueId={issue.id} today={today} />
                    </AddFold>
                  )}
                </>
              )}
              {invoices.some((i) => i.cancelledAt) && (
                <ul className="mt-3 space-y-1 text-xs text-muted">
                  {invoices
                    .filter((i) => i.cancelledAt)
                    .map((i) => (
                      <li key={i.id} className="line-through decoration-muted/60">
                        {i.repairer ?? "?"} · {amounts(i.amountHt, i.amountTtc)} · détachée : {i.cancelReason}
                      </li>
                    ))}
                </ul>
              )}
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
