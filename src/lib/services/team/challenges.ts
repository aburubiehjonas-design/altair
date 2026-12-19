/**
 * Challenges commerciaux des serveurs (§12, SALES-CHALLENGE-001 à 003, src/lib/team/challenges.ts).
 * Lecture : « sales.view » + « team.view » (ventes par salarié = donnée personnelle, K-114). Création, suppression :
 * « team.manage » en plus. Écritures auditées, filtrage par organisation, contrôle de l'établissement.
 * Clôture automatique (planificateur) le lendemain de la fin : classement figé, notification au créateur et aux salariés
 * classés qui ont un compte ALTAIR.
 */
import { and, desc, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import {
  CHALLENGE_PRESETS,
  challengeState,
  computeChallenge,
  isChallengeMetric,
  isChallengePreset,
  type ChallengeBoard,
  type ChallengeLine,
} from "@/lib/team/challenges";
import { listChallengeSales } from "@/lib/services/finance/sales";
import { serverHours } from "@/lib/services/team/server-productivity";
import { loadAccessContext } from "@/lib/services/core/access";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";

export class ChallengeError extends DomainError {}
const C = schema.salesChallenges;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const list = (max: number) =>
  z
    .union([z.array(z.string()), z.string()])
    .optional()
    .nullable()
    .transform((v) =>
      (Array.isArray(v) ? v : (v ?? "").split(/[,;\n]/))
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, max),
    );

export const challengeSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement invalide"),
    name: z.string().trim().min(2, "Nom du challenge obligatoire").max(80),
    preset: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v && isChallengePreset(v) ? v : "perso")),
    metric: z.string().refine(isChallengeMetric, "Indicateur invalide"),
    keywords: list(20),
    categories: list(10),
    fromDay: z.string().regex(DAY, "Date de début invalide"),
    toDay: z.string().regex(DAY, "Date de fin invalide"),
    rewards: z
      .array(z.object({ rank: z.number().int().min(1).max(10), label: z.string().trim().max(60) }))
      .max(10)
      .optional()
      .nullable()
      .transform((v) => (v ?? []).filter((r) => r.label)),
    targetValue: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v, c) => {
        const s = (v ?? "").replace(/\s/g, "").replace(",", ".").replace("€", "");
        if (!s) return null;
        if (!/^\d+(\.\d{1,3})?$/.test(s) || Number(s) <= 0) {
          c.addIssue({ code: "custom", message: "Objectif collectif : nombre positif attendu" });
          return z.NEVER;
        }
        return s;
      }),
  })
  .superRefine((v, c) => {
    if (v.toDay < v.fromDay) c.addIssue({ code: "custom", path: ["toDay"], message: "La fin est avant le début" });
    else if (Date.parse(v.toDay) - Date.parse(v.fromDay) > 366 * 86_400_000)
      c.addIssue({ code: "custom", path: ["toDay"], message: "Un challenge dure au plus un an" });
  });
export type ChallengeInput = z.input<typeof challengeSchema>;

function guardRead(ctx: AccessContext) {
  assertPermission(ctx, "sales.view");
  assertPermission(ctx, "team.view");
}
function guardWrite(ctx: AccessContext) {
  guardRead(ctx);
  assertPermission(ctx, "team.manage");
}

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new ChallengeError("Challenge introuvable.", { code: "introuvable" });
  const [c] = await dbx
    .select()
    .from(C)
    .where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId)));
  if (!c) throw new ChallengeError("Challenge introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, c.establishmentId, dbx);
  return c;
}

export async function createChallenge(ctx: AccessContext, input: ChallengeInput, dbx: DB = defaultDb) {
  guardWrite(ctx);
  const v = challengeSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(C)
      .values({ organizationId: ctx.organizationId, ...v, createdBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "challenge.create",
      entityType: "sales_challenge",
      entityId: r!.id,
      after: r,
    });
    return r!;
  });
}

export async function deleteChallenge(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  guardWrite(ctx);
  const before = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(C).where(eq(C.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "challenge.delete",
      entityType: "sales_challenge",
      entityId: id,
      before,
    });
  });
}

export async function listChallenges(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  guardRead(ctx);
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return [];
  return dbx
    .select({ c: C, est: schema.establishments.name })
    .from(C)
    .innerJoin(schema.establishments, eq(schema.establishments.id, C.establishmentId))
    .where(and(eq(C.organizationId, ctx.organizationId), inArray(C.establishmentId, establishmentIds)))
    .orderBy(desc(C.toDay), desc(C.createdAt))
    .then((rows) => rows.map((r) => ({ ...r.c, establishmentName: r.est })));
}

/** Classement en direct (ou figé si le challenge est clôturé). */
export async function challengeBoard(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  guardRead(ctx);
  const c = await load(ctx, id, dbx);
  const board = await liveBoard(ctx, c, dbx);
  return { challenge: c, state: challengeState(c, today), board };
}

async function liveBoard(ctx: AccessContext, c: typeof C.$inferSelect, dbx: DB): Promise<ChallengeBoard> {
  const period = { from: c.fromDay, to: c.toDay };
  // Ventes agrégées en base (serveur × produit × famille) : aucune limite de volume, même sur une longue période (TEC-001).
  const sales = await listChallengeSales(ctx, [c.establishmentId], period, dbx);
  const lines: ChallengeLine[] = sales.map((s) => ({
    establishmentId: s.establishmentId,
    businessDate: s.businessDate,
    serverName: s.serverName,
    product: s.product,
    category: s.category,
    quantity: s.quantity,
    amountHt: s.amountHt,
    lines: s.lines,
    withoutQuantity: s.withoutQuantity,
  }));
  const servers = await serverHours(
    ctx,
    [c.establishmentId],
    period,
    lines.map((l) => ({ establishmentId: l.establishmentId, label: l.serverName ?? "" })),
    dbx,
  );
  return computeChallenge(
    {
      establishmentId: c.establishmentId,
      metric: c.metric as never,
      keywords: c.keywords,
      categories: c.categories,
      fromDay: c.fromDay,
      toDay: c.toDay,
      rewards: c.rewards,
      targetValue: c.targetValue,
    },
    lines,
    servers,
  );
}

/** Records : meilleur score gagnant par modèle de challenge, parmi les challenges clôturés. */
export async function challengeRecords(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  guardRead(ctx);
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return [];
  const closed = await dbx
    .select()
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        inArray(C.establishmentId, establishmentIds),
        isNotNull(C.closedAt),
      ),
    );
  const best = new Map<
    string,
    { preset: string; metric: string; label: string; holder: string; score: string; challenge: string; toDay: string }
  >();
  for (const c of closed) {
    const w = (c.results ?? []).find((r) => r.rank === 1 && r.score !== null);
    if (!w) continue;
    const key = `${c.preset}|${c.metric}`;
    const cur = best.get(key);
    if (!cur || Number(w.score) > Number(cur.score)) {
      best.set(key, {
        preset: c.preset,
        metric: c.metric,
        label: CHALLENGE_PRESETS.find((p) => p.code === c.preset)?.label ?? c.name,
        holder: w.employeeName ?? w.label,
        score: w.score!,
        challenge: c.name,
        toDay: c.toDay,
      });
    }
  }
  return [...best.values()];
}

/**
 * Clôture des challenges terminés (planificateur, une fois par jour) : classement figé avec les droits du créateur,
 * notification du résultat. Un créateur sans droit de lecture : clôturé sans classement (signalé dans les résultats vides).
 */
export async function runChallengeClosing(today: string, dbx: DB = defaultDb, board: typeof liveBoard = liveBoard) {
  const due = await dbx
    .select()
    .from(C)
    .where(and(isNull(C.closedAt), lt(C.toDay, today)));
  let closed = 0;
  for (const c of due) {
    try {
      const ctx = await loadAccessContext(c.createdBy, c.organizationId, dbx);
      let results: NonNullable<typeof c.results> = [];
      if (ctx) {
        // Créateur sans droit de lecture des ventes : clôturé sans classement. Toute autre erreur (base indisponible…)
        // laisse le challenge ouvert : il sera clôturé à la passe suivante, jamais figé sur un classement vide (TEC-007).
        try {
          const b = await board(ctx, c, dbx);
          results = b.rows.map((r) => ({
            rank: r.rank,
            label: r.label,
            employeeId: r.employeeId,
            employeeName: r.employeeName,
            score: r.score,
            reward: r.reward,
          }));
        } catch (e) {
          if (!(e instanceof PermissionDeniedError)) throw e;
          results = [];
        }
      }
      await dbx.transaction(async (tx) => {
        const done = await tx
          .update(C)
          .set({ results, closedAt: new Date() })
          .where(and(eq(C.id, c.id), isNull(C.closedAt)))
          .returning({ id: C.id });
        if (!done.length) return;
        const winners = results.filter((r) => r.rank !== null && r.rank <= 3);
        const empIds = results.map((r) => r.employeeId).filter((x): x is string => !!x);
        const users = empIds.length
          ? (
              await tx
                .select({ u: schema.employees.userId })
                .from(schema.employees)
                .where(
                  and(
                    eq(schema.employees.organizationId, c.organizationId),
                    inArray(schema.employees.id, empIds),
                    isNotNull(schema.employees.userId),
                  ),
                )
            ).map((x) => x.u!)
          : [];
        const podium = winners
          .map((w) => `${w.rank}. ${w.employeeName ?? w.label}${w.reward ? ` (${w.reward})` : ""}`)
          .join(" · ");
        await dispatchNotification(tx, c.organizationId, [...new Set([c.createdBy, ...users])], {
          category: "challenges",
          kind: "challenge_resultat",
          title: `Résultat : ${c.name}`,
          body: podium || "Aucune vente correspondante sur la période.",
          href: `/ventes/challenges/${c.id}`,
        });
        await writeAudit(tx, {
          organizationId: c.organizationId,
          userId: null,
          action: "challenge.close",
          entityType: "sales_challenge",
          entityId: c.id,
          after: { results: results.length },
        });
        closed++;
      });
    } catch (e) {
      console.error("[challenges] clôture", c.id, e);
    }
  }
  return { closed };
}
