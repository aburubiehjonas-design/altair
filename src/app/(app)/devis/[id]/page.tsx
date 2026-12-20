import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarPlus, Copy, FileDown, Pencil } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { eventKindLabel, quoteStatusLabel } from "@/lib/quotes/rules";
import { QuoteError, getQuote } from "@/lib/services/finance/quotes";
import { activeMailConfig } from "@/lib/services/core/mail";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, Input, Label, PageHeader, tableClass } from "@/components/ui/primitives";
import { depositAction, duplicateAction, sendQuoteAction, statusAction } from "../actions";
import { STATUS_TONE, frDay } from "@/lib/quotes/affichage";
import { formatPhone } from "@/lib/contact";
import { RowHistory } from "@/components/ui/row-history";

export const metadata: Metadata = { title: "Devis" };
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
const btn =
  "inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm font-semibold lg:h-9";
const small =
  "h-11 rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm font-semibold lg:h-9";

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("quotes.view");
  const { id } = await params;
  const today = todayParis();
  const q = await getQuote(s.ctx, id, today).catch((e) => {
    if (e instanceof QuoteError || e instanceof PermissionDeniedError) notFound();
    throw e;
  });
  const manage = hasPermission(s.ctx, "quotes.manage");
  const mail = manage ? await activeMailConfig(s.ctx.organizationId) : null;
  const status = q.expired ? "expire" : q.status;
  const hid = { id: q.id };
  return (
    <>
      <PageHeader
        eyebrow={`ALTAIR Commercial · ${q.establishment}`}
        title={`Devis ${q.number}`}
        meta={`${q.title} · ${eventKindLabel(q.eventKind)}${q.eventDate ? ` le ${frDay(q.eventDate)}` : ""}${q.eventTime ? ` à ${q.eventTime.replace(":", " h ")}` : ""}${q.guests ? ` · ${q.guests} personnes` : ""}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <a href={`/devis/${q.id}/pdf`} target="_blank" rel="noopener" className={btn}>
              <FileDown className="h-4 w-4" aria-hidden />
              PDF
            </a>
            {manage && q.status === "brouillon" && (
              <Link href={`/devis/${q.id}/modifier`} className={btn}>
                <Pencil className="h-4 w-4" aria-hidden />
                Modifier
              </Link>
            )}
          </div>
        }
      />
      <RowHistory ctx={s.ctx} entityType="quote" entityId={id} className="-mt-3 mb-4" />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={STATUS_TONE[status] ?? "neutral"}>{quoteStatusLabel(q.status, q.expired)}</Badge>
        <span className="text-xs text-muted">
          Émis le {frDay(q.issuedOn)} · valable jusqu&apos;au {frDay(q.validUntil)}
          {q.sentAt ? ` · envoyé le ${stamp(q.sentAt)}` : ""}
          {q.viewedAt ? ` · ouvert par le client le ${stamp(q.viewedAt)}` : ""}
        </span>
        {q.leadId && (
          <Link href={`/commercial/${q.leadId}`} className="text-xs text-accent hover:underline">
            Voir la demande commerciale
          </Link>
        )}
      </div>
      {q.status === "accepte" && q.acceptedAt && (
        <div className="mb-4">
          <Alert
            tone="success"
            title={`Accepté ${q.acceptedVia === "lien" ? "en ligne " : ""}par ${q.acceptedName} le ${stamp(q.acceptedAt)}.`}
          />
        </div>
      )}
      {q.status === "refuse" && (
        <div className="mb-4">
          <Alert tone="danger" title={`Refusé${q.refusedReason ? ` : « ${q.refusedReason} »` : "."}`} />
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          <Card className="min-w-0 overflow-x-auto p-0!">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Désignation</th>
                  <th className="text-right">Qté</th>
                  <th className="text-right">PU TTC</th>
                  <th className="text-right">TVA</th>
                  <th className="text-right">Total TTC</th>
                </tr>
              </thead>
              <tbody>
                {q.lines.map((l, i) => (
                  <tr key={i}>
                    <td>
                      <span className="font-medium">{l.label}</span>
                      {l.description && <span className="block text-xs text-muted">{l.description}</span>}
                    </td>
                    <td className="num text-right">{l.quantity.replace(".", ",")}</td>
                    <td className="num text-right">{eur(l.unitPriceTtc)}</td>
                    <td className="text-right text-xs">{l.vatRate.replace(".", ",")} %</td>
                    <td className="num text-right font-medium">{eur(l.totalTtc)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <dl className="space-y-1 border-t border-border px-5 py-4 text-sm">
              {q.byRate.map((r) => (
                <div key={r.rate} className="flex justify-between text-muted">
                  <dt>
                    TVA {r.rate.replace(".", ",")} % sur {eur(r.ht)} HT
                  </dt>
                  <dd className="num">{eur(r.vat)}</dd>
                </div>
              ))}
              <div className="flex justify-between">
                <dt>Total HT</dt>
                <dd className="num">{eur(q.totalHt)}</dd>
              </div>
              <div className="flex justify-between text-lg font-semibold">
                <dt>Total TTC</dt>
                <dd className="num" data-quote-ttc>
                  {eur(q.totalTtc)}
                </dd>
              </div>
              {q.guests ? (
                <div className="flex justify-between text-muted">
                  <dt>Par personne</dt>
                  <dd className="num">{eur(Money.of(q.totalTtc).div(q.guests).round().toFixed())}</dd>
                </div>
              ) : null}
              {q.depositAmount && (
                <div className="flex justify-between">
                  <dt>Acompte ({String(Number(q.depositPercent)).replace(".", ",")} %)</dt>
                  <dd className="num">
                    {eur(q.depositAmount)}
                    {q.depositReceivedOn ? ` · reçu le ${frDay(q.depositReceivedOn)}` : ""}
                  </dd>
                </div>
              )}
            </dl>
          </Card>
          {(q.notes || q.terms) && (
            <Card className="min-w-0 text-sm">
              {q.notes && (
                <>
                  <h2 className="mb-1.5 text-body font-semibold text-fg">Précisions</h2>
                  <p className="mb-3 whitespace-pre-line">{q.notes}</p>
                </>
              )}
              {q.terms && (
                <>
                  <h2 className="mb-1.5 text-body font-semibold text-fg">Conditions</h2>
                  <p className="whitespace-pre-line text-muted">{q.terms}</p>
                </>
              )}
            </Card>
          )}
        </div>

        <div className="min-w-0 space-y-6">
          <Card className="min-w-0 text-sm">
            <h2 className="mb-3 text-body font-semibold text-fg">Client</h2>
            <p className="font-medium">{q.clientName}</p>
            {q.clientCompany && <p>{q.clientCompany}</p>}
            {q.clientEmail && (
              <p>
                <a href={`mailto:${q.clientEmail}`} className="text-accent hover:underline">
                  {q.clientEmail}
                </a>
              </p>
            )}
            {q.clientPhone && (
              <p>
                <a href={`tel:${q.clientPhone.replace(/\s/g, "")}`} className="text-accent hover:underline">
                  {formatPhone(q.clientPhone)}
                </a>
              </p>
            )}
            {q.clientAddress && <p className="text-muted">{q.clientAddress}</p>}
            {q.customerId && hasPermission(s.ctx, "customers.view") && (
              <Link href={`/clients/${q.customerId}`} className="mt-2 inline-block text-xs text-accent hover:underline">
                Fiche client
              </Link>
            )}
          </Card>

          {manage && (
            <Card className="min-w-0 space-y-4">
              <h2 className="text-body font-semibold text-fg">Suivi</h2>
              {["brouillon", "envoye"].includes(q.status) && (
                <div>
                  <ActionForm
                    action={sendQuoteAction}
                    hidden={{ ...hid, email: mail && q.clientEmail ? "1" : "0" }}
                    submit={
                      q.status === "envoye"
                        ? "Renvoyer (nouveau lien)"
                        : mail && q.clientEmail
                          ? "Envoyer au client par e-mail"
                          : "Marquer envoyé et obtenir le lien"
                    }
                    pending="Envoi…"
                  />
                  <p className="mt-1 text-xs text-muted">
                    {mail && q.clientEmail
                      ? `Le client reçoit le devis à ${q.clientEmail} avec un lien pour l'accepter en ligne.`
                      : !q.clientEmail
                        ? "Sans e-mail du client : copiez le lien et envoyez-le par SMS ou WhatsApp."
                        : "Boîte d'envoi non configurée (Équipe › E-mails) : copiez le lien pour le transmettre."}
                  </p>
                </div>
              )}
              {q.status === "envoye" && (
                <ActionForm
                  action={statusAction}
                  hidden={{ ...hid, to: "accepte" }}
                  submit="Marquer accepté"
                  pending="…"
                  buttonClass={small}
                >
                  <Label htmlFor="acc-name">Accord donné par</Label>
                  <Input id="acc-name" name="name" maxLength={120} defaultValue={q.clientName} required />
                  <p className="text-xs text-muted">Devis signé sur papier ou accord par téléphone.</p>
                </ActionForm>
              )}
              {q.status === "envoye" && (
                <ActionForm
                  action={statusAction}
                  hidden={{ ...hid, to: "refuse" }}
                  submit="Marquer refusé"
                  pending="…"
                  buttonClass={small}
                >
                  <Label htmlFor="ref-reason">Motif (facultatif)</Label>
                  <Input id="ref-reason" name="reason" maxLength={500} placeholder="Ex. budget, autre date" />
                </ActionForm>
              )}
              {q.status === "accepte" &&
                q.depositAmount &&
                (q.depositReceivedOn ? (
                  <ActionForm
                    action={depositAction}
                    hidden={{ ...hid, on: "" }}
                    submit="Remettre l'acompte en attente"
                    pending="…"
                    buttonClass={small}
                  />
                ) : (
                  <ActionForm
                    action={depositAction}
                    hidden={hid}
                    submit={`Acompte de ${eur(q.depositAmount)} reçu`}
                    pending="…"
                  >
                    <Label htmlFor="dep-on">Reçu le</Label>
                    <Input id="dep-on" name="on" type="date" defaultValue={today} required />
                  </ActionForm>
                ))}
              {q.status === "accepte" &&
                q.eventDate &&
                q.eventDate >= today &&
                hasPermission(s.ctx, "reservations.manage") && (
                  <Link
                    href={`/reservations/nouvelle?${new URLSearchParams({ e: q.establishmentId, d: q.eventDate, ...(q.customerId ? { client: q.customerId } : {}) })}`}
                    className={btn}
                  >
                    <CalendarPlus className="h-4 w-4" aria-hidden />
                    Réserver la date
                  </Link>
                )}
              <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                <ActionForm
                  action={duplicateAction}
                  hidden={hid}
                  submit={
                    <span className="inline-flex items-center gap-1.5">
                      <Copy className="h-4 w-4" aria-hidden />
                      Dupliquer
                    </span>
                  }
                  pending="…"
                  className="space-y-1"
                  buttonClass={small}
                />
                {["envoye", "refuse", "annule"].includes(q.status) && (
                  <ActionForm
                    action={statusAction}
                    hidden={{ ...hid, to: "brouillon" }}
                    submit="Repasser en brouillon"
                    pending="…"
                    className="space-y-1"
                    buttonClass={small}
                    confirm={
                      q.status === "envoye"
                        ? "Repasser en brouillon pour modifier ? Le lien envoyé au client ne fonctionnera plus."
                        : undefined
                    }
                  />
                )}
                {["brouillon", "envoye", "accepte"].includes(q.status) && (
                  <ActionForm
                    action={statusAction}
                    hidden={{ ...hid, to: "annule" }}
                    submit="Annuler le devis"
                    pending="…"
                    className="space-y-1"
                    buttonClass={`${small} text-danger hover:border-danger`}
                    confirm="Annuler ce devis ? Le lien du client ne fonctionnera plus."
                  />
                )}
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
