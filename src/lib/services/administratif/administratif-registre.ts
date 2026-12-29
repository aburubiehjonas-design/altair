/**
 * Administratif › Registre de sécurité (audit 360°, chantier 06) : ce qui est à refaire, contrôles et visites, exercices
 * d'évacuation, moyens de secours et accidents bénins. Les contrôles viennent tout seuls des rapports déposés dans Documents
 * (`compliance/registers.ts`) ; le reste s'ajoute en une ligne. Rien ne s'efface : une ligne s'annule avec un motif.
 * Les accidents touchent à la santé : textes chiffrés, page et PDF réservés à la gestion de la conformité, jamais joints au
 * dossier de la commission de sécurité.
 */
import { parAffichage } from "@/lib/cache/par-affichage";
import { and, eq, isNull, asc, sql, inArray, lte, desc, isNotNull } from "drizzle-orm";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { topicOf, WORKS_TOPIC, latestByTopic, proposedNextDue } from "@/lib/admin/registers";
import {
  isSafetyTopic,
  openReworks,
  PREMISES_TOPICS,
  topicsOfDevices,
  SAFETY_TOPICS,
  retiredTopics,
} from "@/lib/admin/safety";
import { requireEstablishment } from "@/lib/services/core/scope";
import { addDays } from "@/lib/team/planning";
import { seesAbsenceReason } from "@/lib/team/absence-privacy";
import { lastLines } from "@/lib/services/compliance/registers-dernieres";
import { listRegister } from "@/lib/services/compliance/registers-lecture";
import { movedSince } from "@/lib/services/compliance/demenagement";
import { duerpReminders } from "@/lib/services/compliance/compliance-duerp";
import { declaredAccidents, stopsToDeclare, stopsAfterAccidents } from "./administratif-declaration";
import { siteTopicsOff, siteAnswers } from "./administratif-site";
import { D, labelOf, hasRh, R, B, I, Q } from "@/lib/services/administratif/administratif-registre-commun";
import { listAccidents, accidentsToErase } from "@/lib/services/administratif/administratif-registre-accidents";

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
    moved: await controlsBeforeMove(ctx.organizationId, establishmentId, entries, today, dbx),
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

/** Un an après, chaque contrôle annuel a été refait dans les nouveaux locaux, ou bien il est rappelé. */
const MOVE_DAYS = 365;
/** Les nouveaux locaux se contrôlent avant l'ouverture, et la fiche se corrige souvent après. */
const BEFORE_OPENING_DAYS = 30;

/**
 * Restaurant déménagé : contrôles des locaux (électricité, gaz, hotte…) dont la dernière ligne date de l'ancienne adresse. Ils
 * s'affichaient « à jour » pour des installations que personne n'avait vues (C06-393). Trousse et défibrillateur ont suivi.
 */
async function controlsBeforeMove(
  organizationId: string,
  establishmentId: string,
  entries: readonly { kind: string; topic: string; performedOn: string; cancelledAt: Date | null }[],
  today: string,
  dbx: DB,
) {
  const move = await movedSince(organizationId, establishmentId, null, dbx);
  if (!move || move < addDays(today, -MOVE_DAYS)) return null;
  const mine = entries.filter((e) => e.kind === "controle" && !e.cancelledAt);
  const since = addDays(move, -BEFORE_OPENING_DAYS);
  const topics = PREMISES_TOPICS.filter(
    (t) => mine.some((e) => e.topic === t) && !mine.some((e) => e.topic === t && e.performedOn >= since),
  );
  return { on: move, controls: topics.map((t) => labelOf("controle", t)) };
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
  const rows = accidents.map((a) => ({ ...a, stopOn: stops.get(a.id) ?? null }));
  const declared = await declaredAccidents(ctx.organizationId, rows, dbx);
  return rows.map((a) => ({ ...a, declared: declared.has(a.id) }));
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
  const rows = await parAffichage(dbx, ["matériel retiré", organizationId, establishmentId], async () =>
    dbx
      .select({ kind: D.kind, active: sql<boolean>`bool_or(${D.archivedAt} is null)` })
      .from(D)
      .where(and(eq(D.organizationId, organizationId), eq(D.establishmentId, establishmentId)))
      .groupBy(D.kind),
  );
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
          // Toutes les lignes lues : au-delà de 1 000, un contrôle rare n'était plus rappelé (C06-417).
          inArray(R.id, lastLines(organizationId, establishmentId, ["controle", "exercice_incendie"], dbx)),
        ),
      )
      .orderBy(desc(R.performedOn), desc(R.createdAt)),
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
