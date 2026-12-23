import type { Metadata } from "next";
import Link from "next/link";
import { currentBilling, requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { PACK_LABEL, isPackCode, normalizePacks } from "@/lib/modules/packs";
import {
  LAUNCH_PLACES,
  OFFER_LABEL,
  OFFER_MONTHS,
  packsIncluded,
  priceLabel,
  quote,
  type BillingOffer,
  type PaidMonth,
} from "@/lib/billing/pricing";
import { addMonths, isLive, type BillingState } from "@/lib/billing/state";
import { paymentReady } from "@/lib/billing/stripe-client";
import { billingAccount, type BillingAccount } from "@/lib/services/billing/offer";
import { finishCheckout, recentInvoices } from "@/lib/services/billing/subscription";
import { linesOf, payersOf, placesOf, uncovered } from "@/lib/services/billing/subscription-sync";
import { db } from "@/lib/db/pool";
import { isValidSiren } from "@/lib/structure/identifiers";
import { logged } from "@/lib/fallback";
import { pluriel } from "@/lib/format/pluriel";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { cancelAction, changeAction, checkoutAction, payInvoiceAction, resumeAction } from "./actions";
import { MethodChoice, PlanForm } from "./plan-form";
import { Hero, Invoices, Payers, Places, day } from "./sections";

export const metadata: Metadata = { title: "Abonnement" };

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
  etablissement: {
    title: "Accès arrêté : un établissement n'a pas d'abonnement.",
    how: "Ajoutez le paiement de sa société pour rouvrir l'accès",
  },
  litige: {
    title: "Accès arrêté : un paiement a été contesté auprès de votre banque.",
    how: " pour le régler et rouvrir l'accès",
  },
};

/** Mois déjà payé d'un abonnement actif, pour annoncer le débit d'un ajout ; null pendant la période gratuite. */
function paidMonth(a: BillingAccount, now: Date): PaidMonth | null {
  const packs = (a.paidPacks ?? []).filter(isPackCode);
  if (!packs.length || !a.currentPeriodEnd) return null;
  const start = addMonths(a.currentPeriodEnd, -1);
  const seconds = (from: Date) => Math.round((a.currentPeriodEnd!.getTime() - from.getTime()) / 1000);
  return {
    packs,
    leftSeconds: Math.min(seconds(now), seconds(start)),
    monthSeconds: seconds(start),
  };
}

const sirenProblem = (p: { siren: string | null; company: string }) =>
  p.siren ? `Le SIREN de ${p.company} n'est pas valide.` : `Il manque le SIREN de ${p.company}.`;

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
    sp.paiement === "ok" && !sp.session
      ? true
      : sp.paiement === "ok" && sp.session
        ? await finishCheckout(s.ctx, sp.session).catch(logged("retour de paiement", false))
        : null;
  const org = s.org.id;
  const [account, places, payers, lines, state] = await Promise.all([
    billingAccount(org),
    placesOf(db, org),
    payersOf(db, org),
    linesOf(db, org),
    currentBilling(),
  ]);
  if (!account || !state)
    return (
      <>
        <PageHeader title="Abonnement" />
        <Alert tone="info" title="Votre compte n'est pas concerné par l'abonnement pour le moment.">
          Vous serez prévenu par e-mail avant tout changement.
        </Alert>
      </>
    );
  const now = new Date();
  const ready = paymentReady();
  const live = isLive(account.status);
  const trial = account.status === "trialing";
  const packs = live ? (account.packs ?? []).filter(isPackCode) : normalizePacks(s.org.modulePacks);
  const billed = account.establishments ?? places.length;
  const q = live && packs.length && billed ? quote(packs, billed, undefined, account.unitCents) : null;
  const why = state.kind === "impaye" ? state.why : state.kind === "coupe" ? state.reason : null;
  const owes = why === "refus" || why === "impaye";
  const disputed = why === "litige";
  // Premier débit refusé ou à valider auprès de la banque : sa facture se règle à part.
  const toValidate = lines.some((l) => l.status === "incomplete");
  const missing = live ? uncovered(places, lines) : [];
  const next = missing.find((p) => !payers.some((x) => x.companyId === p.companyId && x.method));
  const noSiren = (live ? missing : places).find((p) => !isValidSiren(p.siren));
  const known = places.every((p) => payers.some((x) => x.companyId === p.companyId && x.method));
  // Modules retirés de la formule mais déjà payés pour le mois en cours.
  const leaving = live
    ? (account.paidPacks ?? []).filter(isPackCode).filter((p) => !packsIncluded(packs).includes(p))
    : [];
  const invoices =
    ready && payers.length && account.status ? await recentInvoices(s.ctx).catch(logged("factures", null)) : null;
  const assistance = (
    <Link href="/assistance" className="underline">
      Écrivez à l&apos;assistance
    </Link>
  );
  const start = addMonths(account.freeUntil, -OFFER_MONTHS[account.offer]).getTime();
  const gone = Math.round(((now.getTime() - start) / (account.freeUntil.getTime() - start)) * 100);
  const progress = Math.min(100, Math.max(2, gone));
  const plan =
    !account.cancelAt && !owes && !disputed && !toValidate ? (
      <section aria-label="Modules et prix">
        {places.length === 0 ? (
          <Alert tone="info" title="Créez d'abord votre établissement dans Mes restaurants." />
        ) : (
          <div className="space-y-6">
            {noSiren && !live && (
              <Alert tone="info" title={sirenProblem(noSiren)}>
                Il est obligatoire sur vos factures.{" "}
                <Link href="/administration" className="underline">
                  {noSiren.siren ? "Corrigez-le" : "Ajoutez-le"} dans Mes restaurants
                </Link>
                , puis revenez ici pour vous abonner.
              </Alert>
            )}
            <PlanForm
              key={packs.join()}
              action={live ? changeAction : checkoutAction}
              initialPacks={packs}
              establishments={live ? billed : places.length}
              firstPayment={account.freeUntil > now ? `le ${day(account.freeUntil)}` : "aujourd'hui"}
              companies={live ? 1 : new Set(places.map((p) => p.companyId)).size}
              savedMethod={known ? payers.map((p) => p.method!.label).join(", ") : null}
              disabled={!ready || (!live && !!noSiren)}
              live={live}
              paidMonth={live ? paidMonth(account, now) : null}
            />
          </div>
        )}
        {!ready && (
          <p className="mt-3 text-meta text-muted">
            Le paiement en ligne n&apos;est pas encore ouvert. Rien ne vous est demandé et votre accès continue.
          </p>
        )}
      </section>
    ) : null;
  return (
    <div className="w-full max-w-5xl space-y-6" data-abonnement={state.kind}>
      <PageHeader title="Abonnement" />
      {paid === true && live && (
        <Alert tone="success" title="Merci, votre abonnement est enregistré.">
          {next
            ? `Il reste ${next.company} à compléter, juste en dessous.`
            : "Vos factures arrivent par e-mail et restent disponibles ici."}
        </Alert>
      )}
      {paid === false && !toValidate && (
        <Alert tone="info" title="Paiement en cours de confirmation.">
          Rechargez cette page dans une minute.
        </Alert>
      )}
      {sp.formule === "ok" && live && <Alert tone="success" title="Vos nouveaux modules sont enregistrés." />}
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
      {state.kind === "impaye" && state.why !== "etablissement" && (
        <Alert
          tone="warning"
          title={disputed ? "Un paiement a été contesté auprès de votre banque." : "Le dernier paiement a été refusé."}
        >
          {disputed ? assistance : "Réglez la facture"} avant le {day(state.until)} pour garder l&apos;accès.
        </Alert>
      )}
      {ready && (owes || toValidate) && (
        <Card data-facture-due>
          <CardTitle hint="Sur la page sécurisée de Stripe. Par carte, c'est réglé tout de suite ; par prélèvement, la banque répond en 6 jours ouvrés environ.">
            {owes ? "Facture à régler" : "Votre banque n'a pas encore validé le paiement"}
          </CardTitle>
          <ActionForm action={payInvoiceAction} submit="Régler la facture" pending="Ouverture…" />
          <p className="mt-2 text-meta text-muted">
            Si votre carte ou votre IBAN a changé, mettez-le aussi à jour ci-dessous pour les prochains mois.
          </p>
        </Card>
      )}

      {q ? (
        <Hero
          label="Mon abonnement"
          badge={
            account.cancelAt
              ? "Fin prévue"
              : owes
                ? "Paiement refusé"
                : disputed
                  ? "Paiement contesté"
                  : trial
                    ? "Période gratuite"
                    : "Actif"
          }
          title={priceLabel(q.ht)}
          unit="HT par mois"
          text={
            <>
              Soit {priceLabel(q.ttc)} TTC pour {pluriel(billed, "établissement")}.
            </>
          }
          facts={[
            [
              account.cancelAt ? "Accès ouvert jusqu'au" : trial ? "Premier paiement" : "Prochain paiement",
              account.cancelAt || account.currentPeriodEnd
                ? day((account.cancelAt ?? account.currentPeriodEnd)!)
                : "Donnée manquante",
            ],
            [
              "Modules",
              packsIncluded(packs)
                .map((p) => PACK_LABEL[p])
                .join(", "),
            ],
            leaving.length && account.currentPeriodEnd
              ? [
                  `Encore ouvert jusqu'au ${day(account.currentPeriodEnd)}`,
                  <span key="s" data-modules-sortants>
                    {leaving.map((p) => PACK_LABEL[p]).join(", ")}
                  </span>,
                ]
              : ["Engagement", "Aucun"],
          ]}
        />
      ) : (
        state.kind === "gratuit" && (
          <Hero
            label={OFFER_LABEL[account.offer]}
            badge={state.daysLeft > 0 ? "Gratuit" : "Prolongé"}
            title={state.daysLeft > 0 ? String(state.daysLeft) : "Gratuit"}
            {...(state.daysLeft > 0
              ? { unit: state.daysLeft > 1 ? "jours gratuits restants" : "jour gratuit restant", progress }
              : {})}
            text={
              state.daysLeft > 0
                ? OFFER_TEXT[account.offer]
                : "Le paiement en ligne n'est pas encore ouvert : votre accès gratuit continue."
            }
            facts={
              state.daysLeft > 0
                ? [
                    ["Gratuit jusqu'au", day(state.until)],
                    ["Aujourd'hui", "Rien à payer"],
                    ["Sans abonnement à cette date", "L'accès s'arrête, sans débit"],
                  ]
                : [["Aujourd'hui", "Rien à payer"]]
            }
          />
        )
      )}

      {live && missing.length > 0 && !owes && !disputed && (
        <Card className="border-warning/40" data-sans-abonnement>
          <CardTitle
            hint={
              state.kind === "impaye"
                ? `À compléter avant le ${day(state.until)} pour garder l'accès. Vous n'utilisez plus cet établissement ? Supprimez-le dans Mes restaurants.`
                : "Chaque établissement a son abonnement et sa facture."
            }
          >
            {missing.map((p) => p.name).join(", ")} : abonnement à compléter
          </CardTitle>
          {account.cancelAt ? (
            <p className="text-sm">Annulez d&apos;abord la résiliation, en bas de cette page.</p>
          ) : (
            ready &&
            !toValidate &&
            (noSiren ? (
              <p className="text-sm">
                {sirenProblem(noSiren)} Il est obligatoire sur la facture.{" "}
                <Link href="/administration" className="underline">
                  {noSiren.siren ? "Corrigez-le" : "Ajoutez-le"} dans Mes restaurants
                </Link>
                .
              </p>
            ) : (
              <ActionForm
                action={checkoutAction}
                hidden={{ packs: packs.join() }}
                submit={next ? `Ajouter le paiement de ${next.company}` : "Abonner maintenant"}
                pending="Un instant…"
                {...(next
                  ? {}
                  : { confirm: "Abonner cet établissement avec le moyen de paiement de sa société, dès maintenant ?" })}
              >
                {next && <MethodChoice />}
              </ActionForm>
            ))
          )}
        </Card>
      )}

      {!live && plan}
      {(live || places.length > 1) && (
        <div className={live && payers.length ? "grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]" : ""}>
          <div className="min-w-0 space-y-5">
            <Places places={places} lines={live ? lines : null} group={q} />
            {live && <Invoices rows={invoices} />}
          </div>
          {live && ready && payers.length > 0 && <Payers payers={payers} />}
        </div>
      )}
      {!live && ready && payers.length > 0 && account.status && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Invoices rows={invoices} />
          <Payers payers={payers} />
        </div>
      )}
      {live && plan}

      {ready && live && (
        <Card data-resiliation>
          <CardTitle
            hint={
              account.cancelAt
                ? `Votre accès s'arrête le ${day(account.cancelAt)}. Aucun autre mois ne sera facturé.`
                : `Sans engagement : votre accès reste ouvert${account.currentPeriodEnd ? ` jusqu'au ${day(account.currentPeriodEnd)}` : " jusqu'à la fin du mois payé"}.`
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
              confirm={`Résilier votre abonnement${account.currentPeriodEnd ? ` au ${day(account.currentPeriodEnd)}` : ""} pour tous vos établissements ? Vos données restent récupérables ensuite.`}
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
