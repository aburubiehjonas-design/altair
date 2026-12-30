import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { type ClockKind, longBreakSince, stateAfter, parisHHMM } from "@/lib/team/clock";
import { punchChoices } from "@/lib/team/missed-out";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { listUserOrganizations } from "@/lib/services/core/access";
import {
  qrSettings,
  isUuid,
  ClockError,
  myEmployeeFor,
  refusPasIci,
  dayEvents,
  dayShiftsOf,
  punchMoment,
  kindSchema,
  record,
} from "@/lib/services/team/clock-commun";
import { punchSignature } from "@/lib/services/team/clock-preuves";

/* ───────────── Pointage par QR code (téléphone du salarié) ───────────── */

/** Le code affiché change toutes les 30 s et reste accepté 2 minutes : une photo du code ne sert pas plus tard. */
export const QR_WINDOW_SECONDS = 30;
const QR_VALID_WINDOWS = 4;
const qrWindow = (now: Date) => Math.floor(now.getTime() / (QR_WINDOW_SECONDS * 1000));
const qrSign = (secret: string, establishmentId: string, w: number) =>
  createHmac("sha256", secret).update(`altair-clock:${establishmentId}:${w}`).digest("base64url").slice(0, 22);

export async function getQrEnabled(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  // La borne le lit, et la personne qui règle la borne sans l'ouvrir elle-même (C07-243 : sa page tombait en erreur).
  if (!hasPermission(ctx, "clock.manage")) assertPermission(ctx, "clock.kiosk");
  await requireEstablishment(ctx, establishmentId, dbx);
  return (await qrSettings(ctx.organizationId, establishmentId, dbx))?.enabled ?? false;
}

/** Active ou coupe le pointage par QR code pour un établissement (clé de signature créée à la première activation). */
export async function setQrEnabled(ctx: AccessContext, establishmentId: string, enabled: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.clockQrSettings;
  await dbx.transaction(async (tx) => {
    const before = await qrSettings(ctx.organizationId, establishmentId, tx);
    await tx
      .insert(t)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        enabled,
        secret: randomBytes(32).toString("base64url"),
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: t.establishmentId,
        set: { enabled, updatedBy: ctx.userId, updatedAt: new Date() },
        where: eq(t.organizationId, ctx.organizationId),
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.qr_settings",
      entityType: "establishment",
      entityId: establishmentId,
      before: { enabled: before?.enabled ?? false },
      after: { enabled },
    });
  });
}

/** Code à afficher sur la borne ; null si le pointage par QR code est coupé. */
export async function kioskQrToken(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.kiosk");
  await requireEstablishment(ctx, establishmentId, dbx);
  const s = await qrSettings(ctx.organizationId, establishmentId, dbx);
  if (!s?.enabled) return null;
  const w = qrWindow(now);
  return {
    token: qrSign(s.secret, establishmentId, w),
    refreshInMs: (w + 1) * QR_WINDOW_SECONDS * 1000 - now.getTime(),
  };
}

function qrTokenValid(secret: string, establishmentId: string, token: string, now: Date): boolean {
  const w = qrWindow(now);
  const given = Buffer.from(String(token).slice(0, 64));
  return Array.from({ length: QR_VALID_WINDOWS }, (_, i) => Buffer.from(qrSign(secret, establishmentId, w - i))).some(
    (b) => b.length === given.length && timingSafeEqual(b, given),
  );
}

/**
 * Salarié de deux sociétés qui scanne la borne de l'autre : ALTAIR répondait « pas activé dans cet établissement » (appli
 * Planning, tour 42). Renvoie la société de la borne, seulement avec un code valide, si la personne en est
 * membre et y a une fiche salarié.
 */
export async function qrOtherCompany(
  user: { id: string; organizationId: string },
  establishmentId: string,
  token: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<string | null> {
  if (!isUuid(establishmentId)) return null;
  // Sans isolation : la borne est celle d'une autre société que celle liée à la requête ; rien n'en est montré.
  return withoutTenant(async () => {
    const [s] = await dbx
      .select()
      .from(schema.clockQrSettings)
      .where(eq(schema.clockQrSettings.establishmentId, establishmentId));
    if (!s?.enabled || s.organizationId === user.organizationId) return null;
    if (!qrTokenValid(s.secret, establishmentId, token, now)) return null;
    const [mine] = await dbx
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .where(and(eq(schema.employees.organizationId, s.organizationId), eq(schema.employees.userId, user.id)))
      .limit(1);
    if (!mine) return null;
    return (await listUserOrganizations(user.id, dbx)).some((o) => o.id === s.organizationId) ? s.organizationId : null;
  });
}

/** Vérifie le code scanné et retrouve la fiche salarié du compte connecté dans cet établissement. */
async function qrContext(ctx: AccessContext, establishmentId: string, token: string, now: Date, dbx: DB) {
  assertPermission(ctx, "self.view");
  if (!isUuid(establishmentId)) throw new ClockError("QR code inconnu : scannez celui de la borne.");
  const s = await qrSettings(ctx.organizationId, establishmentId, dbx);
  if (!s?.enabled)
    throw new ClockError("Ici, on ne pointe pas avec un QR code. Demandez à votre responsable comment pointer.");
  if (!qrTokenValid(s.secret, establishmentId, token, now))
    throw new ClockError("Ce QR code a expiré : scannez à nouveau celui de la borne.");
  // Même règle que la borne et le téléphone : sa fiche, ou une fiche prêtée ici ce jour-là.
  const found = await myEmployeeFor(ctx, establishmentId, now, dbx);
  if (!found)
    throw await refusPasIci(
      ctx,
      new ClockError("D'après le planning, vous ne travaillez pas ici aujourd'hui. Voyez votre responsable."),
      dbx,
    );
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  return { e: found.e, establishmentName: est?.name ?? "" };
}

/** Ce que voit le salarié après avoir scanné : son état et les pointages possibles. */
export async function qrPunchInfo(
  ctx: AccessContext,
  establishmentId: string,
  token: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  const { e, establishmentName } = await qrContext(ctx, establishmentId, token, now, dbx);
  const { day, opener } = await punchMoment(ctx, establishmentId, e.id, now, null, dbx);
  const mine = await dayEvents(ctx, establishmentId, [day], dbx, e.id);
  const lastEvent = mine[mine.length - 1];
  const last = (lastEvent?.kind ?? null) as ClockKind | null;
  return {
    establishmentName,
    firstName: e.firstName,
    state: stateAfter(last),
    ...punchChoices(
      last && lastEvent ? { kind: last, at: lastEvent.at } : null,
      day,
      now,
      await dayShiftsOf(ctx, establishmentId, e.id, day, dbx, true),
      opener,
    ),
    since: lastEvent ? parisHHMM(lastEvent.at) : null,
    longBreak: last && lastEvent ? longBreakSince({ kind: last, at: lastEvent.at }, now) : null,
  };
}

const qrPunchSchema = z.object({
  establishmentId: z.string().uuid("QR code inconnu"),
  token: z.string().min(1).max(64),
  kind: kindSchema,
});

/** Pointage depuis le téléphone du salarié, après scan du QR code de la borne (heure du serveur). */
export async function punchQr(
  ctx: AccessContext,
  input: z.input<typeof qrPunchSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  signature: Uint8Array | null = null,
) {
  assertNotAssistance((m) => new ClockError(m));
  const v = qrPunchSchema.parse(input);
  // RH-08 (v0.542) : comme à la borne, la signature au doigt fait preuve du pointage.
  const sign = punchSignature(signature);
  if (!sign) throw new ClockError("Signature obligatoire pour pointer.");
  const { e } = await qrContext(ctx, v.establishmentId, v.token, now, dbx);
  // Le compte du salarié n'a pas forcément accès à l'établissement en gestion : la vérification porte sur sa fiche.
  return record({ ...ctx, establishmentIds: [v.establishmentId] }, e, v.establishmentId, v.kind, now, dbx, "qr", {
    signature: sign,
  });
}
