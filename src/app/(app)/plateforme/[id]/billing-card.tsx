import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input } from "@/components/ui/primitives";
import { GROUP_DISCOUNT_PERCENT, OFFER_LABEL, priceLabel } from "@/lib/billing/pricing";
import { pluriel } from "@/lib/format/pluriel";
import type { BillingState } from "@/lib/billing/state";
import type { clientBilling } from "@/lib/services/billing/billing-admin";
import { allowDespiteDebtAction, clearBillingAlertAction, setFreeUntilAction, settleDisputesAction } from "../actions";
import { AdminCodeField } from "../admin-code-field";
import { AdminDialog } from "../admin-dialog";
import { dateFr } from "../tabs";

const STATE: Record<BillingState["kind"], { label: string; tone: "success" | "info" | "warning" | "danger" }> = {
  gratuit: { label: "Période gratuite", tone: "info" },
  abonne: { label: "Abonné", tone: "success" },
  impaye: { label: "Paiement à régler", tone: "warning" },
  coupe: { label: "Accès arrêté", tone: "danger" },
};
const button =
  "inline-flex h-10 w-full items-center justify-center gap-2 rounded-btn border border-border px-4 text-sm font-medium hover:bg-surface-2";

/** Abonnement d'un membre, vu par le fondateur : état, montant, et les gestes que Stripe ne fait pas seul. */
export function BillingCard({
  billing: b,
  organizationId,
}: {
  billing: NonNullable<Awaited<ReturnType<typeof clientBilling>>>;
  organizationId: string;
}) {
  const a = b.account;
  const rows: [string, string][] = [
    ["Offre", `${OFFER_LABEL[a.offer]}, gratuite jusqu'au ${dateFr(a.freeUntil)}`],
    ...(b.quote
      ? [
          [
            "Montant",
            `${priceLabel(b.quote.ht)} HT par mois, ${pluriel(a.establishments ?? 1, "facture")}${b.quote.group ? `, remise de ${GROUP_DISCOUNT_PERCENT} %` : ""}`,
          ] as [string, string],
        ]
      : []),
    ...(b.payers.length
      ? [
          [
            "Factures électroniques",
            b.einvoices
              ? `${pluriel(b.einvoices.sent, "envoyée")}, ${b.einvoices.waiting} en attente, ${pluriel(b.einvoices.refused, "refusée")}`
              : "Pas encore activées : factures PDF",
          ] as [string, string],
        ]
      : []),
    ...(b.missing.length ? [["Sans abonnement", b.missing.join(", ")] as [string, string]] : []),
    ...(b.quote && a.currentPeriodEnd
      ? [
          [a.cancelAt ? "Fin prévue" : "Prochain paiement", dateFr(a.cancelAt ?? a.currentPeriodEnd)] as [
            string,
            string,
          ],
        ]
      : []),
    ...(a.checkedAt && b.payers.length ? [["Vérifié avec Stripe", dateFr(a.checkedAt)] as [string, string]] : []),
  ];
  const look = !b.state
    ? null
    : b.state.kind === "impaye" && b.state.why === "etablissement"
      ? ({ label: "Établissement à abonner", tone: "warning" } as const)
      : STATE[b.state.kind];
  return (
    <Card data-fiche-abonnement>
      <CardTitle>Abonnement</CardTitle>
      {look && (
        <p className="mb-3">
          <Badge tone={look.tone}>{look.label}</Badge>
        </p>
      )}
      <dl className="mb-3 grid gap-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {a.alert && (
        <div className="mb-3 grid gap-2">
          <Alert tone="warning" title="À vérifier">
            <span className="whitespace-pre-line break-words">{a.alert}</span>
          </Alert>
          {!b.disputed && !b.formerDebt && (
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
      <div className="grid gap-2">
        {b.disputed && (
          <ActionForm
            action={settleDisputesAction}
            hidden={{ organizationId }}
            submit="Litige réglé"
            pending="…"
            confirm="Le membre a bien payé la somme contestée ? Son accès rouvre."
            buttonClass={button}
          />
        )}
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
        {b.payers.map((p) => (
          <a key={p.id} href={p.stripeUrl} target="_blank" rel="noopener noreferrer" className={button}>
            {b.payers.length > 1 ? `${p.name} dans Stripe` : "Ouvrir dans Stripe"}
          </a>
        ))}
        {!b.quote && (
          <AdminDialog
            id="periode-gratuite"
            title="Changer la période gratuite"
            triggerClass={button}
            trigger="Changer la période gratuite"
          >
            <ActionForm action={setFreeUntilAction} hidden={{ organizationId }} submit="Enregistrer" pending="…">
              <label htmlFor="pf-free-until" className="mb-1 block text-xs font-medium text-muted">
                Gratuit jusqu&apos;au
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
