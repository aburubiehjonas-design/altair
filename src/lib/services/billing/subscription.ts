/** Abonnement côté membre : ce qu'il va signer, sa signature, son compte bancaire, l'arrêt, ses factures. */
import { offerShown } from "@/lib/billing/switch";
import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gt, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { noticeOwners } from "@/lib/services/account/owner-notices";
import { tellTeam } from "@/lib/services/platform/team-notice";
import { writeAudit } from "@/lib/services/core/audit";
import { isValidSiren } from "@/lib/structure/identifiers";
import { checkIban } from "@/lib/billing/sepa";
import {
  ADDED_PLACE_DAYS,
  commitmentEnd,
  dayFr,
  firstBilling,
  parisDay,
  renewedUntil,
  stopLimit,
  type FirstBilling,
} from "@/lib/billing/calendar";
import { contractSections, contractText, type ContractInput, type Section } from "@/lib/billing/contract";
import { PRICE_CENTS, groupEligible, monthQuote, periodQuote, quoteCents } from "@/lib/billing/pricing";
import { MARK } from "@/lib/billing/state";
import {
  BillingError,
  accountWithState,
  coversDay,
  liveSubscriptions,
  placesOf,
  raiseAlert,
  uncovered,
  withAccount,
  type BillingAccount,
  type Place,
  type Subscription,
  type Tx,
} from "./accounts";
import {
  activeMandate,
  activeMandates,
  byTransferOnly,
  invoicesOf,
  issueInvoice,
  owedBy,
  settleAccess,
  type Invoice,
  type Mandate,
} from "./invoices";
import { creditor } from "./settings";
import { formerDebts } from "./trials";

const S = schema.billingSubscriptions;
const M = schema.billingMandates;
const B = schema.billingAccounts;

/** Seul le propriétaire engage sa société : ni un gérant, ni l'équipe ALTAIR en assistance. */
export const canSubscribe = (ctx: AccessContext) => ctx.role === "owner" && ctx.establishmentIds === null;
function guard(ctx: AccessContext) {
  assertPermission(ctx, "structure.manage");
  if (!canSubscribe(ctx)) throw new PermissionDeniedError("structure.manage");
  assertNotAssistance((m) => new BillingError(m));
}

export type Debtor = ContractInput["debtor"] & { email: string };

/** Coordonnées déjà connues de la société, à compléter par le membre s'il en manque. */
async function debtorOf(dbx: DB | Tx, organizationId: string, place: Place, email: string): Promise<Debtor> {
  const known = await activeMandate(dbx, organizationId, place.companyId);
  if (known)
    return {
      name: place.company,
      siren: place.siren ?? known.siren,
      address: known.address,
      postalCode: known.postalCode,
      city: known.city,
      email: known.email,
    };
  return {
    name: place.company,
    siren: isValidSiren(place.siren) ? place.siren! : "",
    address: place.address ?? "",
    postalCode: place.postalCode ?? "",
    city: place.city ?? "",
    email,
  };
}

export type Offer = {
  companyId: string;
  debtor: Debtor;
  places: { id: string; name: string; from: string; to: string; firstTtcCents: number; engagedUntil: string }[];
  first: FirstBilling;
  group: boolean;
  monthTtcCents: number;
  /** Compte bancaire déjà connu : le membre peut le garder sans le retaper. */
  knownIban: string | null;
};

/** Ce que le membre signerait aujourd'hui pour cette société : ses restaurants sans abonnement, dates et montants. */
function offerFor(
  companyId: string,
  all: Place[],
  live: Subscription[],
  account: BillingAccount,
  mandate: Mandate | null,
  debtor: Debtor,
  now: Date,
): Offer {
  const mine = uncovered(all, live).filter((p) => p.companyId === companyId);
  const first = firstBilling(parisDay(now), parisDay(account.freeUntil));
  const group = groupEligible(live.filter(coversDay(first.from)).length + mine.length);
  if (mandate && byTransferOnly(mandate)) first.by = "virement";
  return {
    companyId,
    debtor,
    first,
    group,
    monthTtcCents: quoteCents(monthQuote(group)).ttc,
    knownIban: mandate?.ibanLast4 ?? null,
    places: mine.map((p) => ({
      id: p.id,
      name: p.name,
      from: first.from,
      to: first.to,
      firstTtcCents: quoteCents(periodQuote(first.from, first.to, group)).ttc,
      engagedUntil: commitmentEnd(first.from),
    })),
  };
}

const BLANK_RUM = "attribuée à la signature et envoyée avec ce document";
const BLANK_IBAN = "celui que vous indiquez dans le formulaire";

/** Texte montré avant la signature, et son empreinte : une date ou un prix qui change entre-temps se relit. */
export function preview(o: Offer, creditorId: string): { sections: Section[]; terms: string } {
  const input: ContractInput = {
    debtor: { name: "", siren: "", address: "", postalCode: "", city: "" },
    iban: BLANK_IBAN,
    rum: BLANK_RUM,
    creditorId,
    places: o.places,
    priceCents: PRICE_CENTS,
    group: o.group,
  };
  return {
    sections: contractSections({ ...input, debtor: o.debtor }).map((s) => ({
      ...s,
      items: s.items.map((i) =>
        i.startsWith("Débiteur : ") ? `Débiteur : ${o.debtor.name}, avec le SIREN et l'adresse du formulaire` : i,
      ),
    })),
    terms: createHash("sha256").update(contractText(input)).digest("hex"),
  };
}

/** Tout ce qu'affiche Réglages › Abonnement ; null : compte pas concerné. */
export async function memberBilling(ctx: AccessContext, email: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "structure.manage");
  if (!canSubscribe(ctx)) throw new PermissionDeniedError("structure.manage");
  const org = ctx.organizationId;
  const known = await accountWithState(org, now, dbx);
  if (!known) return null;
  const { account, state } = known;
  const [live, places, mandates, invoices, owed, editor] = await Promise.all([
    liveSubscriptions(dbx, org, now),
    placesOf(dbx, org),
    activeMandates(dbx, org),
    invoicesOf(dbx, org),
    owedBy(dbx, org),
    creditor(dbx),
  ]);
  const missing = uncovered(places, live);
  const next = missing[0];
  const debt = !!account.reminders[MARK.debt] && !account.reminders[MARK.debtAllowed];
  const offer =
    next && editor
      ? offerFor(
          next.companyId,
          places,
          live,
          account,
          mandates.find((m) => m.companyId === next.companyId) ?? null,
          await debtorOf(dbx, org, next, email),
          now,
        )
      : null;
  return {
    account,
    state,
    live,
    places,
    missing,
    mandates,
    invoices,
    owed,
    offer,
    contract: offer && editor ? preview(offer, editor.creditorId) : null,
    /** Compte où virer une facture à régler. */
    payTo: editor && owed.length ? editor.iban : null,
    open: !!editor,
    // Relu à chaque fois : une fois l'ancienne facture réglée, l'abonnement est de nouveau possible.
    blockedByDebt: debt && (await withoutTenant(() => formerDebts(dbx, org))).length > 0,
  };
}

export type SignInput = {
  companyId: string;
  iban: string;
  siren: string;
  address: string;
  postalCode: string;
  city: string;
  email: string;
  accepted: boolean;
  terms: string;
};
type Meta = { ip: string | null; userAgent: string | null };

const newRum = (day: string) => `ALT${day.replaceAll("-", "")}${randomBytes(5).toString("hex").toUpperCase()}`;

/** Coordonnées relues : elles vont sur le mandat et sur chaque facture. */
function readDebtor(name: string, i: SignInput): Debtor {
  const line = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);
  const d: Debtor = {
    name,
    siren: i.siren.replace(/\D/g, ""),
    address: line(i.address, 120),
    postalCode: i.postalCode.replace(/\s/g, ""),
    city: line(i.city, 80),
    email: i.email.trim().toLowerCase(),
  };
  if (!isValidSiren(d.siren)) throw new BillingError("Ce SIREN n'est pas bon : ce sont les 9 chiffres de votre Kbis.");
  if (d.address.length < 4 || d.city.length < 2) throw new BillingError("Complétez l'adresse de votre société.");
  if (!/^\d{5}$/.test(d.postalCode)) throw new BillingError("Le code postal a 5 chiffres.");
  // Outre-mer : autre taux de TVA, autre facture.
  if (/^9[78]/.test(d.postalCode))
    throw new BillingError("Pour une société d'outre-mer, la TVA est différente : écrivez-nous pour vous abonner.");
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(d.email) || d.email.length > 200)
    throw new BillingError("Cette adresse e-mail n'est pas bonne.");
  return d;
}

/** Documents signés par un compte en 24 heures au plus : chacun part par e-mail, à une adresse tapée librement (C13-165). */
export const MAX_SIGNATURES_A_DAY = 10;

/** Enregistre un mandat signé, ferme le précédent et prévient les propriétaires. */
async function saveMandate(
  tx: Tx,
  ctx: AccessContext,
  a: {
    companyId: string;
    debtor: Debtor;
    iban: string;
    refusals: number;
    contract: Omit<ContractInput, "debtor" | "iban" | "rum">;
  },
  signer: string,
  meta: Meta,
  now: Date,
): Promise<Mandate> {
  const [recent] = await tx
    .select({ n: count() })
    .from(M)
    .where(and(eq(M.organizationId, ctx.organizationId), gt(M.signedAt, new Date(now.getTime() - 86_400_000))));
  if ((recent?.n ?? 0) >= MAX_SIGNATURES_A_DAY)
    throw new BillingError("Trop de documents signés aujourd'hui. Réessayez demain, ou écrivez à l'assistance.");
  const rum = newRum(parisDay(now));
  const text = contractText({
    ...a.contract,
    debtor: a.debtor,
    iban: a.iban.replace(/(.{4})/g, "$1 ").trim(),
    rum,
  });
  await tx
    .update(M)
    .set({ endedAt: now })
    .where(and(eq(M.organizationId, ctx.organizationId), eq(M.companyId, a.companyId), isNull(M.endedAt)));
  const [m] = await tx
    .insert(M)
    .values({
      organizationId: ctx.organizationId,
      companyId: a.companyId,
      rum,
      debtorName: a.debtor.name,
      siren: a.debtor.siren,
      address: a.debtor.address,
      postalCode: a.debtor.postalCode,
      city: a.debtor.city,
      email: a.debtor.email,
      ibanEnc: seal(a.iban),
      ibanLast4: a.iban.slice(-4),
      creditorId: a.contract.creditorId,
      signedAt: now,
      signerName: signer,
      signerUserId: ctx.userId,
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
      // Chiffré : le texte signé contient l'IBAN entier.
      signedTextEnc: seal(text),
      signedHash: createHash("sha256").update(text).digest("hex"),
      refusals: a.refusals,
    })
    .returning();
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "billing.mandate_signed",
    entityType: "billing_mandate",
    entityId: m!.id,
    after: { rum, iban: m!.ibanLast4, places: a.contract.places.map((p) => p.name) },
    ip: meta.ip,
  });
  // Le document part à l'adresse tapée dans le formulaire : une session laissée ouverte engagerait la société pour un an sans
  // que le propriétaire l'apprenne (C13-164).
  const subscribed = a.contract.places.length > 0;
  await noticeOwners(tx, ctx.organizationId, {
    kind: "mandat_signe",
    title: subscribed ? "Abonnement à ALTAIR signé" : "Compte bancaire des prélèvements ALTAIR changé",
    body: `${a.debtor.name} : prélèvements sur le compte qui se termine par ${m!.ibanLast4}. Si ce n'était pas vous, changez votre mot de passe et prévenez tout de suite l'équipe ALTAIR.`,
    href: "/administration/abonnement",
  });
  return m!;
}

/** IBAN tapé, ou celui déjà connu quand le champ est laissé vide. */
function chooseIban(raw: string, before: Mandate | null): { iban: string; refusals: number } {
  if (!raw.trim() && before) return { iban: open(before.ibanEnc), refusals: before.refusals };
  const c = checkIban(raw);
  if ("error" in c) throw new BillingError(c.error);
  // Le même compte retapé garde ses refus : ils ne s'effacent qu'avec un paiement réussi ou un autre compte.
  return { iban: c.iban, refusals: before && open(before.ibanEnc) === c.iban ? before.refusals : 0 };
}

/**
 * Signature : mandat, abonnement de chaque restaurant de la société, et première facture si elle se règle par virement.
 * Tout ou rien, dans une seule transaction ; un double clic ne crée qu'un abonnement.
 */
export async function subscribe(
  ctx: AccessContext,
  signer: string,
  input: SignInput,
  meta: Meta,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ toTransfer: Invoice[] }> {
  guard(ctx);
  // Offre masquée : rien à signer.
  if (!offerShown()) throw new BillingError("L'abonnement n'est pas disponible pour le moment.");
  if (!input.accepted) throw new BillingError("Cochez la case pour accepter les conditions et le prélèvement.");
  if (!encryptionAvailable()) throw new BillingError("L'abonnement n'est pas disponible pour le moment.");
  const org = ctx.organizationId;
  // Les empreintes et la numérotation des factures sont communes à tous les comptes (ADR-180).
  const done = await withoutTenant(() =>
    withAccount(org, dbx, async (tx, account) => {
      const editor = await creditor(tx);
      if (!editor) throw new BillingError("Les abonnements ne sont pas encore ouverts. Votre accès continue.");
      const [o] = await tx
        .select({ demo: schema.organizations.isDemo, test: schema.organizations.isTest })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, org));
      if (!o || o.demo || o.test) throw new BillingError("Ce compte n'est pas concerné par l'abonnement.");
      const places = await placesOf(tx, org);
      const live = await liveSubscriptions(tx, org, now);
      const place = places.find((p) => p.companyId === input.companyId);
      if (!place || !uncovered(places, live).some((p) => p.companyId === input.companyId))
        throw new BillingError("Ces restaurants sont déjà abonnés. Rechargez la page.");
      const debtor = readDebtor(place.company, input);
      if (place.siren !== debtor.siren) {
        const c = schema.companies;
        // SIREN absent ou faux dans la fiche : complété par celui qui vient d'être signé, avant la recherche d'une dette.
        if (isValidSiren(place.siren))
          throw new BillingError(
            `Le SIREN de ${place.company} est ${place.siren} dans ALTAIR. Corrigez-le d'abord dans Mes restaurants.`,
          );
        await tx
          .update(c)
          .set({ siren: debtor.siren })
          .where(and(eq(c.id, place.companyId), eq(c.organizationId, org)));
      }
      if (!account.reminders[MARK.debtAllowed] && (await formerDebts(tx, org)).length) return "dette" as const;

      const before = await activeMandate(tx, org, input.companyId);
      const { iban, refusals } = chooseIban(input.iban, before);
      const offer = offerFor(
        input.companyId,
        places,
        live,
        account,
        before && refusals ? { ...before, refusals } : null,
        debtor,
        now,
      );
      if (preview(offer, editor.creditorId).terms !== input.terms)
        throw new BillingError(
          "Une date ou un montant a changé depuis l'ouverture de la page. Rechargez-la et relisez.",
        );
      const mandate = await saveMandate(
        tx,
        ctx,
        {
          companyId: input.companyId,
          debtor,
          iban,
          refusals,
          contract: {
            creditorId: editor.creditorId,
            places: offer.places,
            priceCents: PRICE_CENTS,
            group: offer.group,
          },
        },
        signer,
        meta,
        now,
      );
      // Restaurant ajouté à un compte ouvert : l'équipe déjà abonnée garde son accès le temps du virement.
      const upToDate = live.length > 0 && (await accountWithState(org, now, tx))?.state.kind !== "coupe";
      const graceDays = upToDate ? ADDED_PLACE_DAYS : 0;
      const toTransfer: Invoice[] = [];
      for (const p of offer.places) {
        const [s] = await tx
          .insert(S)
          .values({
            organizationId: org,
            companyId: input.companyId,
            establishmentId: p.id,
            place: p.name,
            priceCents: PRICE_CENTS,
            startsOn: p.from,
            engagedUntil: p.engagedUntil,
          })
          .returning();
        await writeAudit(tx, {
          organizationId: org,
          userId: ctx.userId,
          action: "billing.subscribed",
          entityType: "billing_subscription",
          entityId: s!.id,
          after: { place: p.name, priceCents: PRICE_CENTS, from: p.from, engagedUntil: p.engagedUntil },
          ip: meta.ip,
        });
        if (offer.first.by === "virement")
          toTransfer.push(
            await issueInvoice(
              tx,
              s!,
              mandate,
              { from: p.from, to: p.to, by: "virement", group: offer.group, graceDays },
              now,
            ),
          );
      }
      await settleAccess(tx, org, now);
      return { toTransfer };
    }),
  );
  if (!done) throw new BillingError("Ce compte n'est pas concerné par l'abonnement.");
  if (done === "dette") {
    await noteFormerDebt(org, now, dbx);
    throw new BillingError(
      // Le SIREN est tapé librement : dire pourquoi apprendrait à n'importe qui qu'une autre société a une facture impayée (C13-167).
      "Nous devons vérifier un point avant d'abonner cette société. Écrivez à l'assistance.",
    );
  }
  await tellTeam(org, { kind: "client_abonne", what: "vient de s'abonner" }, dbx);
  return done;
}

/** Refus gardé pour l'éditeur : il peut autoriser ce compte (société rachetée, erreur). */
const noteFormerDebt = (org: string, now: Date, dbx: DB) =>
  withoutTenant(() =>
    withAccount(org, dbx, async (tx, a) => {
      if (a.reminders[MARK.debt]) return;
      await tx
        .update(B)
        .set({ reminders: { ...a.reminders, [MARK.debt]: now.toISOString() } })
        .where(eq(B.organizationId, org));
      await raiseAlert(
        tx,
        org,
        "Cette société a voulu s'abonner, mais elle doit encore une facture d'un ancien compte (voir Impayés). Une fois la facture réglée, elle peut s'abonner. Si c'est une erreur, autorisez l'abonnement ici.",
      );
    }),
  );

/** Nouveau compte bancaire d'une société déjà abonnée : un nouveau mandat, les mêmes conditions. */
export async function changeIban(
  ctx: AccessContext,
  signer: string,
  input: { companyId: string; iban: string; accepted: boolean },
  meta: Meta,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<void> {
  guard(ctx);
  // Offre masquée : rien à signer.
  if (!offerShown()) throw new BillingError("L'abonnement n'est pas disponible pour le moment.");
  if (!input.accepted) throw new BillingError("Cochez la case pour autoriser le prélèvement sur ce compte.");
  if (!input.iban.trim()) throw new BillingError("Écrivez le nouvel IBAN.");
  await withoutTenant(() =>
    withAccount(ctx.organizationId, dbx, async (tx) => {
      const editor = await creditor(tx);
      const before = await activeMandate(tx, ctx.organizationId, input.companyId);
      if (!editor || !before) throw new BillingError("Cette société n'a pas encore d'abonnement.");
      const { iban, refusals } = chooseIban(input.iban, before);
      if (iban === open(before.ibanEnc)) throw new BillingError("C'est déjà le compte utilisé pour vos prélèvements.");
      const { debtorName: name, siren, address, postalCode, city, email } = before;
      await saveMandate(
        tx,
        ctx,
        {
          companyId: input.companyId,
          debtor: { name, siren, address, postalCode, city, email },
          iban,
          refusals,
          contract: { creditorId: editor.creditorId, places: [], priceCents: PRICE_CENTS, group: false },
        },
        signer,
        meta,
        now,
      );
    }),
  );
}

/**
 * Adresse et e-mail des prochaines factures d'une société déjà abonnée (C07-113) : un déménagement ou un nouveau comptable
 * n'oblige plus à signer un autre mandat. Le document signé et les factures déjà émises ne changent pas.
 */
export async function changeInvoiceContact(
  ctx: AccessContext,
  input: { companyId: string; address: string; postalCode: string; city: string; email: string },
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<void> {
  guard(ctx);
  const org = ctx.organizationId;
  await withoutTenant(() =>
    withAccount(org, dbx, async (tx) => {
      const m = await activeMandate(tx, org, input.companyId);
      if (!m) throw new BillingError("Cette société n'a pas encore d'abonnement.");
      const { address, postalCode, city, email } = readDebtor(m.debtorName, {
        ...input,
        siren: m.siren,
        iban: "",
        accepted: true,
        terms: "",
      });
      const next = { address, postalCode, city, email };
      const before = { address: m.address, postalCode: m.postalCode, city: m.city, email: m.email };
      if (JSON.stringify(next) === JSON.stringify(before)) return;
      await tx
        .update(M)
        .set(next)
        .where(and(eq(M.id, m.id), eq(M.organizationId, org)));
      await writeAudit(tx, {
        organizationId: org,
        userId: ctx.userId,
        action: "billing.contact_changed",
        entityType: "billing_mandate",
        entityId: m.id,
        before,
        after: next,
        ip: meta.ip,
      });
      // Les factures partent ailleurs : le propriétaire l'apprend, comme pour un changement de compte bancaire (C13-164).
      if (email !== m.email)
        await noticeOwners(tx, org, {
          kind: "mandat_signe",
          title: "Les factures ALTAIR partent à une autre adresse",
          body: `${m.debtorName} : les prochaines factures partent à ${email}. Si ce n'était pas vous, changez votre mot de passe et prévenez tout de suite l'équipe ALTAIR.`,
          href: "/administration/abonnement",
        });
    }),
  );
}

/** Le rappel de reprise est parti assez tôt pour que l'engagement reprenne un an. */
export const renewalKey = (s: Pick<Subscription, "id" | "engagedUntil">) => `reprise:${s.id}:${s.engagedUntil}`;
export const warnedInTime = (
  s: Pick<Subscription, "id" | "engagedUntil">,
  reminders: Readonly<Record<string, string>>,
) => {
  const sent = reminders[renewalKey(s)];
  return !!sent && parisDay(new Date(sent)) <= stopLimit(s.engagedUntil);
};

/** Jour où un arrêt demandé aujourd'hui prendrait effet. */
export function stopDay(s: Subscription, reminders: Readonly<Record<string, string>>, today: string): string {
  if (today <= stopLimit(s.engagedUntil)) return s.engagedUntil;
  if (warnedInTime(s, reminders)) return renewedUntil(s.engagedUntil);
  // Rappel jamais parti : de mois en mois, jusqu'à la fin du dernier mois déjà facturé.
  return s.invoicedUntil && s.invoicedUntil > s.engagedUntil ? s.invoicedUntil : s.engagedUntil;
}

/** Demande d'arrêt (`stop`), ou retour en arrière tant que l'abonnement court. Rend la date de fin. */
export async function setStop(
  ctx: AccessContext,
  subscriptionId: string,
  stop: boolean,
  meta: Meta,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<string | null> {
  guard(ctx);
  const today = parisDay(now);
  const r = await withAccount(ctx.organizationId, dbx, async (tx, account) => {
    const s = (await liveSubscriptions(tx, ctx.organizationId, now)).find((x) => x.id === subscriptionId);
    if (!s) throw new BillingError("Cet abonnement est introuvable ou déjà terminé.");
    if (stop === !!s.endsOn) return { day: s.endsOn, place: null };
    const day = stop ? stopDay(s, account.reminders, today) : null;
    await tx.update(S).set({ endsOn: day }).where(eq(S.id, s.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: stop ? "billing.stop_requested" : "billing.stop_cancelled",
      entityType: "billing_subscription",
      entityId: s.id,
      after: { place: s.place, endsOn: day },
      ip: meta.ip,
    });
    return { day, place: s.place };
  });
  if (r?.place)
    await tellTeam(
      ctx.organizationId,
      {
        kind: "client_arret",
        what: r.day ? "arrête un abonnement" : "garde finalement son abonnement",
        body: r.day ? `${r.place} : fin le ${dayFr(r.day)}.` : r.place,
      },
      dbx,
    );
  return r?.day ?? null;
}

/** « J'ai fait le virement » : l'éditeur est prévenu ; l'accès ne rouvre qu'une fois l'argent reçu. */
export async function declareTransfer(
  ctx: AccessContext,
  invoiceId: string,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<void> {
  guard(ctx);
  const I = schema.billingInvoices;
  const number = await withAccount(ctx.organizationId, dbx, async (tx) => {
    const [i] = await tx
      .update(I)
      .set({ declaredAt: now })
      .where(
        and(
          eq(I.id, invoiceId),
          eq(I.organizationId, ctx.organizationId),
          eq(I.status, "a-regler"),
          isNull(I.declaredAt),
        ),
      )
      .returning({ number: I.number });
    if (!i) return null;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "billing.transfer_declared",
      entityType: "billing_invoice",
      entityId: invoiceId,
      after: { number: i.number },
    });
    return i.number;
  });
  if (number)
    await tellTeam(
      ctx.organizationId,
      {
        kind: "client_virement",
        what: "annonce un virement",
        body: `Facture ${number} : à vérifier sur votre compte.`,
        href: "/plateforme/abonnements/impayes",
      },
      dbx,
    );
}

/** Facture ou document signé, pour le propriétaire du compte seulement. */
export async function memberInvoice(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<Invoice | null> {
  if (!canSubscribe(ctx)) throw new PermissionDeniedError("structure.manage");
  const I = schema.billingInvoices;
  const [i] = await dbx
    .select()
    .from(I)
    .where(and(eq(I.id, id), eq(I.organizationId, ctx.organizationId)));
  return i ?? null;
}
export async function memberMandate(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<Mandate | null> {
  if (!canSubscribe(ctx)) throw new PermissionDeniedError("structure.manage");
  const [m] = await dbx
    .select()
    .from(M)
    .where(and(eq(M.id, id), eq(M.organizationId, ctx.organizationId)));
  return m ?? null;
}
