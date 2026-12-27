/**
 * Bulletins de paie repris du module RH (audit 360° chantier 05, C05-015, K-781) : les bulletins déjà rangés dans le dossier
 * de chaque salarié entrent dans la pièce « Bulletins de paie et DSN » sans second dépôt. Réservé à qui gère l'équipe et voit
 * les données sensibles ; la remise au contrôleur garde l'accord demandé pour cette pièce. Les DSN restent à déposer.
 */
import { parAffichage } from "@/lib/cache/par-affichage";
import { and, asc, eq, gte, inArray, lte, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { openFileData } from "@/lib/team/file-crypt";
import { employeeTransfers, homeOn } from "@/lib/services/team/employee-homes";
import { monthEnd, monthStart } from "@/lib/team/inspection-pack";
import type { MonthPeriod } from "@/lib/services/administratif/administratif-board";

export interface PayslipFile {
  id: string;
  employee: string;
  period: string;
  fileName: string;
  size: number;
  sha256: string | null;
}

export const canReadPayslips = (ctx: AccessContext) =>
  hasPermission(ctx, "team.manage") && hasPermission(ctx, "team.sensitive");

/**
 * Bulletins de la période, sans leur contenu. L'appelant a déjà vérifié l'accès à l'établissement. Un bulletin suit le
 * restaurant où la personne travaillait ce mois-là, pas celui d'aujourd'hui (C05-071) ; le mois d'une mutation compte des deux
 * côtés, comme le registre du personnel.
 */
export async function listPayslips(
  ctx: AccessContext,
  establishmentId: string,
  period: MonthPeriod,
  dbx: DB = defaultDb,
): Promise<PayslipFile[]> {
  if (!canReadPayslips(ctx)) return [];
  return parAffichage(dbx, ["bulletins", ctx.organizationId, establishmentId, period.from, period.to], () =>
    readPayslips(ctx, establishmentId, period, dbx),
  );
}
async function readPayslips(
  ctx: AccessContext,
  establishmentId: string,
  period: MonthPeriod,
  dbx: DB,
): Promise<PayslipFile[]> {
  const F = schema.employeeFiles,
    E = schema.employees;
  const transfers = await employeeTransfers(ctx.organizationId, dbx);
  const left = [...new Set(transfers.filter((t) => t.from === establishmentId).map((t) => t.employeeId))];
  const rows = await dbx
    .select({
      id: F.id,
      employeeId: E.id,
      home: E.establishmentId,
      firstName: E.firstName,
      lastName: E.lastName,
      period: F.period,
      fileName: F.fileName,
      size: F.size,
      sha256: F.sha256,
    })
    .from(F)
    .innerJoin(E, eq(E.id, F.employeeId))
    .where(
      and(
        eq(F.organizationId, ctx.organizationId),
        eq(E.organizationId, ctx.organizationId),
        or(eq(E.establishmentId, establishmentId), left.length ? inArray(E.id, left) : undefined),
        eq(F.category, "bulletin"),
        gte(F.period, period.from),
        lte(F.period, period.to),
      ),
    )
    .orderBy(asc(F.period), asc(E.lastName), asc(E.firstName));
  return rows
    .filter(({ employeeId, home, period: month }) =>
      [monthStart(month!), monthEnd(month!)].some(
        (day) => homeOn(transfers, { id: employeeId, establishmentId: home }, day) === establishmentId,
      ),
    )
    .map(({ firstName, lastName, period: month, employeeId: _e, home: _h, ...r }) => ({
      ...r,
      period: month!,
      employee: `${lastName} ${firstName}`,
    }));
}

/** Contenu déchiffré d'un bulletin, au moment où l'archive le demande. */
export async function readPayslip(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<Uint8Array | null> {
  if (!canReadPayslips(ctx)) return null;
  const F = schema.employeeFiles;
  const [r] = await dbx
    .select({ data: F.data })
    .from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), eq(F.category, "bulletin"), eq(F.id, id)));
  return r ? new Uint8Array(openFileData(r.data)) : null;
}
