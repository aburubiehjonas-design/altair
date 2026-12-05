/**
 * Archive de conservation avant la suppression d'un établissement (REG-009).
 *
 * La suppression d'un établissement reste possible (demande du porteur), mais des pièces ont une durée de conservation
 * légale qui court encore (registre du personnel, bulletins de paie, décompte du temps de travail, DUERP, relevés HACCP).
 * Tant qu'une de ces durées court, la suppression exige que l'archive de conservation ait été téléchargée dans les
 * dernières 24 heures : registre, DUERP, dossier HACCP de la dernière année, préparation de paie de 12 mois et documents
 * des salariés (bulletins, contrats). Le décompte du temps de travail couvre les 366 jours déclarés sous conservation : décompte
 * quotidien et hebdomadaire par salarié (prévu et réel), chaque pointage et son émargement (signature encore présente ou
 * effacée après 31 jours, avec la signature elle-même tant qu'elle existe), puis les totaux mensuels de paie (13 mois).
 * Le téléchargement est tracé dans le journal d'audit, conservé après la suppression.
 */
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { RETENTION_RULES } from "@/lib/admin/calendar";
import { safeZipName, type ZipEntry } from "@/lib/files/zip";
import { registerCsv } from "@/lib/team/register-csv";
import { addDays, isoWeekNumber, mondayOf, realWorkedMinutes, workedMinutes } from "@/lib/team/planning";
import { writeAudit } from "./audit";
import { personnelRegister } from "./team";
import { duerpPdf } from "./compliance-duerp";
import { DOSSIER_MAX_ROWS, haccpDossier } from "./haccp-dossier";
import { HaccpError } from "@/lib/haccp/errors";
import { payrollMonth } from "./payroll";
import { requireEstablishment } from "./scope";
import { assertCanDeleteStructure, fullScope } from "./structure-deletion-rights";

export const RETENTION_EXPORT_ACTION = "establishment.retention_export";
/** Validité du téléchargement de l'archive pour autoriser la suppression. */
export const RETENTION_EXPORT_HOURS = 24;

export interface RetentionItem { code: string; what: string; duration: string; source: string; until: string; count: number }

const HACCP_TABLES = ["temperature_readings", "reception_controls", "cleaning_records", "checklist_runs", "oil_checks", "trace_labels", "product_temperatures", "haccp_corrective_actions"];
const addYears = (iso: string, n: number) => `${Number(iso.slice(0, 4)) + n}${iso.slice(4, 10) === "-02-29" ? "-02-28" : iso.slice(4, 10)}`;
const rule = (code: string) => RETENTION_RULES.find((r) => r.code === code)!;
const isoOf = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === "string" ? v.slice(0, 10) : null);

/** Contexte de qui a le droit de supprimer : tous les établissements de l'organisation, tous les droits. */
export const asDeleter = (ctx: AccessContext): AccessContext => ({ ...fullScope(ctx), role: "owner", permissions: null });

/** Pièces de l'établissement dont la durée de conservation légale court encore à la date donnée. */
export async function retentionStatus(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb): Promise<RetentionItem[]> {
  const org = ctx.organizationId;
  const out: RetentionItem[] = [];
  const push = (code: string, until: string | null, count: number, what?: string, duration?: string) => {
    if (!until || until < today || count <= 0) return;
    const r = rule(code);
    out.push({ code, what: what ?? r.what, duration: duration ?? r.duration, source: r.source, until, count });
  };
  const e = schema.employees, c = schema.employeeContracts, f = schema.employeeFiles;
  // Registre du personnel : 5 ans après le départ du dernier salarié inscrit (salarié présent : la durée n'a pas commencé).
  const [reg] = await dbx.select({ n: sql<number>`count(*)::int`, open: sql<number>`count(*) FILTER (WHERE ${c.endDate} IS NULL)::int`, last: sql<string | null>`max(${c.endDate})::text` })
    .from(c).innerJoin(e, eq(e.id, c.employeeId)).where(and(eq(c.organizationId, org), eq(e.establishmentId, establishmentId)));
  if (reg && reg.n > 0) push("registre_personnel", reg.open > 0 ? "9999-12-31" : addYears(reg.last!, 5), reg.n);
  // Bulletins de paie et contrats déposés dans les dossiers des salariés : 5 ans.
  const [files] = await dbx.select({ n: sql<number>`count(*)::int`, last: sql<string | null>`max(${f.createdAt})::text` })
    .from(f).innerJoin(e, eq(e.id, f.employeeId)).where(and(eq(f.organizationId, org), eq(e.establishmentId, establishmentId), inArray(f.category, ["bulletin", "contrat", "attestation"])));
  if (files && files.n > 0) push("paie", addYears(isoOf(files.last)!, 5), files.n, "Bulletins de paie, contrats et attestations des dossiers salariés", "5 ans");
  // Décompte du temps de travail : 1 an.
  const [time] = await dbx.select({ n: sql<number>`count(*)::int`, last: sql<string | null>`max(${schema.shifts.date})::text` })
    .from(schema.shifts).where(and(eq(schema.shifts.organizationId, org), eq(schema.shifts.establishmentId, establishmentId), gte(schema.shifts.date, addDays(today, -366))));
  const [clock] = await dbx.select({ n: sql<number>`count(*)::int`, last: sql<string | null>`max(${schema.clockEvents.day})::text` })
    .from(schema.clockEvents).where(and(eq(schema.clockEvents.organizationId, org), eq(schema.clockEvents.establishmentId, establishmentId), gte(schema.clockEvents.day, addDays(today, -366))));
  const lastTime = [time?.last, clock?.last].filter((x): x is string => !!x).sort().at(-1) ?? null;
  push("temps_travail", lastTime ? addYears(lastTime, 1) : null, (time?.n ?? 0) + (clock?.n ?? 0));
  // DUERP : 40 ans.
  const V = schema.duerpVersions;
  const [duerp] = await dbx.select({ n: sql<number>`count(*)::int`, last: sql<string | null>`max(${V.publishedAt})::text` }).from(V).where(and(eq(V.organizationId, org), eq(V.establishmentId, establishmentId)));
  if (duerp && duerp.n > 0) push("duerp", addYears(isoOf(duerp.last)!, 40), duerp.n);
  // Relevés HACCP de moins d'un an (pratique courante : durée de vie du produit + 6 mois ; un an retenu ici).
  const tables = ((await dbx.execute(sql`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name IN ('establishment_id', 'created_at')
    AND table_name IN (${sql.join(HACCP_TABLES.map((t) => sql`${t}`), sql`, `)}) GROUP BY table_name HAVING count(*) = 2`)).rows as { table_name: string }[]).map((r) => r.table_name);
  let haccp = 0, haccpLast: string | null = null;
  for (const t of tables) {
    const [r] = (await dbx.execute(sql`SELECT count(*)::int AS n, max(created_at)::text AS last FROM ${sql.identifier(t)} WHERE organization_id = ${org} AND establishment_id = ${establishmentId} AND created_at >= ${addDays(today, -366)}::date`)).rows as { n: number; last: string | null }[];
    haccp += r?.n ?? 0;
    if (r?.last && (!haccpLast || r.last > haccpLast)) haccpLast = r.last;
  }
  push("haccp", haccpLast ? addYears(haccpLast.slice(0, 10), 1) : null, haccp, undefined, "1 an au moins (durée de vie des produits + 6 mois, pratique courante)");
  return out;
}

/** Dernier téléchargement de l'archive de conservation de l'établissement, s'il date de moins de 24 heures. */
export async function recentRetentionExport(ctx: AccessContext, establishmentId: string, now: Date = new Date(), dbx: DB = defaultDb) {
  const A = schema.auditLog;
  const [r] = await dbx.select({ at: A.createdAt }).from(A)
    .where(and(eq(A.organizationId, ctx.organizationId), eq(A.action, RETENTION_EXPORT_ACTION), eq(A.entityId, establishmentId), gte(A.createdAt, new Date(now.getTime() - RETENTION_EXPORT_HOURS * 3_600_000))))
    .orderBy(desc(A.createdAt)).limit(1);
  return r?.at ?? null;
}

/** Archive ZIP de conservation (tracée avant d'être remise). Réservée à qui peut supprimer l'établissement. */
export async function retentionArchive(ctx: AccessContext, establishmentId: string, opts: { today: string; ip?: string | null; now?: Date }, dbx: DB = defaultDb) {
  await assertCanDeleteStructure(ctx, dbx);
  // Droit de suppression vérifié (propriétaire ou super-administrateur dans son organisation de test) : l'archive est
  // complète quel que soit le rôle de membre, comme la suppression qu'elle précède.
  const full = asDeleter(ctx);
  const est = await requireEstablishment(full, establishmentId, dbx);
  const used = new Set<string>();
  const entries: ZipEntry[] = [];
  const add = (parts: string[], bytes: Uint8Array, compress = true) => { const name = safeZipName(parts, used); entries.push({ name, bytes, compress }); return name; };
  const enc = (s: string) => new TextEncoder().encode(s);
  const status = await retentionStatus(full, est.id, opts.today, dbx);
  const lines = [`Archive de conservation de l'établissement « ${est.name} », générée le ${opts.today} par ALTAIR.`, "",
    "Pièces dont la durée de conservation court encore :", ...status.map((s) => `- ${s.what} : ${s.duration} (${s.source}), jusqu'au ${s.until === "9999-12-31" ? "départ du dernier salarié + 5 ans" : s.until}`),
    "", "Factures, comptabilité et caisse : conservées dans Pennylane (comptabilité officielle) et Cashpad (caisse officielle), pas dans cette archive."];
  add(["00-lisez-moi.txt"], enc(lines.join("\r\n")));
  const rows = await personnelRegister(full, [est.id], dbx);
  if (rows.length) add(["Personnel", `registre-du-personnel-${opts.today}.csv`], enc(registerCsv(rows, false)));
  const V = schema.duerpVersions;
  for (const v of await dbx.select().from(V).where(and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, est.id))).orderBy(V.versionNo)) {
    add(["Prévention", `duerp-version-${v.versionNo}.pdf`], await duerpPdf(v), false);
  }
  // HACCP : un dossier pour l'année ; au-delà du plafond de lignes d'un dossier, un dossier par mois (jamais d'échec qui bloquerait la suppression).
  const yFrom = addDays(opts.today, -365);
  try {
    const h = await haccpDossier(full, est.id, { from: yFrom, to: opts.today }, opts.now ?? new Date(), dbx);
    add(["HACCP", `dossier-haccp-${yFrom}-${opts.today}.pdf`], h.bytes, false);
  } catch (err) {
    if (!(err instanceof HaccpError) || !/Trop d'enregistrements/.test(err.message)) throw err;
    for (let from = yFrom; from <= opts.today;) {
      const next = addDays(`${from.slice(0, 7)}-01`, 32).slice(0, 7) + "-01";
      const to = addDays(next, -1) < opts.today ? addDays(next, -1) : opts.today;
      const h = await haccpDossier(full, est.id, { from, to }, opts.now ?? new Date(), dbx, DOSSIER_MAX_ROWS * 12);
      add(["HACCP", `dossier-haccp-${from}-${to}.pdf`], h.bytes, false);
      from = next;
    }
  }
  // Décompte du temps de travail (C. trav. D3171-8, 1 an) : 366 jours, jour par jour et semaine par semaine, prévu et réel.
  const tFrom = addDays(opts.today, -366);
  const sh = schema.shifts, emp = schema.employees;
  const shifts = await dbx.select({ s: sh, first: emp.firstName, last: emp.lastName }).from(sh).innerJoin(emp, eq(emp.id, sh.employeeId))
    .where(and(eq(sh.organizationId, ctx.organizationId), eq(sh.establishmentId, est.id), gte(sh.date, tFrom))).orderBy(emp.lastName, emp.firstName, sh.date, sh.startTime);
  const csv = (head: string, rows: (string | number)[][]) => enc("\ufeff" + [head, ...rows.map((r) => r.map((v) => String(v).replace(/[;\r\n]/g, " ")).join(";"))].join("\r\n"));
  const h2 = (min: number | null) => (min === null ? "" : (min / 60).toFixed(2));
  if (shifts.length) {
    add(["Temps de travail", `decompte-quotidien-${tFrom}-${opts.today}.csv`], csv("Salarié;Date;Équipe;Début prévu;Fin prévue;Pause prévue (min);Heures prévues;Début réel;Fin réelle;Pause réelle (min);Heures réelles;Absent;Validé le",
      shifts.map(({ s: x, first, last }) => [`${last} ${first}`, x.date, x.team, x.startTime, x.endTime, x.breakMinutes, h2(workedMinutes(x)), x.actualStart ?? "", x.actualEnd ?? "", x.actualBreakMinutes ?? "",
        h2(realWorkedMinutes(x)), x.noShow ? "oui" : "", x.validatedAt ? x.validatedAt.toISOString().slice(0, 10) : ""])));
    const weeks = new Map<string, { name: string; week: string; planned: number; real: number; unknown: number }>();
    for (const { s: x, first, last } of shifts) {
      const k = `${x.employeeId}|${mondayOf(x.date)}`;
      const w = weeks.get(k) ?? { name: `${last} ${first}`, week: `${mondayOf(x.date)} (semaine ${isoWeekNumber(x.date)})`, planned: 0, real: 0, unknown: 0 };
      w.planned += workedMinutes(x);
      const r = realWorkedMinutes(x);
      if (r === null) w.unknown++; else w.real += r;
      weeks.set(k, w);
    }
    add(["Temps de travail", `decompte-hebdomadaire-${tFrom}-${opts.today}.csv`], csv("Salarié;Semaine du;Heures prévues;Heures réelles validées;Shifts non validés",
      [...weeks.values()].map((w) => [w.name, w.week, h2(w.planned), h2(w.real), w.unknown])));
  }
  const ce = schema.clockEvents, sig = schema.clockEventSignatures, ph = schema.clockEventPhotos;
  const clocks = await dbx.select({ id: ce.id, day: ce.day, kind: ce.kind, at: ce.at, source: ce.source, status: ce.status, reason: ce.reason, first: emp.firstName, last: emp.lastName,
    sig: sig.data, sigMime: sig.mime, photo: sql<boolean>`${ph.eventId} IS NOT NULL` })
    .from(ce).innerJoin(emp, eq(emp.id, ce.employeeId)).leftJoin(sig, eq(sig.eventId, ce.id)).leftJoin(ph, eq(ph.eventId, ce.id))
    .where(and(eq(ce.organizationId, ctx.organizationId), eq(ce.establishmentId, est.id), gte(ce.day, tFrom))).orderBy(emp.lastName, emp.firstName, ce.at);
  if (clocks.length) {
    const KIND: Record<string, string> = { in: "Arrivée", break_start: "Début de pause", break_end: "Fin de pause", out: "Départ" };
    const paris = (d: Date) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
    add(["Temps de travail", `pointages-et-emargements-${tFrom}-${opts.today}.csv`], csv("Salarié;Date;Pointage;Heure (Paris);Origine;État;Motif;Émargement (signature)",
      clocks.map((c) => [`${c.last} ${c.first}`, String(c.day), KIND[c.kind] ?? c.kind, paris(c.at), c.source, c.status, c.reason ?? "",
        c.sig ? `signée (Emargements/${c.id.slice(0, 8)}.png)` : "aucune ou effacée après 31 jours"])));
    for (const c of clocks) if (c.sig) add(["Temps de travail", "Emargements", `${c.id.slice(0, 8)}.png`], c.sig, false);
  }
  // Totaux mensuels de paie : 13 mois, pour couvrir aussi les premières semaines des 366 jours.
  for (let i = 0; i < 13; i++) {
    const d = new Date(Date.UTC(Number(opts.today.slice(0, 4)), Number(opts.today.slice(5, 7)) - 1 - i, 1));
    const month = d.toISOString().slice(0, 7);
    const p = await payrollMonth(full, est.id, month, dbx);
    if (!p.rows.length) continue;
    const csv = ["Salarié;Équipe;Heures travaillées;Heures prévues;Jours validés;Jours pointés;Jours d'après le planning",
      ...p.rows.map((r) => [r.employee.name, r.employee.team, (r.workedMin / 60).toFixed(2), (r.plannedMin / 60).toFixed(2), r.days.validated, r.days.clock, r.days.planned].join(";"))].join("\r\n");
    add(["Temps de travail", `heures-${month}.csv`], enc("\ufeff" + csv));
  }
  const e = schema.employees, f = schema.employeeFiles;
  const files = await dbx.select({ id: f.id, title: f.title, fileName: f.fileName, data: f.data, first: e.firstName, last: e.lastName, birth: e.birthName })
    .from(f).innerJoin(e, eq(e.id, f.employeeId)).where(and(eq(f.organizationId, ctx.organizationId), eq(e.establishmentId, est.id)));
  for (const x of files) add(["Salariés", `${x.last || x.birth} ${x.first}`, `${x.title} [${x.id.slice(0, 8)}] ${x.fileName}`], x.data, false);
  await dbx.transaction(async (tx) => {
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: RETENTION_EXPORT_ACTION, entityType: "establishment", entityId: est.id,
      after: { files: entries.map((x) => x.name), retention: status.map((s) => ({ code: s.code, until: s.until, count: s.count })) }, ip: opts.ip ?? null });
  });
  return { name: est.name, entries, status };
}
