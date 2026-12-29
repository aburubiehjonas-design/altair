import { and, eq, isNotNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import { addDays, mondayOf } from "@/lib/team/planning";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { membersWith } from "@/lib/services/core/notification-commun";
import { moduleOuvert, loadAccessContext } from "@/lib/services/core/access";
import { chacun } from "@/lib/ops/chacun";
import { isCalendarDay } from "@/lib/format/date-heure";
import {
  type SignPeriod,
  periodBounds,
  asPeriod,
  PlanningSignatureError,
} from "@/lib/services/team/planning-signatures-commun";
import { signatureCandidates, sendForSignature } from "@/lib/services/team/planning-signatures";

/* ──────────────── Envoi automatique (v0.322, demande du porteur du 11/12) ──────────────── */

export type SignatureAuto = SignPeriod | null;

/** Réglage d'envoi automatique de l'établissement : chaque semaine, chaque mois, ou à la main. */
export async function signatureAutoSetting(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<SignatureAuto> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [e] = await dbx
    .select({ auto: schema.establishments.planningSignatureAuto })
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)),
    );
  return e?.auto === "semaine" || e?.auto === "mois" ? e.auto : null;
}

/** Période due à une date : la semaine terminée (lundi dernier) ou le mois précédent. */
export function duePeriodStart(mode: SignPeriod, today: string) {
  return mode === "semaine"
    ? addDays(mondayOf(today), -7)
    : periodBounds("mois", addDays(`${today.slice(0, 7)}-01`, -1)).start;
}

/**
 * Active (semaine ou mois) ou coupe l'envoi automatique. La période déjà terminée au moment du réglage n'est pas envoyée
 * d'office (le bouton « Envoyer » le fait) : le premier envoi automatique part au prochain lundi, ou au prochain 1er du mois.
 */
export async function setSignatureAuto(
  ctx: AccessContext,
  establishmentId: string,
  modeIn: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const mode: SignatureAuto = modeIn === "" || modeIn === "aucun" ? null : asPeriod(modeIn);
  if (!isCalendarDay(today))
    throw new PlanningSignatureError("Date incomplète : choisissez le jour, le mois et l'année.");
  const before = await signatureAutoSetting(ctx, establishmentId, dbx);
  // « Enregistrer » sans rien changer un lundi avant 9 h marquait la semaine passée comme déjà envoyée : elle ne partait
  // jamais (C07-094).
  if (mode === before) return mode;
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.establishments)
      .set({ planningSignatureAuto: mode, planningSignatureAutoLast: mode ? duePeriodStart(mode, today) : null })
      .where(
        and(
          eq(schema.establishments.id, establishmentId),
          eq(schema.establishments.organizationId, ctx.organizationId),
        ),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.signature_auto",
      entityType: "establishment",
      entityId: establishmentId,
      before: { mode: before },
      after: { mode },
    });
  });
  return mode;
}

const parisDay = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
const parisHour = (now: Date) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).format(now));
export const SIGNATURE_AUTO_HOUR = 9;

/**
 * Passe du planificateur : à partir de 9 h (Paris), chaque établissement réglé reçoit l'envoi de la période terminée
 * (lundi : la semaine passée ; le 1er : le mois passé), au nom d'une personne qui gère le planning. Ne sont relancés ni
 * les salariés qui ont déjà signé, ni ceux à qui la période a déjà été envoyée. Une période n'est traitée qu'une fois.
 * Organisations de démonstration exclues.
 */
export async function runPlanningSignatureAuto(
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ sent: number; establishments: number }> {
  if (parisHour(now) < SIGNATURE_AUTO_HOUR) return { sent: 0, establishments: 0 };
  const today = parisDay(now);
  const E = schema.establishments;
  const ests = await dbx
    .select({
      id: E.id,
      organizationId: E.organizationId,
      mode: E.planningSignatureAuto,
      last: E.planningSignatureAutoLast,
    })
    .from(E)
    .innerJoin(schema.organizations, eq(schema.organizations.id, E.organizationId))
    .where(
      and(
        eq(schema.organizations.isDemo, false),
        // Accès arrêté ou société suspendue : personne ne serait prévenu, et ce serait pourtant noté comme fait (C16-161).
        moduleOuvert(E.organizationId, "rh"),
        isNotNull(E.planningSignatureAuto),
      ),
    );
  let sent = 0,
    done = 0;
  const suite = chacun("plannings à signer");
  const one = async (e: (typeof ests)[number]) => {
    const mode = e.mode === "mois" ? "mois" : "semaine";
    const start = duePeriodStart(mode, today);
    if (e.last && e.last >= start) return;
    let ctx: AccessContext | null = null;
    for (const u of await membersWith(dbx, e.organizationId, "team.manage", e.id)) {
      const c = await loadAccessContext(u, e.organizationId, dbx);
      if (c && hasPermission(c, "team.manage") && canAccessEstablishment(c, e.id)) {
        ctx = c;
        break;
      }
    }
    if (!ctx) return;
    try {
      const { candidates } = await signatureCandidates(ctx, e.id, mode, start, dbx);
      const ids = candidates
        .filter((c) => c.canSign && (c.state.status === "non_envoye" || c.state.status === "a_resigner"))
        .map((c) => c.id);
      if (ids.length) sent += (await sendForSignature(ctx, e.id, mode, start, ids, dbx, { quietOn: today })).sent;
    } catch (err) {
      if (!(err instanceof PlanningSignatureError)) throw err;
    }
    await dbx.update(E).set({ planningSignatureAutoLast: start }).where(eq(E.id, e.id));
    done += 1;
  };
  // Une erreur dans un restaurant n'arrête plus l'envoi des suivants (C02-066).
  for (const e of ests) await suite.essayer(`établissement ${e.id}`, () => one(e));
  suite.conclure();
  return { sent, establishments: done };
}
