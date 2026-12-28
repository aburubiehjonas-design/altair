import { offerShown } from "@/lib/billing/switch";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { dayFr, parisDay } from "@/lib/billing/calendar";
import {
  LAUNCH_PLACES,
  OFFER_LABEL,
  OFFER_MONTHS,
  centsLabel,
  monthQuote,
  priceLabel,
  type BillingOffer,
} from "@/lib/billing/pricing";
import { addMonths, type BillingState } from "@/lib/billing/state";
import { canSubscribe, memberBilling } from "@/lib/services/billing/subscription";
import { monthlyHt } from "@/lib/services/billing/billing-admin";
import { ReserveAuRestaurant } from "@/components/admin/reserve-au-restaurant";
import { SettingsPage } from "@/components/ui/settings-list";
import { pluriel } from "@/lib/format/pluriel";
import { Alert, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { BankAccounts, Hero, Invoices, Places, ToPay } from "./sections";
import { SignForm } from "./sign-form";

export const metadata: Metadata = { title: "Abonnement" };

const OFFER_TEXT: Record<BillingOffer, string> = {
  lancement: `Vous faites partie des ${LAUNCH_PLACES} premiers membres : ${OFFER_MONTHS.lancement} mois offerts, tous modules compris.`,
  essai: `${OFFER_MONTHS.essai} mois offerts, tous modules compris, sans donner votre compte bancaire.`,
};

const CUT: Record<Extract<BillingState, { kind: "coupe" }>["reason"], { title: string; how: string }> = {
  "fin-gratuite": {
    title: "Votre période gratuite est terminée : l'accès est fermé.",
    how: "Abonnez-vous pour rouvrir l'accès",
  },
  "deja-utilisee": {
    title: "Votre société a déjà eu sa période gratuite avec un autre compte.",
    how: "Abonnez-vous pour ouvrir l'accès, ou écrivez-nous si c'est une erreur",
  },
  resilie: {
    title: "Votre abonnement est terminé : l'accès est fermé.",
    how: "Abonnez-vous pour rouvrir l'accès",
  },
  impaye: {
    title: "Accès fermé : une facture reste à régler.",
    how: "Réglez la facture pour rouvrir l'accès",
  },
  etablissement: {
    title: "Accès fermé : un restaurant n'a pas d'abonnement.",
    how: "Abonnez-le ci-dessous, ou supprimez-le s'il ne sert pas, pour rouvrir l'accès",
  },
};

const day = (d: Date) => dayFr(parisDay(d));
/** Dernier jour gratuit : la veille du premier jour payant. */
const lastDay = (until: Date) => day(new Date(until.getTime() - 1));
const Notice = ({ title, children }: { title: string; children?: React.ReactNode }) => (
  <>
    <PageHeader title="Abonnement" />
    <SettingsPage>
      <Alert tone="info" title={title}>
        {children}
      </Alert>
    </SettingsPage>
  </>
);

/** Réglages › Abonnement : période gratuite, signature en ligne, factures, compte prélevé, arrêt. */
export default async function SubscriptionPage({ searchParams }: { searchParams: Promise<{ signe?: string }> }) {
  const s = await requirePage("structure.view", { arret: true });
  if (!offerShown()) notFound();
  // Règle des stores : ni prix, ni achat dans l'application.
  if (storeAppFromUserAgent((await headers()).get("user-agent")))
    return <Notice title="L'abonnement se gère sur le site, depuis un navigateur." />;
  if (!hasPermission(s.ctx, "structure.manage") || !canSubscribe(s.ctx))
    return <Notice title="Seul le propriétaire du compte gère l'abonnement." />;
  const now = new Date();
  const b = await memberBilling(s.ctx, s.user.email, now);
  if (!b)
    return (
      <Notice title="Votre compte n'est pas concerné par l'abonnement pour le moment.">
        Vous serez prévenu par e-mail avant tout changement.
      </Notice>
    );
  const { account, state, live, offer, contract, owed } = b;
  const signed = (await searchParams).signe;
  const ht = monthlyHt(live);
  const next = b.invoices.find((i) => i.status === "a-prelever" || i.status === "en-banque");
  const start = addMonths(account.freeUntil, -OFFER_MONTHS[account.offer]).getTime();
  const gone = Math.round(((now.getTime() - start) / (account.freeUntil.getTime() - start)) * 100);
  const starts = live.map((x) => x.startsOn).sort()[0];
  const free = !!starts && starts > parisDay(now);
  return (
    <div className="w-full max-w-5xl space-y-6" data-abonnement={state.kind}>
      <PageHeader title="Abonnement" />
      <ReserveAuRestaurant assistance={!!s.assistance} className="space-y-6">
        {signed && live.length > 0 && (
          <Alert tone="success" title="Merci, votre abonnement est signé.">
            {owed.length
              ? "Il reste le premier paiement à faire par virement, juste en dessous. Le document signé et la facture arrivent par e-mail."
              : "Vous n'avez plus rien à faire. Le document signé arrive par e-mail, et chaque facture vous prévient avant le prélèvement."}
          </Alert>
        )}
        {state.kind === "coupe" && (
          <Alert tone="danger" title={CUT[state.reason].title}>
            Rien n&apos;est effacé. {CUT[state.reason].how}, ou{" "}
            <Link href="/administration/journal" className="underline">
              téléchargez vos données
            </Link>
            .
          </Alert>
        )}
        {state.kind === "impaye" && (
          <Alert
            tone="warning"
            title={state.why === "facture" ? "Une facture est à régler." : "Un restaurant n'a pas encore d'abonnement."}
          >
            {state.why === "etablissement" && "Abonnez-le, ou supprimez-le s'il ne sert pas. "}
            Sans cela, l&apos;accès de votre équipe se ferme le {day(state.until)}.
          </Alert>
        )}
        {b.payTo && <ToPay owed={owed} iban={b.payTo} />}

        {live.length > 0 ? (
          <Hero
            label="Mon abonnement"
            badge={free ? "Période gratuite" : state.kind === "abonne" ? "À jour" : "À compléter"}
            title={centsLabel(ht).replace(",00", "")}
            unit="HT par mois"
            text={`Tous les modules pour ${pluriel(live.length, "restaurant")}. Chaque mois se paie d'avance, par prélèvement.`}
            facts={[
              ["Premier jour payant", dayFr(starts!)],
              ["Prochain prélèvement", next ? `${centsLabel(next.ttcCents)} le ${dayFr(next.dueOn)}` : "Le 15 du mois"],
              ["Engagement", `Jusqu'au ${dayFr(live.map((x) => x.engagedUntil).sort()[0]!)}`],
            ]}
          />
        ) : (
          state.kind === "gratuit" && (
            <Hero
              label={OFFER_LABEL[account.offer]}
              badge="Gratuit"
              title={String(state.daysLeft)}
              unit={state.daysLeft > 1 ? "jours gratuits restants" : "jour gratuit restant"}
              text={OFFER_TEXT[account.offer]}
              progress={Math.min(100, Math.max(2, gone))}
              facts={[
                ["Gratuit jusqu'au", `${lastDay(state.until)} compris`],
                ["Ensuite", `${priceLabel(monthQuote().ht)} HT par mois et par restaurant`],
                ["Sans abonnement", "L'accès se ferme, rien n'est prélevé"],
              ]}
            />
          )
        )}

        {b.blockedByDebt && !live.length ? (
          <Alert tone="warning" title="Nous devons vérifier un point avant d'abonner cette société.">
            <Link href="/assistance" className="underline">
              Écrivez à l&apos;assistance
            </Link>{" "}
            pour vous abonner.
          </Alert>
        ) : offer && contract ? (
          <Card data-souscription>
            <CardTitle
              hint={
                live.length
                  ? "Les mêmes conditions que pour vos autres restaurants."
                  : "Deux minutes, avec votre IBAN. Aucun papier à renvoyer."
              }
            >
              {live.length ? `Abonner ${offer.places.map((p) => p.name).join(", ")}` : "M'abonner"}
            </CardTitle>
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="space-y-3 text-sm">
                <p>
                  <span className="num text-3xl font-bold">{priceLabel(monthQuote(offer.group).ht)}</span>{" "}
                  <span className="text-muted">HT par mois et par restaurant</span>
                </p>
                <p className="text-muted">
                  Soit {centsLabel(offer.monthTtcCents)} TTC. Tous les modules, pour toute votre équipe.
                </p>
                <ul className="space-y-2">
                  {offer.places.map((p) => (
                    <li key={p.id} className="rounded-tile bg-surface-2 px-4 py-3">
                      <p className="font-semibold">{p.name}</p>
                      <p className="text-muted">
                        Premier paiement de {centsLabel(p.firstTtcCents)} TTC{" "}
                        {offer.first.by === "prelevement"
                          ? `prélevé vers le ${dayFr(offer.first.collectOn)}`
                          : "par virement, dès la signature"}
                        , du {dayFr(p.from)} au {dayFr(p.to)}.
                      </p>
                    </li>
                  ))}
                </ul>
                <ul className="list-disc space-y-1 pl-5 text-muted">
                  <li>
                    Engagement d&apos;un an, jusqu&apos;au {dayFr(offer.places[0]!.engagedUntil)}, puis repris pour un
                    an.
                  </li>
                  <li>Un e-mail deux mois avant la fin ; arrêt en un bouton jusqu&apos;à un mois avant.</li>
                  <li>Chaque mois se paie d&apos;avance. Sans paiement, l&apos;accès se ferme.</li>
                </ul>
              </div>
              <SignForm key={contract.terms} offer={offer} sections={contract.sections} terms={contract.terms} />
            </div>
          </Card>
        ) : !b.places.length ? (
          <Alert tone="info" title="Créez d'abord votre restaurant dans Mes restaurants." />
        ) : !b.open ? (
          <p className="text-sm text-muted">
            Les abonnements ne sont pas encore ouverts. Rien ne vous est demandé et votre accès continue.
          </p>
        ) : null}

        {live.length > 0 && (
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Places places={b.places} live={live} reminders={account.reminders} today={parisDay(now)} />
            <BankAccounts mandates={b.mandates} />
          </div>
        )}
        {(live.length > 0 || b.invoices.length > 0) && <Invoices rows={b.invoices} />}
      </ReserveAuRestaurant>
    </div>
  );
}
