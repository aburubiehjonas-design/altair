/**
 * Tablettes de l'établissement (v0.154) : borne de pointage et tablette HACCP, appairées depuis l'administration
 * avec un code à usage unique, sans compte de gérant ouvert sur la tablette.
 *
 * - La tablette garde un jeton dans un cookie ; seule son empreinte est en base. Retirer la tablette coupe l'accès aussitôt.
 * - Borne : agit avec les droits de la personne qui l'a créée, réduits au seul pointage (clock.kiosk) dans son établissement.
 * - Tablette ou téléphone HACCP : fermé tant que personne n'a tapé de code. Deux façons de l'ouvrir :
 *   · code de l'établissement (v0.191, recommandé) : un seul code fixé par le responsable, sans choisir de salarié ;
 *     l'appareil agit alors avec son propre compte technique, réduit à l'HACCP (« Tablette HACCP · Cuisine »).
 *   · sans code d'établissement : le salarié touche son nom et tape son code PIN (le même que pour pointer), l'appareil
 *     agit avec SON compte réduit à l'HACCP, chaque relevé porte son nom.
 * - Si la personne qui a créé la tablette perd son accès (départ, droits retirés), la tablette cesse de fonctionner.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { writeAudit } from "./audit";
import { loadAccessContext } from "./access";
import { requireEstablishment } from "./scope";
import { ClockError, verifyEmployeePin } from "./clock";
import { countRecent, recordFailure } from "./auth";
import { HaccpCodeError, ensureDeviceUser, hasHaccpCode, verifyHaccpCode } from "./haccp-access";
import { withoutTenant } from "@/lib/db/tenant";

export class TabletError extends Error {}

export const TABLET_MODES = ["pointeuse", "haccp"] as const;
export type TabletMode = (typeof TABLET_MODES)[number];
export const TABLET_MODE_LABEL: Record<TabletMode, string> = { pointeuse: "Borne de pointage", haccp: "Tablette HACCP" };
/** Droit nécessaire pour créer, réappairer ou retirer une tablette de ce type. */
export const TABLET_MANAGE_PERMISSION: Record<TabletMode, Permission> = { pointeuse: "clock.manage", haccp: "haccp.manage" };
/** Ce que la tablette peut faire. Tablette HACCP : droits du salarié identifié, réduits à ceux-ci. */
export const TABLET_PERMISSIONS: Record<TabletMode, readonly Permission[]> = { pointeuse: ["clock.kiosk"], haccp: ["haccp.view", "haccp.record"] };
/** Pages ouvertes sur la tablette (tout le reste renvoie vers /tablette). */
export function tabletAllowedPath(mode: TabletMode, hasOperator: boolean, path: string): boolean {
  const under = (p: string) => path === p || path.startsWith(`${p}/`);
  if (under("/tablette")) return true;
  return mode === "haccp" && hasOperator && under("/haccp");
}

export const PAIRING_MINUTES = 15;
export const OPERATOR_MINUTES = 10;
/** Appareil ouvert avec le code de l'établissement : il se referme après ce temps sans toucher l'écran. */
export const CODE_IDLE_MINUTES = 5;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const fullName = (e: { firstName: string; lastName: string; birthName: string }) => `${e.firstName} ${e.lastName || e.birthName}`.trim();
const shortName = (e: { firstName: string; lastName: string; birthName: string }) => `${e.firstName} ${(e.lastName || e.birthName).charAt(0)}.`.trim();

/** Code d'appairage lisible (8 caractères sans 0/O ni 1/I/L), affiché en deux groupes. */
export function newPairingCode(): string {
  return Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}
export const formatPairingCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;
export const normalizePairingCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);

const createSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  mode: z.enum(TABLET_MODES, { message: "Type de tablette invalide" }),
  name: z.string().trim().min(1, "Donnez un nom à la tablette (par exemple « Entrée du personnel »).").max(60, "60 caractères au maximum."),
  photoOnPunch: z.boolean().default(false),
  signatureOnPunch: z.boolean().default(false),
});

async function loadOwned(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new TabletError("Tablette introuvable.");
  const [d] = await dbx.select().from(schema.tabletDevices).where(and(eq(schema.tabletDevices.id, id), eq(schema.tabletDevices.organizationId, ctx.organizationId)));
  if (!d) throw new TabletError("Tablette introuvable.");
  assertPermission(ctx, TABLET_MANAGE_PERMISSION[d.mode as TabletMode]);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return d;
}

/** Crée une tablette et son code d'appairage (à taper sur la tablette dans les 15 minutes). */
export async function createTablet(ctx: AccessContext, input: z.input<typeof createSchema>, now: Date = new Date(), dbx: DB = defaultDb) {
  const v = createSchema.parse(input);
  assertPermission(ctx, TABLET_MANAGE_PERMISSION[v.mode]);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const code = newPairingCode();
  const id = await dbx.transaction(async (tx) => {
    const [d] = await tx.insert(schema.tabletDevices).values({
      organizationId: ctx.organizationId, establishmentId: v.establishmentId, mode: v.mode, name: v.name, photoOnPunch: v.mode === "pointeuse" && v.photoOnPunch, signatureOnPunch: v.mode === "pointeuse" && v.signatureOnPunch,
      pairingCodeHash: sha(code), pairingExpiresAt: new Date(now.getTime() + PAIRING_MINUTES * 60_000), createdBy: ctx.userId,
    }).returning({ id: schema.tabletDevices.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "tablet.create", entityType: "tablet_device", entityId: d!.id, after: { mode: v.mode, name: v.name, establishmentId: v.establishmentId } });
    return d!.id;
  });
  return { id, code };
}

/**
 * Nouveau code d'appairage : la tablette actuelle (s'il y en a une) est déconnectée, la prochaine qui tape le code la remplace.
 * Le créateur devient la personne qui donne ses droits (réduits) à la borne.
 */
export async function renewPairingCode(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  const d = await loadOwned(ctx, id, dbx);
  const code = newPairingCode();
  await dbx.transaction(async (tx) => {
    await tx.update(schema.tabletDevices).set({
      pairingCodeHash: sha(code), pairingExpiresAt: new Date(now.getTime() + PAIRING_MINUTES * 60_000), tokenHash: null, pairedAt: null,
      operatorEmployeeId: null, operatorTokenHash: null, operatorUntil: null, revokedAt: null, createdBy: ctx.userId,
    }).where(eq(schema.tabletDevices.id, d.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "tablet.pairing_code", entityType: "tablet_device", entityId: d.id });
  });
  return { id: d.id, code };
}

/** Retire la tablette : elle perd l'accès immédiatement (la ligne reste pour l'historique). */
export async function revokeTablet(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  const d = await loadOwned(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(schema.tabletDevices).set({ revokedAt: now, tokenHash: null, pairingCodeHash: null, pairingExpiresAt: null, operatorEmployeeId: null, operatorTokenHash: null, operatorUntil: null })
      .where(eq(schema.tabletDevices.id, d.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "tablet.revoke", entityType: "tablet_device", entityId: d.id, after: { name: d.name } });
  });
}

export async function setTabletPhoto(ctx: AccessContext, id: string, on: boolean, dbx: DB = defaultDb) {
  const d = await loadOwned(ctx, id, dbx);
  if (d.mode !== "pointeuse") throw new TabletError("La photo au pointage concerne seulement la borne de pointage.");
  await dbx.transaction(async (tx) => {
    await tx.update(schema.tabletDevices).set({ photoOnPunch: on }).where(eq(schema.tabletDevices.id, d.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "tablet.photo", entityType: "tablet_device", entityId: d.id, after: { photoOnPunch: on } });
  });
}

/** Signature au doigt à chaque pointage (borne seulement). */
export async function setTabletSignature(ctx: AccessContext, id: string, on: boolean, dbx: DB = defaultDb) {
  const d = await loadOwned(ctx, id, dbx);
  if (d.mode !== "pointeuse") throw new TabletError("La signature au pointage concerne seulement la borne de pointage.");
  await dbx.transaction(async (tx) => {
    await tx.update(schema.tabletDevices).set({ signatureOnPunch: on }).where(eq(schema.tabletDevices.id, d.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "tablet.signature", entityType: "tablet_device", entityId: d.id, after: { signatureOnPunch: on } });
  });
}

/** Tablettes des établissements accessibles, pour les types que la personne gère. */
export async function listTablets(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  const modes = TABLET_MODES.filter((m) => hasPermission(ctx, TABLET_MANAGE_PERMISSION[m]));
  if (!modes.length) assertPermission(ctx, "clock.manage");
  const rows = await dbx.select({ d: schema.tabletDevices, est: schema.establishments.name, by: schema.users.displayName })
    .from(schema.tabletDevices)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.tabletDevices.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.tabletDevices.createdBy))
    .where(and(eq(schema.tabletDevices.organizationId, ctx.organizationId), isNull(schema.tabletDevices.revokedAt)))
    .orderBy(asc(schema.establishments.name), asc(schema.tabletDevices.createdAt));
  return rows
    .filter((r) => modes.includes(r.d.mode as TabletMode) && (ctx.establishmentIds === null || ctx.establishmentIds.includes(r.d.establishmentId)))
    .map(({ d, est, by }) => ({
      id: d.id, name: d.name, mode: d.mode as TabletMode, establishmentId: d.establishmentId, establishmentName: est, createdByName: by,
      photoOnPunch: d.photoOnPunch, signatureOnPunch: d.signatureOnPunch, paired: !!d.tokenHash, pairedAt: d.pairedAt, lastSeenAt: d.lastSeenAt,
      waitingCode: !d.tokenHash && !!d.pairingExpiresAt && d.pairingExpiresAt > now, pairingExpiresAt: d.pairingExpiresAt,
    }));
}

/* ───────────── Côté tablette (sans compte connecté) ───────────── */

/** Appairage : le code tapé sur la tablette donne un jeton longue durée (cookie). Le code ne sert qu'une fois. */
export const PAIRING_MAX_FAILURES = 10;
export async function pairTablet(rawCode: string, now: Date = new Date(), dbx: DB = defaultDb, ip: string | null = null) {
  // Essais limités par connexion : un code ne se devine pas en boucle.
  if ((await countRecent(ip, "tablet_pair", PAIRING_MINUTES, dbx)) >= PAIRING_MAX_FAILURES) {
    throw new TabletError(`Trop d'essais depuis cette connexion. Réessayez dans ${PAIRING_MINUTES} minutes.`);
  }
  const code = normalizePairingCode(rawCode);
  if (code.length !== 8) throw new TabletError("Le code fait 8 caractères, par exemple K7PM-4QXT.");
  const token = randomBytes(32).toString("base64url");
  const [d] = await dbx.update(schema.tabletDevices).set({ tokenHash: sha(token), pairedAt: now, lastSeenAt: now, pairingCodeHash: null, pairingExpiresAt: null })
    .where(and(eq(schema.tabletDevices.pairingCodeHash, sha(code)), gt(schema.tabletDevices.pairingExpiresAt, now), isNull(schema.tabletDevices.revokedAt)))
    .returning();
  if (!d) {
    await recordFailure(ip, "tablet_pair", dbx);
    throw new TabletError("Code inconnu ou expiré : créez un nouveau code dans ALTAIR, menu Tablettes.");
  }
  await writeAudit(dbx, { organizationId: d.organizationId, userId: d.createdBy, action: "tablet.paired", entityType: "tablet_device", entityId: d.id });
  return { token, mode: d.mode as TabletMode, name: d.name };
}

export type TabletSession = {
  device: { id: string; mode: TabletMode; name: string; photoOnPunch: boolean; signatureOnPunch: boolean; establishmentId: string; establishmentName: string; organizationId: string };
  ctx: AccessContext;
  user: { id: string; displayName: string; email: string };
  /** employeeId null : appareil ouvert avec le code de l'établissement (aucun salarié identifié). */
  operator: { employeeId: string | null; name: string; until: Date } | null;
  /** Tablette HACCP : un code d'établissement est fixé (écran de code unique au lieu de la liste des salariés). */
  establishmentCode: boolean;
};

/**
 * Session de la tablette à partir de ses cookies ; null si le jeton est inconnu, la tablette retirée,
 * ou si la personne qui l'a créée n'a plus le droit de la gérer.
 */
export async function loadTabletSession(token: string | null, operatorToken: string | null, now: Date = new Date(), dbx: DB = defaultDb): Promise<TabletSession | null> {
  if (!token || token.length > 100) return null;
  const [row] = await dbx.select({ d: schema.tabletDevices, est: schema.establishments.name, org: schema.organizations })
    .from(schema.tabletDevices)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.tabletDevices.establishmentId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.tabletDevices.organizationId))
    .where(and(eq(schema.tabletDevices.tokenHash, sha(token)), isNull(schema.tabletDevices.revokedAt)));
  if (!row || row.org.suspendedAt) return null;
  const d = row.d, mode = d.mode as TabletMode;
  const creator = await loadAccessContext(d.createdBy, d.organizationId, dbx);
  if (!creator || !hasPermission(creator, TABLET_MANAGE_PERMISSION[mode]) || (creator.establishmentIds !== null && !creator.establishmentIds.includes(d.establishmentId))) return null;
  if (!d.lastSeenAt || now.getTime() - d.lastSeenAt.getTime() > 5 * 60_000) {
    await dbx.update(schema.tabletDevices).set({ lastSeenAt: now }).where(eq(schema.tabletDevices.id, d.id));
  }
  const device = { id: d.id, mode, name: d.name, photoOnPunch: d.photoOnPunch, signatureOnPunch: d.signatureOnPunch, establishmentId: d.establishmentId, establishmentName: row.est, organizationId: d.organizationId };
  const base = { organizationId: d.organizationId, role: "staff" as const, establishmentIds: [d.establishmentId] };
  const tabletUser = { id: d.createdBy, displayName: `${TABLET_MODE_LABEL[mode]} · ${d.name}`, email: "" };
  if (mode === "pointeuse") return { device, ctx: { ...base, userId: d.createdBy, permissions: new Set(TABLET_PERMISSIONS.pointeuse) }, user: tabletUser, operator: null, establishmentCode: false };

  const establishmentCode = await hasHaccpCode(d.organizationId, d.establishmentId, dbx);
  const none: TabletSession = { device, ctx: { ...base, userId: d.createdBy, permissions: new Set<Permission>() }, user: tabletUser, operator: null, establishmentCode };
  if (!operatorToken || !d.operatorTokenHash || !d.operatorUntil || d.operatorUntil <= now || d.operatorTokenHash !== sha(operatorToken)) return none;
  // Fenêtre glissante : chaque écran ouvert redonne 10 minutes (écriture au plus une fois par minute).
  const slide = async () => {
    if (d.operatorUntil!.getTime() - now.getTime() >= (OPERATOR_MINUTES - 1) * 60_000) return d.operatorUntil!;
    const until = new Date(now.getTime() + OPERATOR_MINUTES * 60_000);
    await dbx.update(schema.tabletDevices).set({ operatorUntil: until }).where(eq(schema.tabletDevices.id, d.id));
    return until;
  };
  if (!d.operatorEmployeeId) {
    // Ouvert avec le code de l'établissement : valable tant que ce code existe, avec le compte technique de l'appareil.
    if (!establishmentCode || !d.serviceUserId) return none;
    const until = await slide();
    return { device, ctx: { ...base, userId: d.serviceUserId, permissions: new Set(TABLET_PERMISSIONS.haccp) }, user: { id: d.serviceUserId, displayName: `Tablette HACCP · ${d.name}`, email: "" },
      operator: { employeeId: null, name: `Tablette ${d.name}`, until }, establishmentCode };
  }
  const [emp] = await dbx.select().from(schema.employees).where(and(eq(schema.employees.id, d.operatorEmployeeId), eq(schema.employees.organizationId, d.organizationId)));
  if (!emp?.userId || emp.archivedAt || emp.establishmentId !== d.establishmentId) return none;
  const own = await loadAccessContext(emp.userId, d.organizationId, dbx);
  const [u] = await dbx.select({ id: schema.users.id, displayName: schema.users.displayName, email: schema.users.email, disabledAt: schema.users.disabledAt }).from(schema.users).where(eq(schema.users.id, emp.userId));
  if (!own || !u || u.disabledAt) return none;
  const permissions = new Set(TABLET_PERMISSIONS.haccp.filter((p) => hasPermission(own, p)));
  if (!permissions.has("haccp.record")) return none;
  const until = await slide();
  return { device, ctx: { ...base, userId: emp.userId, permissions }, user: { id: u.id, displayName: u.displayName, email: u.email }, operator: { employeeId: emp.id, name: fullName(emp), until }, establishmentCode };
}

/** Salariés qui peuvent s'identifier sur la tablette (ceux qui ont un code PIN) : prénom et initiale seulement. */
export async function tabletPeople(device: TabletSession["device"], dbx: DB = defaultDb) {
  const rows = await dbx.select({ e: schema.employees }).from(schema.employees)
    .innerJoin(schema.clockPins, eq(schema.clockPins.employeeId, schema.employees.id))
    .where(and(eq(schema.employees.organizationId, device.organizationId), eq(schema.employees.establishmentId, device.establishmentId), isNull(schema.employees.archivedAt)))
    .orderBy(asc(schema.employees.team), asc(schema.employees.firstName));
  return rows.map(({ e }) => ({ id: e.id, label: shortName(e), team: e.team }));
}

/**
 * Tablette HACCP : le salarié s'identifie avec son code PIN (même blocage après 5 erreurs que la borne).
 * Il lui faut un accès ALTAIR (compte relié à sa fiche) avec le droit de faire des relevés HACCP.
 */
export async function startOperator(session: TabletSession, employeeId: string, pin: string, now: Date = new Date(), dbx: DB = defaultDb) {
  if (session.device.mode !== "haccp") throw new TabletError("Cette tablette sert au pointage.");
  if (!isUuid(employeeId)) throw new TabletError("Salarié introuvable.");
  const [emp] = await dbx.select().from(schema.employees).where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, session.device.organizationId)));
  if (!emp || emp.archivedAt || emp.establishmentId !== session.device.establishmentId) throw new TabletError("Salarié introuvable dans cet établissement.");
  try {
    await verifyEmployeePin({ ...session.ctx, permissions: null }, emp.id, pin, now, dbx);
  } catch (e) {
    if (e instanceof ClockError) throw new TabletError(e.message);
    throw e;
  }
  const own = emp.userId ? await loadAccessContext(emp.userId, session.device.organizationId, dbx) : null;
  if (!own) throw new TabletError(`${emp.firstName}, votre fiche n'est pas encore reliée à un accès ALTAIR : demandez à votre responsable de vous l'ouvrir (Équipe, votre fiche, Accès salarié).`);
  if (!hasPermission(own, "haccp.record")) throw new TabletError(`${emp.firstName}, votre accès ALTAIR ne permet pas de faire des relevés HACCP : voyez votre responsable.`);
  const token = randomBytes(24).toString("base64url");
  const until = new Date(now.getTime() + OPERATOR_MINUTES * 60_000);
  await dbx.transaction(async (tx) => {
    await tx.update(schema.tabletDevices).set({ operatorEmployeeId: emp.id, operatorTokenHash: sha(token), operatorUntil: until }).where(eq(schema.tabletDevices.id, session.device.id));
    await writeAudit(tx, { organizationId: session.device.organizationId, userId: emp.userId, action: "tablet.operator_start", entityType: "tablet_device", entityId: session.device.id, after: { employeeId: emp.id } });
  });
  return { token, firstName: emp.firstName, until };
}

/**
 * Ouvre la tablette ou le téléphone HACCP avec le code de l'établissement : pas de salarié à choisir.
 * Les enregistrements sont signés par l'appareil (compte technique créé au premier usage).
 */
export async function startCodeOperator(session: TabletSession, pin: string, now: Date = new Date(), dbx: DB = defaultDb) {
  if (session.device.mode !== "haccp") throw new TabletError("Cette tablette sert au pointage.");
  try {
    await verifyHaccpCode(session.device.organizationId, session.device.establishmentId, String(pin), now, dbx);
  } catch (e) {
    if (e instanceof HaccpCodeError) throw new TabletError(e.message);
    throw e;
  }
  const token = randomBytes(24).toString("base64url");
  const until = new Date(now.getTime() + OPERATOR_MINUTES * 60_000);
  await withoutTenant(async () => {
    const [d] = await dbx.select().from(schema.tabletDevices).where(eq(schema.tabletDevices.id, session.device.id));
    if (!d || d.revokedAt) throw new TabletError("Cet appareil a été retiré : demandez un nouveau code d'appairage à votre responsable.");
    await dbx.transaction(async (tx) => {
      const userId = await ensureDeviceUser({ id: d.id, name: d.name, organizationId: d.organizationId, serviceUserId: d.serviceUserId }, tx);
      await tx.update(schema.tabletDevices).set({ operatorEmployeeId: null, operatorTokenHash: sha(token), operatorUntil: until }).where(eq(schema.tabletDevices.id, d.id));
      await writeAudit(tx, { organizationId: d.organizationId, userId, action: "tablet.code_open", entityType: "tablet_device", entityId: d.id });
    });
  });
  return { token, until };
}

/** Fin de session du salarié sur la tablette HACCP (bouton « Terminer » ou inactivité). */
export async function endOperator(deviceId: string, operatorToken: string | null, dbx: DB = defaultDb) {
  if (!operatorToken || !isUuid(deviceId)) return;
  await dbx.update(schema.tabletDevices).set({ operatorEmployeeId: null, operatorTokenHash: null, operatorUntil: null })
    .where(and(eq(schema.tabletDevices.id, deviceId), eq(schema.tabletDevices.operatorTokenHash, sha(operatorToken))));
}
