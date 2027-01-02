import { deLieu } from "@/lib/format/lieu";
import type { ReactNode } from "react";
import Link from "next/link";
import { Building2, Download, FileText, Landmark } from "lucide-react";
import { dayFr } from "@/lib/billing/calendar";
import { GROUP_DISCOUNT_PERCENT, centsLabel, groupEligible, monthQuote, priceLabel } from "@/lib/billing/pricing";
import type { Place, Subscription } from "@/lib/services/billing/accounts";
import type { Invoice, Mandate } from "@/lib/services/billing/invoices";
import { stopDay } from "@/lib/services/billing/subscription";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { CopyButton } from "@/components/ui/copy-button";
import { declareTransferAction, resumeAction, stopAction } from "./actions";
import { IbanForm, InvoiceContactForm } from "./sign-form";

/** Bandeau du haut : l'essentiel en un regard (montant ou temps gratuit restant, prochaine date). */
export function Hero({
  label,
  badge,
  title,
  unit,
  text,
  facts,
  progress,
}: {
  label: string;
  badge: string;
  title: string;
  unit?: string;
  text: ReactNode;
  facts: [string, ReactNode][];
  /** Part de la période gratuite déjà passée, de 0 à 100. */
  progress?: number;
}) {
  return (
    <section
      className="ink rounded-[var(--radius-sheet)] bg-gradient-to-br from-navy-2 to-night p-5 sm:p-7"
      data-abonnement-actuel
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-meta font-semibold text-muted">{label}</h2>
        <span className="rounded-full bg-surface-3 px-3 py-1 text-xs font-semibold">{badge}</span>
      </div>
      <p className="mt-2">
        <span className="num text-hero font-bold leading-none tracking-[-0.04em]">{title}</span>
        {unit && <span className="ml-2 text-body text-muted">{unit}</span>}
      </p>
      <p className="mt-2 max-w-2xl text-sm text-muted">{text}</p>
      {progress !== undefined && (
        <div className="mt-5 h-2 overflow-hidden rounded-full bg-surface-3" aria-hidden>
          <div className="h-full rounded-full bg-ko-light" style={{ width: `${progress}%` }} />
        </div>
      )}
      <dl className="mt-5 grid gap-x-8 gap-y-3 border-t border-border pt-4 text-sm sm:grid-cols-3">
        {facts.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs text-muted">{k}</dt>
            <dd className="font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const Row = ({ label, value, copy }: { label: string; value: string; copy: string }) => (
  <div className="flex flex-wrap items-center justify-between gap-2 py-2">
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="num break-all text-sm font-semibold">{value}</dd>
    </div>
    <CopyButton text={copy} />
  </div>
);

/** Factures à régler par virement : tout ce qu'il faut recopier dans l'application de sa banque. */
export function ToPay({ owed, iban }: { owed: Invoice[]; iban: string }) {
  return (
    <Card data-facture-due>
      <CardTitle hint="Depuis l'application de votre banque, de préférence en virement instantané.">
        {owed.length > 1 ? "Factures à régler par virement" : "Facture à régler par virement"}
      </CardTitle>
      <ul className="space-y-4">
        {owed.map((i) => (
          <li key={i.id} className="rounded-tile border border-border p-4">
            <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <span className="num text-2xl font-bold">{centsLabel(i.ttcCents)}</span>
              <span className="text-meta text-muted">
                {i.place}, du {dayFr(i.periodStart)} au {dayFr(i.periodEnd)}
              </span>
            </p>
            {i.refusal && (
              <p className="mt-1 text-sm text-danger">Prélèvement refusé par votre banque : {i.refusal}.</p>
            )}
            <dl className="mt-2 divide-y divide-border">
              <Row label="Bénéficiaire : AJM. IBAN" value={iban.replace(/(.{4})(?=.)/g, "$1 ")} copy={iban} />
              <Row label="Référence à écrire dans le virement" value={i.number} copy={i.number} />
            </dl>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {i.declaredAt ? (
                <p className="text-sm text-muted">
                  Virement annoncé. L&apos;accès ouvre dès que l&apos;argent est reçu.
                </p>
              ) : (
                <ActionForm
                  action={declareTransferAction}
                  hidden={{ id: i.id }}
                  submit="J'ai fait le virement"
                  pending="…"
                  quoi={i.number}
                />
              )}
              <InvoiceLink invoice={i} label="Facture PDF" />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function InvoiceLink({ invoice: i, label }: { invoice: Invoice; label?: string }) {
  const name = `Télécharger ${i.kind === "avoir" ? "l'avoir" : "la facture"} ${i.number} en PDF`;
  return (
    <a
      href={`/administration/abonnement/facture/${i.id}`}
      aria-label={label ? `${label} ${i.number}, à télécharger` : name}
      className={
        label
          ? buttonClass("secondary")
          : "grid h-11 w-11 shrink-0 place-items-center rounded-btn border border-border hover:bg-surface-2"
      }
    >
      <Download className="h-4 w-4" aria-hidden />
      {label}
    </a>
  );
}

/** Un restaurant, un abonnement, une facture ; et la remise de groupe, qui s'applique toute seule. */
export function Places({
  places,
  live,
  reminders,
  today,
}: {
  places: Place[];
  live: Subscription[];
  reminders: Readonly<Record<string, string>>;
  today: string;
}) {
  const group = groupEligible(live.length);
  return (
    <Card data-etablissements>
      <CardTitle hint="Une facture par restaurant, au nom de sa société.">Mes restaurants</CardTitle>
      <ul className="divide-y divide-border">
        {places.map((p) => {
          const s = live.find((x) => x.establishmentId === p.id);
          const stop = s && !s.endsOn ? stopDay(s, reminders, today) : null;
          return (
            <li key={p.id} className="py-4 first:pt-0 last:pb-0">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-btn bg-accent-soft text-accent">
                  <Building2 className="h-5 w-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="break-words text-body font-semibold">{p.name}</p>
                  <p className="break-words text-meta text-muted">
                    {s
                      ? s.endsOn
                        ? `S'arrête le ${dayFr(s.endsOn)}`
                        : `Engagement jusqu'au ${dayFr(s.engagedUntil)}, puis repris pour un an`
                      : p.company}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  {s && (
                    <p className="num text-sm font-semibold">{priceLabel(monthQuote(group, s.priceCents).ht)} HT</p>
                  )}
                  <Badge tone={!s || s.endsOn ? "warning" : "success"}>
                    {!s ? "Sans abonnement" : s.endsOn ? "Fin prévue" : "Abonné"}
                  </Badge>
                </div>
              </div>
              {!s && (
                <Link
                  href={`/administration/etablissements/${p.id}/supprimer`}
                  className="mt-2 inline-flex min-h-11 items-center pl-[3.25rem] text-sm text-muted underline underline-offset-2 hover:text-fg"
                >
                  Supprimer ce restaurant
                </Link>
              )}
              {s && (
                <ActionForm
                  action={s.endsOn ? resumeAction : stopAction}
                  hidden={{ id: s.id }}
                  submit={s.endsOn ? "Garder mon abonnement" : "Demander l'arrêt"}
                  quoi={p.name}
                  pending="…"
                  className="mt-2 pl-[3.25rem]"
                  buttonClass="inline-flex min-h-11 items-center text-sm text-muted underline underline-offset-2 hover:text-fg"
                  {...(stop
                    ? {
                        confirm: `Arrêter l'abonnement ${deLieu(p.name)} ? L'accès et les paiements continuent jusqu'au ${dayFr(stop)}.`,
                      }
                    : {})}
                />
              )}
            </li>
          );
        })}
      </ul>
      <p
        className={`mt-4 rounded-tile px-4 py-3 text-sm ${group ? "bg-success/8 font-semibold text-success" : "bg-surface-2 text-muted"}`}
        data-remise={group ? "active" : "possible"}
      >
        {group
          ? `Remise de groupe de ${GROUP_DISCOUNT_PERCENT}\u00a0% sur chaque facture.`
          : `Dès le deuxième restaurant abonné, ${GROUP_DISCOUNT_PERCENT}\u00a0% de remise automatique sur chaque facture.`}
      </p>
    </Card>
  );
}

/** Compte prélevé de chaque société, et le document signé. */
export function BankAccounts({ mandates }: { mandates: Mandate[] }) {
  return (
    <Card data-moyen-paiement>
      <CardTitle hint="Chiffré dans ALTAIR. Seuls les quatre derniers caractères s'affichent.">
        Compte prélevé
      </CardTitle>
      <ul className="space-y-3">
        {mandates.map((m) => (
          <li key={m.id} className="rounded-tile border border-border p-4">
            <div className="flex items-center gap-3">
              <Landmark className="h-5 w-5 shrink-0 text-accent" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="num text-body font-semibold">IBAN ···· {m.ibanLast4}</p>
                <p className="break-words text-meta text-muted">{m.debtorName}</p>
              </div>
            </div>
            {m.refusals > 0 && (
              <p className="mt-2 text-sm text-danger">
                {m.refusals > 1
                  ? "Ce compte ne peut plus être prélevé : vos factures se règlent par virement. Changez de compte pour revenir au prélèvement."
                  : "Le dernier prélèvement a été refusé sur ce compte."}
              </p>
            )}
            <a href={`/administration/abonnement/mandat/${m.id}`} className={`${buttonClass("secondary")} mt-3 w-full`}>
              <FileText className="h-4 w-4" aria-hidden /> Document signé
            </a>
            <details className="mt-3">
              <summary className="cursor-pointer py-2 text-sm font-medium text-accent">Changer de compte</summary>
              <div className="mt-2">
                <IbanForm companyId={m.companyId} name={m.debtorName} />
              </div>
            </details>
            <details className="mt-1" data-adresse-factures>
              <summary className="cursor-pointer py-2 text-sm font-medium text-accent">
                Changer l&apos;adresse ou l&apos;e-mail des factures
              </summary>
              <div className="mt-2">
                <InvoiceContactForm
                  companyId={m.companyId}
                  contact={{ email: m.email, address: m.address, postalCode: m.postalCode, city: m.city }}
                />
              </div>
            </details>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export const INVOICE_STATUS: Record<
  Invoice["status"],
  { label: string; tone: "success" | "info" | "danger" | "neutral" }
> = {
  "a-prelever": { label: "Bientôt prélevée", tone: "info" },
  "en-banque": { label: "Prélèvement en cours", tone: "info" },
  "a-regler": { label: "À régler", tone: "danger" },
  payee: { label: "Payée", tone: "success" },
  annulee: { label: "Annulée", tone: "neutral" },
};

export function Invoices({ rows }: { rows: Invoice[] }) {
  return (
    <Card data-factures>
      <CardTitle hint="Créées automatiquement et envoyées par e-mail, avec la TVA.">Mes factures</CardTitle>
      {!rows.length ? (
        <p className="text-sm text-muted">
          Votre première facture apparaîtra ici, quelques jours avant le premier paiement.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-3 text-sm first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <p className="break-words font-semibold">{r.place}</p>
                <p className="break-words text-meta text-muted">
                  {dayFr(r.issuedOn)} · {r.number}
                  {r.einvoiceSentAt && " · électronique"}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="num font-semibold">{centsLabel(r.ttcCents)}</p>
                {r.kind === "avoir" ? (
                  <Badge>Avoir</Badge>
                ) : (
                  <Badge tone={INVOICE_STATUS[r.status].tone}>{INVOICE_STATUS[r.status].label}</Badge>
                )}
              </div>
              <InvoiceLink invoice={r} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
