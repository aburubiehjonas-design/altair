import type { Metadata } from "next";
import Link from "next/link";
import { currentBilling, requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { PACK_LABEL, isPackCode, normalizePacks } from "@/lib/modules/packs";
import {
  LAUNCH_PLACES,
  OFFER_LABEL,
  OFFER_MONTHS,
  groupEligible,
  packsIncluded,
  priceLabel,
  quote,
  type BillingOffer,
  type PaidMonth,
} from "@/lib/billing/pricing";
import { addMonths, isLive, type BillingState } from "@/lib/billing/state";
import { paymentReady } from "@/lib/billing/stripe-client";
import { billingAccount, type BillingAccount } from "@/lib/services/billing/offer";
import { cancellationDate, establishmentCount, finishCheckout } from "@/lib/services/billing/subscription";
import { logged } from "@/lib/fallback";
import { pluriel } from "@/lib/format/pluriel";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { cancelAction, changeAction, checkoutAction, payInvoiceAction, portalAction, resumeAction } from "./actions";
import { PlanForm } from "./plan-form";

export const metadata: Metadata = { title: "Abonnement" };

const day = (d: Date) =>
  d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });

const OFFER_TEXT: Record<BillingOffer, string> = {
  lancement: `Vous faites partie des ${LAUNCH_PLACES} premiers membres : ${OFFER_MONTHS.lancement} mois offerts, tous modules compris.`,
  essai: `${OFFER_MONTHS.essai} mois offerts, tous modules compris, sans carte bancaire.`,
};

const CUT: Record<Extract<BillingState, { kind: "coupe" }>["reason"], { title: string; how: string }> = {
  "fin-gratuite": {
    title: "Votre période gratuite est terminée : l'accès est arrêté.",
    how: "Abonnez-vous pour rouvrir l'accès tout de suite",
  },
  "deja-utilisee": {
    title: "Votre société a déjà eu sa période gratuite avec un autre compte.",
    how: "Abonnez-vous pour ouvrir l'accès tout de suite, écrivez-nous si c'est une erreur",
  },
  resilie: {
    title: "Votre abonnement est terminé : l'accès est arrêté.",
    how: "Abonnez-vous pour rouvrir l'accès tout de suite",
  },
  impaye: {
    title: "Accès arrêté : une facture reste à régler.",
    how: "Réglez la facture pour rouvrir l'accès",
  },
  litige: {
    title: "Accès arrêté : un paiement a été contesté auprès de votre banque.",
    how: " pour le régler et rouvrir l'accès",
  },
};

/** Mois déjà payé d'un abonnement actif, pour annoncer le débit d'un ajout ; null pendant la période gratuite. */
function paidMonth(a: BillingAccount, now: Date): PaidMonth | null {
  const packs = (a.paidPacks ?? []).filter(isPackCode);
  if (!packs.length || !a.paidEstablishments || !a.currentPeriodEnd) return null;
  const start = addMonths(a.currentPeriodEnd, -1);
  const seconds = (from: Date) => Math.round((a.currentPeriodEnd!.getTime() - from.getTime()) / 1000);
  return {
    packs,
    establishments: a.paidEstablishments,
    leftSeconds: Math.min(seconds(now), seconds(start)),
    monthSeconds: seconds(start),
  };
}

/** Réglages › Abonnement : période gratuite, choix des modules et du paiement, factures, résiliation. */
export default async function SubscriptionPage({
  searchParams,
}: {
  searchParams: Promise<{ paiement?: string; session?: string; formule?: string }>;
}) {
  const s = await requirePage("structure.view", { arret: true });
  const sp = await searchParams;
  const owner = hasPermission(s.ctx, "structure.manage") && s.ctx.role === "owner" && s.ctx.establishmentIds === null;
  if (!owner)
    return (
      <>
        <PageHeader title="Abonnement" />
        <Alert tone="info" title="Seul le propriétaire du compte gère l'abonnement." />
      </>
    );
  // Retour de la page de paiement : état relu avant l'affichage, l'événement de Stripe peut arriver un peu après.
  const paid =
    sp.paiement === "ok" && sp.session
      ? await finishCheckout(s.ctx, sp.session).catch(logged("retour de paiement", false))
      : null;
  const [account, establishments] = await Promise.all([billingAccount(s.org.id), establishmentCount(s.org.id)]);
  const state = await currentBilling();
  if (!account || !state)
    return (
      <>
        <PageHeader title="Abonnement" />
        <Alert tone="info" title="Votre compte n'est pas concerné par l'abonnement pour le moment.">
          Vous serez prévenu par e-mail avant tout changement.
        </Alert>
      </>
    );
  const ready = paymentReady();
  const live = isLive(account.status);
  const engaged = !!account.commitmentStartedAt;
  const packs = live ? (account.packs ?? []).filter(isPackCode) : normalizePacks(s.org.modulePacks);
  const billed = account.establishments ?? establishments;
  const q = live && packs.length && billed ? quote(packs, billed, engaged, account.unitCents) : null;
  const owes = state.kind === "impaye" ? !state.dispute : state.kind === "coupe" && state.reason === "impaye";
  const disputed = state.kind === "impaye" ? state.dispute : state.kind === "coupe" && state.reason === "litige";
  // Modules retirés de la formule mais déjà payés pour le mois en cours.
  const leaving = live
    ? (account.paidPacks ?? []).filter(isPackCode).filter((p) => !packsIncluded(packs).includes(p))
    : [];
  const assistance = (
    <Link href="/assistance" className="underline">
      Écrivez à l&apos;assistance
    </Link>
  );
  const cancelOn = live && !account.cancelAt ? cancellationDate(account) : null;
  return (
    <div className="w-full max-w-2xl space-y-6" data-abonnement={state.kind}>
      <PageHeader title="Abonnement" />
      {paid === true && (
        <Alert tone="success" title="Merci, votre abonnement est enregistré.">
          Vos factures arrivent par e-mail et restent disponibles ici.
        </Alert>
      )}
      {paid === false && (
        <Alert tone="info" title="Paiement en cours de confirmation.">
          Rechargez cette page dans une minute. Un prélèvement peut demander quelques jours.
        </Alert>
      )}
      {sp.formule === "ok" && live && <Alert tone="success" title="Votre nouvelle formule est enregistrée." />}
      {sp.paiement === "abandon" && !live && (
        <Alert tone="info" title="Aucun paiement enregistré.">
          Vous pouvez reprendre quand vous voulez.
        </Alert>
      )}
      {state.kind === "coupe" && (
        <Alert tone="danger" title={CUT[state.reason].title}>
          Rien n&apos;est effacé. {disputed ? assistance : null}
          {CUT[state.reason].how}, ou{" "}
          <Link href="/administration/journal" className="underline">
            téléchargez vos données
          </Link>
          .
        </Alert>
      )}
      {state.kind === "impaye" && (
        <Alert
          tone="warning"
          title={
            state.dispute ? "Un paiement a été contesté auprès de votre banque." : "Le dernier paiement a été refusé."
          }
        >
          {state.dispute ? assistance : "Réglez la facture"} avant le {day(state.until)} pour garder l&apos;accès.
        </Alert>
      )}
      {ready && owes && (
        <Card data-facture-due>
          <CardTitle hint="Par carte bancaire, sur la page sécurisée de Stripe. L'accès rouvre dès le paiement reçu.">
            Facture à régler
          </CardTitle>
          <ActionForm action={payInvoiceAction} submit="Régler la facture" pending="Ouverture…" />
          <p className="mt-2 text-meta text-muted">
            Pensez aussi à changer votre carte ou votre IBAN ci-dessous, pour les prochains mois.
          </p>
        </Card>
      )}

      {state.kind === "gratuit" && (
        <Card data-offre={account.offer}>
          <CardTitle
            hint={OFFER_TEXT[account.offer]}
            action={<Badge tone="success">{state.daysLeft > 0 ? `${state.daysLeft} j restants` : "Prolongé"}</Badge>}
          >
            {OFFER_LABEL[account.offer]}
          </CardTitle>
          <p className="text-sm">
            {state.daysLeft > 0 ? (
              <>
                Gratuit jusqu&apos;au <strong>{day(state.until)}</strong>. Sans abonnement à cette date, l&apos;accès
                s&apos;arrête et aucun paiement n&apos;est demandé.
              </>
            ) : (
              <>Le paiement en ligne n&apos;est pas encore ouvert : votre accès gratuit continue.</>
            )}
          </p>
        </Card>
      )}

      {q && (
        <Card data-abonnement-actuel>
          <CardTitle
            hint={`${packs.map((p) => PACK_LABEL[p]).join(", ")} · ${pluriel(billed, "établissement")}`}
            action={
              account.cancelAt ? (
                <Badge tone="warning">Fin prévue</Badge>
              ) : account.pastDueSince ? (
                <Badge tone="danger">Paiement refusé</Badge>
              ) : disputed ? (
                <Badge tone="danger">Paiement contesté</Badge>
              ) : account.status === "trialing" ? (
                <Badge tone="success">Période gratuite</Badge>
              ) : (
                <Badge tone="success">Actif</Badge>
              )
            }
          >
            {priceLabel(q.ht)} HT par mois
          </CardTitle>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Avec la TVA</dt>
              <dd className="num">{priceLabel(q.ttc)} TTC par mois</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">
                {account.cancelAt
                  ? "Accès ouvert jusqu'au"
                  : account.status === "trialing"
                    ? "Premier paiement"
                    : "Prochain paiement"}
              </dt>
              <dd>
                {account.cancelAt
                  ? day(account.cancelAt)
                  : account.currentPeriodEnd
                    ? day(account.currentPeriodEnd)
                    : "Donnée manquante"}
              </dd>
            </div>
            {engaged && account.commitmentStartedAt && (
              <div>
                <dt className="text-xs text-muted">Engagement d&apos;un an depuis le</dt>
                <dd>{day(account.commitmentStartedAt)}</dd>
              </div>
            )}
            {leaving.length > 0 && account.currentPeriodEnd && (
              <div data-modules-sortants>
                <dt className="text-xs text-muted">Encore ouvert jusqu&apos;au {day(account.currentPeriodEnd)}</dt>
                <dd>{leaving.map((p) => PACK_LABEL[p]).join(", ")}</dd>
              </div>
            )}
          </dl>
        </Card>
      )}

      {!account.cancelAt && !owes && !disputed && (
        <section aria-labelledby="formule">
          <h2 id="formule" className="mb-2 text-lead font-semibold">
            {live ? "Changer de formule" : "Choisir ma formule"}
          </h2>
          {establishments === 0 ? (
            <Alert tone="info" title="Créez d'abord votre établissement dans Mes restaurants." />
          ) : (
            <PlanForm
              key={`${packs.join()}-${engaged}`}
              action={live ? changeAction : checkoutAction}
              submit={live ? "Enregistrer la formule" : "Choisir le paiement"}
              initialPacks={packs}
              establishments={establishments}
              groupOpen={engaged || groupEligible(establishments)}
              engaged={engaged}
              disabled={!ready}
              live={live}
              paidMonth={live ? paidMonth(account, new Date()) : null}
            />
          )}
          <p className="mt-2 text-meta text-muted">
            {!ready
              ? "Le paiement en ligne n'est pas encore ouvert. Rien ne vous est demandé et votre accès continue."
              : live
                ? account.status === "trialing"
                  ? "Rien n'est facturé avant la fin de votre période gratuite."
                  : "Un module ajouté se paie tout de suite, au jour près jusqu'à la fin du mois. Un module retiré reste ouvert jusqu'à la fin du mois payé."
                : state.kind === "gratuit"
                  ? `Carte bancaire ou prélèvement, sur la page sécurisée de Stripe. Premier paiement le ${day(state.until)}.`
                  : "Carte bancaire ou prélèvement, sur la page sécurisée de Stripe."}
          </p>
        </section>
      )}

      {ready && account.stripeCustomerId && (account.status || live) && (
        <Card>
          <CardTitle hint="Factures en PDF, carte bancaire, IBAN et adresse de facturation.">
            Factures et moyen de paiement
          </CardTitle>
          <ActionForm
            action={portalAction}
            submit="Ouvrir mon espace de facturation"
            pending="Ouverture…"
            buttonClass={buttonClass("secondary")}
          />
        </Card>
      )}

      {ready && live && (
        <Card data-resiliation>
          <CardTitle
            hint={
              account.cancelAt
                ? `Votre accès s'arrête le ${day(account.cancelAt)}. Aucun autre mois ne sera facturé.`
                : engaged && account.commitmentStartedAt && account.commitmentStartedAt <= new Date()
                  ? `Votre engagement court jusqu'à sa date anniversaire${cancelOn ? `, le ${day(cancelOn)}` : ""}.`
                  : `Sans engagement : votre accès reste ouvert${cancelOn ? ` jusqu'au ${day(cancelOn)}` : " jusqu'à la fin du mois payé"}.`
            }
          >
            {account.cancelAt ? "Résiliation prévue" : "Résilier"}
          </CardTitle>
          {account.cancelAt ? (
            <ActionForm action={resumeAction} submit="Garder mon abonnement" pending="Un instant…" />
          ) : (
            <ActionForm
              action={cancelAction}
              submit="Résilier mon abonnement"
              pending="Un instant…"
              buttonClass={buttonClass("secondary")}
              confirm={`Résilier votre abonnement${cancelOn ? ` au ${day(cancelOn)}` : ""} ? Vos données restent récupérables ensuite.`}
            />
          )}
        </Card>
      )}
      <p className="text-meta text-muted">
        Prix hors taxes, TVA de 20 % en plus.{" "}
        <Link href="/cgu" className="underline">
          Conditions d&apos;utilisation
        </Link>
      </p>
    </div>
  );
}
