/**
 * RH › Fin de mois (v0.390) : tout ce que la comptable doit recevoir pour un établissement et un mois, au même endroit.
 * Heures et majorations (préparation de la paie existante), repas, absences, mouvements du personnel, acomptes, saisies,
 * primes, transport et mutuelle ; contrôle avant l'envoi ; envoi enregistré en version (photo des variables) et
 * corrections faites après l'envoi montrées par comparaison. ALTAIR ne fait pas la paie et ne bloque rien.
 */
import { isDeepStrictEqual } from "node:util";
import { DOUBLE_GESTE_SECONDES, unSeulGeste } from "@/lib/services/core/double-geste";
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import {
  assertPayrollRead,
  assertPermission,
  canAccessEstablishment,
  hasPermission,
  type AccessContext,
} from "@/lib/auth/permissions";
import { nextMonth } from "@/lib/team/rh";
import { compareWithPrevious, diffVariables, type VariableRow } from "@/lib/team/month-close";
import { closeChecks } from "@/lib/services/finance/month-close-controles";
import { readMonth } from "@/lib/services/finance/month-close-lectures";
import { employeeMonth, variableValues } from "@/lib/services/finance/month-close-ligne";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

const previousMonthOf = (m: string) => {
  const y = Number(m.slice(0, 4)),
    mo = Number(m.slice(5, 7));
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
};

export class MonthCloseError extends DomainError {}

const MONTH_RE = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;

/** Page Fin de mois : variables, contrôles, versions envoyées et corrections depuis le dernier envoi. */
export async function monthCloseView(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  assertPayrollRead(ctx);
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!MONTH_RE.test(month)) throw new MonthCloseError("Mois invalide.");
  const sensitive = hasPermission(ctx, "team.sensitive");
  const { rows, checks, extras } = await buildVariables(ctx, establishmentId, month, sensitive, dbx);
  const C = schema.payrollMonthClosings;
  const versions = await dbx
    .select({
      id: C.id,
      version: C.version,
      sentAt: C.sentAt,
      note: C.note,
      openChecks: C.openChecks,
      snapshot: C.snapshot,
      sentBy: C.sentBy,
      by: schema.users.displayName,
    })
    .from(C)
    .leftJoin(schema.users, eq(schema.users.id, C.sentBy))
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), eq(C.month, month)))
    .orderBy(desc(C.version));
  const lastSent = versions[0] ?? null;
  const changes = lastSent ? diffVariables(lastSent.snapshot as VariableRow[], rows, sensitive) : [];
  return {
    month,
    sensitive,
    rows,
    checks,
    extras,
    changes,
    versions: versions.map((v) => ({
      id: v.id,
      version: v.version,
      sentAt: v.sentAt,
      note: v.note,
      openChecks: v.openChecks,
      by: v.by ?? "Utilisateur",
    })),
  };
}

/** Lignes de variables du mois (une par salarié) et contrôles. Les montants ne sont lus qu'avec `sensitive`. */
async function buildVariables(ctx: AccessContext, establishmentId: string, month: string, sensitive: boolean, dbx: DB) {
  const data = await readMonth(ctx, establishmentId, month, sensitive, dbx);
  const people = data.ids.map((id) => employeeMonth(data, id)).filter((m) => m !== null);
  const rows: VariableRow[] = people.map((m) => ({
    employeeId: m.id,
    name: m.name,
    team: m.team,
    values: variableValues(data, m, sensitive),
  }));
  rows.sort((a, b) => a.team.localeCompare(b.team, "fr") || a.name.localeCompare(b.name, "fr"));
  const checks = await closeChecks(ctx, establishmentId, month, sensitive, data, people, dbx);
  // Lot 3 « paie sans oubli » (audit RH 20/12) : comparaison avec le mois précédent tel qu'envoyé à la comptable.
  const prevMonth = previousMonthOf(month);
  const C = schema.payrollMonthClosings;
  const [prevSent] = await dbx
    .select({ snapshot: C.snapshot })
    .from(C)
    .where(
      and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), eq(C.month, prevMonth)),
    )
    .orderBy(desc(C.version))
    .limit(1);
  // Premier mois : tout le monde est entré ce mois-ci, il n'y a pas de mois d'avant à comparer (tour 255).
  const premierMois = !prevSent && !data.contracts.some((c) => c.startDate < data.first);
  if (!premierMois)
    checks.push(
      ...compareWithPrevious(
        establishmentId,
        month,
        prevMonth,
        prevSent ? (prevSent.snapshot as VariableRow[]) : null,
        rows,
        sensitive,
      ),
    );
  const { p } = data;
  return { rows, checks, extras: { from: p.from, to: p.to, weeks: p.weeks, hourBank: p.hourBank } };
}

export const closeMonthSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  month: z.string().regex(MONTH_RE, "Mois invalide"),
  note: z
    .string()
    .trim()
    .max(500, "Note : 500 caractères au plus")
    .optional()
    .transform((v) => v || null),
});

/**
 * « Marquer comme envoyé à la comptable » : enregistre la photo des variables du mois en nouvelle version. Montants
 * compris, donc réservé aux personnes qui ont accès aux données sensibles. Ne bloque ni le planning ni la pointeuse.
 */
export async function closeMonth(ctx: AccessContext, input: z.input<typeof closeMonthSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  assertPermission(ctx, "team.sensitive");
  const data = closeMonthSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const { rows, checks } = await buildVariables(ctx, data.establishmentId, data.month, true, dbx);
  if (!rows.length) throw new MonthCloseError("Aucune variable de paie ce mois-ci : rien à envoyer.");
  const C = schema.payrollMonthClosings;
  return dbx.transaction(async (tx) => {
    // Double appui (C02-103) : le second envoi attend le premier, et la même photo dans la minute ne fait pas une version de plus.
    await unSeulGeste(tx, `envoi-comptable:${data.establishmentId}:${data.month}`);
    const [prev] = await tx
      .select()
      .from(C)
      .where(
        and(
          eq(C.organizationId, ctx.organizationId),
          eq(C.establishmentId, data.establishmentId),
          eq(C.month, data.month),
        ),
      )
      .orderBy(desc(C.version))
      .limit(1);
    if (
      prev &&
      prev.sentBy === ctx.userId &&
      prev.note === data.note &&
      Date.now() - prev.sentAt.getTime() < DOUBLE_GESTE_SECONDES * 1000 &&
      isDeepStrictEqual(prev.snapshot, JSON.parse(JSON.stringify(rows)))
    )
      return prev;
    const [row] = await tx
      .insert(C)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        month: data.month,
        version: (prev?.version ?? 0) + 1,
        snapshot: rows,
        openChecks: checks.filter((c) => c.severity !== "bleu").map((c) => c.title),
        note: data.note,
        sentBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payroll.month.close",
      entityType: "payroll_month_closing",
      entityId: row!.id,
      after: {
        establishmentId: row!.establishmentId,
        month: row!.month,
        version: row!.version,
        employees: rows.length,
        openChecks: row!.openChecks,
      },
    });
    return row!;
  });
}

/** Version envoyée (pour le fichier Excel « tel qu'envoyé »). */
export async function closingSnapshot(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  version: number,
  dbx: DB = defaultDb,
) {
  assertPayrollRead(ctx);
  assertPermission(ctx, "team.sensitive");
  await requireEstablishment(ctx, establishmentId, dbx);
  const C = schema.payrollMonthClosings;
  const [row] = await dbx
    .select()
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(C.establishmentId, establishmentId),
        eq(C.month, month),
        eq(C.version, version),
      ),
    );
  if (!row) throw new MonthCloseError("Version introuvable.", { code: "introuvable" });
  return row;
}

/** Lignes du mois pour le fichier Excel (données du jour). */
export async function monthVariables(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  assertPayrollRead(ctx);
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!MONTH_RE.test(month)) throw new MonthCloseError("Mois invalide.");
  return (await buildVariables(ctx, establishmentId, month, hasPermission(ctx, "team.sensitive"), dbx)).rows;
}

/** Accueil « À faire » (v0.448) : le mois a-t-il déjà été envoyé à la comptable pour cet établissement ? */
export async function monthAlreadySent(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  dbx: DB = defaultDb,
): Promise<boolean> {
  assertPayrollRead(ctx);
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!MONTH_RE.test(month)) throw new MonthCloseError("Mois invalide.");
  const C = schema.payrollMonthClosings;
  const [row] = await dbx
    .select({ id: C.id })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), eq(C.month, month)))
    .limit(1);
  return !!row;
}

/**
 * Mois précédent pas encore parti chez la comptable, une lecture pour tous les restaurants. Jusqu'au 10, pour tous ; après
 * (C08-222), seulement pour ceux qui ont envoyé un des trois mois d'avant : le rappel s'éteignait le 11 alors que l'envoi
 * était en retard, et un restaurant qui n'envoie rien par ALTAIR n'a pas à être relancé tout le mois.
 */
export async function monthsToSend(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<{ establishmentId: string; month: string; late: boolean }[]> {
  assertPayrollRead(ctx);
  const ids = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!ids.length) return [];
  const back = (n: number) => nextMonth(today.slice(0, 7), -n);
  const month = back(1),
    late = Number(today.slice(8, 10)) > 10,
    C = schema.payrollMonthClosings;
  const sent = await dbx
    .selectDistinct({ e: C.establishmentId, month: C.month })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        inArray(C.establishmentId, ids),
        inArray(C.month, [month, back(2), back(3), back(4)]),
      ),
    );
  return ids
    .filter((id) => {
      const mine = sent.filter((x) => x.e === id);
      return !mine.some((x) => x.month === month) && (!late || mine.length > 0);
    })
    .map((establishmentId) => ({ establishmentId, month, late }));
}

/**
 * Suivi après l'envoi à la comptable (audit RH du 20/12, lot 3) : rien à saisir, tout vient de ce qu'ALTAIR sait déjà.
 * - envoyé : dernière version marquée « envoyée » ;
 * - ouvert par la comptable : premier téléchargement du fichier du mois par un membre au rôle Comptable, après l'envoi ;
 * - bulletins : bulletins de paie du mois rangés dans le dossier des salariés de la version envoyée ;
 * - verrouillé : mois verrouillé (RH › Fin de mois, ou clôture Finance).
 */
export async function monthFollowUp(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  assertPayrollRead(ctx);
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!MONTH_RE.test(month)) throw new MonthCloseError("Mois invalide.");
  const C = schema.payrollMonthClosings;
  const [last] = await dbx
    .select({ version: C.version, sentAt: C.sentAt, snapshot: C.snapshot, by: schema.users.displayName })
    .from(C)
    .leftJoin(schema.users, eq(schema.users.id, C.sentBy))
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), eq(C.month, month)))
    .orderBy(desc(C.version))
    .limit(1);
  const P = schema.periodCloses;
  const [lock] = await dbx
    .select({ closedAt: P.closedAt })
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId), eq(P.month, month)));
  if (!last) return { sent: null, opened: null, payslips: null, locked: lock ? { at: lock.closedAt } : null };
  const F = schema.fileDownloads,
    M = schema.memberships;
  const [opened] = await dbx
    .select({ at: F.createdAt, name: schema.users.displayName })
    .from(F)
    .innerJoin(M, and(eq(M.userId, F.userId), eq(M.organizationId, F.organizationId)))
    .leftJoin(schema.users, eq(schema.users.id, F.userId))
    .where(
      and(
        eq(F.organizationId, ctx.organizationId),
        eq(M.role, "accountant"),
        gte(F.createdAt, last.sentAt),
        // Le fichier d'un autre restaurant porte le même nom : l'ouvrir ne dit rien de celui-ci (C19-115). Les anciens
        // téléchargements, sans établissement, ne comptent que si l'organisation n'en a qu'un.
        or(
          eq(F.entityId, establishmentId),
          and(
            isNull(F.entityId),
            sql`(select count(*) from ${schema.establishments} x where x.organization_id = ${ctx.organizationId}) = 1`,
          ),
        ),
        or(
          eq(F.fileName, `altair-variables-paie-${month}.xlsx`),
          eq(F.fileName, `altair-variables-paie-${month}-v${last.version}.xlsx`),
        ),
      ),
    )
    .orderBy(asc(F.createdAt))
    .limit(1);
  const people = (last.snapshot as VariableRow[]).map((r) => ({ id: r.employeeId, name: r.name }));
  const E = schema.employeeFiles;
  const filed = people.length
    ? await dbx
        .selectDistinct({ id: E.employeeId })
        .from(E)
        .where(
          and(
            eq(E.organizationId, ctx.organizationId),
            eq(E.category, "bulletin"),
            eq(E.period, month),
            inArray(
              E.employeeId,
              people.map((p) => p.id),
            ),
          ),
        )
    : [];
  const have = new Set(filed.map((f) => f.id));
  return {
    sent: { at: last.sentAt, version: last.version, by: last.by ?? "Utilisateur" },
    opened: opened ? { at: opened.at, by: opened.name ?? "Comptable" } : null,
    payslips: {
      expected: people.length,
      filed: people.filter((p) => have.has(p.id)).length,
      missing: people.filter((p) => !have.has(p.id)).map((p) => p.name),
    },
    locked: lock ? { at: lock.closedAt } : null,
  };
}
