import { deLieu } from "@/lib/format/lieu";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input } from "@/components/ui/primitives";
import { dayFr, parisDay } from "@/lib/billing/calendar";
import { OFFER_LABEL, centsLabel } from "@/lib/billing/pricing";
import { pluriel } from "@/lib/format/pluriel";
import type { clientBilling } from "@/lib/services/billing/billing-admin";
import { INVOICE_STATUS } from "../../administration/abonnement/sections";
import { stopNowAction } from "../abonnements/actions";
import { CreditDialog, STATE } from "../abonnements/parts";
import { allowDespiteDebtAction, clearBillingAlertAction, setFreeUntilAction } from "../actions";
import { AdminCodeField } from "../admin-code-field";
import { AdminDialog } from "../admin-dialog";

const button =
  "inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-btn border border-border px-4 text-sm font-medium hover:bg-surface-2";
const docs = "/plateforme/abonnements/document";

/** Abonnement d'un membre, vu par le fondateur : état, contrats, factures et gestes. */
export function BillingCard({
  billing: b,
  organizationId,
}: {
  billing: NonNullable<Awaited<ReturnType<typeof clientBilling>>>;
  organizationId: string;
}) {
  const a = b.account;
  const now = new Date();
  const rows: [string, string][] = [
    ["Offre", `${OFFER_LABEL[a.offer]}, gratuite jusqu'au ${dayFr(parisDay(new Date(a.freeUntil.getTime() - 1)))}`],
    ...(b.live.length
      ? ([["Montant", `${centsLabel(b.monthlyHt)} HT par mois, ${pluriel(b.live.length, "restaurant")}`]] as [
          string,
          string,
        ][])
      : []),
    ...(b.einvoices && b.invoices.length
      ? ([
          [
            "Factures électroniques",
            `${pluriel(b.einvoices.sent, "envoyée")}, ${b.einvoices.waiting} en attente, ${pluriel(b.einvoices.refused, "refusée")}`,
          ],
        ] as [string, string][])
      : []),
    ...(b.missing.length ? ([["Sans abonnement", b.missing.join(", ")]] as [string, string][]) : []),
  ];
  return (
    <Card data-fiche-abonnement>
      <CardTitle>Abonnement</CardTitle>
      <p className="mb-3">
        <Badge tone={STATE[b.state.kind].tone}>{STATE[b.state.kind].label}</Badge>
      </p>
      <dl className="mb-3 grid gap-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted">{k}</dt>
            <dd className="break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {a.alert && (
        <div className="mb-3 grid gap-2">
          <Alert tone="warning" title="À vérifier">
            <span className="whitespace-pre-line break-words">{a.alert}</span>
          </Alert>
          {!b.formerDebt && (
            <ActionForm
              action={clearBillingAlertAction}
              hidden={{ organizationId }}
              submit="C'est vu"
              pending="…"
              buttonClass={button}
            />
          )}
        </div>
      )}
      <ul className="grid gap-3">
        {b.live.map((s) => (
          <li key={s.id} className="rounded-tile border border-border p-3 text-sm">
            <p className="break-words font-semibold">{s.place}</p>
            <p className="mb-2 text-meta text-muted">
              Depuis le {dayFr(s.startsOn)},{" "}
              {s.endsOn ? `s'arrête le ${dayFr(s.endsOn)}` : `engagé jusqu'au ${dayFr(s.engagedUntil)}`}
            </p>
            <AdminDialog
              id={`arret-${s.id}`}
              title={`Arrêter l'abonnement ${deLieu(s.place)}`}
              triggerClass={button}
              trigger="Arrêter tout de suite"
              triggerLabel={`Arrêter tout de suite : ${s.place}`}
            >
              <ActionForm action={stopNowAction} hidden={{ organizationId, id: s.id }} submit="Arrêter" pending="…">
                <p className="text-meta text-muted">
                  À utiliser après un accord avec le membre (restaurant vendu, par exemple) : les mois suivants ne lui
                  sont plus facturés.{" "}
                  {b.live.length === 1 &&
                    a.freeUntil <= now &&
                    "C'est son seul abonnement : l'accès du compte se ferme aujourd'hui. "}{" "}
                  Une facture déjà émise s&apos;annule à part, dans Prélèvements ou Impayés.
                </p>
                <AdminCodeField id={`code-arret-${s.id}`} />
              </ActionForm>
            </AdminDialog>
          </li>
        ))}
        {b.mandates.map((m) => (
          <li key={m.id} className="text-sm">
            <a href={`${docs}/mandat/${m.id}`} className={button}>
              Mandat signé, IBAN ···· {m.last4}
            </a>
          </li>
        ))}
      </ul>
      {b.invoices.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer py-2 font-medium">Factures ({b.invoices.length})</summary>
          <ul className="divide-y divide-border">
            {b.invoices.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <a href={`${docs}/facture/${i.id}`} className="underline">
                  {i.number}
                </a>
                <span className="num">{centsLabel(i.ttcCents)}</span>
                <Badge tone={i.kind === "avoir" ? "neutral" : INVOICE_STATUS[i.status].tone}>
                  {i.kind === "avoir" ? "Avoir" : INVOICE_STATUS[i.status].label}
                </Badge>
                {i.kind === "facture" && i.status !== "annulee" && i.status !== "en-banque" && (
                  <CreditDialog id={i.id} number={i.number} />
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="mt-3 grid gap-2">
        {b.formerDebt && (
          <ActionForm
            action={allowDespiteDebtAction}
            hidden={{ organizationId }}
            submit="Autoriser l'abonnement"
            pending="…"
            confirm="Laisser ce compte s'abonner sans régler l'ancienne dette ?"
            buttonClass={button}
          />
        )}
        {!b.live.length && (
          <AdminDialog
            id="periode-gratuite"
            title="Changer la période gratuite"
            triggerClass={button}
            trigger="Changer la période gratuite"
          >
            <ActionForm action={setFreeUntilAction} hidden={{ organizationId }} submit="Enregistrer" pending="…">
              <label htmlFor="pf-free-until" className="mb-1 block text-xs font-medium text-muted">
                Gratuit jusqu&apos;à la fin du mois de cette date
              </label>
              <Input id="pf-free-until" name="until" type="date" required />
              <AdminCodeField id="pf-free-code" />
            </ActionForm>
          </AdminDialog>
        )}
      </div>
    </Card>
  );
}
