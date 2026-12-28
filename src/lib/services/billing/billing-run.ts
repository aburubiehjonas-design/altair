/**
 * Passe automatique de l'abonnement (planificateur) : factures du mois suivant, reprise ou fin des engagements, accès,
 * e-mails ; et ouverture de l'offre aux membres déjà inscrits (Admin ALTAIR). Les e-mails partent de la boîte de la
 * plateforme, une seule fois chacun.
 */
import { offerShown } from "@/lib/billing/switch";
import { createHash } from "node:crypto";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, notExists, sql, type SQL } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { open } from "@/lib/auth/secret-box";
import { untilMorning } from "@/lib/notify/priority";
import { writeAudit } from "@/lib/services/core/audit";
import { enqueueMail, platformMail } from "@/lib/services/core/mail";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";
import {
  billingAlertMail,
  billingTodoMail,
  contractMail,
  dueSoonMail,
  freeEndedMail,
  freeEndingMail,
  invoiceMail,
  missingPlaceMail,
  offerNoticeMail,
  paymentCutMail,
  receivedMail,
  refusedMail,
  renewalMail,
  stopMail,
} from "@/lib/mail/billing-messages";
import {
  addBankDays,
  dayFr,
  freeEnd,
  monthEnd,
  monthStart,
  parisDay,
  reminderDay,
  renewedUntil,
  stopLimit,
} from "@/lib/billing/calendar";
import { contractPdf } from "@/lib/billing/documents";
import { centsLabel } from "@/lib/billing/pricing";
import { MARK, dueFreeReminder, missingUntil, warnedOfEnd, type BillingState } from "@/lib/billing/state";
import { pluriel } from "@/lib/format/pluriel";
import {
  accountWithState,
  billingOpen,
  liveSubscriptions,
  raiseAlert,
  refreshAccess,
  withAccount,
  type BillingAccount,
  type Subscription,
  type Tx,
} from "./accounts";
import { batchDay, debitDay, unsentDebits, waitingDebits } from "./collections";
import { issueDue, owedBy, settleAccess, type Invoice } from "./invoices";
import { pdfOfInvoice } from "./invoice-pdf";
import { grantOffer, insertOffer, realAccount } from "./offer";
import { creditor, type Creditor } from "./settings";
import { renewalKey, warnedInTime } from "./subscription";
import { earlierTrial, purgeOldTrials, rememberTrial } from "./trials";

type Mailbox = NonNullable<Awaited<ReturnType<typeof platformMail>>>;
const B = schema.billingAccounts;
const S = schema.billingSubscriptions;
const I = schema.billingInvoices;
const M = schema.billingMandates;
const DAY = 86_400_000;
/** Dernier rappel d'une facture à régler ou d'un restaurant sans abonnement, avant la fermeture. */
const LAST_CALL_DAYS = 3;
/** Jours laissés à un membre qui n'a pas pu être prévenu avant la fin de sa période gratuite. */
const NOTICE_DAYS = 7;
/** Au fondateur, la même liste de choses à faire n'est pas renvoyée avant trois jours. */
const TODO_REPEAT_DAYS = 3;
/** Conservation (politique de confidentialité) : factures dix ans après leur exercice, mandats cinq ans après leur fin. */
const KEEP_INVOICE_YEARS = 11;
const KEEP_MANDATE_YEARS = 5;
export const BILLING_MAIL_KIND = "abonnement";

/** Propriétaire à prévenir : le premier inscrit, jamais un accès donné par un groupe. */
async function ownerOf(dbx: DB | Tx, organizationId: string) {
  const [o] = await dbx
    .select({ name: schema.users.displayName, email: schema.users.email })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(
      and(
        eq(schema.memberships.organizationId, organizationId),
        eq(schema.memberships.role, "owner"),
        eq(schema.memberships.viaGroup, false),
        isNull(schema.users.disabledAt),
      ),
    )
    .orderBy(asc(schema.memberships.createdAt))
    .limit(1);
  return o ?? null;
}

type Base = { name: string; organization: string; link: string };
type Notice = { key: string; mail: (base: Base) => { subject: string; text: string } };

export type Facts = {
  account: BillingAccount;
  state: BillingState;
  live: Subscription[];
  owed: Invoice[];
  /** Virements enregistrés ces derniers jours. */
  received: Invoice[];
  iban: string | null;
};

/** Tous les messages à envoyer maintenant à ce compte et pas encore partis. */
export function dueNotices({ account: a, state, live, owed, received, iban }: Facts, now: Date): Notice[] {
  const out: Notice[] = [];
  const today = parisDay(now);
  const add = (key: string, mail: Notice["mail"]) => {
    if (!a.reminders[key]) out.push({ key, mail });
  };
  const oldest = owed[0];
  for (const i of owed) {
    const base = { number: i.number, place: i.place, ttcCents: i.ttcCents, iban };
    const until = i.blocksFrom && i.blocksFrom > now ? i.blocksFrom : null;
    if (i.refusal) add(`refus:${i.number}`, (b) => refusedMail({ ...b, ...base, reason: i.refusal!, until }));
    else if (until && until.getTime() - now.getTime() <= LAST_CALL_DAYS * DAY)
      add(`rappel:${i.number}`, (b) => dueSoonMail({ ...b, ...base, until }));
  }
  // Un refus annoncé alors que le mois a commencé dit déjà que l'accès est fermé ; une première facture jamais payée aussi.
  if (state.kind === "coupe" && state.reason === "impaye" && oldest) {
    const refus = a.reminders[`refus:${oldest.number}`];
    const told = oldest.refusal
      ? !refus || new Date(refus) >= oldest.blocksFrom!
      : parisDay(oldest.createdAt) === today;
    const cut = { number: oldest.number, place: oldest.place, ttcCents: oldest.ttcCents, iban };
    if (!told) add(`ferme:${oldest.number}`, (b) => paymentCutMail({ ...b, ...cut }));
  }
  for (const i of received)
    add(`recu:${i.number}`, (b) =>
      receivedMail({ ...b, number: i.number, ttcCents: i.ttcCents, open: state.kind !== "coupe" }),
    );
  if (live.length && a.missingSince && !owed.length) {
    const until = missingUntil(a.missingSince, a.freeUntil);
    const cut = now >= until;
    const step = cut ? "-ferme" : until.getTime() - now.getTime() <= LAST_CALL_DAYS * DAY ? "-rappel" : "";
    add(`sans-abonnement${step}:${parisDay(a.missingSince)}`, (b) => missingPlaceMail({ ...b, until, cut }));
  }
  for (const s of live) {
    if (s.endsOn) {
      add(`arret:${s.id}:${s.endsOn}`, (b) => stopMail({ ...b, place: s.place, endsOn: s.endsOn! }));
      continue;
    }
    // Trop tard pour prévenir : pas de rappel, l'abonnement continue de mois en mois.
    const limit = stopLimit(s.engagedUntil);
    if (today >= reminderDay(s.engagedUntil) && today <= limit)
      add(renewalKey(s), (b) =>
        renewalMail({ ...b, place: s.place, engagedUntil: s.engagedUntil, limit, priceCents: s.priceCents }),
      );
  }
  // Déjà abonné puis arrêté : la période gratuite est passée depuis longtemps, rien à rappeler.
  if (state.kind === "gratuit" || (state.kind === "coupe" && /gratuite|utilisee/.test(state.reason))) {
    const key = dueFreeReminder(a.freeUntil, now, a.reminders);
    const reused = !!a.reminders[MARK.reused];
    if (key)
      add(key, (b) =>
        a.freeUntil <= now
          ? freeEndedMail({ ...b, reused })
          : freeEndingMail({ ...b, offer: a.offer, until: a.freeUntil, reused }),
      );
  }
  return out;
}

const linkOf = (box: Mailbox) => `${box.cfg.appUrl}/administration/abonnement`;

/** Facture, rappel ou avis décidé la nuit (le mois change à minuit) : l'e-mail attend 7 h (C16-175). */
const calm = (now: Date) => untilMorning(BILLING_MAIL_KIND, now);

async function send(tx: Tx, box: Mailbox, a: { organizationId: string; organization: string }, n: Notice, now: Date) {
  const owner = await ownerOf(tx, a.organizationId);
  if (!owner) return false;
  const mail = n.mail({ name: owner.name, organization: a.organization, link: linkOf(box) });
  if (
    !(await enqueueMail(
      tx,
      box.organizationId,
      { kind: BILLING_MAIL_KIND, to: owner.email, notBefore: calm(now), ...mail },
      box.cfg,
    ))
  )
    return false;
  await mark(tx, a.organizationId, n.key, now);
  return true;
}

const mark = (tx: Tx, organizationId: string, key: string, now: Date) =>
  tx
    .update(B)
    .set({ reminders: sql`${B.reminders} || ${JSON.stringify({ [key]: now.toISOString() })}::jsonb` })
    .where(eq(B.organizationId, organizationId));

async function attach(tx: Tx, organizationId: string, fileName: string, pdf: Uint8Array) {
  const [row] = await tx
    .insert(schema.emailAttachments)
    .values({ organizationId, fileName, content: Buffer.from(pdf), size: pdf.length })
    .returning({ id: schema.emailAttachments.id });
  return row!.id;
}

/** Factures et documents signés pas encore envoyés au membre, avec leur PDF. */
async function sendDocuments(tx: Tx, box: Mailbox, id: string, organization: string, editor: Creditor, now: Date) {
  let mails = 0;
  const owner = await ownerOf(tx, id);
  const base = { name: owner?.name ?? "", organization, link: linkOf(box) };
  const signed = await tx
    .select()
    .from(M)
    .where(and(eq(M.organizationId, id), isNull(M.mailedAt)))
    .orderBy(asc(M.signedAt));
  for (const m of signed) {
    const text = open(m.signedTextEnc);
    const pdf = await contractPdf({ ...m, signedText: text });
    const attachmentId = await attach(tx, box.organizationId, `ALTAIR-abonnement-${m.rum}.pdf`, pdf);
    const iban = !text.includes("# Conditions de l'abonnement");
    const mail = contractMail({ ...base, name: m.signerName, rum: m.rum, last4: m.ibanLast4, iban });
    // Réponse à une signature qui vient d'être donnée : sans attendre le matin.
    const out = { kind: BILLING_MAIL_KIND, to: m.email, attachmentId, ...mail };
    if (!(await enqueueMail(tx, box.organizationId, out, box.cfg))) continue;
    await tx.update(M).set({ mailedAt: now }).where(eq(M.id, m.id));
    mails++;
  }
  return mails + (await mailInvoices(tx, box, eq(I.organizationId, id), () => base, editor, now));
}

/** Factures et avoirs pas encore envoyés, avec leur PDF, à l'adresse écrite sur la facture. */
async function mailInvoices(
  tx: Tx,
  box: Mailbox,
  whose: SQL,
  baseOf: (i: Invoice) => Base,
  editor: Creditor,
  now: Date,
) {
  let mails = 0;
  const invoices = await tx
    .select({ i: I, m: M })
    .from(I)
    .innerJoin(M, eq(M.id, I.mandateId))
    .where(and(whose, isNull(I.mailedAt)))
    .orderBy(asc(I.number));
  for (const { i, m } of invoices) {
    const pdf = await pdfOfInvoice(i, m, editor);
    const attachmentId = await attach(tx, box.organizationId, `ALTAIR-${i.kind}-${i.number}.pdf`, pdf);
    const debit =
      i.status === "a-prelever" || i.status === "en-banque"
        ? { last4: m.ibanLast4, rum: m.rum, creditorId: m.creditorId }
        : null;
    const mail = invoiceMail({ ...baseOf(i), invoice: { ...i, debit, iban: editor.iban } });
    const out = { kind: BILLING_MAIL_KIND, to: i.buyer.email, attachmentId, notBefore: calm(now), ...mail };
    if (!(await enqueueMail(tx, box.organizationId, out, box.cfg))) continue;
    await tx
      .update(I)
      .set({ mailedAt: calm(now) ?? now })
      .where(eq(I.id, i.id));
    mails++;
  }
  return mails;
}

/** Engagement arrivé à son terme : fin demandée, reprise pour un an, ou mois par mois si le rappel n'est pas parti à temps. */
async function rollCommitments(tx: Tx, a: BillingAccount, now: Date) {
  const today = parisDay(now);
  const rows = await tx
    .select()
    .from(S)
    .where(and(eq(S.organizationId, a.organizationId), isNull(S.endedAt)));
  for (const s of rows) {
    if (s.endsOn && s.endsOn < today) {
      await tx.update(S).set({ endedAt: now }).where(eq(S.id, s.id));
      await note(tx, s, "billing.ended", { endsOn: s.endsOn });
      continue;
    }
    let until = s.engagedUntil;
    // Le premier tour décide de la durée ; les suivants rattrapent un serveur arrêté longtemps, de mois en mois.
    for (let year = warnedInTime(s, a.reminders); until < today; year = false)
      until = renewedUntil(until, year ? 12 : 1);
    if (until === s.engagedUntil) continue;
    await tx.update(S).set({ engagedUntil: until }).where(eq(S.id, s.id));
    await note(tx, s, "billing.renewed", { from: s.engagedUntil, engagedUntil: until });
  }
}
const note = (tx: Tx, s: Subscription, action: string, after: object) =>
  writeAudit(tx, {
    organizationId: s.organizationId,
    userId: null,
    action,
    entityType: "billing_subscription",
    entityId: s.id,
    after: { place: s.place, ...after },
  });

/** Compte suspendu par ALTAIR : les mois de la suspension ne sont pas facturés, ni maintenant ni après. */
async function skipSuspended(tx: Tx, organizationId: string, now: Date) {
  const end = monthEnd(parisDay(now));
  for (const s of await liveSubscriptions(tx, organizationId, now))
    if (s.startsOn <= end && (!s.invoicedUntil || s.invoicedUntil < end))
      await tx.update(S).set({ invoicedUntil: end }).where(eq(S.id, s.id));
}

type Org = { suspendedAt: Date | null; closureRequestedAt: Date | null };

/** Tout ce qui concerne l'argent d'un compte, dans une transaction : factures, engagements, accès. */
async function runAccount(id: string, org: Org, now: Date, dbx: DB): Promise<number> {
  const n = await withAccount(id, dbx, async (tx, a) => {
    await rollCommitments(tx, a, now);
    if (org.suspendedAt) {
      await skipSuspended(tx, id, now);
      return 0;
    }
    const issued = await issueDue(tx, id, now);
    if (issued.some((i) => i.status === "a-regler")) await settleAccess(tx, id, now);
    const live = await liveSubscriptions(tx, id, now);
    if (!live.length) await checkTrial(tx, a, now);
    // Fin de période jamais annoncée (abonnements ouverts après coup) : une semaine au moins et un rappel, une seule fois.
    const [fresh] = await tx.select().from(B).where(eq(B.organizationId, id));
    if (!live.length && fresh!.freeUntil <= now && !warnedOfEnd(fresh!) && !(await everSubscribed(tx, id)))
      await tx
        .update(B)
        .set({
          freeUntil: freeEnd(new Date(now.getTime() + NOTICE_DAYS * DAY)),
          reminders: { ...fresh!.reminders, [MARK.extended]: now.toISOString() },
        })
        .where(eq(B.organizationId, id));
    await refreshAccess(tx, id, now);
    return issued.length;
  });
  return n ?? 0;
}
const everSubscribed = async (tx: Tx, id: string) =>
  !!(await tx.select({ id: S.id }).from(S).where(eq(S.organizationId, id)).limit(1)).length;

/** SIREN ou restaurant ajouté après l'inscription, déjà connu d'un compte plus ancien : la période gratuite est la sienne. */
async function checkTrial(tx: Tx, a: BillingAccount, now: Date) {
  if (a.freeUntil <= now || a.reminders[MARK.reused] || a.reminders[MARK.confirmed]) return;
  const earlier = await earlierTrial(tx, a.organizationId);
  if (!earlier) return rememberTrial(tx, a.organizationId, a.freeUntil);
  const freeUntil = freeEnd(new Date(Math.max(earlier.getTime(), now.getTime() + NOTICE_DAYS * DAY)));
  if (freeUntil >= a.freeUntil) return;
  await tx
    .update(B)
    .set({ freeUntil, reminders: { ...a.reminders, [MARK.reused]: now.toISOString() } })
    .where(eq(B.organizationId, a.organizationId));
  await writeAudit(tx, {
    organizationId: a.organizationId,
    userId: null,
    action: "billing.trial_reused",
    entityType: "billing_account",
    entityId: a.organizationId,
    before: { freeUntil: a.freeUntil.toISOString() },
    after: { freeUntil: freeUntil.toISOString() },
  });
}

/** L'offre a été donnée aux membres déjà inscrits : depuis, tout compte sans fiche est un oubli et reçoit la sienne. */
async function catchMissingOffers(dbx: DB, now: Date) {
  const [opened] = await dbx
    .select({ id: schema.auditLog.id })
    .from(schema.auditLog)
    .where(eq(schema.auditLog.action, OPENED))
    .limit(1);
  if (!opened) return;
  const missing = await dbx
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .leftJoin(B, eq(B.organizationId, schema.organizations.id))
    .where(and(realAccount(dbx), isNull(B.organizationId)));
  for (const m of missing) await dbx.transaction((tx) => grantOffer(tx, m.id, now));
}
const OPENED = "platform.billing_open";

/** Anomalie notée sur un compte : un e-mail au fondateur, sur la boîte de la plateforme, une fois par anomalie. */
async function mailAlert(tx: Tx, box: Mailbox, a: BillingAccount, organization: string, now: Date) {
  if (!a.alert) return;
  const key = `alerte:${createHash("sha256").update(a.alert).digest("hex").slice(0, 12)}`;
  if (a.reminders[key]) return;
  const link = `${box.cfg.appUrl}/plateforme/${a.organizationId}`;
  const mail = {
    kind: BILLING_MAIL_KIND,
    to: box.cfg.address,
    notBefore: calm(now),
    ...billingAlertMail({ organization, text: a.alert, link }),
  };
  if (await enqueueMail(tx, box.organizationId, mail, box.cfg)) await mark(tx, a.organizationId, key, now);
}

/** Une chose à faire, et la page de l'Admin où elle se fait (C14-223). */
export type TodoItem = { text: string; href: string };
const ABOS = "/plateforme/abonnements";

/** Ce que le fondateur a à faire avec sa banque, dit sur l'écran Admin et par e-mail. */
export async function founderTodo(dbx: DB, now: Date): Promise<TodoItem[]> {
  const today = parisDay(now);
  const items: TodoItem[] = [];
  const add = (href: string, text: string) => items.push({ href, text });
  const waiting = await waitingDebits(dbx);
  if (waiting.length) {
    const total = centsLabel(waiting.reduce((n, i) => n + i.ttcCents, 0));
    const on = batchDay(waiting.map(debitDay), today);
    add(
      `${ABOS}/prelevements`,
      `Créer le fichier ${waiting.length > 1 ? `de ${pluriel(waiting.length, "prélèvement")}` : "d'un prélèvement"} (${total}) et l'envoyer à la banque pour un débit le ${dayFr(on)}.`,
    );
  }
  const unsent = (await unsentDebits(dbx)).filter((i) => i.issuedOn < today);
  if (unsent.length)
    add(
      "/plateforme/site#pf-mail",
      `${pluriel(unsent.length, "facture")} pas encore ${unsent.length > 1 ? "envoyées" : "envoyée"} par e-mail, donc pas ${unsent.length > 1 ? "prélevables" : "prélevable"} : vérifier la boîte e-mail d'ALTAIR.`,
    );
  const L = schema.billingBatches;
  const late = await dbx
    .select()
    .from(L)
    .where(and(isNull(L.confirmedAt), isNull(L.cancelledAt)))
    .orderBy(asc(L.collectOn));
  for (const b of late)
    if (today >= addBankDays(b.collectOn, 2))
      add(
        `${ABOS}/prelevements/${b.id}`,
        `Fichier ${b.reference} : regarder votre compte, signaler les refus, puis confirmer que le reste est encaissé.`,
      );
  const [declared] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(I)
    .where(and(eq(I.status, "a-regler"), isNotNull(I.declaredAt)));
  if (declared?.n)
    add(
      `${ABOS}/impayes`,
      `${pluriel(declared.n, "virement annoncé", "virements annoncés")} par des membres, à vérifier sur votre compte.`,
    );
  return items;
}

const TODO_KIND = "abonnement-fondateur";
async function mailTodo(dbx: DB, box: Mailbox, now: Date) {
  const items = (await founderTodo(dbx, now)).map((t) => t.text);
  if (!items.length) return;
  const X = schema.emailOutbox;
  const mail = billingTodoMail({
    items,
    day: parisDay(now),
    link: `${box.cfg.appUrl}/plateforme/abonnements/prelevements`,
  });
  const body = mail.text.split("\n\n")[1]!;
  const [recent] = await dbx
    .select({ id: X.id })
    .from(X)
    .where(
      and(
        eq(X.organizationId, box.organizationId),
        eq(X.kind, TODO_KIND),
        gt(X.createdAt, new Date(now.getTime() - TODO_REPEAT_DAYS * DAY)),
        sql`position(${body} in ${X.text}) > 0`,
      ),
    )
    .limit(1);
  if (!recent)
    await enqueueMail(
      dbx,
      box.organizationId,
      { kind: TODO_KIND, to: box.cfg.address, notBefore: calm(now), ...mail },
      box.cfg,
    );
}

/** Fin des durées de conservation, et mandats d'un compte supprimé. */
async function purge(dbx: DB, now: Date) {
  const years = (n: number) => {
    const d = new Date(now);
    d.setUTCFullYear(d.getUTCFullYear() - n);
    return d;
  };
  await dbx
    .update(M)
    .set({ endedAt: now })
    .where(and(isNull(M.organizationId), isNull(M.endedAt)));
  // Abonnement terminé et tout réglé : l'autorisation l'est aussi. Sans cette date, l'IBAN était gardé sans fin (C07-118).
  await dbx
    .update(M)
    .set({ endedAt: now })
    .where(
      and(
        isNotNull(M.organizationId),
        isNull(M.endedAt),
        notExists(
          dbx
            .select({ one: sql`1` })
            .from(S)
            .where(and(eq(S.organizationId, M.organizationId), eq(S.companyId, M.companyId), isNull(S.endedAt))),
        ),
        notExists(
          dbx
            .select({ one: sql`1` })
            .from(I)
            .where(
              and(eq(I.organizationId, M.organizationId), inArray(I.status, ["a-prelever", "en-banque", "a-regler"])),
            ),
        ),
      ),
    );
  await dbx.delete(M).where(lt(M.endedAt, years(KEEP_MANDATE_YEARS)));
  await dbx
    .delete(I)
    .where(and(lt(I.issuedOn, parisDay(years(KEEP_INVOICE_YEARS))), inArray(I.status, ["payee", "annulee"])));
  await purgeOldTrials(dbx, now);
}

/** Planificateur. Un compte en erreur n'arrête pas les autres ; il est repris à la passe suivante. */
export async function runBilling(now = new Date(), dbx: DB = defaultDb) {
  const r = { invoices: 0, mails: 0, failed: 0 };
  if (!offerShown()) return r;
  const attempt = async (what: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      r.failed++;
      console.error("[abonnement] passe en échec", what, e);
    }
  };
  return withoutTenant(async () => {
    // Tant que les abonnements ne sont pas ouverts, personne n'est coupé : annoncer une fin d'accès serait faux.
    const editor = await creditor(dbx);
    if (!editor) return r;
    await attempt("offres manquantes", () => catchMissingOffers(dbx, now));
    await attempt("conservation", () => purge(dbx, now));
    const box = await platformMail(dbx);
    const rows = await dbx
      .select({
        id: B.organizationId,
        organization: schema.organizations.name,
        suspendedAt: schema.organizations.suspendedAt,
        closureRequestedAt: schema.organizations.closureRequestedAt,
      })
      .from(B)
      .innerJoin(schema.organizations, eq(schema.organizations.id, B.organizationId))
      .where(
        and(
          isNull(schema.organizations.deletedAt),
          eq(schema.organizations.isTest, false),
          eq(schema.organizations.isDemo, false),
        ),
      );
    for (const { id, organization, ...org } of rows)
      await attempt(id, async () => {
        r.invoices += await runAccount(id, org, now, dbx);
        if (!box) return;
        await withAccount(id, dbx, async (tx) => {
          r.mails += await sendDocuments(tx, box, id, organization, editor, now);
          const known = await accountWithState(id, now, tx);
          if (!known) return;
          await mailAlert(tx, box, known.account, organization, now);
          if (org.suspendedAt || org.closureRequestedAt) return;
          const received = await tx
            .select()
            .from(I)
            .where(
              and(
                eq(I.organizationId, id),
                eq(I.status, "payee"),
                eq(I.kind, "facture"),
                eq(I.paidBy, "virement"),
                gt(I.paidAt, new Date(now.getTime() - LAST_CALL_DAYS * DAY)),
              ),
            );
          const facts: Facts = {
            ...known,
            live: await liveSubscriptions(tx, id, now),
            owed: await owedBy(tx, id),
            received,
            iban: editor.iban,
          };
          for (const n of dueNotices(facts, now))
            if (await send(tx, box, { organizationId: id, organization }, n, now)) r.mails++;
        });
      });
    // Compte supprimé avant l'envoi : sans cet avis, sa facture ne serait jamais prélevable, et son avoir jamais reçu (C14-158).
    if (box)
      await attempt("factures des anciens comptes", async () => {
        const base = (i: Invoice) => ({ name: "", organization: i.buyer.name, link: "" });
        r.mails += await dbx.transaction((tx) => mailInvoices(tx, box, isNull(I.organizationId), base, editor, now));
      });
    await attempt("contrôle des factures", () => checkInvoices(dbx, now));
    if (box) await attempt("rappel au fondateur", () => mailTodo(dbx, box, now));
    return r;
  });
}

/** Filet de sécurité : un abonnement en cours dont le mois n'est pas facturé se voit dans l'Admin, au lieu de passer inaperçu. */
async function checkInvoices(dbx: DB, now: Date) {
  const today = parisDay(now);
  if (Number(today.slice(8)) < 2) return;
  const O = schema.organizations;
  const month = monthStart(today);
  const rows = await dbx
    .select({ org: S.organizationId, place: S.place })
    .from(S)
    .innerJoin(O, eq(O.id, S.organizationId))
    .where(
      and(
        isNull(S.endedAt),
        isNull(O.suspendedAt),
        sql`${S.startsOn} <= ${month}`,
        sql`coalesce(${S.invoicedUntil}, '2000-01-01') < least(${monthEnd(today)}::date, coalesce(${S.endsOn}, '9999-12-31'))`,
      ),
    );
  for (const x of rows)
    await withAccount(x.org, dbx, (tx) =>
      raiseAlert(tx, x.org, `${x.place} : la facture de ce mois manque. Demandez à Claude de regarder.`),
    );
}

/** Membres inscrits avant l'offre payante et pas encore passés dessus ; `only` : ce membre seulement. */
export async function membersWithoutOffer(adminUserId: string, dbx: DB = defaultDb, only?: string) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    return dbx
      .select({ id: schema.organizations.id, name: schema.organizations.name })
      .from(schema.organizations)
      .leftJoin(B, eq(B.organizationId, schema.organizations.id))
      .where(and(realAccount(dbx), isNull(B.organizationId), only ? eq(schema.organizations.id, only) : undefined))
      .orderBy(asc(schema.organizations.createdAt));
  });
}

/** Ce membre peut recevoir l'offre, seul : abonnements ouverts, et inscrit avant l'offre payante (C14-225). */
export const canReceiveOffer = async (adminUserId: string, organizationId: string, dbx: DB = defaultDb) =>
  (await membersWithoutOffer(adminUserId, dbx, organizationId)).length > 0 && (await billingOpen(dbx));

/**
 * Geste du fondateur : les membres déjà inscrits reçoivent l'offre de lancement (6 mois à partir d'aujourd'hui) et un
 * e-mail d'information. Tous la gardent, même au-delà de dix : ils étaient là avant l'offre payante. `only` : un seul
 * membre, pour essayer d'abord (C14-225) ; les autres comptes sans offre ne la reçoivent alors pas d'office.
 */
export async function openOfferToMembers(
  adminUserId: string,
  meta: { ip: string | null },
  dbx: DB = defaultDb,
  now = new Date(),
  only?: string,
): Promise<{ members: number; mails: number; mailOrganizationId: string | null }> {
  const members = await membersWithoutOffer(adminUserId, dbx, only);
  if (only && !members.length) throw new PlatformActionError("Ce membre a déjà une offre, ou n'est plus un client.");
  return withoutTenant(async () => {
    const box = await platformMail(dbx);
    let done = 0,
      mails = 0;
    for (const m of members)
      await dbx.transaction(async (tx) => {
        if (!(await insertOffer(tx, m.id, "lancement", now, { confirmed: true }))) return;
        done++;
        const [a] = await tx.select({ until: B.freeUntil }).from(B).where(eq(B.organizationId, m.id));
        const notice: Notice = { key: "annonce", mail: (b) => offerNoticeMail({ ...b, until: a!.until }) };
        if (box && (await send(tx, box, { organizationId: m.id, organization: m.name }, notice, now))) mails++;
      });
    await writeAudit(dbx, {
      organizationId: only ?? null,
      userId: adminUserId,
      action: only ? "platform.billing_open_one" : OPENED,
      entityType: only ? "billing_account" : "platform_settings",
      entityId: only ?? "1",
      after: { members: done, mails },
      ip: meta.ip,
    });
    return { members: done, mails, mailOrganizationId: box?.organizationId ?? null };
  });
}
