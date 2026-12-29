/**
 * Tablettes de l'établissement (v0.154) : borne de pointage et tablette HACCP, appairées depuis l'administration
 * avec un code à usage unique, sans compte de gérant ouvert sur la tablette.
 *
 * - La tablette garde un jeton dans un cookie ; seule son empreinte est en base. Retirer la tablette coupe l'accès aussitôt.
 * - Borne : agit avec les droits de la personne qui l'a créée, réduits au seul pointage (clock.kiosk) dans son établissement.
 * - Tablette ou téléphone HACCP (v0.196) : une fois appairé, il ouvre directement l'HACCP de son établissement, sans code
 *   ni salarié (demande du porteur). Il agit avec son propre compte technique, réduit à l'HACCP (« Tablette HACCP · Cuisine »).
 * - Tablette ou téléphone Achats (v0.202) : même principe, ouvert sur l'accueil Achats (commander, réceptions, inventaire).
 * - Si la personne qui a créé la tablette perd son accès (départ, droits retirés), la tablette cesse de fonctionner.
 */
import { ordreNom } from "@/lib/db/contient";
import { rangerParNom } from "@/lib/format/ordre";
import { serviceDay } from "@/lib/haccp/service-time";
import { personNames } from "@/lib/haccp/prenoms";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { and, asc, count, eq, gte, gt, isNotNull, isNull, sql, or } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { loadAccessContext } from "@/lib/services/core/access";
import { requireEstablishment } from "@/lib/services/core/scope";
import { tabletPersonEmail } from "@/lib/services/account/tablet-people";
import { noticeOwners } from "@/lib/services/account/owner-notices";
import { countRecent, insertUser, recordFailure } from "@/lib/services/core/auth";
import { ensureDeviceUser } from "@/lib/services/haccp/haccp-access";
import { withoutTenant } from "@/lib/db/tenant";
import { OFFLINE_MAX_HOURS_MANAGER } from "@/lib/haccp/offline-time";
import type { PackCode } from "@/lib/modules/packs";
import { DomainError } from "@/lib/errors";

export class TabletError extends DomainError {}

export const TABLET_MODES = ["pointeuse", "haccp", "achats"] as const;
export type TabletMode = (typeof TABLET_MODES)[number];
export const TABLET_MODE_LABEL: Record<TabletMode, string> = {
  pointeuse: "Borne de pointage",
  haccp: "Tablette HACCP",
  achats: "Tablette Achats",
};
/** Droit nécessaire pour créer, réappairer ou retirer une tablette de ce type. */
export const TABLET_MANAGE_PERMISSION: Record<TabletMode, Permission> = {
  pointeuse: "clock.manage",
  haccp: "haccp.manage",
  achats: "purchases.manage",
};
/** Ce que la tablette peut faire. Tablette HACCP : droits du salarié identifié, réduits à ceux-ci. */
export const TABLET_PERMISSIONS: Record<TabletMode, readonly Permission[]> = {
  pointeuse: ["clock.kiosk"],
  haccp: ["haccp.view", "haccp.record"],
  achats: ["purchases.view", "purchases.manage", "stock.view", "stock.manage", "recipes.view"],
};
/** Page d'accueil de l'appareil une fois appairé. */
export const TABLET_HOME: Record<TabletMode, string> = {
  pointeuse: "/tablette",
  haccp: "/haccp",
  achats: "/achats/accueil",
};
/** Page où l'appareil se retire. */
export const TABLET_DEVICES_PAGE: Record<TabletMode, string> = {
  pointeuse: "/pointeuse/appareils",
  haccp: "/haccp/appareils",
  achats: "/achats/appareils",
};
/** Pages ouvertes par module (en plus de /tablette). */
const TABLET_PATHS: Record<TabletMode, readonly string[]> = {
  pointeuse: [],
  haccp: ["/haccp"],
  // « /produits/phototheque » (v0.623.1, bug porteur 19/12) : sans lui, le téléphone appairé recevait un refus pour chaque photo de la
  // photothèque ALTAIR et n'affichait que l'illustration de secours.
  // « /produits/credits » (CMD-381) : auteurs et licences des photos, lien sous le catalogue, qui ramenait à l'accueil sans un mot.
  achats: [
    "/achats",
    "/fournisseurs",
    "/stocks",
    "/menus",
    "/produits/photo",
    "/produits/phototheque",
    "/produits/credits",
    "/media",
  ],
};
/** Gestion des appareils : jamais depuis un appareil appairé, même dans son module (v0.213). */
const TABLET_DENIED_PATHS: readonly string[] = [
  "/tablettes",
  "/haccp/appareils",
  "/pointeuse/appareils",
  "/achats/appareils",
  // HACCP-11 : tablette partagée de cuisine : ni attestations de formation, ni signatures des salariés, ni dossier PDF
  // complet (données personnelles). L'équipe signe toujours les règles d'hygiène sur la tablette.
  "/haccp/personnel/attestation",
  "/haccp/personnel/signature",
  "/haccp/dossier",
];
/** Pages ouvertes sur la tablette (tout le reste renvoie vers /tablette, puis vers l'accueil de son module). */
export function tabletAllowedPath(mode: TabletMode, hasOperator: boolean, path: string): boolean {
  const under = (p: string) => path === p || path.startsWith(`${p}/`);
  if (under("/tablette")) return true;
  if (TABLET_DENIED_PATHS.some(under)) return false;
  return hasOperator && TABLET_PATHS[mode].some(under);
}

/** Page d'entrée commune des appareils appairés. */
export const isTabletRoot = (path: string) => path === "/tablette";

/**
 * Ordre d'essai des témoins d'appairage d'un navigateur (v0.253) : un par module (borne de pointage d'abord, puis HACCP,
 * puis Achats), puis l'ancien témoin unique. Sans doublon ni valeur vide. Règle pure.
 */
export function tabletTokenOrder(
  perMode: readonly { mode: TabletMode; token: string | null }[],
  legacy: string | null,
): string[] {
  const order: TabletMode[] = ["pointeuse", "haccp", "achats"];
  const tokens = order.map((m) => perMode.find((p) => p.mode === m)?.token ?? null);
  return [...new Set([...tokens, legacy].filter((t): t is string => !!t))];
}

/** Page du module de l'appareil (ouverte ou refusée sur l'appareil), par opposition aux pages d'un autre module. */
export function tabletOwnsPath(mode: TabletMode, path: string): boolean {
  const under = (p: string) => path === p || path.startsWith(`${p}/`);
  return under("/tablette") || TABLET_PATHS[mode].some(under) || (mode === "pointeuse" && under("/pointeuse"));
}

export const PAIRING_MINUTES = 15;
export const OPERATOR_MINUTES = 10;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Code d'appairage lisible (8 caractères sans 0/O ni 1/I/L), affiché en deux groupes. */
export function newPairingCode(): string {
  return Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}
export const formatPairingCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;
export const normalizePairingCode = (c: string) =>
  c
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);

const createSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  mode: z.enum(TABLET_MODES, { message: "Type de tablette invalide" }),
  name: z
    .string()
    .trim()
    .min(1, "Donnez un nom à la tablette (par exemple « Entrée du personnel »).")
    .max(60, "60 caractères au maximum."),
  photoOnPunch: z.boolean().default(false),
  signatureOnPunch: z.boolean().default(false),
});

export async function loadOwned(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new TabletError("Tablette introuvable.", { code: "introuvable" });
  const [d] = await dbx
    .select()
    .from(schema.tabletDevices)
    .where(and(eq(schema.tabletDevices.id, id), eq(schema.tabletDevices.organizationId, ctx.organizationId)));
  if (!d) throw new TabletError("Tablette introuvable.", { code: "introuvable" });
  assertPermission(ctx, TABLET_MANAGE_PERMISSION[d.mode as TabletMode]);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return d;
}

/** Crée une tablette et son code d'appairage (à taper sur la tablette dans les 15 minutes). */
export async function createTablet(
  ctx: AccessContext,
  input: z.input<typeof createSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  const v = createSchema.parse(input);
  assertPermission(ctx, TABLET_MANAGE_PERMISSION[v.mode]);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const code = newPairingCode();
  const pairing = {
    pairingCodeHash: sha(code),
    pairingExpiresAt: new Date(now.getTime() + PAIRING_MINUTES * 60_000),
  };
  const id = await dbx.transaction(async (tx) => {
    // Nouvel essai après une coupure : le premier envoi était passé. Même appareil avec un code neuf, pas un second (C07-082).
    const same = await dejaSaisi(tx, schema.tabletDevices, `appareil:${v.establishmentId}:${ctx.userId}`, {
      organizationId: ctx.organizationId,
      establishmentId: v.establishmentId,
      mode: v.mode,
      name: v.name,
      createdBy: ctx.userId,
      tokenHash: null,
      revokedAt: null,
    });
    if (same) {
      await tx.update(schema.tabletDevices).set(pairing).where(eq(schema.tabletDevices.id, same.id));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "tablet.pairing_code",
        entityType: "tablet_device",
        entityId: same.id,
      });
      return same.id;
    }
    const [d] = await tx
      .insert(schema.tabletDevices)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: v.establishmentId,
        mode: v.mode,
        name: v.name,
        photoOnPunch: v.mode === "pointeuse" && v.photoOnPunch,
        signatureOnPunch: v.mode === "pointeuse" && v.signatureOnPunch,
        ...pairing,
        createdBy: ctx.userId,
      })
      .returning({ id: schema.tabletDevices.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "tablet.create",
      entityType: "tablet_device",
      entityId: d!.id,
      after: { mode: v.mode, name: v.name, establishmentId: v.establishmentId },
    });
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
    await tx
      .update(schema.tabletDevices)
      .set({
        pairingCodeHash: sha(code),
        pairingExpiresAt: new Date(now.getTime() + PAIRING_MINUTES * 60_000),
        tokenHash: null,
        pairedAt: null,
        operatorEmployeeId: null,
        operatorTokenHash: null,
        operatorUntil: null,
        revokedAt: null,
        createdBy: ctx.userId,
      })
      .where(eq(schema.tabletDevices.id, d.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "tablet.pairing_code",
      entityType: "tablet_device",
      entityId: d.id,
    });
  });
  return { id: d.id, code };
}

/** Retire la tablette : elle perd l'accès immédiatement (la ligne reste pour l'historique). */
export async function revokeTablet(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  const d = await loadOwned(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.tabletDevices)
      .set({
        revokedAt: now,
        tokenHash: null,
        pairingCodeHash: null,
        pairingExpiresAt: null,
        operatorEmployeeId: null,
        operatorTokenHash: null,
        operatorUntil: null,
      })
      .where(eq(schema.tabletDevices.id, d.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "tablet.revoke",
      entityType: "tablet_device",
      entityId: d.id,
      after: { name: d.name },
    });
  });
}

export async function setTabletPhoto(ctx: AccessContext, id: string, on: boolean, dbx: DB = defaultDb) {
  const d = await loadOwned(ctx, id, dbx);
  if (d.mode !== "pointeuse") throw new TabletError("La photo au pointage concerne seulement la borne de pointage.");
  await dbx.transaction(async (tx) => {
    await tx.update(schema.tabletDevices).set({ photoOnPunch: on }).where(eq(schema.tabletDevices.id, d.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "tablet.photo",
      entityType: "tablet_device",
      entityId: d.id,
      after: { photoOnPunch: on },
    });
  });
}

/** La personne qui a ajouté l'appareil a-t-elle toujours le droit de le gérer ? Sinon il ne s'ouvre plus. */
export const stillManages = (creator: AccessContext | null, d: { mode: string; establishmentId: string }) =>
  !!creator &&
  hasPermission(creator, TABLET_MANAGE_PERMISSION[d.mode as TabletMode]) &&
  (creator.establishmentIds === null || creator.establishmentIds.includes(d.establishmentId));

/** Appareils en service ajoutés par cette personne (sans contrôle de droit : réservé aux services). */
export const pairedBy = (ctx: Pick<AccessContext, "organizationId">, userId: string, dbx: DB) =>
  dbx
    .select({
      id: schema.tabletDevices.id,
      name: schema.tabletDevices.name,
      mode: schema.tabletDevices.mode,
      establishmentId: schema.tabletDevices.establishmentId,
    })
    .from(schema.tabletDevices)
    .where(
      and(
        eq(schema.tabletDevices.organizationId, ctx.organizationId),
        eq(schema.tabletDevices.createdBy, userId),
        isNotNull(schema.tabletDevices.tokenHash),
        isNull(schema.tabletDevices.revokedAt),
      ),
    )
    .orderBy(asc(schema.tabletDevices.name))
    .then((l) => rangerParNom(l, (x) => x.name));

/** Appareils en service ajoutés par ce membre : ils s'arrêtent s'il perd son accès (audit 360° C07-026). */
export async function devicesAddedBy(ctx: AccessContext, userId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  return (await pairedBy(ctx, userId, dbx)).map((d) => ({ name: d.name, mayKeep: stillManages(ctx, d) }));
}

/** Noms des appareils de ce membre qui ne s'ouvrent plus avec ses droits actuels. */
export async function stoppedDevicesOf(
  ctx: AccessContext,
  membershipId: string,
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "members.manage");
  if (!isUuid(membershipId)) return [];
  const [m] = await dbx
    .select({ userId: schema.memberships.userId })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.id, membershipId), eq(schema.memberships.organizationId, ctx.organizationId)));
  if (!m) return [];
  const { userId } = m;
  const devices = await pairedBy(ctx, userId, dbx);
  if (!devices.length) return [];
  const creator = await loadAccessContext(userId, ctx.organizationId, dbx);
  return devices.filter((d) => !stillManages(creator, d)).map((d) => d.name);
}

/**
 * Reprend à son nom les appareils d'un membre qui part, pour qu'ils restent en service. Seulement ceux que l'appelant gère
 * lui-même ; les autres s'arrêtent. À appeler dans la transaction qui retire le membre.
 */
export async function takeOverDevices(ctx: AccessContext, userId: string, tx: DB): Promise<string[]> {
  const kept = (await pairedBy(ctx, userId, tx)).filter((d) => stillManages(ctx, d));
  for (const d of kept) {
    await tx.update(schema.tabletDevices).set({ createdBy: ctx.userId }).where(eq(schema.tabletDevices.id, d.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "tablet.take_over",
      entityType: "tablet_device",
      entityId: d.id,
      before: { createdBy: userId },
      after: { createdBy: ctx.userId, name: d.name },
    });
  }
  return kept.map((d) => d.name);
}

/** Module dont dépend l'appareil : masqué, il s'arrête (`tabletStopped`, src/lib/auth/session.ts). */
export const TABLET_PACK: Record<TabletMode, PackCode> = { pointeuse: "rh", haccp: "haccp", achats: "achats" };

/** Appareils en service par module, dits avant de masquer un module : la cuisine s'arrêtait sans prévenir (C07-189). */
export async function tabletsByPack(
  ctx: AccessContext,
  dbx: DB = defaultDb,
): Promise<Partial<Record<PackCode, number>>> {
  assertPermission(ctx, "structure.manage");
  const T = schema.tabletDevices;
  const rows = await dbx
    .select({ mode: T.mode, n: count() })
    .from(T)
    .where(and(eq(T.organizationId, ctx.organizationId), isNotNull(T.tokenHash), isNull(T.revokedAt)))
    .groupBy(T.mode);
  return Object.fromEntries(rows.map((r) => [TABLET_PACK[r.mode as TabletMode], r.n]));
}

/** Tablettes des établissements accessibles, pour les types que la personne gère. */
export async function listTablets(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  const modes = TABLET_MODES.filter((m) => hasPermission(ctx, TABLET_MANAGE_PERMISSION[m]));
  if (!modes.length) assertPermission(ctx, "clock.manage");
  const rows = await dbx
    .select({ d: schema.tabletDevices, est: schema.establishments.name, by: schema.users.displayName })
    .from(schema.tabletDevices)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.tabletDevices.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.tabletDevices.createdBy))
    .where(and(eq(schema.tabletDevices.organizationId, ctx.organizationId), isNull(schema.tabletDevices.revokedAt)))
    .orderBy(ordreNom(schema.establishments.name), asc(schema.tabletDevices.createdAt));
  const creators = new Map<string, AccessContext | null>();
  for (const id of new Set(rows.filter((r) => r.d.tokenHash).map((r) => r.d.createdBy)))
    creators.set(id, await loadAccessContext(id, ctx.organizationId, dbx));
  return rows
    .filter(
      (r) =>
        modes.includes(r.d.mode as TabletMode) &&
        (ctx.establishmentIds === null || ctx.establishmentIds.includes(r.d.establishmentId)),
    )
    .map(({ d, est, by }) => ({
      id: d.id,
      name: d.name,
      mode: d.mode as TabletMode,
      establishmentId: d.establishmentId,
      establishmentName: est,
      createdByName: by,
      photoOnPunch: d.photoOnPunch,
      signatureOnPunch: d.signatureOnPunch,
      paired: !!d.tokenHash,
      /** Appairée, mais la personne qui l'a ajoutée n'a plus ce droit : elle ne s'ouvre plus. */
      stopped: !!d.tokenHash && !stillManages(creators.get(d.createdBy) ?? null, d),
      pairedAt: d.pairedAt,
      lastSeenAt: d.lastSeenAt,
      waitingCode: !d.tokenHash && !!d.pairingExpiresAt && d.pairingExpiresAt > now,
      pairingExpiresAt: d.pairingExpiresAt,
    }));
}

/* ───────────── Côté tablette (sans compte connecté) ───────────── */

/** Appairage : le code tapé sur la tablette donne un jeton longue durée (cookie). Le code ne sert qu'une fois. */
export const PAIRING_MAX_FAILURES = 10;

/** Application des stores à ouvrir pour un code d'appairage de ce type. */
const MODE_APP_NAME: Record<TabletMode, string> = {
  pointeuse: "ALTAIR - POINTEUSE",
  haccp: "ALTAIR - HACCP",
  achats: "ALTAIR - COMMANDE",
};
/** Message quand un code d'un module est tapé dans l'application d'un autre module. Règle pure. */
export function pairingModeMismatch(codeMode: TabletMode): string {
  return `Ce code est pour un appareil ${codeMode === "achats" ? "Achats" : codeMode === "haccp" ? "HACCP" : "de pointage"} : ouvrez l'application ${MODE_APP_NAME[codeMode]} pour l'utiliser.`;
}
/**
 * L'appareil relié s'ouvre ensuite sans mot de passe, même après un changement de mot de passe : la personne dont le compte a
 * créé le code et les propriétaires l'apprennent (C13-078).
 */
async function noticePairedDevice(
  tx: Parameters<typeof noticeOwners>[0],
  d: typeof schema.tabletDevices.$inferSelect,
): Promise<void> {
  const mode = d.mode as TabletMode;
  const [est] = await tx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, d.establishmentId));
  await noticeOwners(
    tx,
    d.organizationId,
    {
      kind: "appareil_relie",
      title: `Nouvel appareil relié : ${d.name}`,
      body: `${TABLET_MODE_LABEL[mode]}${est ? `, ${est.name}` : ""}. Il s'ouvre sans mot de passe. Si personne chez vous ne l'a ajouté, retirez-le dans Tablettes et téléphones, puis changez votre mot de passe.`,
      href: TABLET_DEVICES_PAGE[mode],
    },
    [d.createdBy],
  );
}

export async function pairTablet(
  rawCode: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  ip: string | null = null,
  expectedMode: TabletMode | null = null,
) {
  // Essais limités par connexion : un code ne se devine pas en boucle.
  if ((await countRecent(ip, "tablet_pair", PAIRING_MINUTES, dbx)) >= PAIRING_MAX_FAILURES) {
    throw new TabletError(`Trop d'essais depuis cette connexion. Réessayez dans ${PAIRING_MINUTES} minutes.`);
  }
  const code = normalizePairingCode(rawCode);
  if (code.length !== 8) throw new TabletError("Le code fait 8 caractères, par exemple K7PM-4QXT.");
  const valid = and(
    eq(schema.tabletDevices.pairingCodeHash, sha(code)),
    gt(schema.tabletDevices.pairingExpiresAt, now),
    isNull(schema.tabletDevices.revokedAt),
  );
  // Application d'un module (v0.343) : un code d'un autre module n'est pas consommé, et l'erreur dit quelle application ouvrir.
  if (expectedMode) {
    const [other] = await dbx.select({ mode: schema.tabletDevices.mode }).from(schema.tabletDevices).where(valid);
    if (other && other.mode !== expectedMode) throw new TabletError(pairingModeMismatch(other.mode as TabletMode));
  }
  const token = randomBytes(32).toString("base64url");
  const d = await dbx.transaction(async (tx) => {
    const [d] = await tx
      .update(schema.tabletDevices)
      .set({ tokenHash: sha(token), pairedAt: now, lastSeenAt: now, pairingCodeHash: null, pairingExpiresAt: null })
      .where(expectedMode ? and(valid, eq(schema.tabletDevices.mode, expectedMode)) : valid)
      .returning();
    if (!d) return null;
    await writeAudit(tx, {
      organizationId: d.organizationId,
      userId: d.createdBy,
      action: "tablet.paired",
      entityType: "tablet_device",
      entityId: d.id,
    });
    await noticePairedDevice(tx, d);
    return d;
  });
  if (!d) {
    await recordFailure(ip, "tablet_pair", dbx);
    throw new TabletError(
      "Code inconnu ou expiré : créez un nouveau code dans ALTAIR, Tablettes et téléphones du module.",
    );
  }
  return { token, mode: d.mode as TabletMode, name: d.name };
}

export type TabletSession = {
  device: {
    id: string;
    mode: TabletMode;
    name: string;
    photoOnPunch: boolean;
    signatureOnPunch: boolean;
    establishmentId: string;
    establishmentName: string;
    organizationId: string;
  };
  ctx: AccessContext;
  user: { id: string; displayName: string; email: string };
  /** Tablette HACCP : toujours ouverte (employeeId null, aucun salarié identifié). Borne : null. */
  operator: { employeeId: string | null; name: string; until: Date } | null;
};

/**
 * Session de la tablette à partir de ses cookies ; null si le jeton est inconnu, la tablette retirée,
 * ou si la personne qui l'a créée n'a plus le droit de la gérer.
 */
export async function loadTabletSession(
  token: string | null,
  operatorToken: string | null,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Faux pour une mise à jour automatique de l'écran : personne n'a touché la tablette, le prénom n'est pas prolongé. */
  prolonger = true,
): Promise<TabletSession | null> {
  if (!token || token.length > 100) return null;
  const [row] = await dbx
    .select({ d: schema.tabletDevices, est: schema.establishments.name, org: schema.organizations })
    .from(schema.tabletDevices)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.tabletDevices.establishmentId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.tabletDevices.organizationId))
    .where(and(eq(schema.tabletDevices.tokenHash, sha(token)), isNull(schema.tabletDevices.revokedAt)));
  if (!row || row.org.suspendedAt) return null;
  const d = row.d,
    mode = d.mode as TabletMode;
  const creator = await loadAccessContext(d.createdBy, d.organizationId, dbx);
  if (!stillManages(creator, d)) return null;
  if (!d.lastSeenAt || now.getTime() - d.lastSeenAt.getTime() > 5 * 60_000) {
    await dbx.update(schema.tabletDevices).set({ lastSeenAt: now }).where(eq(schema.tabletDevices.id, d.id));
  }
  const device = {
    id: d.id,
    mode,
    name: d.name,
    photoOnPunch: d.photoOnPunch,
    signatureOnPunch: d.signatureOnPunch,
    establishmentId: d.establishmentId,
    establishmentName: row.est,
    organizationId: d.organizationId,
  };
  const base = { organizationId: d.organizationId, role: "staff" as const, establishmentIds: [d.establishmentId] };
  const tabletUser = { id: d.createdBy, displayName: `${TABLET_MODE_LABEL[mode]} · ${d.name}`, email: "" };
  if (mode === "pointeuse")
    return {
      device,
      ctx: { ...base, userId: d.createdBy, permissions: new Set(TABLET_PERMISSIONS.pointeuse) },
      user: tabletUser,
      operator: null,
    };

  // Audit 60 métiers A-08 (v0.557) : sur une tablette HACCP, la personne choisie dans « Qui enregistre ? » signe les relevés
  // pendant HACCP_PERSON_MINUTES (prolongé à chaque page) : un compte technique à son nom, propre à l'appareil.
  if (
    mode === "haccp" &&
    operatorToken &&
    d.operatorEmployeeId &&
    d.operatorTokenHash === sha(operatorToken) &&
    d.operatorUntil &&
    d.operatorUntil > now
  ) {
    const person = await haccpPersonUser(d, d.operatorEmployeeId, now, dbx);
    if (person) {
      let until = d.operatorUntil;
      if (prolonger && until.getTime() - now.getTime() < (HACCP_PERSON_MINUTES - 5) * 60_000) {
        until = new Date(now.getTime() + HACCP_PERSON_MINUTES * 60_000);
        await dbx.update(schema.tabletDevices).set({ operatorUntil: until }).where(eq(schema.tabletDevices.id, d.id));
      }
      return {
        device,
        ctx: { ...base, userId: person.userId, permissions: new Set(TABLET_PERMISSIONS.haccp) },
        user: { id: person.userId, displayName: person.label, email: "" },
        operator: { employeeId: d.operatorEmployeeId, name: person.name, until },
      };
    }
  }

  // Tablette ou téléphone HACCP (v0.196) ou Achats (v0.202) : ouvert directement sur son module, sans code ni salarié.
  // L'appareil agit avec son propre compte technique (désactivé pour la connexion), réduit à ce module.
  const label = `${TABLET_MODE_LABEL[mode]} · ${d.name}`;
  const serviceUserId =
    d.serviceUserId ??
    (await withoutTenant(() =>
      ensureDeviceUser({ id: d.id, name: d.name, organizationId: d.organizationId, serviceUserId: null, label }, dbx),
    ));
  return {
    device,
    ctx: { ...base, userId: serviceUserId, permissions: new Set(TABLET_PERMISSIONS[mode]) },
    user: { id: serviceUserId, displayName: label, email: "" },
    operator: {
      employeeId: null,
      name: /^tablette\b/i.test(d.name) ? d.name : `Tablette ${d.name}`,
      until: new Date(now.getTime() + OPERATOR_MINUTES * 60_000),
    },
  };
}

/** Compte technique de l'appareil appairé (créé au besoin) : porte ses jetons de notification (AP2-11, v0.776). */
export async function tabletServiceUser(deviceId: string, dbx: DB = defaultDb): Promise<string | null> {
  if (!isUuid(deviceId)) return null;
  const [d] = await withoutTenant(() =>
    dbx
      .select({
        id: schema.tabletDevices.id,
        name: schema.tabletDevices.name,
        mode: schema.tabletDevices.mode,
        organizationId: schema.tabletDevices.organizationId,
        serviceUserId: schema.tabletDevices.serviceUserId,
        revokedAt: schema.tabletDevices.revokedAt,
      })
      .from(schema.tabletDevices)
      .where(eq(schema.tabletDevices.id, deviceId)),
  );
  if (!d || d.revokedAt) return null;
  if (d.serviceUserId) return d.serviceUserId;
  const label = `${TABLET_MODE_LABEL[d.mode as TabletMode]} · ${d.name}`;
  return withoutTenant(() => ensureDeviceUser({ ...d, serviceUserId: null, label }, dbx));
}

/** Durée pendant laquelle la personne choisie sur la tablette HACCP signe les relevés, prolongée à chaque page (A-08). */
export const HACCP_PERSON_MINUTES = 30;

const shiftDay = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/**
 * Salarié de l'établissement, ou prêté par un autre restaurant de la société et au planning ici : il ne trouvait pas son
 * prénom sur la tablette et ne pouvait rien enregistrer à son nom (C01-157).
 */
const worksHere = (establishmentId: string, from: string, to: string) =>
  or(
    eq(schema.employees.establishmentId, establishmentId),
    sql`EXISTS (SELECT 1 FROM shifts s WHERE s.employee_id = "employees"."id" AND s.organization_id = "employees"."organization_id" AND s.establishment_id = ${establishmentId} AND s.date BETWEEN ${from}::date AND ${to}::date)`,
  );

/**
 * Compte technique « Prénom N. · Tablette HACCP <appareil> » (désactivé pour la connexion), un par salarié et par appareil :
 * les relevés gardent le nom de la personne et celui de la tablette. null si le salarié n'est plus dans l'établissement
 * (`partis` : accepte aussi une personne sortie depuis moins de 72 h, durée au plus d'une saisie gardée sans réseau).
 */
async function haccpPersonUser(
  d: { id: string; name: string; organizationId: string; establishmentId: string },
  employeeId: string,
  now: Date,
  dbx: DB,
  partis = false,
): Promise<{ userId: string; label: string; name: string } | null> {
  const today = serviceDay(now);
  // La personne et ses homonymes éventuels (même prénom) : son nom est entier s'il faut la distinguer (C01-155).
  const same = await dbx
    .select({ id: schema.employees.id, first: schema.employees.firstName, last: schema.employees.lastName })
    .from(schema.employees)
    .where(
      and(
        sql`lower(trim(${schema.employees.firstName})) = (SELECT lower(trim(x.first_name)) FROM employees x WHERE x.id = ${employeeId})`,
        eq(schema.employees.organizationId, d.organizationId),
        // Prêt : une saisie sans réseau arrive jusqu'à trois jours après le service.
        worksHere(d.establishmentId, shiftDay(today, -3), shiftDay(today, 1)),
        // `partis` : cette personne-là seulement ; un ancien homonyme ne change pas le nom des autres.
        partis
          ? or(
              isNull(schema.employees.archivedAt),
              and(
                eq(schema.employees.id, employeeId),
                gte(schema.employees.archivedAt, new Date(now.getTime() - OFFLINE_MAX_HOURS_MANAGER * 3_600_000)),
              ),
            )
          : isNull(schema.employees.archivedAt),
      ),
    );
  const name = personNames(same).get(employeeId);
  if (!name) return null;
  const label = `${name} · ${TABLET_MODE_LABEL.haccp} ${d.name}`;
  const email = tabletPersonEmail(d.id, employeeId);
  return withoutTenant(async () => {
    const [u] = await dbx
      .select({ id: schema.users.id, displayName: schema.users.displayName })
      .from(schema.users)
      .where(eq(schema.users.email, email));
    if (u) {
      if (u.displayName !== label)
        await dbx.update(schema.users).set({ displayName: label }).where(eq(schema.users.id, u.id));
      return { userId: u.id, label, name };
    }
    return await dbx.transaction(async (tx) => {
      const created = await insertUser(tx, {
        email,
        displayName: label,
        disabled: true,
        createdByOrganizationId: d.organizationId,
      });
      await writeAudit(tx, {
        organizationId: d.organizationId,
        userId: null,
        action: "tablet.person_user_create",
        entityType: "tablet_device",
        entityId: d.id,
        after: { serviceUserId: created!.id, employeeId, displayName: label },
        source: "systeme",
      });
      return { userId: created!.id, label, name };
    });
  });
}

/** Salariés proposés dans « Qui enregistre ? » : ceux de l'établissement, prévus aujourd'hui en premier (A-08). */
export async function haccpPeople(t: TabletSession, today: string, dbx: DB = defaultDb) {
  if (t.device.mode !== "haccp") return [];
  const [emps, planned] = await Promise.all([
    dbx
      .select({ id: schema.employees.id, first: schema.employees.firstName, last: schema.employees.lastName })
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.organizationId, t.device.organizationId),
          worksHere(t.device.establishmentId, today, today),
          isNull(schema.employees.archivedAt),
        ),
      )
      // Toute l'équipe : au-delà de 60 personnes, un prénom manquait et ne pouvait rien enregistrer (C01-154).
      .orderBy(asc(schema.employees.firstName), asc(schema.employees.lastName))
      .then((l) =>
        rangerParNom(
          l,
          (x) => x.first,
          (x) => x.last,
        ),
      ),
    dbx
      .select({ e: schema.shifts.employeeId })
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, t.device.organizationId),
          eq(schema.shifts.establishmentId, t.device.establishmentId),
          eq(schema.shifts.date, today),
        ),
      ),
  ]);
  const today_ = new Set(planned.map((p) => p.e)),
    names = personNames(emps);
  return emps
    .map((e) => ({ id: e.id, name: names.get(e.id)!, today: today_.has(e.id) }))
    .sort((a, b) => Number(b.today) - Number(a.today));
}

/**
 * « Qui enregistre ? » (A-08) : la personne qui touche la tablette HACCP se choisit d'un appui, sans code (règle du porteur :
 * la tablette s'ouvre directement). Rend le jeton à garder dans le témoin de la tablette ; null = plus personne.
 */
export async function chooseHaccpPerson(
  t: TabletSession,
  employeeId: string | null,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<string | null> {
  if (t.device.mode !== "haccp") throw new TabletError("Réservé aux tablettes HACCP.");
  if (!employeeId) {
    await dbx
      .update(schema.tabletDevices)
      .set({ operatorEmployeeId: null, operatorTokenHash: null, operatorUntil: null })
      .where(eq(schema.tabletDevices.id, t.device.id));
    return null;
  }
  if (!isUuid(employeeId)) throw new TabletError("Salarié inconnu.");
  const person = await haccpPersonUser(t.device, employeeId, now, dbx);
  if (!person) throw new TabletError("Salarié inconnu dans cet établissement.");
  const token = randomBytes(24).toString("base64url");
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.tabletDevices)
      .set({
        operatorEmployeeId: employeeId,
        operatorTokenHash: sha(token),
        operatorUntil: new Date(now.getTime() + HACCP_PERSON_MINUTES * 60_000),
      })
      .where(eq(schema.tabletDevices.id, t.device.id));
    await writeAudit(tx, {
      organizationId: t.device.organizationId,
      userId: person.userId,
      action: "tablet.person_choose",
      entityType: "tablet_device",
      entityId: t.device.id,
      after: { employeeId },
      source: "tablette",
    });
  });
  return token;
}

/**
 * Appli HACCP, tour 12 : une saisie faite sans réseau est signée par la personne choisie au moment de la saisie, pas par
 * celle qui l'est au retour du réseau (ou par la tablette seule : le choix expire en 30 minutes). Partie depuis : elle signe
 * encore ce qu'elle a fait (tour 28). Inconnue de l'établissement : l'appareil signe, la saisie n'est jamais perdue et ne
 * porte pas le nom d'un collègue qui ne l'a pas faite (C01-156).
 */
export async function offlineSignerContext(
  t: TabletSession | null | undefined,
  current: AccessContext,
  employeeId: unknown,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<AccessContext> {
  // Saisie gardée avant que le prénom soit noté avec elle : on ne sait pas mieux que la session actuelle.
  if (!t || t.device.mode !== "haccp" || employeeId === undefined) return current;
  if (t.operator?.employeeId === employeeId) return current;
  const connu = typeof employeeId === "string" && isUuid(employeeId);
  const person = connu ? await haccpPersonUser(t.device, employeeId, now, dbx, true) : null;
  const signer = person?.userId ?? (await tabletServiceUser(t.device.id, dbx));
  return signer ? { ...current, userId: signer } : current;
}

/**
 * Déconnexion de l'appareil par lui-même (v0.364, demande du porteur : « pouvoir se déconnecter de chaque application ») :
 * le jeton présenté par l'appareil est effacé en base (la tablette apparaît « non appairée » dans Tablettes et téléphones
 * et se réappaire avec un nouveau code ou QR code d'un responsable). Le droit vient de la possession du jeton, comme pour
 * ouvrir le module ; aucune autre tablette n'est touchée. Jeton inconnu : rien à faire. Journalisé.
 */
export async function unpairOwnDevice(
  token: string | null,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ mode: TabletMode } | null> {
  if (!token || token.length > 100) return null;
  return withoutTenant(async () => {
    return await dbx.transaction(async (tx) => {
      const [d] = await tx
        .update(schema.tabletDevices)
        .set({
          tokenHash: null,
          pairedAt: null,
          operatorEmployeeId: null,
          operatorTokenHash: null,
          operatorUntil: null,
        })
        .where(eq(schema.tabletDevices.tokenHash, sha(token)))
        .returning();
      if (!d) return null;
      await writeAudit(tx, {
        organizationId: d.organizationId,
        userId: d.serviceUserId ?? d.createdBy,
        action: "tablet.unpaired_on_device",
        entityType: "tablet_device",
        entityId: d.id,
        after: { name: d.name, at: now.toISOString() },
      });
      return { mode: d.mode as TabletMode };
    });
  });
}
