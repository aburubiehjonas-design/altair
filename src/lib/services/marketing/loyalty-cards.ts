/**
 * Cartes de fidélité ALTAIR (v0.571, liste de Jonas du 18/12 : « comme Waloy, faites par nous, avec KPI, dans les Wallet »).
 * Une carte par client et par établissement ; un tampon = une visite du programme (ajustement « Tampon (carte) »), une
 * récompense tous les N tampons (programme existant). Inscription libre par le QR du restaurant ; le personnel tamponne
 * en scannant le QR de la carte avec son téléphone connecté. Aucun montant : des tampons et un libellé de récompense.
 */
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { EMAIL_POUR_NOUVELLES, contientUnLien, surUneLigne } from "@/lib/format/saisie-publique";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { moduleOuvert } from "@/lib/services/core/access";
import { withoutTenant } from "@/lib/db/tenant";
import { assertPermission, hasPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { normalizePhone } from "@/lib/reservations/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { sousLimite } from "@/lib/services/core/auth";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  LoyaltyError,
  adjustLoyaltyChecked,
  customerCounts,
  redeemRewardChecked,
  type Program,
} from "@/lib/services/marketing/loyalty";
import { loadCustomer } from "@/lib/services/reservations/customers-commun";
import { STAMP_LABEL, STAMP_VISIT_HOURS, visitNotStamped } from "@/lib/services/reservations/visits";
import { VISIT_STATUSES } from "@/lib/loyalty/rules";
import { appleWalletConfig, googleWalletConfig } from "@/lib/wallet/config";
import { pushPassUpdates, tokenIsDead } from "@/lib/wallet/apns";
import type { PassUpdates } from "@/lib/wallet/apple";
import { updateObject } from "@/lib/wallet/google";
import type { WalletCard } from "@/lib/wallet/card";
import { siteUrl } from "@/lib/site/url";
import { personalize } from "@/lib/marketing/rules";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Pas deux tampons sur la même carte en moins de 2 heures (double scan). */
export const STAMP_GAP_MINUTES = 120;
/**
 * Inscriptions par connexion, sur 10 minutes. Le Wi-Fi du restaurant est une seule connexion pour toute la salle : à 5, la
 * sixième personne d'une grande table était refusée (C04-442). Aucun e-mail ne part vers une adresse inconnue du restaurant.
 */
const SIGNUP_IP_LIMIT = 20;
const SIGNUP_WINDOW_MINUTES = 10;
/** Même inscription renvoyée après une coupure de réseau : la carte toute neuve est rendue pendant ce délai (C04-054). */
const RESEND_MINUTES = 15;

/** Lettres et chiffres sans confusion possible (ni I, O, 0, 1). */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newCode = (n = 10) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
export const isCode = (v: string) => /^[A-HJ-NP-Z2-9]{8,12}$/.test(v);
/** « K7QD-M2XP-9A » : plus facile à lire au comptoir. */
export const formatCode = (c: string) => c.replace(/(.{4})(?=.)/g, "$1-");

export const cardUrl = (code: string) => `${siteUrl().replace(/\/+$/, "")}/carte/${code}`;
export const signupUrl = (code: string) => `${siteUrl().replace(/\/+$/, "")}/fidelite/${code}`;

/* ───────────── Lien d'inscription (QR du restaurant) ───────────── */

export async function ensureSignupCode(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const lp = schema.loyaltyPrograms;
  const [p] = await dbx
    .select()
    .from(lp)
    .where(and(eq(lp.organizationId, ctx.organizationId), eq(lp.establishmentId, establishmentId)));
  if (!p) throw new LoyaltyError("Créez d'abord le programme de fidélité.");
  if (p.signupCode) return p.signupCode;
  const code = newCode(8);
  return dbx.transaction(async (tx) => {
    // Deux appuis au même instant : le premier code reste, car un QR a pu être imprimé avec (C21-219).
    const [mine] = await tx
      .update(lp)
      .set({ signupCode: code, updatedAt: new Date() })
      .where(and(eq(lp.id, p.id), isNull(lp.signupCode)))
      .returning({ id: lp.id });
    if (!mine) {
      const [r] = await tx.select({ code: lp.signupCode }).from(lp).where(eq(lp.id, p.id));
      if (!r?.code) throw new LoyaltyError("Créez d'abord le programme de fidélité.");
      return r.code;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "loyalty.signup_link",
      entityType: "establishment",
      entityId: establishmentId,
    });
    return code;
  });
}

async function programBySignup(code: string, dbx: DB) {
  if (!isCode(code)) return null;
  const lp = schema.loyaltyPrograms;
  const [r] = await dbx
    .select({ p: lp, establishment: schema.establishments.name })
    .from(lp)
    .innerJoin(schema.establishments, eq(schema.establishments.id, lp.establishmentId))
    .where(and(eq(lp.signupCode, code), eq(lp.active, true), moduleOuvert(lp.organizationId, "marketing")))
    .limit(1);
  return r ?? null;
}

export async function signupInfo(code: string, dbx: DB = defaultDb) {
  const r = await withoutTenant(() => programBySignup(code, dbx));
  return r
    ? { establishment: r.establishment, rewardLabel: r.p.rewardLabel, visitsPerReward: r.p.visitsPerReward }
    : null;
}

/** card : code de la nouvelle carte à ouvrir ; null quand la fiche existait déjà (lien envoyé par e-mail ou à demander). */
export type SignupResult = { card: string | null };
export const CARD_LINK_MAIL_KIND = "carte_fidelite_lien";
export const EXISTING_CUSTOMER_MESSAGE =
  "Vous avez déjà une fiche chez ce restaurant. Si une adresse e-mail y figure, le lien de votre carte vient d'y être envoyé ; sinon, demandez votre carte à l'équipe, elle l'ouvre en un instant.";
export const EXISTING_CUSTOMER_NO_MAIL =
  "Vous avez déjà une fiche chez ce restaurant. Demandez votre carte à l'équipe, elle l'ouvre en un instant.";

/**
 * Réponse à un client déjà connu, la même quelle que soit sa fiche. Un e-mail n'est annoncé que si le restaurant a une boîte
 * d'envoi (C04-117) ; l'organisation sert à faire partir le lien tout de suite.
 */
export async function existingCustomerReply(code: string, dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    const r = await programBySignup(code, dbx);
    if (!r) return { message: EXISTING_CUSTOMER_NO_MAIL, organizationId: null };
    const mails = !!(await activeMailConfig(r.p.organizationId, dbx));
    return {
      message: mails ? EXISTING_CUSTOMER_MESSAGE : EXISTING_CUSTOMER_NO_MAIL,
      organizationId: mails ? r.p.organizationId : null,
    };
  });
}

export const signupSchema = z
  .object({
    firstName: z
      .string()
      .trim()
      .min(1, "Prénom obligatoire")
      .max(60)
      .transform(surUneLigne)
      .refine((v) => !contientUnLien(v), "Écrivez votre prénom sans adresse de site"),
    lastName: z
      .string()
      .trim()
      .min(1, "Nom obligatoire")
      .max(80)
      .transform(surUneLigne)
      .refine((v) => !contientUnLien(v), "Écrivez votre nom sans adresse de site"),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(200)
      .optional()
      .nullable()
      .transform((v) => v || null)
      .pipe(z.string().email("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).").nullable()),
    phone: z
      .string()
      .trim()
      .max(30)
      .optional()
      .nullable()
      // Un numéro inexploitable était ignoré en silence : le client croyait son téléphone enregistré.
      .refine((v) => !v || normalizePhone(v) !== null, { message: "Numéro de téléphone incomplet." })
      .transform((v) => (v ? normalizePhone(v) : null)),
    consentEmail: z.boolean().optional(),
    /** Champ piège invisible : rempli seulement par les robots. */
    website: z.string().optional().nullable(),
  })
  .refine((d) => d.email || d.phone, { message: "Indiquez votre e-mail ou votre téléphone." })
  // Case cochée sans adresse : l'accord était perdu sans le dire au client (C04-183).
  .refine((d) => !d.consentEmail || d.email, { message: EMAIL_POUR_NOUVELLES });

/**
 * Inscription d'un client depuis le QR du restaurant : retrouve sa fiche (même e-mail ou même téléphone) ou la crée, puis
 * lui donne sa carte (ou rend celle qu'il a déjà). Renvoie le numéro de la carte.
 */
export async function publicSignup(
  code: string,
  input: z.input<typeof signupSchema>,
  meta: { ip: string | null },
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<SignupResult> {
  return withoutTenant(async () => {
    const r = await programBySignup(code, dbx);
    if (!r) throw new LoyaltyError("Cette carte de fidélité n'est pas disponible. Demandez au restaurant.");
    const d = signupSchema.parse(input);
    if (d.website) throw new LoyaltyError("Demande refusée.");
    return sousLimite(
      {
        ip: meta.ip,
        kind: "fidelite",
        minutes: SIGNUP_WINDOW_MINUTES,
        max: SIGNUP_IP_LIMIT,
        refus: () => new LoyaltyError("Trop de demandes : réessayez dans quelques minutes."),
      },
      dbx,
      (rendre) => inscrire(r, d, now, dbx, rendre),
    );
  });
}

/** Tient la fiche du client, avant sa carte. Rend la fiche du moment, ou rien si elle vient d'être fusionnée ou effacée. */
async function tenirClient(tx: Tx, org: string, id: string) {
  const c = schema.customers;
  const [r] = await tx
    .select()
    .from(c)
    .where(and(eq(c.organizationId, org), eq(c.id, id), isNull(c.anonymizedAt)))
    .for("no key update");
  return r ?? null;
}

async function inscrire(
  r: NonNullable<Awaited<ReturnType<typeof programBySignup>>>,
  d: z.output<typeof signupSchema>,
  now: Date,
  dbx: DB,
  rendre: () => Promise<void>,
): Promise<SignupResult> {
  const org = r.p.organizationId,
    c = schema.customers,
    lc = schema.loyaltyCards;
  return dbx.transaction(async (tx) => {
    // Deux envois au même instant : le second attend, puis retrouve la fiche du premier (jamais deux fiches).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`fidelite:${org}`}))`);
    const match = [
      d.email ? sql`lower(${c.email}) = ${d.email}` : undefined,
      d.phone ? eq(c.phone, d.phone) : undefined,
    ].filter((x) => x !== undefined);
    const chercher = () =>
      tx
        .select()
        .from(c)
        .where(and(eq(c.organizationId, org), isNull(c.anonymizedAt), or(...match)))
        // Plusieurs fiches possibles (e-mail de l'une, téléphone de l'autre) : l'e-mail d'abord, car le lien de la carte y
        // part ; puis la fiche qui a déjà sa carte ici, puis la plus ancienne. Jamais l'ordre de la base (C04-032).
        .orderBy(
          ...(d.email ? [sql`(lower(${c.email}) is not distinct from ${d.email}) desc`] : []),
          sql`exists (select 1 from ${lc} where ${lc.customerId} = ${c.id} and ${lc.establishmentId} = ${r.p.establishmentId}) desc`,
          c.createdAt,
          c.id,
        )
        .limit(1);
    let [found] = await chercher();
    // Fiche tenue puis cherchée de nouveau (C12-373) : fusionnée, l'inscription échouait ; effacée, la carte allait sur la fiche
    // anonyme et un e-mail repartait vers l'adresse que la personne venait de faire effacer.
    for (let essai = 0; found; essai++) {
      const tenue = await tenirClient(tx, org, found.id);
      if (tenue) {
        found = tenue;
        break;
      }
      if (essai === 5) throw new LoyaltyError("Réessayez dans un instant.");
      [found] = await chercher();
    }
    const consent = !!(d.consentEmail && d.email);
    const customer =
      found ??
      (
        await tx
          .insert(c)
          .values({
            organizationId: org,
            firstName: d.firstName,
            lastName: d.lastName,
            email: d.email,
            phone: d.phone,
            ...(consent
              ? {
                  consentEmail: true,
                  consentAt: now,
                  consentSource: "site" as const,
                  // Preuve par canal (audit Marketing MK-16, v0.581).
                  consentEmailAt: now,
                  consentEmailSource: "site" as const,
                }
              : {}),
          })
          .returning()
      )[0]!;
    const card = await cardFor(tx, org, r.p.establishmentId, customer.id, "inscription");
    if (card.created)
      await writeAudit(tx, {
        organizationId: org,
        userId: null,
        action: "loyalty.card_create",
        entityType: "customer",
        entityId: customer.id,
        after: { establishmentId: r.p.establishmentId, source: "inscription", existing: !!found },
      });
    if (!found) return { card: card.code };
    // Demande renvoyée : tout est identique et la fiche vient d'être créée par cette même inscription.
    if (
      !card.created &&
      found.createdAt.getTime() > Date.now() - RESEND_MINUTES * 60_000 &&
      found.firstName === d.firstName &&
      found.lastName === d.lastName &&
      (found.email ?? null) === d.email &&
      (found.phone ?? null) === d.phone &&
      (await signedUpHere(tx, r.p.establishmentId, found.id))
    ) {
      await rendre();
      return { card: card.code };
    }
    // Accord coché : ajouté à la fiche seulement si l'adresse tapée est la sienne, comme à la réservation (MKT-06).
    if (consent && found.email?.trim().toLowerCase() === d.email && !found.consentEmail) {
      await tx
        .update(c)
        .set({
          consentEmail: true,
          consentAt: now,
          consentSource: "site",
          consentEmailAt: now,
          consentEmailSource: "site",
          updatedAt: now,
        })
        .where(eq(c.id, found.id));
      await writeAudit(tx, {
        organizationId: org,
        userId: null,
        action: "customer.consent",
        entityType: "customer",
        entityId: found.id,
        before: { consentEmail: false },
        after: { consentEmail: true, source: "site" },
      });
    }
    // Fiche existante : un téléphone ou un e-mail tapé ne prouve pas l'identité (audit Marketing 18/12). La carte n'est
    // jamais montrée ici : son lien part à l'adresse e-mail déjà sur la fiche, sinon l'équipe l'ouvre au restaurant.
    // Même réponse dans les deux cas, pour ne pas révéler ce que contient la fiche.
    const to = (found.email ?? "").trim();
    const subject = `Votre carte de fidélité ${r.establishment}`;
    // Le même lien demandé plusieurs fois de suite : un seul e-mail par quart d'heure (C04-070).
    if (to && !(await linkJustSent(tx, org, to, subject)))
      await enqueueMail(tx, org, {
        kind: CARD_LINK_MAIL_KIND,
        to,
        subject,
        text: [
          personalize("Bonjour {prénom},", found.firstName),
          "",
          `Voici le lien de votre carte de fidélité ${r.establishment} :`,
          cardUrl(card.code),
          "",
          "Gardez ce lien pour vous : il ouvre votre carte. Si vous n'avez rien demandé, ignorez ce message.",
        ].join("\n"),
      });
    return { card: null };
  });
}

/** Lien de carte déjà en route vers cette adresse depuis moins d'un quart d'heure (un envoi en échec ne compte pas). */
async function linkJustSent(dbx: DB, org: string, to: string, subject: string) {
  const o = schema.emailOutbox;
  const [r] = await dbx
    .select({ id: o.id })
    .from(o)
    .where(
      and(
        eq(o.organizationId, org),
        eq(o.kind, CARD_LINK_MAIL_KIND),
        eq(o.toEmail, to.toLowerCase()),
        eq(o.subject, subject.slice(0, 200)),
        ne(o.status, "echec"),
        gte(o.createdAt, sql`now() - make_interval(mins => ${RESEND_MINUTES})`),
      ),
    )
    .limit(1);
  return !!r;
}

/** Carte créée par une inscription libre (pas par l'équipe) et encore sans tampon. */
async function signedUpHere(dbx: DB, establishmentId: string, customerId: string) {
  const lc = schema.loyaltyCards;
  const [r] = await dbx
    .select({ id: lc.id })
    .from(lc)
    .where(
      and(
        eq(lc.establishmentId, establishmentId),
        eq(lc.customerId, customerId),
        eq(lc.source, "inscription"),
        isNull(lc.lastStampAt),
      ),
    );
  return !!r;
}

async function cardFor(dbx: DB, org: string, establishmentId: string, customerId: string, source: string) {
  const lc = schema.loyaltyCards;
  const [existing] = await dbx
    .select({ code: lc.code })
    .from(lc)
    .where(and(eq(lc.establishmentId, establishmentId), eq(lc.customerId, customerId)));
  if (existing) return { code: existing.code, created: false };
  const [row] = await dbx
    .insert(lc)
    .values({ organizationId: org, establishmentId, customerId, code: newCode(), source })
    .onConflictDoNothing()
    .returning({ code: lc.code });
  if (row) return { code: row.code, created: true };
  const [again] = await dbx
    .select({ code: lc.code })
    .from(lc)
    .where(and(eq(lc.establishmentId, establishmentId), eq(lc.customerId, customerId)));
  return { code: again!.code, created: false };
}

/** Carte créée par l'équipe depuis la fiche client. */
export async function createCardForCustomer(
  ctx: AccessContext,
  input: { customerId: string; establishmentId: string },
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "customers.manage");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  // Même règle que la fiche : la carte ouvre l'accès au client, elle ne se crée pas pour celui d'un autre restaurant (C04-336).
  const cu = await loadCustomer(ctx, input.customerId, dbx);
  if (cu.anonymizedAt) throw new LoyaltyError("Client introuvable.", { code: "introuvable" });
  const lp = schema.loyaltyPrograms;
  const [p] = await dbx
    .select({ id: lp.id })
    .from(lp)
    .where(and(eq(lp.organizationId, ctx.organizationId), eq(lp.establishmentId, input.establishmentId)));
  if (!p) throw new LoyaltyError("Créez d'abord le programme de fidélité.");
  return dbx.transaction(async (tx) => {
    // Relue sous verrou (C12-373) : effacée ou fusionnée pendant ce temps, la fiche ne reçoit plus de carte.
    if (!(await tenirClient(tx, ctx.organizationId, cu.id)))
      throw new LoyaltyError("Client introuvable.", { code: "introuvable" });
    const card = await cardFor(tx, ctx.organizationId, input.establishmentId, cu.id, "equipe");
    if (card.created)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "loyalty.card_create",
        entityType: "customer",
        entityId: cu.id,
        after: { establishmentId: input.establishmentId, source: "equipe" },
      });
    return card.code;
  });
}

/* ───────────── Carte (page publique, Wallet) ───────────── */

async function loadCard(code: string, dbx: DB) {
  if (!isCode(code)) return null;
  const lc = schema.loyaltyCards;
  const [r] = await dbx
    .select({
      card: lc,
      program: schema.loyaltyPrograms,
      establishment: schema.establishments.name,
      firstName: schema.customers.firstName,
      anonymized: schema.customers.anonymizedAt,
    })
    .from(lc)
    .innerJoin(schema.loyaltyPrograms, eq(schema.loyaltyPrograms.establishmentId, lc.establishmentId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, lc.establishmentId))
    .innerJoin(schema.customers, eq(schema.customers.id, lc.customerId))
    .where(eq(lc.code, code))
    .limit(1);
  return r && !r.anonymized ? r : null;
}

export interface PublicCard extends WalletCard {
  organizationId: string;
  customerId: string;
  active: boolean;
  appleWallet: boolean;
  googleWallet: boolean;
}

function toPublic(
  r: NonNullable<Awaited<ReturnType<typeof loadCard>>>,
  state: { progress: number; available: number },
) {
  return {
    id: r.card.id,
    code: r.card.code,
    organizationId: r.card.organizationId,
    establishmentId: r.card.establishmentId,
    customerId: r.card.customerId,
    establishment: r.establishment,
    firstName: r.firstName,
    rewardLabel: r.program.rewardLabel,
    visitsPerReward: r.program.visitsPerReward,
    progress: state.progress,
    available: state.available,
    active: r.program.active,
    url: cardUrl(r.card.code),
    appleWallet: !!r.card.appleWalletAt,
    googleWallet: !!r.card.googleWalletAt,
  } satisfies PublicCard;
}

/** Carte vue par son numéro (page publique, Wallet) : prénom, établissement, tampons. null si inconnue. */
export async function publicCard(code: string, today: string, dbx: DB = defaultDb): Promise<PublicCard | null> {
  return withoutTenant(async () => {
    const r = await loadCard(code, dbx);
    if (!r) return null;
    const { state } = await customerCounts(r.card.organizationId, r.program, r.card.customerId, today, dbx);
    return toPublic(r, state);
  });
}

/** Carte ajoutée à un Wallet (statistiques). */
export async function markWallet(code: string, kind: "apple" | "google", now = new Date(), dbx: DB = defaultDb) {
  if (!isCode(code)) return;
  const lc = schema.loyaltyCards;
  const col = kind === "apple" ? lc.appleWalletAt : lc.googleWalletAt;
  await withoutTenant(() =>
    dbx
      .update(lc)
      .set(kind === "apple" ? { appleWalletAt: now } : { googleWalletAt: now })
      .where(and(eq(lc.code, code), isNull(col))),
  );
}

/* ───────────── Personnel : tampon et récompense ───────────── */

/**
 * Tamponner une carte et remettre la récompense (v0.654.2, demande de Jonas du 20/12) : ceux qui gèrent les clients, et
 * l'équipe qui a l'accès Marketing (appli ALTAIR Marketing), sans lui ouvrir les fiches clients.
 */
export function canStampCards(ctx: AccessContext): boolean {
  return hasPermission(ctx, "customers.manage") || hasPermission(ctx, "marketing.manage");
}

async function staffCard(ctx: AccessContext, code: string, dbx: DB) {
  if (!canStampCards(ctx)) throw new PermissionDeniedError("customers.manage");
  const r = await loadCard(code, dbx);
  if (!r || r.card.organizationId !== ctx.organizationId) throw new LoyaltyError("Carte inconnue dans ce restaurant.");
  await requireEstablishment(ctx, r.card.establishmentId, dbx);
  return r;
}

/** Met à jour la carte dans Google Wallet si le client l'y a ajoutée (sans bloquer le tampon en cas d'erreur). */
async function refreshGoogle(card: PublicCard) {
  const cfg = googleWalletConfig();
  if (!cfg || !card.googleWallet) return;
  try {
    await updateObject(card, cfg);
  } catch (e) {
    console.error("[google wallet]", e);
  }
}

/**
 * Un tampon (une visite). Refusé s'il y a déjà eu un tampon dans les 2 dernières heures, ou si la visite du jour est déjà
 * comptée par une réservation honorée (pas de double compte). La copie du téléphone suit après la réponse (`refreshCard`).
 */
export async function stampCard(
  ctx: AccessContext,
  code: string,
  today: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  const r = await staffCard(ctx, code, dbx);
  const tooSoon = () => new LoyaltyError("Déjà tamponnée il y a moins de 2 heures.");
  if (r.card.lastStampAt && now.getTime() - r.card.lastStampAt.getTime() < STAMP_GAP_MINUTES * 60_000) throw tooSoon();
  const res = schema.reservations;
  const [visit] = await dbx
    .select({ id: res.id })
    .from(res)
    .where(
      and(
        eq(res.organizationId, ctx.organizationId),
        eq(res.establishmentId, r.card.establishmentId),
        eq(res.customerId, r.card.customerId),
        // Après minuit, le dîner de la veille est encore la même visite.
        or(
          eq(res.day, today),
          and(
            gte(res.endsAt, new Date(now.getTime() - STAMP_VISIT_HOURS * 3_600_000)),
            lte(res.startsAt, new Date(now.getTime() + STAMP_VISIT_HOURS * 3_600_000)),
          ),
        ),
        inArray(res.status, [...VISIT_STATUSES]),
      ),
    )
    .limit(1);
  if (visit) throw new LoyaltyError("Visite déjà comptée par sa réservation.");
  // Deux scans au même instant : un seul « prend » la carte (mise à jour conditionnelle), l'autre est refusé (MK-26).
  const lc = schema.loyaltyCards;
  const state = await dbx.transaction(async (tx) => {
    // Le client, puis sa carte : même ordre que la fusion de deux fiches (C12-365).
    const cu = schema.customers;
    await tx.select({ id: cu.id }).from(cu).where(eq(cu.id, r.card.customerId)).for("key share");
    const claimed = await tx
      .update(lc)
      .set({ lastStampAt: now })
      .where(
        and(
          eq(lc.id, r.card.id),
          or(isNull(lc.lastStampAt), lt(lc.lastStampAt, new Date(now.getTime() - STAMP_GAP_MINUTES * 60_000))),
        ),
      )
      .returning({ customerId: lc.customerId });
    if (!claimed.length) throw tooSoon();
    return adjustLoyaltyChecked(
      ctx,
      // Fiche fusionnée à l'instant : le tampon va au client gardé, qui a repris la carte.
      { establishmentId: r.card.establishmentId, customerId: claimed[0]!.customerId, visits: 1, reason: STAMP_LABEL },
      today,
      tx,
    );
  });
  return toPublic(r, state);
}

/** Remise de la récompense depuis la carte. */
export async function redeemCard(ctx: AccessContext, code: string, today: string, dbx: DB = defaultDb) {
  const r = await staffCard(ctx, code, dbx);
  const { remaining } = await redeemRewardChecked(
    ctx,
    { establishmentId: r.card.establishmentId, customerId: r.card.customerId },
    today,
    dbx,
  );
  return toPublic(r, remaining);
}

/* ───────────── Apple Wallet : service web (audit Marketing MK-08, v0.584) ───────────── */
/*
 * Protocole d'Apple (« Adding a Web Service to Update Passes », lu le 18/12/2026) : la carte porte webServiceURL et
 * authenticationToken ; le téléphone s'inscrit (POST …/registrations), Apple le prévient par APNs à chaque tampon, il
 * demande les cartes changées (GET …/registrations?passesUpdatedSince) puis la carte à jour (GET /v1/passes).
 */

const WALLET_WS_PATH = "/api/wallet/apple/ws";
const SERIAL_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Appareils prévenus par carte, au plus. */
export const WALLET_MAX_DEVICES = 10;
const DEVICE_RE = /^[A-Za-z0-9._-]{1,200}$/;

/** Adresse et jeton à mettre dans la carte ; jeton créé au premier téléchargement. null si le site n'est pas en https. */
export async function appleWalletUpdates(code: string, dbx: DB = defaultDb): Promise<PassUpdates | null> {
  const base = siteUrl().replace(/\/+$/, "");
  if (!isCode(code) || !/^https:\/\//.test(base)) return null;
  const lc = schema.loyaltyCards;
  return withoutTenant(async () => {
    const [c] = await dbx.select({ token: lc.appleAuthToken }).from(lc).where(eq(lc.code, code));
    if (!c) return null;
    let token = c.token;
    if (!token) {
      const fresh = randomBytes(24).toString("base64url");
      const [set] = await dbx
        .update(lc)
        .set({ appleAuthToken: fresh })
        .where(and(eq(lc.code, code), isNull(lc.appleAuthToken)))
        .returning({ token: lc.appleAuthToken });
      token =
        set?.token ??
        (await dbx.select({ token: lc.appleAuthToken }).from(lc).where(eq(lc.code, code)))[0]?.token ??
        null;
    }
    return token ? { webServiceURL: `${base}${WALLET_WS_PATH}`, authenticationToken: token } : null;
  });
}

const sameToken = (a: string, b: string) => {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Carte désignée par Apple (type de carte + numéro de série), si l'en-tête « ApplePass <jeton> » est le sien. */
async function walletCardFor(passTypeId: string, serial: string, authorization: string | null, dbx: DB) {
  const cfg = appleWalletConfig();
  const token = /^ApplePass ([\w-]{16,100})$/.exec(authorization ?? "")?.[1];
  if (!cfg || passTypeId !== cfg.passTypeId || !SERIAL_RE.test(serial) || !token) return null;
  const lc = schema.loyaltyCards;
  const [c] = await dbx
    .select({
      id: lc.id,
      code: lc.code,
      organizationId: lc.organizationId,
      token: lc.appleAuthToken,
      updatedAt: lc.passUpdatedAt,
    })
    .from(lc)
    .where(eq(lc.id, serial));
  return c?.token && sameToken(c.token, token) ? c : null;
}

/** Inscription d'un téléphone : 201 nouvelle, 200 déjà connue, 401 refusée. */
export async function registerWalletDevice(
  a: { deviceLibraryId: string; passTypeId: string; serial: string; authorization: string | null; pushToken: unknown },
  dbx: DB = defaultDb,
): Promise<201 | 200 | 401 | 400> {
  return withoutTenant(async () => {
    const c = await walletCardFor(a.passTypeId, a.serial, a.authorization, dbx);
    if (!c) return 401;
    if (
      !DEVICE_RE.test(a.deviceLibraryId) ||
      typeof a.pushToken !== "string" ||
      !/^[0-9a-fA-F]{16,200}$/.test(a.pushToken)
    )
      return 400;
    const R = schema.loyaltyWalletRegistrations;
    const [prev] = await dbx
      .select({ id: R.id })
      .from(R)
      .where(and(eq(R.cardId, c.id), eq(R.deviceLibraryId, a.deviceLibraryId)));
    await dbx
      .insert(R)
      .values({
        organizationId: c.organizationId,
        cardId: c.id,
        deviceLibraryId: a.deviceLibraryId,
        pushToken: a.pushToken,
      })
      .onConflictDoUpdate({
        target: [R.cardId, R.deviceLibraryId],
        set: { pushToken: a.pushToken, updatedAt: new Date() },
      });
    // Une carte vit sur quelques appareils : au-delà, les plus anciens sont oubliés (chaque tampon les prévient tous).
    if (!prev)
      await dbx
        .delete(R)
        .where(
          and(
            eq(R.cardId, c.id),
            notInArray(
              R.id,
              dbx
                .select({ id: R.id })
                .from(R)
                .where(eq(R.cardId, c.id))
                .orderBy(desc(R.updatedAt), desc(R.id))
                .limit(WALLET_MAX_DEVICES),
            ),
          ),
        );
    await markWallet(c.code, "apple", new Date(), dbx);
    return prev ? 200 : 201;
  });
}

/** Le téléphone a retiré la carte : 200, ou 401 si le jeton n'est pas celui de la carte. */
export async function unregisterWalletDevice(
  a: { deviceLibraryId: string; passTypeId: string; serial: string; authorization: string | null },
  dbx: DB = defaultDb,
): Promise<200 | 401> {
  return withoutTenant(async () => {
    const c = await walletCardFor(a.passTypeId, a.serial, a.authorization, dbx);
    if (!c) return 401;
    const R = schema.loyaltyWalletRegistrations;
    await dbx.delete(R).where(and(eq(R.cardId, c.id), eq(R.deviceLibraryId, a.deviceLibraryId)));
    return 200;
  });
}

/**
 * Cartes de ce téléphone changées depuis `since` (repère rendu la fois d'avant : millisecondes). null = rien de neuf (204).
 * Le secret ici est l'identifiant de la bibliothèque Wallet du téléphone, comme le prévoit Apple.
 */
export async function walletSerialsForDevice(
  deviceLibraryId: string,
  passTypeId: string,
  since: string | null,
  dbx: DB = defaultDb,
): Promise<{ serialNumbers: string[]; lastUpdated: string } | null> {
  const cfg = appleWalletConfig();
  if (!cfg || passTypeId !== cfg.passTypeId || !DEVICE_RE.test(deviceLibraryId)) return null;
  const after = since && /^\d{1,15}$/.test(since) ? new Date(Number(since)) : null;
  return withoutTenant(async () => {
    const R = schema.loyaltyWalletRegistrations,
      lc = schema.loyaltyCards;
    const rows = await dbx
      .select({ id: lc.id, updatedAt: lc.passUpdatedAt })
      .from(R)
      .innerJoin(lc, eq(lc.id, R.cardId))
      .where(
        and(
          eq(R.deviceLibraryId, deviceLibraryId),
          after ? sql`date_trunc('milliseconds', ${lc.passUpdatedAt}) > ${after}` : undefined,
        ),
      );
    if (!rows.length) return null;
    const last = Math.max(...rows.map((r) => r.updatedAt.getTime()));
    return { serialNumbers: rows.map((r) => r.id), lastUpdated: String(last) };
  });
}

/** Carte à jour demandée par le téléphone (numéro de série + jeton). null = 401. */
export async function walletPassBySerial(
  passTypeId: string,
  serial: string,
  authorization: string | null,
  today: string,
  dbx: DB = defaultDb,
): Promise<{ card: PublicCard; updates: PassUpdates; updatedAt: Date } | null> {
  const c = await withoutTenant(() => walletCardFor(passTypeId, serial, authorization, dbx));
  if (!c) return null;
  const card = await publicCard(c.code, today, dbx);
  const updates = await appleWalletUpdates(c.code, dbx);
  return card && updates ? { card, updates, updatedAt: c.updatedAt } : null;
}

/**
 * Carte changée (tampon, récompense) : date de changement avancée, puis chaque téléphone inscrit est prévenu par APNs ;
 * les jetons refusés par Apple sont oubliés. Jamais bloquant pour le tampon.
 */
export async function refreshApple(cardId: string, dbx: DB = defaultDb, push = pushPassUpdates) {
  try {
    await withoutTenant(async () => {
      const lc = schema.loyaltyCards,
        R = schema.loyaltyWalletRegistrations;
      await dbx.update(lc).set({ passUpdatedAt: new Date() }).where(eq(lc.id, cardId));
      const cfg = appleWalletConfig();
      if (!cfg) return;
      const regs = await dbx.select({ id: R.id, token: R.pushToken }).from(R).where(eq(R.cardId, cardId));
      if (!regs.length) return;
      const res = await push(
        regs.map((r) => r.token),
        cfg,
      );
      const dead = regs.filter((r) => res.some((x) => x.token === r.token && tokenIsDead(x))).map((r) => r.id);
      if (dead.length) await dbx.delete(R).where(inArray(R.id, dead));
    });
  } catch (e) {
    console.error("[apple wallet]", e);
  }
}

/**
 * Visites changées ailleurs que par la carte (fusion de fiches, venue notée, correction ou récompense depuis la fiche) : chaque carte du client se met à jour dans son téléphone.
 * Jamais bloquant : le changement est déjà enregistré.
 */
export async function refreshCustomerCards(
  organizationId: string,
  customerId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  const lc = schema.loyaltyCards;
  try {
    const cards = await dbx
      .select({ id: lc.id, code: lc.code })
      .from(lc)
      .where(and(eq(lc.organizationId, organizationId), eq(lc.customerId, customerId)));
    await refreshEach(cards, today, dbx);
  } catch (e) {
    console.error("[cartes de fidélité]", e);
  }
}

/** Tampon ou récompense depuis la carte : sa copie dans le téléphone du client, une fois le geste enregistré. */
export async function refreshCard(organizationId: string, code: string, today: string, dbx: DB = defaultDb) {
  const lc = schema.loyaltyCards;
  try {
    if (!isCode(code)) return;
    const cards = await dbx
      .select({ id: lc.id, code: lc.code })
      .from(lc)
      .where(and(eq(lc.organizationId, organizationId), eq(lc.code, code)));
    await refreshEach(cards, today, dbx);
  } catch (e) {
    console.error("[cartes de fidélité]", e);
  }
}

async function refreshEach(cards: { id: string; code: string }[], today: string, dbx: DB) {
  for (const c of cards) {
    const card = await publicCard(c.code, today, dbx);
    if (card) await refreshGoogle(card);
    await refreshApple(c.id, dbx);
  }
}

/**
 * Règle du programme changée (nombre de visites, récompense, date de départ, arrêt) : les cartes déjà rangées dans un téléphone
 * gardaient l'ancienne promesse (C04-123). Une carte jamais ajoutée à Apple ou Google Wallet se relit seule à l'ouverture.
 */
export async function refreshProgramCards(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  const lc = schema.loyaltyCards;
  try {
    const cards = await dbx
      .select({ id: lc.id, code: lc.code })
      .from(lc)
      .where(
        and(
          eq(lc.organizationId, organizationId),
          eq(lc.establishmentId, establishmentId),
          or(isNotNull(lc.appleWalletAt), isNotNull(lc.googleWalletAt)),
        ),
      );
    await refreshEach(cards, today, dbx);
  } catch (e) {
    console.error("[cartes de fidélité]", e);
  }
}

/* ───────────── Statistiques (KPI) ───────────── */

export interface CardKpis {
  cards: number;
  newThisMonth: number;
  /** Cartes avec un tampon ou une visite dans les 90 derniers jours. */
  active90: number;
  stampsThisMonth: number;
  rewardsThisMonth: number;
  /** Cartes revenues au moins 2 fois (tampons + visites du programme). */
  returning: number;
  inWallet: number;
}

export async function cardKpis(
  ctx: AccessContext,
  program: Program,
  today: string,
  dbx: DB = defaultDb,
): Promise<CardKpis> {
  assertPermission(ctx, "customers.view");
  await requireEstablishment(ctx, program.establishmentId, dbx);
  const lc = schema.loyaltyCards,
    le = schema.loyaltyEvents,
    r = schema.reservations;
  const month = `${today.slice(0, 7)}-01`;
  // Table nommée en toutes lettres : dans une sélection sans jointure, Drizzle écrit la colonne seule, et la
  // sous-requête comparait alors « customer_id » à lui-même (chaque carte comptait les passages de tous, C04-034).
  const card = sql.raw('"loyalty_cards"');
  const [k] = await dbx
    .select({
      cards: sql<number>`count(*)::int`,
      newThisMonth: sql<number>`count(*) filter (where ${lc.createdAt} >= (${month}::date::timestamp at time zone 'Europe/Paris'))::int`,
      inWallet: sql<number>`count(*) filter (where ${lc.appleWalletAt} is not null or ${lc.googleWalletAt} is not null)::int`,
      active90: sql<number>`count(*) filter (where exists (
        select 1 from ${le} where ${le.customerId} = ${card}.customer_id and ${le.establishmentId} = ${card}.establishment_id
          and ${le.kind} = 'ajustement' and ${le.createdAt} >= ((${today}::date - 89)::timestamp at time zone 'Europe/Paris'))
        or exists (select 1 from ${r} where ${r.customerId} = ${card}.customer_id and ${r.establishmentId} = ${card}.establishment_id
          and ${r.status} in ('arrivee','terminee') and ${r.day} >= ${today}::date - 89 and ${r.day} <= ${today}::date))::int`,
      returning: sql<number>`count(*) filter (where (
        select count(*) from ${le} where ${le.customerId} = ${card}.customer_id and ${le.establishmentId} = ${card}.establishment_id
          and ${le.kind} = 'ajustement' and ${le.visits} > 0) + (
        select count(*) from ${r} where ${r.customerId} = ${card}.customer_id and ${r.establishmentId} = ${card}.establishment_id
          and ${r.status} in ('arrivee','terminee') and ${r.day} >= ${program.startsOn}::date and ${r.day} <= ${today}::date
          and ${visitNotStamped}) >= 2)::int`,
    })
    .from(lc)
    .where(and(eq(lc.organizationId, ctx.organizationId), eq(lc.establishmentId, program.establishmentId)));
  const [e] = await dbx
    .select({
      stamps: sql<number>`count(*) filter (where ${le.kind} = 'ajustement' and ${le.label} = ${STAMP_LABEL})::int`,
      rewards: sql<number>`count(*) filter (where ${le.kind} = 'recompense')::int`,
    })
    .from(le)
    .where(
      and(
        eq(le.organizationId, ctx.organizationId),
        eq(le.establishmentId, program.establishmentId),
        // Mois et 90 jours comptés à l'heure de Paris (une carte créée le 1er à 0 h 30 compte dans le mois, tour 6).
        gte(le.createdAt, sql`(${month}::date::timestamp at time zone 'Europe/Paris')`),
      ),
    );
  return {
    cards: k?.cards ?? 0,
    newThisMonth: k?.newThisMonth ?? 0,
    active90: k?.active90 ?? 0,
    stampsThisMonth: e?.stamps ?? 0,
    rewardsThisMonth: e?.rewards ?? 0,
    returning: k?.returning ?? 0,
    inWallet: k?.inWallet ?? 0,
  };
}
