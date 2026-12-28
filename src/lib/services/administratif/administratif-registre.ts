/**
 * Administratif › Registre de sécurité (audit 360°, chantier 06) : ce qui est à refaire, contrôles et visites, exercices
 * d'évacuation, moyens de secours et accidents bénins. Les contrôles viennent tout seuls des rapports déposés dans Documents
 * (`compliance/registers.ts`) ; le reste s'ajoute en une ligne. Rien ne s'efface : une ligne s'annule avec un motif.
 * Les accidents touchent à la santé : textes chiffrés, page et PDF réservés à la gestion de la conformité, jamais joints au
 * dossier de la commission de sécurité.
 */
import { packsOuverts } from "@/lib/services/account/module-packs";
import { parAffichage } from "@/lib/cache/par-affichage";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { ACCIDENT_ERASED, accidentsKeptFrom } from "@/lib/admin/accidents";
import { relatedTo } from "@/lib/admin/corrections";
import { WORKS_TOPIC, isNamedTopic, latestByTopic, proposedNextDue, topicOf } from "@/lib/admin/registers";
import {
  ACCIDENT_NOTE,
  DEVICE_KINDS,
  SAFETY_TOPICS,
  deviceLabel,
  isSafetyTopic,
  openReworks,
  resultLabel,
  retiredTopics,
  topicsOfDevices,
  type DeviceKind,
} from "@/lib/admin/safety";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { cleNom } from "@/lib/format/sans-accent";
import { pluriel } from "@/lib/format/pluriel";
import { isCalendarDay } from "@/lib/format/date-heure";
import { DomainError, NotFoundError } from "@/lib/errors";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { seesAbsenceReason } from "@/lib/team/absence-privacy";
import { parisTime } from "@/lib/ops/rules";
import { todayParis } from "@/lib/web/scope";
import { listRegister } from "@/lib/services/compliance/registers";
import { fireInstructions } from "@/lib/services/compliance/compliance-postings";
import { duerpReminders } from "@/lib/services/compliance/compliance-duerp";
import { stopsAfterAccidents, stopsToDeclare } from "./administratif-declaration";
import { trainingsDigest } from "./administratif-formations";
import { siteAnswers, siteTopicsOff } from "./administratif-site";

export class SafetyError extends DomainError {}
const D = schema.safetyDevices,
  A = schema.accidentRecords,
  R = schema.registerEntries,
  B = schema.businessDocuments,
  I = schema.maintenanceInterventions,
  Q = schema.equipment;
const fr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const uuid = z.string().uuid();
/** « Zoé  MARTIN » et « martin zoe » : la même personne, le même endroit. */
const nameKey = (s: string) => (cleNom(s) || s.trim()).split(" ").sort().join(" ");
const opt = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} : ${max} caractères au plus.`)
    .nullish()
    .transform((v) => v || null);
const must = (max: number, label: string) =>
  z.string().trim().min(2, `${label} : à remplir.`).max(max, `${label} : ${max} caractères au plus.`);

const labelOf = (kind: "controle" | "exercice_incendie", topic: string, title?: string) =>
  (isNamedTopic(topic) && title) || (topicOf(kind, topic)?.label ?? topic);

/* ───────────── Lecture ───────────── */

export async function safetyRegister(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
  limit?: number,
) {
  assertPermission(ctx, "compliance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [controls, drills, devices, accidents] = await Promise.all([
    listRegister(ctx, establishmentId, "controle", today, dbx, limit),
    listRegister(ctx, establishmentId, "exercice_incendie", today, dbx, limit),
    dbx
      .select({ id: D.id, kind: D.kind, location: D.location, detail: D.detail, installedOn: D.installedOn })
      .from(D)
      .where(
        and(eq(D.organizationId, ctx.organizationId), eq(D.establishmentId, establishmentId), isNull(D.archivedAt)),
      )
      .orderBy(asc(D.kind), asc(D.location)),
    hasPermission(ctx, "compliance.manage") ? listAccidents(ctx, establishmentId, dbx) : null,
  ]);
  const entries = [
    ...controls.entries.filter((e) => isSafetyTopic(e.topic)).map((e) => ({ ...e, kind: "controle" as const })),
    ...drills.entries.map((e) => ({ ...e, kind: "exercice_incendie" as const })),
  ].sort((a, b) => Number(!!a.cancelledAt) - Number(!!b.cancelledAt) || b.performedOn.localeCompare(a.performedOn));
  const reworks = openReworks(entries.filter((e) => !e.cancelledAt));
  const retired = await retiredControls(ctx.organizationId, establishmentId, dbx);
  const due = [
    // Un contrôle sans périodicité (commission de sécurité, « autre ») se suit dès qu'il a une date prévue ou un défaut ouvert.
    ...controls.latest
      .filter(
        (l) =>
          isSafetyTopic(l.topic) &&
          !retired.includes(l.topic) &&
          (topicOf("controle", l.topic)?.months || l.last?.nextDueOn || reworks.has(l.key)),
      )
      .map((l) => ({ ...l, kind: "controle" as const })),
    ...drills.latest.map((l) => ({ ...l, kind: "exercice_incendie" as const })),
    ...topicsOfDevices(devices.map((d) => d.kind))
      .filter((t) => !controls.latest.some((l) => l.topic === t))
      .map((topic) => ({
        key: topic,
        topic,
        last: null,
        state: "never" as const,
        days: null,
        corrected: false,
        kind: "controle" as const,
      })),
  ].map((l) => ({
    ...l,
    label: labelOf(l.kind, l.topic, l.last?.title),
    rework: reworks.get(l.key)?.result ?? null,
    reworkOn: reworks.get(l.key)?.performedOn ?? null,
  }));
  // Le fichier d'un document est celui de sa dernière ligne : une ligne plus ancienne ne doit pas ouvrir le rapport suivant.
  const opened = new Set<string>();
  const shown = entries.map((e) => {
    const file =
      e.documentId && e.documentFile && e.documentReadable && !opened.has(e.documentId) ? e.documentId : null;
    if (e.documentId) opened.add(e.documentId);
    return { ...e, file };
  });
  return {
    entries: shown,
    due,
    // « Zone 2 » avant « Zone 10 », comme on les compte en faisant le tour du restaurant (C06-122).
    devices: devices.sort(
      (a, b) => a.kind.localeCompare(b.kind) || a.location.localeCompare(b.location, "fr", { numeric: true }),
    ),
    accidents: accidents && (await withStops(ctx, accidents, dbx)),
    // Années dont la conservation est finie : proposées à l'effacement, jamais effacées toutes seules.
    accidentsToErase: accidents ? await accidentsToErase(ctx, establishmentId, today, dbx) : 0,
    toDeclare: accidents && (await hasRh(ctx, dbx)) ? await declareReminders(ctx, establishmentId, today, dbx) : [],
    duerpBefore: await duerpBeforeAccident(ctx, establishmentId, accidents, today, dbx),
  };
}

/** Pack RH ouvert : sans lui, ni absences ni document unique à l'écran. */
async function hasRh(ctx: AccessContext, dbx: DB): Promise<boolean> {
  return (await packsOuverts(ctx.organizationId, dbx)).includes("rh");
}

/**
 * Rappel du délai de 48 heures : jamais la personne (C06-151). La date se lit avec le droit sur les motifs d'absence : à côté du
 * planning, elle dirait pourquoi la personne notée « Absent » ce jour-là ne travaille pas (C13-143).
 */
async function declareReminders(ctx: AccessContext, establishmentId: string, today: string, dbx: DB) {
  const stops = await stopsToDeclare(ctx.organizationId, establishmentId, new Date(), today, dbx);
  return stops.map((s) => ({ ...s, on: seesAbsenceReason(ctx) ? s.on : null }));
}

/** Chaque accident avec l'arrêt de travail noté ensuite pour la même personne : il n'est alors plus bénin (C06-152). */
async function withStops<T extends Parameters<typeof stopsAfterAccidents>[1][number]>(
  ctx: AccessContext,
  accidents: readonly T[],
  dbx: DB,
) {
  // Le motif d'une absence ne se lit qu'avec la gestion des dossiers : voir l'équipe ne suffit pas (C13-143).
  const stops = seesAbsenceReason(ctx)
    ? await stopsAfterAccidents(ctx.organizationId, accidents, dbx)
    : new Map<string, string>();
  return accidents.map((a) => ({ ...a, stopOn: stops.get(a.id) ?? null }));
}

/** Accident noté depuis la dernière version du DUERP : date de cette version, pour proposer de le relire (C06-047). */
async function duerpBeforeAccident(
  ctx: AccessContext,
  establishmentId: string,
  accidents: readonly unknown[] | null,
  today: string,
  dbx: DB,
): Promise<string | null> {
  if (!accidents || !(await hasRh(ctx, dbx))) return null;
  const { publishedOn, accident } = await duerpReminders(ctx.organizationId, establishmentId, today, dbx);
  return accident ? publishedOn : null;
}
export type SafetyRegister = Awaited<ReturnType<typeof safetyRegister>>;

/** Nombre de lignes tenues dans ALTAIR et date du dernier contrôle ou exercice : la pièce « Registre de sécurité » des contrôles. */
export async function registerDigest(organizationId: string, establishmentId: string, dbx: DB) {
  const [r] = await dbx
    .select({
      n: sql<number>`count(*)::int`,
      // Des travaux ne vérifient rien : seuls, ils ne rendent pas le registre à jour devant la commission (C06-283).
      last: sql<string | null>`max(${R.performedOn}) filter (where ${R.topic} <> ${WORKS_TOPIC})::text`,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        inArray(R.kind, ["controle", "exercice_incendie"]),
        inArray(R.topic, [...SAFETY_TOPICS.map((t) => t.code), "evacuation", "consignes", "manipulation_extincteurs"]),
        isNull(R.cancelledAt),
      ),
    );
  return { count: r?.n ?? 0, last: r?.last ?? null };
}

/**
 * Dernier contrôle noté à la main par type de rapport (`checklistCode` : extincteurs, gaz…). Le dossier de la commission et
 * l'accueil ne regardaient que les rapports déposés : un contrôle noté la veille restait « À déposer » ou « à refaire »,
 * sans un mot du registre (C06-178).
 */
export async function notedControls(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const topics = SAFETY_TOPICS.filter((t) => t.checklistCode);
  const rows = await parAffichage(dbx, ["contrôles notés", organizationId, establishmentId, today], async () =>
    dbx
      .select({ topic: R.topic, on: sql<string>`max(${R.performedOn})::text` })
      .from(R)
      .where(
        and(
          eq(R.organizationId, organizationId),
          eq(R.establishmentId, establishmentId),
          eq(R.kind, "controle"),
          eq(R.source, "saisie"),
          inArray(
            R.topic,
            topics.map((t) => t.code),
          ),
          lte(R.performedOn, today),
          isNull(R.cancelledAt),
        ),
      )
      .groupBy(R.topic),
  );
  return new Map(rows.map((r) => [topics.find((t) => t.code === r.topic)!.checklistCode!, r.on]));
}

/** Matériel facultatif retiré (C06-339), pas de gaz ou pas de hotte (C06-342) : les lignes restent au registre, sans rappel. */
async function retiredControls(organizationId: string, establishmentId: string, dbx: DB) {
  const rows = await dbx
    .select({ kind: D.kind, active: sql<boolean>`bool_or(${D.archivedAt} is null)` })
    .from(D)
    .where(and(eq(D.organizationId, organizationId), eq(D.establishmentId, establishmentId)))
    .groupBy(D.kind);
  return [...retiredTopics(rows), ...siteTopicsOff(await siteAnswers(organizationId, establishmentId, dbx))];
}

/**
 * Lignes saisies à la main (contrôles, exercices) dont l'échéance est passée, ou dont le dernier résultat est à reprendre :
 * rappels de l'accueil et de la cloche. `within` ajoute celles prévues dans ce nombre de jours (`soon`).
 */
export async function registerOverdue(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB,
  within?: number,
) {
  const rows = await parAffichage(dbx, ["registre à suivre", organizationId, establishmentId], async () =>
    dbx
      .select({
        kind: R.kind,
        topic: R.topic,
        title: R.title,
        performedOn: R.performedOn,
        nextDueOn: R.nextDueOn,
        source: R.source,
        result: R.result,
        documentExpires: B.expiresOn,
        // Écrite avec un entretien qui a sa propre date : c'est l'équipement qui est rappelé, pas deux fois la même chose.
        followed: sql<boolean>`case when ${R.sourceRef} like 'intervention:%' then exists (select 1 from ${I} join ${Q} on ${Q.id} = ${I.equipmentId} where ${I.id} = substr(${R.sourceRef}, 14)::uuid and (${I.nextDueOn} is not null or ${Q.serviceEveryMonths} is not null) and ${Q.archivedAt} is null) else false end`,
      })
      .from(R)
      .leftJoin(B, eq(B.id, R.documentId))
      .where(
        and(
          eq(R.organizationId, organizationId),
          eq(R.establishmentId, establishmentId),
          inArray(R.kind, ["controle", "exercice_incendie"]),
          isNull(R.cancelledAt),
        ),
      )
      .orderBy(desc(R.performedOn), desc(R.createdAt))
      .limit(1000),
  );
  const retired = await retiredControls(organizationId, establishmentId, dbx);
  return (["exercice_incendie", "controle"] as const).flatMap((kind) => {
    // La dératisation et les analyses se suivent dans HACCP : la page du registre ne les montre pas.
    const mine = rows.filter(
      (x) => x.kind === kind && (kind !== "controle" || (isSafetyTopic(x.topic) && !retired.includes(x.topic))),
    );
    const reworks = openReworks(mine);
    return latestByTopic(kind, mine, [], today).flatMap((l) => {
      const rework = reworks.get(l.key);
      const last = l.last!;
      // Un rapport déposé est déjà rappelé par sa pièce (Documents), sauf si la date vient d'une saisie et pas du rapport.
      // Année mal tapée sur le rapport : Documents le croit valable, seul le registre peut encore prévenir (C06-353).
      const mineToRemind =
        l.corrected ||
        (last.source === "saisie"
          ? within === undefined || !last.followed
          : !last.documentExpires && last.nextDueOn !== proposedNextDue(kind, last.topic, last.performedOn));
      const late = l.state === "expired" && mineToRemind;
      const soon = !late && !rework && within !== undefined && mineToRemind && l.days !== null && l.days <= within;
      if (!late && !rework && !soon) return [];
      return {
        key: l.key,
        topic: l.topic,
        label: labelOf(kind, l.topic, l.last!.title),
        performedOn: rework && !late ? rework.performedOn : l.last!.performedOn,
        dueOn: late || soon ? l.last!.nextDueOn : null,
        soon,
        rework: rework?.result ?? null,
      };
    });
  });
}

/**
 * Moyens de secours installés depuis plus longtemps que la périodicité de leur contrôle, sans aucun contrôle au registre : la
 * page disait « Jamais noté » mais rien ne le rappelait (C06-113). Sans date d'installation, rien n'est supposé.
 */
export async function devicesNeverChecked(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const devices = await dbx
    .select({ kind: D.kind, installedOn: D.installedOn })
    .from(D)
    .where(
      and(
        eq(D.organizationId, organizationId),
        eq(D.establishmentId, establishmentId),
        isNull(D.archivedAt),
        isNotNull(D.installedOn),
      ),
    )
    .orderBy(asc(D.installedOn));
  const found = topicsOfDevices(devices.map((d) => d.kind)).flatMap((topic) => {
    const first = devices.find((d) => topicsOfDevices([d.kind]).includes(topic))!;
    const due = proposedNextDue("controle", topic, first.installedOn!);
    return due && due < today
      ? [
          {
            topic,
            device: first.kind,
            installedOn: first.installedOn!,
            checklistCode: topicOf("controle", topic)?.checklistCode,
          },
        ]
      : [];
  });
  if (!found.length) return [];
  const noted = await dbx
    .selectDistinct({ topic: R.topic })
    .from(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.kind, "controle"),
        inArray(
          R.topic,
          found.map((x) => x.topic),
        ),
        isNull(R.cancelledAt),
      ),
    );
  return found
    .filter((x) => !noted.some((n) => n.topic === x.topic))
    .map((x) => ({ ...x, label: labelOf("controle", x.topic) }));
}

/* ───────────── Moyens de secours ───────────── */

const deviceSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  kind: z.enum(DEVICE_KINDS.map((k) => k.code) as [DeviceKind, ...DeviceKind[]], { message: "Choisissez le type." }),
  location: must(120, "Emplacement"),
  detail: opt(160, "Précision"),
  installedOn: z
    .string()
    .nullish()
    .transform((v) => v || null)
    .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année."),
});

function pastDay(installedOn: string | null) {
  if (installedOn && installedOn > todayParis())
    throw new SafetyError("La date d'installation ne peut pas être dans le futur.");
}

export async function addSafetyDevice(ctx: AccessContext, input: z.input<typeof deviceSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const d = deviceSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  pastDay(d.installedOn);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(D)
      .values({ ...d, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "safety_device.add",
      entityType: "safety_device",
      entityId: row!.id,
      after: d,
    });
    return row!;
  });
}

/** Emplacements écrits un par ligne : les lignes vides et les doublons ne comptent pas. */
export const deviceLocations = (text: string) => [
  ...new Set(
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean),
  ),
];

/** Plusieurs moyens de secours du même type, un par emplacement : tous ajoutés, ou aucun (C06-191). */
export async function addSafetyDevices(
  ctx: AccessContext,
  input: Omit<z.input<typeof deviceSchema>, "location">,
  locations: readonly string[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  if (!locations.length) throw new SafetyError("Écrivez au moins un emplacement.");
  if (locations.length > 50) throw new SafetyError("50 emplacements au plus en une fois.");
  return dbx.transaction(async (tx) => {
    const rows = [];
    for (const location of locations)
      rows.push(await addSafetyDevice(ctx, { ...input, location }, tx as unknown as DB));
    return rows;
  });
}

/**
 * Emplacements qui avaient déjà un moyen de secours du même type : la même liste collée deux fois doublait le registre sans
 * un mot (C06-222). Deux extincteurs au même endroit restent permis.
 */
export async function alreadyPlaced(
  ctx: AccessContext,
  written: readonly { id: string; establishmentId: string; kind: string; location: string }[],
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "compliance.manage");
  const [first] = written;
  if (!first) return [];
  await requireEstablishment(ctx, first.establishmentId, dbx);
  const there = await dbx
    .select({ id: D.id, location: D.location })
    .from(D)
    .where(
      and(
        eq(D.organizationId, ctx.organizationId),
        eq(D.establishmentId, first.establishmentId),
        eq(D.kind, first.kind),
        isNull(D.archivedAt),
      ),
    );
  const mine = new Set(written.map((x) => x.id));
  const known = new Set(there.filter((x) => !mine.has(x.id)).map((x) => nameKey(x.location)));
  return written.filter((x) => known.has(nameKey(x.location))).map((x) => x.location);
}

/** Corrige un moyen de secours (emplacement, précision, date) sans le retirer puis le ressaisir. */
export async function updateSafetyDevice(
  ctx: AccessContext,
  id: string,
  input: Omit<z.input<typeof deviceSchema>, "establishmentId">,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const before = await loadDevice(ctx, id, dbx);
  const d = deviceSchema.omit({ establishmentId: true }).parse(input);
  pastDay(d.installedOn);
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(D)
      .set(d)
      .where(and(eq(D.id, before.id), isNull(D.archivedAt)))
      .returning({ id: D.id });
    if (!row) throw new NotFoundError("Moyen de secours introuvable.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "safety_device.update",
      entityType: "safety_device",
      entityId: before.id,
      before: {
        kind: before.kind,
        location: before.location,
        detail: before.detail,
        installedOn: before.installedOn,
      },
      after: d,
    });
  });
}

async function loadDevice(ctx: AccessContext, id: string, dbx: DB, retired = false) {
  if (!uuid.safeParse(id).success) throw new NotFoundError("Moyen de secours introuvable.");
  const [row] = await dbx
    .select()
    .from(D)
    .where(
      and(
        eq(D.id, id),
        eq(D.organizationId, ctx.organizationId),
        retired ? isNotNull(D.archivedAt) : isNull(D.archivedAt),
      ),
    );
  if (!row) throw new NotFoundError("Moyen de secours introuvable.");
  await requireEstablishment(ctx, row.establishmentId, dbx);
  return row;
}

export async function archiveSafetyDevice(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const row = await loadDevice(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(D)
      .set({ archivedAt: new Date() })
      .where(and(eq(D.id, id), isNull(D.archivedAt)))
      .returning({ id: D.id });
    if (!done) throw new NotFoundError("Moyen de secours introuvable.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "safety_device.archive",
      entityType: "safety_device",
      entityId: id,
      before: { kind: row.kind, location: row.location },
    });
  });
}

/** Moyen de secours retiré par erreur : remis avec son emplacement, sa précision et sa date (C06-086). */
export async function restoreSafetyDevice(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const row = await loadDevice(ctx, id, dbx, true);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(D)
      .set({ archivedAt: null })
      .where(and(eq(D.id, id), isNotNull(D.archivedAt)))
      .returning({ id: D.id });
    if (!done) throw new SafetyError("Ce moyen de secours est déjà au registre.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "safety_device.restore",
      entityType: "safety_device",
      entityId: id,
      after: { kind: row.kind, location: row.location },
    });
  });
  return row;
}

/** Moyens de secours retirés, le plus récent d'abord : pour les remettre sans les ressaisir. */
export async function retiredSafetyDevices(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({ id: D.id, kind: D.kind, location: D.location, archivedAt: D.archivedAt })
    .from(D)
    .where(
      and(eq(D.organizationId, ctx.organizationId), eq(D.establishmentId, establishmentId), isNotNull(D.archivedAt)),
    )
    .orderBy(desc(D.archivedAt))
    .limit(100);
}

/* ───────────── Accidents bénins ───────────── */

const accidentSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  employeeId: z
    .string()
    .nullish()
    .transform((v) => v || null)
    .refine((v) => v === null || uuid.safeParse(v).success, "Salarié invalide."),
  personName: opt(160, "Nom"),
  occurredOn: z
    .string()
    .refine(isCalendarDay, "Date de l'accident incomplète : choisissez le jour, le mois et l'année."),
  occurredTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure de l'accident incomplète : écrivez-la comme 14:30."),
  place: must(160, "Lieu"),
  circumstances: must(1000, "Circonstances"),
  injury: must(500, "Blessure"),
  care: opt(500, "Soins"),
  caregiver: opt(160, "Personne qui a soigné"),
  witness: opt(160, "Témoin"),
});

export async function listAccidents(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb, limit = 500) {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select()
    .from(A)
    .where(and(eq(A.organizationId, ctx.organizationId), eq(A.establishmentId, establishmentId)))
    .orderBy(desc(A.recordNo))
    .limit(limit);
  return rows.filter((a) => !isErased(a));
}

/** Le texte est chiffré en base : une ligne effacée se reconnaît une fois lue. */
const isErased = (a: { personName: string }) => a.personName === ACCIDENT_ERASED;
const GONE = "Cet accident a été effacé après 5 ans de conservation.";

/** Accidents dont les cinq années de conservation sont passées et qui ne sont pas encore effacés. */
async function expiredAccidents(organizationId: string, establishmentId: string, today: string, dbx: DB | Tx) {
  const rows = await dbx
    .select({ id: A.id, recordNo: A.recordNo, personName: A.personName })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.establishmentId, establishmentId),
        lt(A.occurredOn, accidentsKeptFrom(today)),
      ),
    )
    .orderBy(asc(A.recordNo));
  return rows.filter((a) => !isErased(a));
}
export async function accidentsToErase(ctx: AccessContext, establishmentId: string, today: string, dbx: DB) {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return (await expiredAccidents(ctx.organizationId, establishmentId, today, dbx)).length;
}

/**
 * Efface les accidents dont la conservation est finie (C06-161) : personne, lieu, récit, blessure, soins et témoin. Le numéro et
 * la date restent, pour que la suite des numéros ne se répète jamais. À la demande d'une personne, jamais tout seul.
 */
export async function eraseOldAccidents(
  ctx: AccessContext,
  establishmentId: string,
  today: string = todayParis(),
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "compliance.manage");
  if (!uuid.safeParse(establishmentId).success) throw new NotFoundError("Établissement introuvable.");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    await lockAccidents(establishmentId, tx);
    const rows = await expiredAccidents(ctx.organizationId, establishmentId, today, tx);
    if (!rows.length) throw new SafetyError("Aucun accident à effacer : tous se gardent encore.");
    await tx
      .update(A)
      .set({
        employeeId: null,
        personName: ACCIDENT_ERASED,
        occurredTime: "00:00",
        place: ACCIDENT_ERASED,
        circumstances: ACCIDENT_ERASED,
        injury: ACCIDENT_ERASED,
        care: null,
        caregiver: null,
        witness: null,
      })
      .where(
        inArray(
          A.id,
          rows.map((r) => r.id),
        ),
      );
    // Le motif d'une annulation peut citer la blessure ; il est obligatoire sur une ligne annulée.
    await tx
      .update(A)
      .set({ cancelReason: ACCIDENT_ERASED })
      .where(
        and(
          inArray(
            A.id,
            rows.map((r) => r.id),
          ),
          isNotNull(A.cancelledAt),
        ),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "accident.erase",
      entityType: "establishment",
      entityId: establishmentId,
      after: { recordNos: rows.map((r) => r.recordNo), before: accidentsKeptFrom(today) },
    });
    return rows.length;
  });
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Saisie contrôlée d'un accident : date et heure passées, une personne et une seule. */
async function readAccident(
  ctx: AccessContext,
  input: z.input<typeof accidentSchema>,
  today: string,
  now: Date,
  dbx: DB,
  /** Salarié déjà sur la ligne corrigée : il a pu changer d'établissement depuis l'accident (C06-110). */
  known: string | null = null,
  /** Date déjà sur la ligne corrigée. */
  knownDay: string | null = null,
) {
  const d = accidentSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  if (d.occurredOn > today) throw new SafetyError("La date de l'accident ne peut pas être dans le futur.");
  // « 2016 » pour « 2026 » : à peine noté, l'accident était proposé à l'effacement définitif (C06-359).
  if (d.occurredOn < accidentsKeptFrom(today) && d.occurredOn !== knownDay)
    throw new SafetyError(
      `Vérifiez l'année : le ${fr(d.occurredOn)} a plus de 5 ans, un accident aussi ancien ne se garde plus au registre.`,
    );
  if (d.occurredOn === todayParis(now) && d.occurredTime > parisTime(now))
    throw new SafetyError("L'heure de l'accident n'est pas encore passée.");
  // Le nom écrit était remplacé sans rien dire par celui du salarié choisi (C06-074).
  if (d.employeeId && d.personName)
    throw new SafetyError("Choisissez un salarié ou écrivez un autre nom, pas les deux.");
  let personName = d.personName;
  if (d.employeeId) {
    const E = schema.employees;
    const [e] = await dbx
      .select({ first: E.firstName, last: E.lastName })
      .from(E)
      .where(
        and(
          eq(E.id, d.employeeId),
          eq(E.organizationId, ctx.organizationId),
          d.employeeId === known ? undefined : eq(E.establishmentId, d.establishmentId),
        ),
      );
    if (!e) throw new NotFoundError("Salarié introuvable dans cet établissement.");
    personName = `${e.first} ${e.last}`;
  }
  if (!personName) throw new SafetyError("Indiquez la personne blessée.");
  return { ...d, personName };
}

const lockAccidents = (establishmentId: string, tx: Tx) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`accidents:${establishmentId}`}, 0))`);

async function lastRecordNo(establishmentId: string, dbx: DB | Tx): Promise<number> {
  const [last] = await dbx
    .select({ n: sql<number>`coalesce(max(${A.recordNo}), 0)::int` })
    .from(A)
    .where(eq(A.establishmentId, establishmentId));
  return last?.n ?? 0;
}

/** Un numéro par restaurant, sans trou ni doublon même si deux personnes enregistrent en même temps. */
async function insertAccident(
  ctx: AccessContext,
  d: Awaited<ReturnType<typeof readAccident>>,
  tx: Tx,
  corrects?: number,
) {
  await lockAccidents(d.establishmentId, tx);
  const [row] = await tx
    .insert(A)
    .values({
      ...d,
      organizationId: ctx.organizationId,
      recordNo: (await lastRecordNo(d.establishmentId, tx)) + 1,
      createdBy: ctx.userId,
    })
    .returning();
  // Aucun récit ni nom dans le journal : ce sont des données de santé.
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: corrects ? "accident.correct" : "accident.add",
    entityType: "accident_record",
    entityId: row!.id,
    after: { recordNo: row!.recordNo, occurredOn: d.occurredOn, ...(corrects ? { corrects } : {}) },
  });
  return row!;
}

export async function addAccident(
  ctx: AccessContext,
  input: z.input<typeof accidentSchema>,
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "compliance.manage");
  const d = await readAccident(ctx, input, today, now, dbx);
  return dbx.transaction((tx) => insertAccident(ctx, d, tx));
}

/**
 * Un collègue a déjà noté cette personne ce jour-là : le registre portait deux numéros pour un même accident, sans un mot
 * (C06-221). Le nom est chiffré en base : il se compare une fois lu.
 */
export async function sameAccident(
  ctx: AccessContext,
  row: { id: string; establishmentId: string; employeeId: string | null; personName: string; occurredOn: string },
  dbx: DB = defaultDb,
): Promise<number | null> {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, row.establishmentId, dbx);
  const there = await dbx
    .select({ id: A.id, no: A.recordNo, employeeId: A.employeeId, personName: A.personName })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.establishmentId, row.establishmentId),
        eq(A.occurredOn, row.occurredOn),
        isNull(A.cancelledAt),
      ),
    )
    .orderBy(asc(A.recordNo));
  const same = there.find(
    (x) =>
      x.id !== row.id &&
      // Deux salariés choisis dans la liste : deux homonymes ne sont pas la même personne.
      (row.employeeId && x.employeeId
        ? x.employeeId === row.employeeId
        : nameKey(x.personName) === nameKey(row.personName)),
  );
  return same?.no ?? null;
}

const CORRECTED = /^Corrigé, voir le n° (\d+)$/;
const ACCIDENT_FIELDS = [
  "personName",
  "occurredOn",
  "occurredTime",
  "place",
  "circumstances",
  "injury",
  "care",
  "caregiver",
  "witness",
] as const;

/**
 * Corrige un accident sans l'écraser : la ligne corrigée prend un nouveau numéro, l'ancienne reste, annulée, et dit où
 * lire la suite. Avant, une faute de frappe obligeait à annuler puis à tout ressaisir (C06-087).
 */
export async function correctAccident(
  ctx: AccessContext,
  id: string,
  input: Omit<z.input<typeof accidentSchema>, "establishmentId">,
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "compliance.manage");
  if (!uuid.safeParse(id).success) throw new NotFoundError("Accident introuvable.");
  const [old] = await dbx
    .select()
    .from(A)
    .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId)));
  if (!old) throw new NotFoundError("Accident introuvable.");
  await requireEstablishment(ctx, old.establishmentId, dbx);
  if (isErased(old)) throw new SafetyError(GONE);
  if (old.cancelledAt) throw new SafetyError("Cette ligne est annulée : elle ne se corrige plus.");
  const d = await readAccident(
    ctx,
    { ...input, establishmentId: old.establishmentId },
    today,
    now,
    dbx,
    old.employeeId,
    old.occurredOn,
  );
  if (ACCIDENT_FIELDS.every((k) => (d[k] ?? null) === (old[k] ?? null)) && d.employeeId === old.employeeId)
    throw new SafetyError("Rien n'a changé : modifiez au moins un champ.");
  return dbx.transaction(async (tx) => {
    const row = await insertAccident(ctx, d, tx, old.recordNo);
    const [done] = await tx
      .update(A)
      .set({ cancelledAt: now, cancelledBy: ctx.userId, cancelReason: `Corrigé, voir le n° ${row.recordNo}` })
      .where(and(eq(A.id, id), isNull(A.cancelledAt)))
      .returning({ id: A.id });
    // Corrigé ou annulé ailleurs pendant ce temps : le nouveau numéro est abandonné avec la transaction.
    if (!done) throw new SafetyError("Cette ligne vient d'être annulée ou corrigée : rechargez la page.");
    return row;
  });
}

export async function cancelAccident(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const why = reason.trim().slice(0, 300);
  if (why.length < 3) throw new SafetyError("Indiquez le motif de l'annulation.");
  if (!uuid.safeParse(id).success) throw new NotFoundError("Accident introuvable.");
  const [row] = await dbx
    .select({ establishmentId: A.establishmentId, recordNo: A.recordNo, personName: A.personName })
    .from(A)
    .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId)));
  if (!row) throw new NotFoundError("Accident introuvable.");
  if (isErased(row)) throw new SafetyError(GONE);
  await requireEstablishment(ctx, row.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(A)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why })
      .where(and(eq(A.id, id), isNull(A.cancelledAt)))
      .returning({ id: A.id });
    if (!done) throw new SafetyError("Cette ligne est déjà annulée.");
    // Le motif peut citer la blessure : il reste sur la ligne, chiffré, jamais dans le journal.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "accident.cancel",
      entityType: "accident_record",
      entityId: id,
      after: { recordNo: row.recordNo },
    });
  });
}

/**
 * Numéro encore actif parmi les versions d'un même accident, corrigé une ou plusieurs fois. Le motif de l'ancienne ligne dit
 * la suite ; le journal garde le lien quand cette ligne a été remise puis annulée autrement.
 */
async function activeVersion(ctx: AccessContext, establishmentId: string, recordNo: number, tx: Tx) {
  const L = schema.auditLog;
  const rows = await tx
    .select({ id: A.id, no: A.recordNo, cancelledAt: A.cancelledAt, reason: A.cancelReason })
    .from(A)
    .where(and(eq(A.organizationId, ctx.organizationId), eq(A.establishmentId, establishmentId)));
  const logged = await tx
    .select({ no: sql<number>`(${L.after}->>'recordNo')::int`, corrects: sql<number>`(${L.after}->>'corrects')::int` })
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        eq(L.action, "accident.correct"),
        inArray(
          L.entityId,
          rows.map((x) => x.id),
        ),
      ),
    );
  const links = [
    ...rows.flatMap((x) => {
      const next = x.reason?.match(CORRECTED)?.[1];
      return next ? [[x.no, Number(next)] as const] : [];
    }),
    ...logged.map((x) => [x.no, x.corrects] as const),
  ];
  const family = relatedTo(recordNo, links);
  return rows.find((x) => x.no !== recordNo && family.has(x.no) && !x.cancelledAt)?.no ?? null;
}

/** Remet un accident annulé par erreur, avec son numéro et son récit d'origine (C06-075). Rend la ligne remise. */
export async function restoreAccident(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  if (!uuid.safeParse(id).success) throw new NotFoundError("Accident introuvable.");
  const [row] = await dbx
    .select({
      id: A.id,
      establishmentId: A.establishmentId,
      recordNo: A.recordNo,
      employeeId: A.employeeId,
      personName: A.personName,
      occurredOn: A.occurredOn,
    })
    .from(A)
    .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId)));
  if (!row) throw new NotFoundError("Accident introuvable.");
  if (isErased(row)) throw new SafetyError(GONE);
  await requireEstablishment(ctx, row.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await lockAccidents(row.establishmentId, tx);
    // Une autre version du même accident est au registre : la remettre le compterait deux fois (C06-109).
    const active = await activeVersion(ctx, row.establishmentId, row.recordNo, tx);
    if (active) throw new SafetyError(`Cet accident est déjà au registre, corrigé sous le n° ${active}.`);
    const [done] = await tx
      .update(A)
      .set({ cancelledAt: null, cancelledBy: null, cancelReason: null })
      .where(and(eq(A.id, id), isNotNull(A.cancelledAt)))
      .returning({ id: A.id });
    if (!done) throw new SafetyError("Cette ligne n'est pas annulée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "accident.restore",
      entityType: "accident_record",
      entityId: id,
      after: { recordNo: row.recordNo },
    });
  });
  return row;
}

/* ───────────── PDF ───────────── */

/** Un registre imprimé est complet : la page n'affiche que les dernières lignes, le PDF les donne toutes. */
const PDF_ROWS = 10_000;
const NOTE =
  "Registre tenu avec ALTAIR, à faire valider par un professionnel. Ce n'est pas une attestation de conformité.";

/** Registre de sécurité à montrer à la commission : sans les accidents. */
export async function safetyRegisterPdf(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<Uint8Array> {
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const r = await safetyRegister(ctx, establishmentId, today, dbx, PDF_ROWS);
  const trained = await trainingsDigest(ctx.organizationId, establishmentId, today, dbx);
  const fire = await fireInstructions(ctx, establishmentId, dbx);
  const active = r.entries.filter((e) => !e.cancelledAt);
  const works = active.filter((e) => e.topic === WORKS_TOPIC);
  const table = (kind: "controle" | "exercice_incendie"): Block => {
    const rows = active.filter((e) => e.kind === kind && e.topic !== WORKS_TOPIC);
    if (!rows.length) return { kind: "para", text: "Aucune ligne." };
    return {
      kind: "table",
      size: 8,
      columns: [
        { label: "Date", width: 0.8 },
        { label: kind === "controle" ? "Contrôle ou visite" : "Exercice", width: 2 },
        { label: kind === "controle" ? "Organisme" : "Participants", width: 1.3 },
        { label: "Résultat et observations", width: 2.2 },
        { label: "Prochain", width: 0.8 },
      ],
      rows: rows.map((e) => [
        fr(e.performedOn),
        e.title,
        kind === "controle"
          ? (e.organism ?? "Donnée manquante")
          : `${e.participants ?? "Donnée manquante"}${e.durationMinutes ? `, ${e.durationMinutes} min` : ""}`,
        [resultLabel(e.result), e.observations].filter(Boolean).join(". ") || "Aucune observation",
        e.nextDueOn ? fr(e.nextDueOn) : "Non prévu",
      ]),
    };
  };
  return renderPdf(
    [
      { kind: "title", text: "Registre de sécurité" },
      { kind: "subtitle", text: `${est.name} · édité le ${fr(today)}` },
      // Contenu demandé au registre : personnes chargées de la sécurité, consignes, contrôles, travaux (C06-281, C06-282).
      { kind: "heading", text: "Consignes et personnes chargées de la sécurité" },
      ...(fire.proposed
        ? [{ kind: "para", size: 8, text: "Consignes types proposées par ALTAIR, à adapter aux locaux." } as const]
        : []),
      ...fire.rules.split("\n").flatMap((t) => (t.trim() ? [{ kind: "para", text: t.trim() } as const] : [])),
      {
        kind: "table",
        size: 8,
        columns: [
          { label: "Pendant une évacuation", width: 1.4 },
          { label: "Qui, où, comment", width: 3 },
        ],
        rows: fire.lines.map((l) => [l.label, l.value ?? "Donnée manquante"]),
      },
      { kind: "heading", text: "Moyens de secours" },
      r.devices.length
        ? {
            kind: "table",
            size: 8,
            columns: [
              { label: "Type", width: 1.4 },
              { label: "Emplacement", width: 2 },
              { label: "Précision", width: 1.7 },
              { label: "Installé le", width: 1.2 },
            ],
            rows: r.devices.map((d) => [
              deviceLabel(d.kind),
              d.location,
              d.detail ?? "",
              d.installedOn ? fr(d.installedOn) : "Donnée manquante",
            ]),
          }
        : { kind: "para", text: "Aucun moyen de secours enregistré." },
      { kind: "heading", text: "Contrôles et visites" },
      table("controle"),
      { kind: "heading", text: "Exercices d'évacuation et consignes" },
      table("exercice_incendie"),
      { kind: "heading", text: "Travaux d'aménagement et de transformation" },
      works.length
        ? {
            kind: "table",
            size: 8,
            columns: [
              { label: "Date", width: 0.8 },
              { label: "Nature des travaux", width: 2 },
              { label: "Entreprise", width: 1.5 },
              { label: "Architecte ou technicien, observations", width: 2.4 },
            ],
            rows: works.map((e) => [
              fr(e.performedOn),
              e.title,
              e.organism ?? "Donnée manquante",
              [resultLabel(e.result), e.observations].filter(Boolean).join(". ") || "Aucune observation",
            ]),
          }
        : { kind: "para", text: "Aucuns travaux notés." },
      // Des nombres seulement : ce registre se montre, la liste des personnes reste dans ALTAIR (C06-153).
      { kind: "heading", text: "Personnes formées à la sécurité" },
      trained.length
        ? {
            kind: "table",
            size: 8,
            columns: [
              { label: "Formation", width: 3 },
              { label: "Personnes formées", width: 1.2, align: "right" },
              { label: "Dernière formation", width: 1.2 },
            ],
            rows: trained.map((t) => [t.label, String(t.people), fr(t.last)]),
          }
        : { kind: "para", text: "Aucune formation notée." },
      { kind: "space" },
      { kind: "para", size: 8, text: NOTE },
    ],
    {
      title: "Registre de sécurité",
      author: "ALTAIR",
      subject: est.name,
      footer: `${est.name} · Registre de sécurité`,
    },
  );
}

/** Registre des accidents bénins, avec la place des signatures. Chaque édition est tracée. */
export async function accidentsPdf(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<Uint8Array> {
  assertPermission(ctx, "compliance.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = (await listAccidents(ctx, establishmentId, dbx, PDF_ROWS)).reverse();
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "accident.export",
    entityType: "establishment",
    entityId: est.id,
    after: { rows: rows.length },
  });
  const blocks: Block[] = [
    { kind: "title", text: "Registre des accidents du travail bénins" },
    { kind: "subtitle", text: `${est.name} · édité le ${fr(today)}` },
    { kind: "para", size: 8, text: ACCIDENT_NOTE },
  ];
  if (!rows.length) blocks.push({ kind: "para", text: "Aucun accident à montrer." });
  // La suite des numéros n'a pas de trou : ceux qui manquent ont été effacés après leur conservation, parfois tous (C06-361).
  const gone = (await lastRecordNo(establishmentId, dbx)) - rows.length;
  if (gone > 0)
    blocks.push({ kind: "para", size: 8, text: `Effacés après 5 ans de conservation : ${pluriel(gone, "accident")}.` });
  for (const a of rows) {
    const items = [
      `Personne blessée : ${a.personName}`,
      `Lieu : ${a.place}`,
      `Circonstances : ${a.circumstances}`,
      `Nature et siège des blessures : ${a.injury}`,
      `Soins donnés : ${a.care ?? "Donnée manquante"}`,
      `Soins donnés par : ${a.caregiver ?? "Donnée manquante"}`,
      `Témoin : ${a.witness ?? "aucun indiqué"}`,
      ...(a.cancelledAt ? [`Annulé le ${fr(todayParis(a.cancelledAt))} : ${a.cancelReason}`] : []),
    ];
    // Un accident et ses signatures restent sur la même page : une signature seule ne prouve rien.
    const lines = items.reduce((n, x) => n + x.split("\n").length - 1 + Math.ceil(x.length / 80), 0);
    blocks.push(
      {
        kind: "heading",
        text: `N° ${a.recordNo} · ${fr(a.occurredOn)} à ${a.occurredTime}${a.cancelledAt ? " · ANNULÉ" : ""}`,
        keep: 30 + lines * 14 + 115,
      },
      { kind: "list", items },
      {
        kind: "signatures",
        left: ["Signature de la personne qui a soigné"],
        right: ["Signature de la personne blessée"],
      },
    );
  }
  return renderPdf(blocks, {
    title: "Registre des accidents du travail bénins",
    author: "ALTAIR",
    subject: est.name,
    footer: `${est.name} · Confidentiel`,
  });
}
