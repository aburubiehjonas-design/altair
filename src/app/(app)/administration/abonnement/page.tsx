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
  priceLabel,
  quote,
  type BillingOffer,
} from "@/lib/billing/pricing";
import { isLive } from "@/lib/billing/state";
import { paymentReady } from "@/lib/billing/stripe-client";
import { billingAccount } from "@/lib/services/billing/offer";
import { cancellationDate, establishmentCount, finishCheckout } from "@/lib/services/billing/subscription";
import { logged } from "@/lib/fallback";
import { pluriel } from "@/lib/format/pluriel";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { cancelAction, changeAction, checkoutAction, portalAction, resumeAction } from "./actions";
import { PlanForm } from "./plan-form";

export const metadata: Metadata = { title: "Abonnement" };

const day = (d: Date) =>
  d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });

const OFFER_TEXT: Record<BillingOffer, string> = {
  lancement: `Vous faites partie des ${LAUNCH_PLACES} premiers membres : ${OFFER_MONTHS.lancement} mois offerts, tous modules compris.`,
  essai: `${OFFER_MONTHS.essai} mois offerts, tous modules compris, sans carte bancaire.`,
};

/** Réglages › Abonnement : période gratuite, choix des modules et du paiement, factures, résiliation. */
export default async function SubscriptionPage({
  searchParams,
}: {
  searchParams: Promise<{ paiement?: string; session?: string }>;
}) {
  const s = await requirePage("structure.view");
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
  const q = live && packs.length && billed ? quote(packs, billed, engaged) : null;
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
      {sp.paiement === "abandon" && !live && (
        <Alert tone="info" title="Aucun paiement enregistré.">
          Vous pouvez reprendre quand vous voulez.
        </Alert>
      )}
      {state.kind === "coupe" && (
        <Alert
          tone="danger"
          title={
            state.reason === "impaye"
              ? "Accès arrêté : une facture reste à régler."
              : state.reason === "resilie"
                ? "Votre abonnement est terminé : l'accès est arrêté."
                : "Votre période gratuite est terminée : l'accès est arrêté."
          }
        >
          Rien n&apos;est effacé. {state.reason === "impaye" ? "Réglez la facture" : "Abonnez-vous"} pour rouvrir
          l&apos;accès tout de suite, ou{" "}
          <Link href="/administration/journal" className="underline">
            téléchargez vos données
          </Link>
          .
        </Alert>
      )}
      {state.kind === "impaye" && (
        <Alert tone="warning" title="Le dernier paiement a été refusé.">
          Mettez à jour votre carte ou votre IBAN avant le {day(state.until)} pour garder l&apos;accès.
        </Alert>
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
          </dl>
        </Card>
      )}

      {!account.cancelAt && account.status !== "unpaid" && account.status !== "past_due" && (
        <section aria-labelledby="formule">
          <h2 id="formule" className="mb-2 text-lead font-semibold">
            {live ? "Changer de formule" : "Choisir ma formule"}
          </h2>
          {establishments === 0 ? (
            <Alert tone="info" title="Créez d'abord votre établissement dans Mes restaurants." />
          ) : (
            <PlanForm
              action={live ? changeAction : checkoutAction}
              submit={live ? "Enregistrer la formule" : "Choisir le paiement"}
              initialPacks={packs}
              establishments={establishments}
              groupOpen={engaged || groupEligible(establishments)}
              engaged={engaged}
              disabled={!ready}
              {...(live ? { confirm: "Appliquer cette formule dès maintenant ?" } : {})}
            />
          )}
          <p className="mt-2 text-meta text-muted">
            {!ready
              ? "Le paiement en ligne n'est pas encore ouvert. Rien ne vous est demandé et votre accès continue."
              : live
                ? "Le mois en cours est ajusté au jour près sur la prochaine facture."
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
