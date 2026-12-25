/**
 * Journal des consultations sensibles (P0 §24, ADR-182).
 * Les pages protégées par un droit sensible (finances, banque, salaires et données RH, investissements, documents
 * confidentiels, données personnelles) laissent une trace : qui, quelle page, quand. Une ligne au plus par personne et
 * par page toutes les heures (une page rechargée ne remplit pas le journal). Lecture réservée au droit audit.view.
 * Les téléchargements de documents confidentiels ont déjà leur propre journal (file_downloads).
 */
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { connu } from "@/lib/format/dictionnaire";
import { lecteurReel } from "@/lib/services/core/assistance-guard";

export const SENSITIVE_AREAS: Partial<Record<Permission, string>> = {
  "finance.view": "Finances et résultats",
  "bank.view": "Banque et trésorerie",
  "team.sensitive": "Salaires et données RH sensibles",
  "investments.view": "Investissements",
  "documents.sensitive": "Documents confidentiels",
  "privacy.view": "Données personnelles (RGPD)",
  "budget.manage": "Budget",
};
export const isSensitive = (p: string | null | undefined): p is Permission => !!p && connu(SENSITIVE_AREAS, p);
export const DEDUP_MINUTES = 60;
const V = schema.sensitiveViews;

/** Trace la consultation (sans effet si la même personne a ouvert la même page dans l'heure). Jamais bloquant. */
export async function recordSensitiveView(
  ctx: AccessContext,
  permission: Permission,
  path: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<boolean> {
  if (!isSensitive(permission)) return false;
  const clean = (path || "/").split(/[?#]/)[0]!.slice(0, 300);
  const since = new Date(now.getTime() - DEDUP_MINUTES * 60_000);
  // Pendant une assistance, c'est ALTAIR qui regarde, pas la personne dont le compte est ouvert.
  const userId = lecteurReel(ctx);
  const [recent] = await dbx
    .select({ id: V.id })
    .from(V)
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        userId ? eq(V.userId, userId) : isNull(V.userId),
        eq(V.path, clean),
        gt(V.viewedAt, since),
      ),
    )
    .limit(1);
  if (recent) return false;
  await dbx
    .insert(V)
    .values({ organizationId: ctx.organizationId, userId, area: permission, path: clean, viewedAt: now });
  return true;
}

/** Dernières consultations sensibles de l'organisation (Administration). */
export async function listSensitiveViews(ctx: AccessContext, limit = 30, dbx: DB = defaultDb) {
  assertPermission(ctx, "audit.view");
  const rows = await dbx
    .select({ v: V, who: schema.users.displayName })
    .from(V)
    .leftJoin(schema.users, eq(schema.users.id, V.userId))
    .where(eq(V.organizationId, ctx.organizationId))
    .orderBy(desc(V.viewedAt))
    .limit(Math.min(Math.max(limit, 1), 200));
  return rows.map(({ v, who }) => ({
    id: v.id,
    who: who ?? (v.userId ? "Assistance ALTAIR" : "Compte supprimé"),
    area: SENSITIVE_AREAS[v.area as Permission] ?? v.area,
    path: v.path,
    viewedAt: v.viewedAt,
  }));
}
