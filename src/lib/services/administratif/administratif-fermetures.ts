/**
 * Congés et travaux notés dans HACCP › Heures et jours, vus par la sécurité (audit 360°, chantier 06, tours 196 à 198) : un
 * dépanneur attendu devant une porte close, des travaux finis jamais écrits au registre. L'appelant a vérifié l'établissement.
 */
import { and, eq, isNull, max } from "drizzle-orm";
import { WORKS_TOPIC } from "@/lib/admin/registers";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { inClosure, openFromSettings, type Closure } from "@/lib/haccp/opening";
import { requireEstablishment } from "@/lib/services/core/scope";
import { reglagesJour } from "@/lib/services/haccp/reglages-jour";
import { addDays } from "@/lib/team/planning";

type Settings = Awaited<ReturnType<typeof reglagesJour>>;

/** Fermeture exceptionnelle de ce jour. « On est ouvert » prime : la journée a finalement été rouverte. */
export function closureOn(st: Settings, day: string): Closure | null {
  return st && openFromSettings({ ...st, closed: null }, day) === false ? inClosure(st.closures, day) : null;
}

/** À lire juste après avoir noté un rendez-vous : le jour tombe pendant une fermeture ou le repos hebdomadaire (C06-396). */
export async function closedVisitNote(
  ctx: AccessContext,
  of: "maintenance_issue" | "equipment",
  id: string,
  day: string,
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "maintenance.manage");
  const T = of === "equipment" ? schema.equipment : schema.maintenanceIssues;
  const [row] = await dbx
    .select({ establishmentId: T.establishmentId })
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!row) return "";
  await requireEstablishment(ctx, row.establishmentId, dbx);
  const st = await reglagesJour(dbx, row.establishmentId);
  return st && openFromSettings({ ...st, closed: st.closedWeekdays }, day) === false
    ? " Le restaurant est fermé ce jour-là : prévoyez quelqu'un pour ouvrir."
    : "";
}

const WORKS = /\b(travaux|chantier|renovations?|refection|amenagements?|agrandissement)\b/;
/** Au-delà, la fermeture est de l'histoire ancienne : elle ne se rappelle plus. */
const WORKS_DAYS = 60;

/**
 * Dernière fermeture « travaux » terminée, sans travaux notés au registre depuis son début (C06-398). Le registre de sécurité
 * garde les dates et la nature des travaux d'aménagement : personne n'y pensait à la réouverture.
 */
export async function worksToNote(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB,
): Promise<Closure | null> {
  const st = await reglagesJour(dbx, establishmentId);
  const plain = (v: string | null) =>
    (v ?? "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  const done = st?.closures.findLast(
    (c) => c.to < today && c.to >= addDays(today, -WORKS_DAYS) && WORKS.test(plain(c.label)),
  );
  if (!done) return null;
  const R = schema.registerEntries;
  const [r] = await dbx
    .select({ last: max(R.performedOn) })
    .from(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.kind, "controle"),
        eq(R.topic, WORKS_TOPIC),
        isNull(R.cancelledAt),
      ),
    );
  return r?.last && r.last >= done.from ? null : done;
}
