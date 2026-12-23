import type { ReactNode } from "react";
import { Building2, CreditCard, Download, Landmark } from "lucide-react";
import { GROUP_DISCOUNT_PERCENT, priceLabel, quote, type Quote } from "@/lib/billing/pricing";
import { isLive } from "@/lib/billing/state";
import { isPackCode } from "@/lib/modules/packs";
import type { InvoiceRow } from "@/lib/services/billing/subscription";
import type { Line, Place } from "@/lib/services/billing/subscription-sync";
import type { Payer } from "@/lib/services/billing/stripe-objects";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { portalAction } from "./actions";

export const day = (d: Date) =>
  d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });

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

function placeBadge(l: Line | undefined) {
  if (!l || !(isLive(l.status) || l.status === "incomplete")) return <Badge tone="warning">Sans abonnement</Badge>;
  if (l.status === "incomplete") return <Badge tone="danger">Paiement à valider</Badge>;
  if (l.status === "past_due") return <Badge tone="danger">Paiement refusé</Badge>;
  if (l.cancelAt) return <Badge tone="warning">Fin prévue</Badge>;
  return <Badge tone="success">{l.status === "trialing" ? "Gratuit" : "Actif"}</Badge>;
}

/** Un établissement, un abonnement, une facture ; et la remise de groupe, qui s'applique toute seule. */
export function Places({ places, lines, group }: { places: Place[]; lines: Line[] | null; group: Quote | null }) {
  return (
    <Card data-etablissements>
      <CardTitle hint="Une facture par établissement, au nom de sa société.">Mes établissements</CardTitle>
      <ul className="divide-y divide-border">
        {places.map((p) => {
          const mine = (lines ?? []).filter((x) => x.establishmentId === p.id);
          const l = mine.find((x) => isLive(x.status)) ?? mine.find((x) => x.status === "incomplete");
          const packs = (l?.packs ?? []).filter(isPackCode);
          const q = l && packs.length ? quote(packs, 1, l.discounted, l.unitCents) : null;
          return (
            <li key={p.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-btn bg-accent-soft text-accent">
                <Building2 className="h-5 w-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="break-words text-body font-semibold">{p.name}</p>
                <p className="break-words text-meta text-muted">{p.company}</p>
              </div>
              <div className="shrink-0 text-right">
                {q && (
                  <p className="num text-sm font-semibold">
                    {l!.discounted && (
                      <s className="mr-1.5 font-normal text-muted max-[23rem]:mr-0 max-[23rem]:block">
                        <span className="sr-only">au lieu de </span>
                        {priceLabel(q.gross)}
                      </s>
                    )}
                    {priceLabel(q.ht)} HT
                  </p>
                )}
                {lines && placeBadge(l)}
              </div>
            </li>
          );
        })}
      </ul>
      <p
        className={`mt-4 rounded-tile px-4 py-3 text-sm ${group?.group ? "bg-success/8 font-semibold text-success" : "bg-surface-2 text-muted"}`}
        data-remise={group?.group ? "active" : "possible"}
      >
        {group?.group
          ? `Remise groupe de ${GROUP_DISCOUNT_PERCENT}\u00a0% appliquée : vous économisez ${priceLabel(group.discount)} HT par mois.`
          : `Dès le deuxième établissement abonné, ${GROUP_DISCOUNT_PERCENT}\u00a0% de remise automatique sur chaque facture.`}
      </p>
    </Card>
  );
}

/** Moyen de paiement de chaque société, modifiable dans l'espace sécurisé de Stripe. */
export function Payers({ payers }: { payers: Payer[] }) {
  return (
    <Card data-moyen-paiement>
      <CardTitle hint="Enregistré chez Stripe. ALTAIR ne voit ni votre numéro de carte, ni votre IBAN.">
        Moyen de paiement
      </CardTitle>
      <ul className="space-y-3">
        {payers.map((p) => {
          const Icon = p.method?.type === "card" ? CreditCard : Landmark;
          return (
            <li key={p.id} className="rounded-tile border border-border p-4">
              <div className="flex items-center gap-3">
                <Icon className="h-5 w-5 shrink-0 text-accent" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="num text-body font-semibold">{p.method?.label ?? "Aucun moyen de paiement"}</p>
                  <p className="truncate text-meta text-muted">{p.name}</p>
                </div>
              </div>
              <ActionForm
                action={portalAction}
                hidden={{ payer: p.id }}
                submit={p.method ? "Changer" : "Ajouter"}
                pending="Ouverture…"
                className="mt-3"
                buttonClass={`${buttonClass("secondary")} w-full`}
              />
              {p.method?.type === "sepa_debit" && (
                <p className="mt-3 text-meta text-muted">
                  Vous recevez un e-mail avant chaque débit. La banque confirme en 6 jours ouvrés environ : votre accès
                  reste ouvert pendant ce temps.
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

const INVOICE: Record<InvoiceRow["state"], { label: string; tone: "success" | "info" | "danger" | "neutral" }> = {
  payee: { label: "Payée", tone: "success" },
  "en-cours": { label: "Prélèvement en cours", tone: "info" },
  "a-regler": { label: "À régler", tone: "danger" },
  annulee: { label: "Annulée", tone: "neutral" },
};

export function Invoices({ rows }: { rows: InvoiceRow[] | null }) {
  return (
    <Card data-factures>
      <CardTitle hint="Créées automatiquement et envoyées par e-mail, avec la TVA.">Mes factures</CardTitle>
      {!rows ? (
        <p className="text-sm text-muted">
          Vos factures ne s&apos;affichent pas pour le moment. Rechargez la page dans une minute.
        </p>
      ) : !rows.length ? (
        <p className="text-sm text-muted">Votre première facture apparaîtra ici le jour du premier paiement.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-3 text-sm first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <p className="break-words font-semibold">{r.place}</p>
                <p className="break-words text-meta text-muted">
                  {r.date.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
                  {r.number && ` · ${r.number}`}
                  {r.electronic && " · électronique"}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="num font-semibold">{priceLabel(r.ttc)} TTC</p>
                <Badge tone={INVOICE[r.state].tone}>{INVOICE[r.state].label}</Badge>
              </div>
              {r.pdf && (
                <a
                  href={r.pdf}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-btn border border-border hover:bg-surface-2"
                  aria-label={`Télécharger la facture ${r.number ?? ""} de ${r.place} en PDF`}
                >
                  <Download className="h-4 w-4" aria-hidden />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
