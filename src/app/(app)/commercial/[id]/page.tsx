import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FilePlus2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { DATA_STATUS_LABEL, Money, formatEUR } from "@/lib/finance";
import { eventKindLabel, quoteStatusLabel } from "@/lib/quotes/rules";
import {
  ACTIVITY_KINDS,
  LEAD_STAGES,
  LOST_REASONS,
  activityLabel,
  lostReasonLabel,
  sourceLabel,
  stageLabel,
} from "@/lib/commercial/rules";
import { isDepositPending, quotePaymentFigures } from "@/lib/commercial/payments";
import { LeadError, getLead } from "@/lib/services/marketing/commercial";
import { listEstablishments } from "@/lib/services/account/structure";
import { menusForLead } from "@/lib/services/purchasing/set-menus";
import { todayParis } from "@/lib/web/scope";
import { formatFigure } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { STATUS_TONE, frDay } from "@/lib/quotes/affichage";
import { activityAction, attachQuoteAction, stageAction, updateLeadAction } from "../actions";
import { chooseLeadMenuAction } from "../menus/actions";
import { LeadFields, STAGE_TONE, area } from "../ui";
import { formatPhone } from "@/lib/contact";

export const metadata: Metadata = { title: "Demande commerciale" };
const eur = (v: string) => formatEUR(Money.of(v));
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const small =
  "inline-flex h-11 items-center rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm font-semibold disabled:opacity-50 lg:h-9";

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("quotes.view");
  const { id } = await params;
  const today = todayParis();
  const g = await getLead(s.ctx, id, today).catch((e) => {
    if (e instanceof LeadError || e instanceof PermissionDeniedError) notFound();
    throw e;
  });
  const l = g.lead;
  const acceptedQuotes = g.quotes.filter((quote) => quote.status === "accepte");
  const manage = hasPermission(s.ctx, "quotes.manage");
  const closed = l.stage === "gagne" || l.stage === "perdu";
  const ests = manage ? (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name })) : [];
  const hid = { id: l.id };
  const menus = await menusForLead(s.ctx, l.id, today);
  const quoteHref = `/devis/nouveau?lead=${l.id}&e=${l.establishmentId}${menus.chosen ? `&menu=${menus.chosen.id}` : ""}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Commercial"
        title={l.title}
        meta={`${l.company ? `${l.company} · ` : ""}${l.contactName}${l.eventKind ? ` · ${eventKindLabel(l.eventKind)}` : ""}${l.eventDate ? ` le ${frDay(l.eventDate)}` : ""}${l.guests ? ` · ${l.guests} personnes` : ""}`}
        actions={
          manage && !closed ? (
            <Link
              href={quoteHref}
              className="inline-flex h-11 items-center gap-1.5 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong lg:h-10"
            >
              <FilePlus2 className="h-4 w-4" aria-hidden />
              Créer le devis
            </Link>
          ) : undefined
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={STAGE_TONE[l.stage] ?? "neutral"}>{stageLabel(l.stage)}</Badge>
        <span className="text-xs text-muted">
          Demande du {stamp(l.createdAt)} · origine : {sourceLabel(l.source)}
          {g.owner ? ` · suivie par ${g.owner}` : ""}
          {l.closedAt ? ` · décision commerciale le ${stamp(l.closedAt)}` : ""}
        </span>
      </div>
      {l.stage === "perdu" && (
        <div className="mb-4">
          <Alert tone="info" title={`Perdue : ${lostReasonLabel(l.lostReason)}.`} />
        </div>
      )}
      {!closed && l.nextActionOn && (
        <div className="mb-4">
          <Alert
            tone={g.overdue ? "danger" : l.nextActionOn === today ? "warning" : "info"}
            title={`${g.overdue ? "Relance en retard" : "Prochaine relance"} : ${frDay(l.nextActionOn)}${l.nextAction ? ` · ${l.nextAction}` : ""}`}
          />
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardTitle hint="Le devis accepté fait passer la demande en « Gagné » automatiquement.">Devis</CardTitle>
            {g.quotes.length === 0 ? (
              <p className="text-sm text-muted">Aucun devis pour cette demande.</p>
            ) : (
              <ul className="divide-y divide-border">
                {g.quotes.map((q) => (
                  <li key={q.id}>
                    <Link href={`/devis/${q.id}`} className="flex flex-wrap items-center gap-3 py-2 hover:underline">
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {q.number} · {q.title}
                      </span>
                      <span className="num text-sm font-semibold">{eur(q.totalTtc)}</span>
                      <Badge tone={STATUS_TONE[q.status] ?? "neutral"}>{quoteStatusLabel(q.status, false)}</Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {manage && !closed && g.attachable.length > 0 && (
              <ActionForm
                action={attachQuoteAction}
                hidden={hid}
                submit="Rattacher"
                buttonClass={small}
                className="mt-4 flex flex-wrap items-end gap-2 space-y-0"
              >
                <div className="min-w-0 flex-1">
                  <Label htmlFor="att-q">Rattacher un devis existant</Label>
                  <Select id="att-q" name="quoteId" required defaultValue="">
                    <option value="" disabled>
                      Choisir un devis…
                    </option>
                    {g.attachable.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.number} · {q.clientName} · {q.title}
                      </option>
                    ))}
                  </Select>
                </div>
              </ActionForm>
            )}
          </Card>

          {acceptedQuotes.length > 0 && (
            <Card>
              <CardTitle hint="Le reste à encaisser se vérifie en rapprochant la facture et les règlements dans Pennylane.">
                Suivi des encaissements
              </CardTitle>
              {hasPermission(s.ctx, "bank.view") && (
                <Link href={`/banque/pennylane?e=${l.establishmentId}`} className="text-sm text-accent hover:underline">
                  Consulter les factures Pennylane
                </Link>
              )}
              <ul className="divide-y divide-border">
                {acceptedQuotes.map((quote) => {
                  const { figures, hasDeposit } = quotePaymentFigures(quote, today, s.org.isDemo);
                  const eventDate = quote.eventDate ?? l.eventDate;
                  const urgent = eventDate !== null && eventDate <= today;
                  return (
                    <li key={quote.id} className="space-y-2 py-3" data-commercial-payment>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/devis/${quote.id}`} className="font-medium text-accent hover:underline">
                          Devis {quote.number}
                        </Link>
                        {isDepositPending(quote) && (
                          <Badge tone={urgent ? "danger" : "warning"}>
                            Acompte à vérifier{urgent ? " · date atteinte" : ""}
                          </Badge>
                        )}
                      </div>
                      <dl className="space-y-1 text-sm">
                        {figures.map((figure) => (
                          <div
                            key={figure.key}
                            className="flex flex-wrap justify-between gap-x-3"
                            data-figure={figure.key}
                          >
                            <dt className="text-muted">{figure.label}</dt>
                            <dd
                              className="num"
                              title={[
                                DATA_STATUS_LABEL[figure.status],
                                figure.formula,
                                ...figure.sources,
                                ...figure.warnings,
                              ].join(" · ")}
                            >
                              {figure.value === null ? "Donnée manquante" : formatFigure(figure)}
                            </dd>
                          </div>
                        ))}
                      </dl>
                      {hasDeposit && quote.depositReceivedOn && (
                        <p className="text-xs text-muted">Acompte déclaré reçu le {frDay(quote.depositReceivedOn)}.</p>
                      )}
                      {!hasDeposit && <p className="text-xs text-muted">Aucun acompte prévu.</p>}
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          <Card>
            <CardTitle>Historique</CardTitle>
            {manage && (
              <ActionForm
                action={activityAction}
                hidden={hid}
                reset
                submit="Ajouter"
                buttonClass={small}
                className="mb-5 rounded-xl border border-border bg-surface-2/60 p-4"
              >
                <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
                  <div>
                    <Label htmlFor="act-kind">Type</Label>
                    <Select id="act-kind" name="kind" defaultValue="appel">
                      {ACTIVITY_KINDS.filter((k) => k.code !== "etape" && k.code !== "devis").map((k) => (
                        <option key={k.code} value={k.code}>
                          {k.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="act-text" required>
                      Compte rendu
                    </Label>
                    <textarea
                      id="act-text"
                      name="text"
                      required
                      className={area}
                      placeholder="Ex. Appelée : elle compare avec un autre lieu, réponse vendredi."
                    />
                  </div>
                  {!closed && (
                    <>
                      <div>
                        <Label htmlFor="act-next">Prochaine relance</Label>
                        <Input id="act-next" name="nextActionOn" type="date" />
                      </div>
                      <div>
                        <Label htmlFor="act-next-what">À faire</Label>
                        <Input id="act-next-what" name="nextAction" placeholder="Ex. Rappeler pour la réponse" />
                      </div>
                    </>
                  )}
                </div>
              </ActionForm>
            )}
            <ol className="space-y-3">
              {g.activities.map((a) => (
                <li key={a.id} className="text-sm">
                  <p className="text-xs text-muted">
                    {stamp(a.createdAt)} · {activityLabel(a.kind)}
                    {a.by ? ` · ${a.by}` : ""}
                  </p>
                  <p className="whitespace-pre-line">{a.text}</p>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          {(menus.chosen || menus.proposals.length > 0 || manage) && (
            <Card data-lead-menus>
              <CardTitle hint="Choisis selon la date, le nombre de personnes et le budget de la demande.">
                Menus proposés
              </CardTitle>
              {menus.chosen && (
                <div
                  className="mb-3 rounded-xl border border-accent/25 bg-accent-soft p-4 text-sm"
                  data-lead-chosen-menu
                >
                  <p className="font-medium">Menu retenu : {menus.chosen.name}</p>
                  <p className="num text-xs text-muted">
                    {eur(menus.chosen.perPerson)} TTC / pers.
                    {menus.chosen.total ? ` · ${eur(menus.chosen.total)} pour ${l.guests} pers.` : ""}
                  </p>
                  {manage && !closed && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Link
                        href={`/devis/nouveau?lead=${l.id}&e=${l.establishmentId}&menu=${menus.chosen.id}`}
                        className={small}
                      >
                        Devis avec ce menu
                      </Link>
                      <ActionForm
                        action={chooseLeadMenuAction}
                        hidden={{ leadId: l.id, menuId: "" }}
                        submit="Retirer"
                        buttonClass={small}
                        className="space-y-0"
                      />
                    </div>
                  )}
                </div>
              )}
              {menus.proposals.length === 0 ? (
                <p className="text-sm text-muted">
                  {menus.chosen
                    ? "Aucun autre menu ne correspond."
                    : "Aucun menu prédéfini ne correspond à cette demande."}{" "}
                  {manage && (
                    <Link href="/commercial/menus/nouveau" className="text-accent hover:underline">
                      Créer un menu
                    </Link>
                  )}
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {menus.proposals.map((m) => (
                    <li key={m.id} className="py-2 text-sm">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-medium">{m.name}</span>
                        <span className="num">
                          {eur(m.perPerson)} <span className="text-xs text-muted">/ pers.</span>
                        </span>
                      </div>
                      <p className="text-xs text-muted">
                        {[m.total ? `${eur(m.total)} pour ${l.guests} pers.` : null, ...m.reasons]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {manage && !closed && (
                        <div className="mt-1 flex flex-wrap gap-2">
                          <Link
                            href={`/devis/nouveau?lead=${l.id}&e=${l.establishmentId}&menu=${m.id}`}
                            className={small}
                          >
                            Devis avec ce menu
                          </Link>
                          <ActionForm
                            action={chooseLeadMenuAction}
                            hidden={{ leadId: l.id, menuId: m.id }}
                            submit="Retenir"
                            buttonClass={small}
                            className="space-y-0"
                          />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          <Card>
            <CardTitle>Contact</CardTitle>
            <dl className="space-y-1 text-sm">
              <div>
                <dt className="inline text-muted">Nom : </dt>
                <dd className="inline">{l.contactName}</dd>
              </div>
              {l.company && (
                <div>
                  <dt className="inline text-muted">Société : </dt>
                  <dd className="inline">{l.company}</dd>
                </div>
              )}
              <div>
                <dt className="inline text-muted">E-mail : </dt>
                <dd className="inline">
                  {l.email ? (
                    <a href={`mailto:${l.email}`} className="text-accent hover:underline">
                      {l.email}
                    </a>
                  ) : (
                    "Non renseigné"
                  )}
                </dd>
              </div>
              <div>
                <dt className="inline text-muted">Téléphone : </dt>
                <dd className="inline">
                  {l.phone ? (
                    <a href={`tel:${l.phone.replace(/\s/g, "")}`} className="text-accent hover:underline">
                      {formatPhone(l.phone)}
                    </a>
                  ) : (
                    "Non renseigné"
                  )}
                </dd>
              </div>
              <div>
                <dt className="inline text-muted">Budget annoncé : </dt>
                <dd className="inline num">
                  {l.budgetTtc ? `${eur(l.budgetTtc)} TTC (indication du client)` : "Non renseigné"}
                </dd>
              </div>
            </dl>
            {l.notes && <p className="mt-3 whitespace-pre-line border-t border-border pt-3 text-sm">{l.notes}</p>}
          </Card>

          {manage && (
            <Card>
              <CardTitle hint="Chaque changement est noté dans l'historique.">Étape</CardTitle>
              <div className="flex flex-wrap gap-2">
                {LEAD_STAGES.filter((x) => x.code !== l.stage && x.code !== "perdu").map((x) => (
                  <ActionForm
                    key={x.code}
                    action={stageAction}
                    hidden={{ ...hid, stage: x.code }}
                    submit={x.label}
                    buttonClass={small}
                    className="space-y-0"
                  />
                ))}
              </div>
              {l.stage !== "perdu" && (
                <ActionForm
                  action={stageAction}
                  hidden={{ ...hid, stage: "perdu" }}
                  submit="Marquer perdue"
                  buttonClass={small}
                  className="mt-4 border-t border-border pt-4"
                >
                  <div>
                    <Label htmlFor="lost-r" required>
                      Raison
                    </Label>
                    <Select id="lost-r" name="lostReason" required defaultValue="">
                      <option value="" disabled>
                        Choisir…
                      </option>
                      {LOST_REASONS.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="lost-n">Précision</Label>
                    <Input id="lost-n" name="note" placeholder="Facultatif" />
                  </div>
                </ActionForm>
              )}
            </Card>
          )}

          {manage && (
            <Card>
              <details>
                <summary className="cursor-pointer text-sm font-semibold">Modifier la demande</summary>
                <ActionForm
                  action={updateLeadAction}
                  hidden={hid}
                  submit="Enregistrer"
                  buttonClass={small}
                  className="mt-4"
                >
                  <LeadFields establishments={ests} v={l} narrow />
                </ActionForm>
              </details>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
