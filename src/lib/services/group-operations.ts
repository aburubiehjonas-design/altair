/**
 * Exploitation du jour, par site (MET-012) : pour chaque établissement accessible, ce qui se passe aujourd'hui sur le terrain,
 * avec un feu (rouge, orange, vert) et les sites à risque en tête.
 *  - hygiène : relevés de température faits / attendus (tournée du module HACCP), relevés non conformes du jour ;
 *  - maintenance : pannes ouvertes, dont bloquantes ; incidents ouverts, dont accidents et incidents graves ;
 *  - équipe : personnes au planning, absences du jour, retards de pointage (shift commencé depuis plus de 15 minutes sans arrivée pointée).
 * Chaque bloc n'est rempli que si le rôle y a droit (null = non visible, jamais « 0 »). Lecture seule, sans audit.
 */
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { todayRound } from "./haccp";
import { listEstablishments } from "./structure";

export const LATE_AFTER_MINUTES = 15;
/** « incomplet » : rien d'anormal dans ce que le rôle voit, mais un bloc lui est masqué ; jamais présenté comme « vert ». */
export type Light = "rouge" | "orange" | "vert" | "incomplet";
export interface SiteOperations {
  establishmentId: string; name: string; light: Light; reasons: string[];
  haccp: { done: number; expected: number; nonConform: number } | null;
  maintenance: { open: number; blocking: number } | null;
  incidents: { open: number; serious: number } | null;
  staff: { planned: number; absent: number; late: string[] | null } | null;
}

const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const parisMinutes = (d: Date) => { const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d).split(":"); return Number(h) * 60 + Number(m); };
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export async function groupOperations(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb): Promise<SiteOperations[]> {
  assertPermission(ctx, "dashboard.view");
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const day = parisDay(now), nowMin = parisMinutes(now);
  const sites = (await listEstablishments(ctx, dbx)).map((r) => r.e);
  const out: SiteOperations[] = [];
  for (const est of sites) {
    const reasons: { level: Light; text: string }[] = [];
    let haccp: SiteOperations["haccp"] = null;
    if (can("haccp.view")) {
      const round = await todayRound(ctx, est.id, now, dbx);
      const r = schema.temperatureReadings;
      const [nc] = await dbx.select({ n: sql<number>`count(*)::int` }).from(r).where(and(eq(r.organizationId, ctx.organizationId), eq(r.establishmentId, est.id), isNull(r.cancelledAt), eq(r.conform, false),
        sql`(${r.readAt} AT TIME ZONE 'Europe/Paris')::date = ${day}::date`));
      haccp = { done: round.reduce((n, x) => n + Math.min(x.todayCount, x.expected), 0), expected: round.reduce((n, x) => n + x.expected, 0), nonConform: Number(nc!.n) };
      if (haccp.nonConform) reasons.push({ level: "rouge", text: `${haccp.nonConform} relevé(s) de température non conforme(s) aujourd'hui` });
      // Après 14 h, moins de la moitié des relevés attendus : la tournée est en retard.
      if (haccp.expected && nowMin >= 14 * 60 && haccp.done * 2 < haccp.expected) reasons.push({ level: "orange", text: `Relevés de température : ${haccp.done} sur ${haccp.expected}` });
    }
    let maintenance: SiteOperations["maintenance"] = null, incidents: SiteOperations["incidents"] = null;
    if (can("maintenance.view")) {
      const m = schema.maintenanceIssues, i = schema.incidents;
      const [mi] = await dbx.select({ open: sql<number>`count(*)::int`, blocking: sql<number>`count(*) FILTER (WHERE ${m.severity} = 'bloquant')::int` }).from(m)
        .where(and(eq(m.organizationId, ctx.organizationId), eq(m.establishmentId, est.id), inArray(m.status, ["ouvert", "en_cours"])));
      const [ii] = await dbx.select({ open: sql<number>`count(*)::int`, serious: sql<number>`count(*) FILTER (WHERE ${i.kind} = 'accident' OR ${i.severity} = 'grave')::int` }).from(i)
        .where(and(eq(i.organizationId, ctx.organizationId), eq(i.establishmentId, est.id), eq(i.status, "ouvert")));
      maintenance = { open: Number(mi!.open), blocking: Number(mi!.blocking) };
      incidents = { open: Number(ii!.open), serious: Number(ii!.serious) };
      if (maintenance.blocking) reasons.push({ level: "rouge", text: `${maintenance.blocking} panne(s) bloquante(s)` });
      if (incidents.serious) reasons.push({ level: "rouge", text: `${incidents.serious} accident(s) ou incident(s) grave(s) ouvert(s)` });
      if (maintenance.open - maintenance.blocking > 0) reasons.push({ level: "orange", text: `${maintenance.open - maintenance.blocking} autre(s) panne(s) ouverte(s)` });
      if (incidents.open - incidents.serious > 0) reasons.push({ level: "orange", text: `${incidents.open - incidents.serious} autre(s) incident(s) ouvert(s)` });
    }
    let staff: SiteOperations["staff"] = null;
    if (can("team.view")) {
      const s = schema.shifts, e = schema.employees, a = schema.planningAbsences, c = schema.clockEvents;
      const shifts = await dbx.select({ employeeId: s.employeeId, start: s.startTime, end: s.endTime, first: e.firstName, last: e.lastName }).from(s).innerJoin(e, eq(e.id, s.employeeId))
        .where(and(eq(s.organizationId, ctx.organizationId), eq(s.establishmentId, est.id), eq(s.date, day), eq(s.noShow, false)));
      const people = [...new Set(shifts.map((x) => x.employeeId!))];
      const [ab] = await dbx.select({ n: sql<number>`count(DISTINCT ${a.employeeId})::int` }).from(a).innerJoin(e, eq(e.id, a.employeeId))
        .where(and(eq(a.organizationId, ctx.organizationId), eq(e.establishmentId, est.id), eq(a.date, day)));
      let late: string[] | null = null;
      if (can("clock.view")) {
        const clocked = new Set(people.length ? (await dbx.selectDistinct({ id: c.employeeId }).from(c)
          .where(and(eq(c.organizationId, ctx.organizationId), eq(c.day, day), eq(c.kind, "in"), ne(c.status, "annule"), inArray(c.employeeId, people)))).map((r) => r.id) : []);
        // Premier shift du jour de chaque personne, commencé depuis plus de 15 minutes, sans arrivée pointée (un shift de nuit commencé la veille n'est pas compté).
        const first = new Map<string, (typeof shifts)[number]>();
        for (const x of shifts) { const f = first.get(x.employeeId!); if (!f || x.start < f.start) first.set(x.employeeId!, x); }
        late = [...first.values()].filter((x) => !clocked.has(x.employeeId!) && nowMin >= toMin(x.start) + LATE_AFTER_MINUTES && (toMin(x.end) > toMin(x.start) ? nowMin < toMin(x.end) : true))
          .map((x) => `${x.first} ${x.last.charAt(0)}. (${x.start})`);
        if (late.length) reasons.push({ level: "orange", text: `${late.length} arrivée(s) non pointée(s) : ${late.join(", ")}` });
      }
      staff = { planned: people.length, absent: Number(ab!.n), late };
    }
    // Rien d'attendu aujourd'hui (aucun relevé prévu, personne au planning, blocs visibles) : rien à comparer, le site n'est pas « vert ».
    // Un bloc seulement masqué au rôle donne déjà « Vue partielle » sans ce motif.
    const nothingExpected = haccp !== null && staff !== null && haccp.expected === 0 && staff.planned === 0;
    if (nothingExpected && !reasons.length) reasons.push({ level: "incomplet", text: "Aucun relevé de température attendu ni personne au planning aujourd'hui : rien à comparer" });
    const complete = haccp !== null && maintenance !== null && staff !== null && staff.late !== null && !nothingExpected;
    const light: Light = reasons.some((r) => r.level === "rouge") ? "rouge" : reasons.some((r) => r.level === "orange") ? "orange" : complete ? "vert" : "incomplet";
    out.push({ establishmentId: est.id, name: est.name, light, reasons: [...reasons.filter((r) => r.level === "rouge"), ...reasons.filter((r) => r.level === "orange"), ...reasons.filter((r) => r.level === "incomplet")].map((r) => r.text), haccp, maintenance, incidents, staff });
  }
  const rank: Record<Light, number> = { rouge: 0, orange: 1, incomplet: 2, vert: 3 };
  return out.sort((x, y) => rank[x.light] - rank[y.light] || y.reasons.length - x.reasons.length || x.name.localeCompare(y.name, "fr"));
}
