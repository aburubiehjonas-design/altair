/**
 * Maintenance (lot 5, étape 4) : registre des équipements (mêmes équipements que le HACCP, avec fiche technique),
 * pannes signalées par l'équipe (photo facultative), interventions avec coût HT et prochaine échéance d'entretien.
 * Coûts en Decimal (jamais de flottant) ; une intervention ne se modifie pas, elle s'annule avec un motif.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError as MaintenanceError } from "@/lib/haccp/errors";
import {
  INTERVENTION_KINDS,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  addMonths,
  nextServiceOn,
  repairVerdict,
  serviceDue,
  type InterventionKind,
  type IssueSeverity,
  type IssueStatus,
} from "@/lib/ops/rules";
import { toDecimal } from "@/lib/finance";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { PREMISES, PREMISES_NAME, isPremises } from "@/lib/maintenance/rules";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { requireEstablishment } from "@/lib/services/core/scope";
import { yearTooFar } from "@/lib/format/echeance-loin";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";
import { isNamedTopic } from "@/lib/admin/registers";
import { isSafetyTopic } from "@/lib/admin/safety";
import { addRegisterEntry, uncompleteReport } from "./registers";

export { MaintenanceError };
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année.");
const minusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const MAX_PHOTO = 5 * 1024 * 1024;

async function loadEquipment(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.equipment)
    .where(and(eq(schema.equipment.id, id), eq(schema.equipment.organizationId, ctx.organizationId)));
  if (!e) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/** Au-delà, c'est une faute de frappe : un seul montant faux rendait les coûts de l'année inutilisables (C06-254). */
const MAX_COST = 1_000_000;

/**
 * Montant HT facultatif saisi à la française (« 180,50 ») : chaîne Decimal à 2 décimales, jamais de flottant. Trois chiffres
 * après la virgule (« 1,250 ») ne sont pas arrondis : c'est souvent un millier, noté 1,25 € sans rien dire (C06-254).
 */
export const cost = z
  .string()
  .optional()
  .nullable()
  .transform((v, c) => {
    const s = typedNumber(v ?? "");
    if (!s) return null;
    try {
      const d = toDecimal(s, "Coût");
      if (d.isNegative()) throw new Error();
      const wrong = d.gt(MAX_COST)
        ? "Montant trop élevé : 1 000 000 € au plus. Vérifiez le nombre de zéros."
        : /\.\d{3}$/.test(s) || d.decimalPlaces() > 2
          ? "Deux chiffres au plus après la virgule. Pour mille deux cent cinquante euros, écrivez 1250."
          : null;
      if (!wrong) return d.toFixed(2);
      c.addIssue({ code: "custom", message: wrong });
      return z.NEVER;
    } catch {
      c.addIssue({ code: "custom", message: "Coût invalide (ex. 180,50)" });
      return z.NEVER;
    }
  });

/* ──────────────── Fiche équipement ──────────────── */

export const detailsSchema = z.object({
  brand: optText(80),
  model: optText(80),
  serialNumber: optText(80),
  installedOn: optDate,
  warrantyUntil: optDate,
  servicePartner: optText(120),
  servicePhone: optText(40),
  serviceEveryMonths: z
    .string()
    .optional()
    .nullable()
    .transform((v, c) => {
      if (!v) return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 60) {
        c.addIssue({ code: "custom", message: "Entretien : tous les 1 à 60 mois" });
        return z.NEVER;
      }
      return n;
    }),
  purchasePriceHt: cost,
  /** Absents : nom et emplacement gardés. */
  name: z.string().trim().min(1, "Nom de l'équipement obligatoire").max(80, "Nom : 80 caractères au plus").optional(),
  location: z
    .string()
    .trim()
    .max(80, "Emplacement : 80 caractères au plus")
    .optional()
    .transform((v) => (v === undefined ? undefined : v || null)),
});

/**
 * Périodicité changée : le contrôle noté au registre avec le dernier passage avait une date calculée avec l'ancienne, elle suit
 * la nouvelle (C06-077). Une date choisie à la main ne correspond pas au calcul : elle est gardée.
 */
async function replanRegister(tx: Tx, ctx: AccessContext, id: string, before: number | null, after: number | null) {
  if (!before || !after || before === after) return [];
  const i = schema.maintenanceInterventions,
    G = schema.registerEntries;
  const rows = await tx
    .select({ id: G.id, performedOn: G.performedOn, nextDueOn: G.nextDueOn })
    .from(G)
    .innerJoin(i, eq(G.sourceRef, sql`'intervention:' || ${i.id}::text`))
    .where(
      and(
        eq(G.organizationId, ctx.organizationId),
        eq(i.equipmentId, id),
        ne(i.kind, "curative"),
        isNull(i.nextDueOn),
        isNull(G.cancelledAt),
      ),
    );
  const moved: { id: string; before: string; after: string }[] = [];
  for (const x of rows) {
    if (!x.nextDueOn || x.nextDueOn !== addMonths(x.performedOn, before)) continue;
    const nextDueOn = addMonths(x.performedOn, after);
    await tx.update(G).set({ nextDueOn }).where(eq(G.id, x.id));
    moved.push({ id: x.id, before: x.nextDueOn, after: nextDueOn });
  }
  return moved;
}

export async function saveEquipmentDetails(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof detailsSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const before = await loadEquipment(ctx, id, dbx);
  // Retiré par un collègue pendant la saisie : la page cache alors ce formulaire, et le registre ne doit plus bouger (C05-119).
  if (before.archivedAt)
    throw new MaintenanceError("Cet équipement vient d'être retiré du suivi : remettez-le en place pour le modifier.");
  const d = detailsSchema.parse(input);
  // Son nom la fait reconnaître : renommée, le signalement suivant en créait une seconde (C06-296).
  if (isPremises(before) && d.name !== undefined && d.name !== before.name)
    throw new MaintenanceError("La ligne des locaux garde son nom : c'est elle qui reçoit les pannes sans équipement.");
  if (d.installedOn && d.warrantyUntil && d.warrantyUntil < d.installedOn)
    throw new MaintenanceError("La garantie ne peut pas finir avant la mise en service.");
  // Le premier entretien se compte depuis cette date : « 2062 » pour « 2026 » éteignait ses rappels (C06-344).
  if (d.installedOn && d.installedOn !== before.installedOn && d.installedOn > parisDay(new Date()))
    throw new MaintenanceError("La mise en service ne peut pas être dans le futur : vérifiez l'année.");
  const far = yearTooFar(d.installedOn ?? parisDay(new Date()), d.warrantyUntil, 30);
  if (far && d.warrantyUntil !== before.warrantyUntil) throw new MaintenanceError(far);
  return dbx.transaction(async (tx) => {
    const [row] = await tx.update(schema.equipment).set(d).where(eq(schema.equipment.id, id)).returning();
    const replanned = await replanRegister(tx, ctx, id, before.serviceEveryMonths, row!.serviceEveryMonths);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "equipment.details",
      entityType: "equipment",
      entityId: id,
      before,
      after: replanned.length ? { ...row, replanned } : row,
    });
    return row!;
  });
}

/**
 * Visite chiffrée dont la facture est déjà comptée (la facture fait foi). Panne : dès qu'elle a sa facture. Entretien : la
 * facture déposée sur l'équipement avec le même numéro, ou le même montant HT de 7 jours avant à 60 jours après. Une facture
 * ne remplace qu'une visite, la plus proche : deux passages au même prix restent deux dépenses (C06-095).
 */
export const billedVisit = (iv: SQL) => sql`(
  (${iv}.issue_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM maintenance_invoices mi WHERE mi.issue_id = ${iv}.issue_id AND mi.cancelled_at IS NULL))
  OR (${iv}.issue_id IS NULL AND EXISTS (
    SELECT 1 FROM maintenance_invoices mi
    WHERE mi.equipment_id = ${iv}.equipment_id AND mi.issue_id IS NULL AND mi.cancelled_at IS NULL
      AND ${iv}.id = (
        SELECT v.id FROM maintenance_interventions v
        WHERE v.equipment_id = mi.equipment_id AND v.issue_id IS NULL AND v.cancelled_at IS NULL AND v.cost_ht IS NOT NULL
          AND (lower(trim(v.invoice_ref)) = lower(trim(mi.invoice_number))
            OR (v.cost_ht = mi.amount_ht AND mi.invoice_date BETWEEN v.performed_on - 7 AND v.performed_on + 60))
        ORDER BY (lower(trim(v.invoice_ref)) = lower(trim(mi.invoice_number))) IS TRUE DESC,
          abs(mi.invoice_date - v.performed_on), v.created_at
        LIMIT 1)))
)`;

/** Registre : équipements avec pannes ouvertes, dernière intervention et prochaine échéance d'entretien. */
export async function equipmentRegister(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Équipement retiré à montrer quand même (sa fiche). */
  retiredId: string | null = null,
) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const today = parisDay(now);
  const eqs = await dbx
    .select()
    .from(schema.equipment)
    .where(
      and(
        eq(schema.equipment.organizationId, ctx.organizationId),
        eq(schema.equipment.establishmentId, establishmentId),
        retiredId ? eq(schema.equipment.id, retiredId) : isNull(schema.equipment.archivedAt),
      ),
    )
    .orderBy(asc(schema.equipment.position), asc(schema.equipment.name));
  if (!eqs.length) return [];
  const ids = eqs.map((e) => e.id);
  const i = schema.maintenanceInterventions,
    p = schema.maintenanceIssues;
  const from = minusDays(today, 364);
  const [done, open, spent] = await Promise.all([
    dbx
      .select({ equipmentId: i.equipmentId, kind: i.kind, performedOn: i.performedOn, nextDueOn: i.nextDueOn })
      .from(i)
      .where(and(inArray(i.equipmentId, ids), isNull(i.cancelledAt)))
      .orderBy(desc(i.performedOn), desc(i.createdAt)),
    dbx
      .select({
        equipmentId: p.equipmentId,
        n: sql<number>`count(*)::int`,
        blocking: sql<number>`count(*) filter (where ${p.severity} = 'bloquant')::int`,
      })
      .from(p)
      .where(and(inArray(p.equipmentId, ids), sql`${p.status} <> 'resolu'`))
      .groupBy(p.equipmentId),
    // Coût : factures de réparation et d'entretien rattachées (HT) + interventions chiffrées dont la panne n'a pas de facture (la facture fait foi).
    dbx
      .execute<{ equipment_id: string; total: string | null; priced: number; count: number; repairs: number }>(
        sql`
      SELECT equipment_id, sum(cost)::text AS total, count(cost)::int AS priced, count(*)::int AS count, count(*) FILTER (WHERE repair)::int AS repairs FROM (
        SELECT equipment_id, cost_ht AS cost, (kind = 'curative' OR issue_id IS NOT NULL) AS repair FROM maintenance_interventions iv
        WHERE equipment_id IN (${sql.join(
          ids.map((x) => sql`${x}::uuid`),
          sql`, `,
        )}) AND cancelled_at IS NULL AND performed_on BETWEEN ${from}::date AND ${today}::date
          AND NOT ${billedVisit(sql`iv`)}
        UNION ALL
        SELECT equipment_id, amount_ht AS cost, kind = 'reparation' AS repair FROM maintenance_invoices
        WHERE equipment_id IN (${sql.join(
          ids.map((x) => sql`${x}::uuid`),
          sql`, `,
        )}) AND cancelled_at IS NULL AND invoice_date BETWEEN ${from}::date AND ${today}::date
      ) c GROUP BY equipment_id`,
      )
      .then((r) =>
        r.rows.map((x) => ({
          equipmentId: x.equipment_id,
          total: x.total,
          priced: Number(x.priced),
          count: Number(x.count),
          repairs: Number(x.repairs),
        })),
      ),
  ]);
  const D = new Map<string, typeof done>();
  for (const x of done) {
    const l = D.get(x.equipmentId);
    if (l) l.push(x);
    else D.set(x.equipmentId, [x]);
  }
  const O = new Map(open.map((x) => [x.equipmentId, x])),
    S = new Map(spent.map((x) => [x.equipmentId, x]));
  return eqs.map((e) => {
    const passages = D.get(e.id) ?? [];
    const nextDue = nextServiceOn(passages, e);
    return {
      equipment: e,
      lastServiceOn: passages[0]?.performedOn ?? null,
      nextDue,
      due: serviceDue(nextDue, today),
      openIssues: Number(O.get(e.id)?.n ?? 0),
      blockingIssues: Number(O.get(e.id)?.blocking ?? 0),
      underWarranty: !!e.warrantyUntil && e.warrantyUntil >= today,
      ...costSummary(S.get(e.id), e.purchasePriceHt),
    };
  });
}

/**
 * Entretiens dont la date est passée, ou prévue dans les `within` jours (`late` faux) : le plus ancien d'abord. Rappels de
 * l'accueil et de la cloche. L'appelant a vérifié les droits.
 */
export async function servicesToPlan(
  organizationId: string,
  establishmentId: string,
  today: string,
  within: number,
  dbx: DB,
) {
  const horizon = minusDays(today, -within);
  const e = schema.equipment,
    i = schema.maintenanceInterventions;
  const eqs = await dbx
    .select({
      id: e.id,
      name: e.name,
      serviceEveryMonths: e.serviceEveryMonths,
      installedOn: e.installedOn,
    })
    .from(e)
    .where(and(eq(e.organizationId, organizationId), eq(e.establishmentId, establishmentId), isNull(e.archivedAt)));
  if (!eqs.length) return [];
  const done = await dbx
    .select({ equipmentId: i.equipmentId, kind: i.kind, performedOn: i.performedOn, nextDueOn: i.nextDueOn })
    .from(i)
    .where(
      and(
        eq(i.organizationId, organizationId),
        inArray(
          i.equipmentId,
          eqs.map((x) => x.id),
        ),
        isNull(i.cancelledAt),
      ),
    )
    .orderBy(desc(i.performedOn), desc(i.createdAt));
  const byEquipment = new Map<string, typeof done>();
  for (const x of done) byEquipment.set(x.equipmentId, [...(byEquipment.get(x.equipmentId) ?? []), x]);
  return eqs
    .flatMap((x) => {
      const dueOn = nextServiceOn(byEquipment.get(x.id) ?? [], x);
      return dueOn && dueOn <= horizon ? [{ id: x.id, name: x.name, dueOn, late: dueOn < today }] : [];
    })
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

/** Équipements retirés : leur fiche et leur historique restent consultables, le plus récent d'abord (C06-079). */
export async function retiredEquipment(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const e = schema.equipment;
  return dbx
    .select({ id: e.id, name: e.name, archivedAt: e.archivedAt })
    .from(e)
    .where(
      and(eq(e.organizationId, ctx.organizationId), eq(e.establishmentId, establishmentId), isNotNull(e.archivedAt)),
    )
    .orderBy(desc(e.archivedAt))
    .limit(100);
}

/** Fiche d'un équipement, retiré compris : son état dans le registre et toutes ses interventions, annulées comprises. */
export async function equipmentSheet(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  const e = await loadEquipment(ctx, id, dbx);
  const [register, interventions] = await Promise.all([
    equipmentRegister(ctx, e.establishmentId, now, dbx, e.id),
    listInterventions(ctx, e.establishmentId, { equipmentId: e.id }, dbx),
  ]);
  const row = register.find((r) => r.equipment.id === e.id);
  if (!row) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  return { ...row, interventions };
}

/** Coût des 12 derniers mois d'un équipement et avis « à remplacer ? » (règle pure repairVerdict). */
function costSummary(
  sp: { total: string | null; priced: number; count: number; repairs: number } | undefined,
  purchasePriceHt: string | null,
) {
  const cost12Ht = sp?.total ?? null;
  return {
    cost12Ht,
    interventions12: Number(sp?.count ?? 0),
    priced12: Number(sp?.priced ?? 0),
    repairs12: Number(sp?.repairs ?? 0),
    verdict: repairVerdict(cost12Ht, purchasePriceHt),
  };
}

/* ──────────────── Pannes ──────────────── */

export const issueSchema = z.object({
  equipmentId: z.string().refine((v) => v === PREMISES || isUuid(v), "Choisissez l'équipement"),
  /** Seulement pour les locaux : un équipement connaît déjà son établissement. */
  establishmentId: z.string().uuid("Établissement invalide").optional(),
  title: z.string().trim().min(3, "Décrivez la panne en quelques mots").max(160),
  description: optText(2000),
  severity: z.enum(ISSUE_SEVERITIES.map((x) => x.code) as [IssueSeverity, ...IssueSeverity[]], {
    message: "Gravité invalide",
  }),
});

/**
 * Ligne « Locaux » de l'établissement, ajoutée au premier signalement : signaler n'attend pas la direction. Retirée depuis, elle
 * revient avec son historique, sinon les pannes des locaux se partageaient entre deux fiches du même nom (C06-297).
 */
async function premisesOf(ctx: AccessContext, establishmentId: string, tx: Tx) {
  const E = schema.equipment;
  await unSeulGeste(tx, `locaux:${establishmentId}`);
  const [known] = await tx
    .select()
    .from(E)
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        eq(E.establishmentId, establishmentId),
        eq(E.kind, "autre"),
        eq(E.name, PREMISES_NAME),
      ),
    )
    .orderBy(sql`${E.archivedAt} desc nulls first`)
    .limit(1);
  if (known && !known.archivedAt) return known;
  if (known) {
    const [back] = await tx.update(E).set({ archivedAt: null }).where(eq(E.id, known.id)).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "equipment.restore",
      entityType: "equipment",
      entityId: known.id,
      before: known,
      after: back,
    });
    return back!;
  }
  const [last] = await tx
    .select({ position: sql<number>`coalesce(max(${E.position}), 0)::int` })
    .from(E)
    .where(eq(E.establishmentId, establishmentId));
  const [row] = await tx
    .insert(E)
    .values({
      organizationId: ctx.organizationId,
      establishmentId,
      name: PREMISES_NAME,
      kind: "autre",
      tempTracked: false,
      position: last!.position + 1,
      createdBy: ctx.userId,
    })
    .returning();
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "equipment.create",
    entityType: "equipment",
    entityId: row!.id,
    after: row,
  });
  return row!;
}

function photoMime(photo: Uint8Array): string {
  if (photo.length > MAX_PHOTO) throw new MaintenanceError("Photo trop lourde : 5 Mo au maximum.");
  const mime = sniffMime(photo);
  if (!mime || !mime.startsWith("image/"))
    throw new MaintenanceError("La photo doit être une image JPEG, PNG ou WebP.");
  return mime;
}

export async function reportIssue(
  ctx: AccessContext,
  input: z.input<typeof issueSchema>,
  photo: Uint8Array | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.report");
  const { establishmentId, ...d } = issueSchema.parse(input);
  const known = d.equipmentId === PREMISES ? null : await loadEquipment(ctx, d.equipmentId, dbx);
  if (known?.archivedAt) throw new MaintenanceError("Cet équipement est archivé.");
  if (!known) {
    if (!establishmentId) throw new MaintenanceError("Choisissez l'établissement.");
    await requireEstablishment(ctx, establishmentId, dbx);
  }
  const mime = photo?.length ? photoMime(photo) : null;
  return dbx.transaction(async (tx) => {
    const e = known ?? (await premisesOf(ctx, establishmentId!, tx));
    const saisie = {
      organizationId: ctx.organizationId,
      establishmentId: e.establishmentId,
      equipmentId: e.id,
      title: d.title,
      description: d.description,
      severity: d.severity,
      photoMime: mime,
      // L'image compte aussi (C12-034) : deux photos différentes sont deux signalements.
      photo: mime ? Buffer.from(photo!) : null,
      reportedBy: ctx.userId,
    };
    // Panne envoyée deux fois : une seule fiche, l'équipe n'est prévenue qu'une fois.
    const deja = await dejaSaisi(tx, schema.maintenanceIssues, `panne:${e.id}`, saisie);
    if (deja) return { id: deja.id, told: undefined };
    const [row] = await tx
      .insert(schema.maintenanceIssues)
      .values(saisie)
      .returning({ id: schema.maintenanceIssues.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_issue.report",
      entityType: "maintenance_issue",
      entityId: row!.id,
      after: { ...d, equipmentId: e.id, photo: !!mime },
    });
    return { id: row!.id, told: await tellIssue(tx, ctx, { ...d, id: row!.id }, e, "signalée") };
  });
}

/** Direction et responsables maintenance de l'établissement prévenus aussitôt (cloche, e-mail, téléphone selon leurs choix). */
export async function tellIssue(
  tx: Tx,
  ctx: AccessContext,
  issue: { id: string; title: string; severity: IssueSeverity },
  equipment: { name: string; establishmentId: string },
  how: "signalée" | "corrigée" | "rouverte" | "complétée",
  /** Personne déjà prévenue autrement (l'auteur du signalement, quand la panne est rouverte). */
  told?: string,
  /** Seulement ces personnes, parmi celles qui suivent les pannes. */
  only?: readonly string[],
): Promise<boolean> {
  const to = [
    ...new Set([
      ...(await membersWith(tx, ctx.organizationId, "maintenance.manage", equipment.establishmentId, ctx.userId)),
      ...(await membersWith(tx, ctx.organizationId, "maintenance.approve", equipment.establishmentId, ctx.userId)),
    ]),
  ].filter((u) => u !== told && (!only || only.includes(u)));
  if (!to.length) return false;
  const [me] = await tx
    .select({ name: schema.users.displayName })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.userId));
  // Précision de l'équipe (C16-298) : elle remplace l'alerte encore non lue, au lieu d'en empiler une par mot écrit.
  if (how === "complétée")
    await settleNotifications(tx, ctx.organizationId, {
      kinds: ["panne_signalee", "petite_panne"],
      href: `/maintenance/pannes/${issue.id}`,
      userIds: to,
    });
  const sev =
    issue.severity === "bloquant" ? "Panne bloquante" : issue.severity === "genant" ? "Panne" : "Petite panne";
  const r = await dispatchNotification(tx, ctx.organizationId, to, {
    category: "maintenance",
    // Une ampoule grillée ne réveille personne et n'est pas « urgente » ; une panne bloquante ou gênante, si.
    kind: issue.severity === "mineur" ? "petite_panne" : "panne_signalee",
    title: `${sev} : ${equipment.name}`,
    body: `${issue.title}${me ? ` · ${how} par ${me.name}` : ""}`,
    establishmentId: equipment.establishmentId,
    href: `/maintenance/pannes/${issue.id}`,
  });
  return reachedSomeone(r);
}

/** Corriger un signalement : la gestion tant que la panne n'est pas réparée, son auteur tant que personne ne l'a prise en charge. */
export const canCorrectIssue = (ctx: AccessContext, issue: { status: string; reportedBy: string }) =>
  issue.status !== "resolu" &&
  (hasPermission(ctx, "maintenance.manage") ||
    (issue.status === "ouvert" && issue.reportedBy === ctx.userId && hasPermission(ctx, "maintenance.report")));

/** Devis, facture ou intervention déjà notés : la panne ne peut plus passer sur un autre équipement. */
async function issueHasPapers(dbx: DB | Tx, issueId: string) {
  const [r] = await dbx
    .select({
      any: sql<boolean>`exists (select 1 from maintenance_quotes where issue_id = ${issueId}::uuid) or exists (select 1 from maintenance_invoices where issue_id = ${issueId}::uuid) or exists (select 1 from maintenance_interventions where issue_id = ${issueId}::uuid)`,
    })
    .from(schema.maintenanceIssues)
    .where(eq(schema.maintenanceIssues.id, issueId));
  return !!r?.any;
}

/** Équipements proposés pour corriger une panne ; vide quand elle a déjà un devis, une facture ou une intervention. */
export async function equipmentForCorrection(ctx: AccessContext, issueId: string, dbx: DB = defaultDb) {
  const issue = await getIssue(ctx, issueId, dbx);
  if (!canCorrectIssue(ctx, issue) || (await issueHasPapers(dbx, issue.id))) return [];
  const e = schema.equipment;
  const rows = await dbx
    .select({ id: e.id, name: e.name, kind: e.kind })
    .from(e)
    .where(
      and(
        eq(e.organizationId, ctx.organizationId),
        eq(e.establishmentId, issue.establishmentId),
        or(isNull(e.archivedAt), eq(e.id, issue.equipmentId)),
      ),
    )
    .orderBy(asc(e.position), asc(e.name));
  const list = rows.map(({ id, name }) => ({ id, name }));
  // Une fuite signalée sur le lave-vaisselle vient parfois du mur : les locaux se choisissent aussi ici, comme au
  // signalement, même quand personne ne les a encore signalés (C06-284).
  return rows.some(isPremises) ? list : [...list, { id: PREMISES, name: PREMISES_NAME }];
}

/** Personnes dont l'alerte de cette panne est encore non lue. */
async function unreadBy(tx: Tx, organizationId: string, alert: { kinds: string[]; href: string }) {
  const n = schema.notifications;
  const rows = await tx
    .selectDistinct({ userId: n.userId })
    .from(n)
    .where(
      and(eq(n.organizationId, organizationId), inArray(n.kind, alert.kinds), eq(n.href, alert.href), isNull(n.readAt)),
    );
  return rows.map((r) => r.userId);
}

/**
 * Signalement corrigé (mauvais équipement, gravité ou texte). La direction n'est prévenue de nouveau que si la panne devient
 * plus grave ou change d'équipement : son ancienne alerte, devenue fausse, s'éteint. Moins grave, « Panne bloquante » restait
 * non lue : elle est remplacée, seulement pour qui ne l'a pas encore lue (C06-298).
 */
export async function correctIssue(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof issueSchema>,
  dbx: DB = defaultDb,
  /** Nouvelle photo ; `null` la retire pour de bon (mauvaise photo, visage) ; absent : elle ne change pas. */
  photo?: Uint8Array | null,
) {
  const d = issueSchema.parse(input);
  const mime = photo?.length ? photoMime(photo) : null;
  const before = await getIssue(ctx, id, dbx);
  if (before.status === "resolu") throw new MaintenanceError("Cette panne est réparée : rouvrez-la pour la corriger.");
  if (!canCorrectIssue(ctx, before)) {
    if (before.reportedBy === ctx.userId)
      throw new MaintenanceError("Cette panne est déjà prise en charge : demandez la correction à un responsable.");
    throw new PermissionDeniedError("maintenance.manage");
  }
  const known = d.equipmentId === PREMISES ? null : await loadEquipment(ctx, d.equipmentId, dbx);
  if (known && known.establishmentId !== before.establishmentId)
    throw new MaintenanceError("Choisissez un équipement du même établissement.");
  if (known?.archivedAt && known.id !== before.equipmentId) throw new MaintenanceError("Cet équipement est archivé.");
  return dbx.transaction(async (tx) => {
    const e = known ?? (await premisesOf(ctx, before.establishmentId, tx));
    const moved = e.id !== before.equipmentId;
    const p = schema.maintenanceIssues;
    await tx.select({ id: p.id }).from(p).where(eq(p.id, before.id)).for("no key update");
    if (moved && (await issueHasPapers(tx, before.id)))
      throw new MaintenanceError(
        "Cette panne a déjà un devis, une facture ou une intervention : elle reste sur son équipement.",
      );
    const [row] = await tx
      .update(p)
      .set({
        equipmentId: e.id,
        title: d.title,
        description: d.description,
        severity: d.severity,
        ...(photo !== undefined && { photo: mime ? Buffer.from(photo!) : null, photoMime: mime }),
      })
      .where(and(eq(p.id, before.id), eq(p.status, before.status)))
      .returning({ id: p.id });
    if (!row) throw new MaintenanceError("Le suivi de cette panne vient de changer : rechargez la page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_issue.correct",
      entityType: "maintenance_issue",
      entityId: before.id,
      before: {
        equipmentId: before.equipmentId,
        title: before.title,
        description: before.description,
        severity: before.severity,
        photo: before.hasPhoto,
      },
      after: {
        ...d,
        equipmentId: e.id,
        photo: photo === undefined ? before.hasPhoto : !!mime,
        photoChanged: photo !== undefined,
      },
    });
    const rank = (s: string) => ISSUE_SEVERITIES.findIndex((x) => x.code === s);
    if (moved || d.severity !== before.severity) {
      const alert = { kinds: ["panne_signalee", "petite_panne"], href: `/maintenance/pannes/${before.id}` };
      const all = moved || rank(d.severity) < rank(before.severity);
      const unread = all ? undefined : await unreadBy(tx, ctx.organizationId, alert);
      await settleNotifications(tx, ctx.organizationId, alert);
      await tellIssue(tx, ctx, { ...d, id: before.id }, e, "corrigée", undefined, unread);
    }
    return row;
  });
}

const issueCols = {
  id: schema.maintenanceIssues.id,
  establishmentId: schema.maintenanceIssues.establishmentId,
  equipmentId: schema.maintenanceIssues.equipmentId,
  title: schema.maintenanceIssues.title,
  description: schema.maintenanceIssues.description,
  severity: schema.maintenanceIssues.severity,
  status: schema.maintenanceIssues.status,
  reportedAt: schema.maintenanceIssues.reportedAt,
  resolvedAt: schema.maintenanceIssues.resolvedAt,
  resolution: schema.maintenanceIssues.resolution,
  hasPhoto: sql<boolean>`${schema.maintenanceIssues.photo} IS NOT NULL`,
  /** Équipement retiré : sa panne n'est plus à suivre, elle reste dans l'historique. */
  retired: sql<boolean>`${schema.equipment.archivedAt} IS NOT NULL`,
};

export async function listIssues(
  ctx: AccessContext,
  establishmentId: string,
  /** `repairedSince` : avec `openOnly`, garde aussi les pannes réparées depuis ce jour. */
  opts: { openOnly?: boolean; repairedSince?: Date; equipmentId?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const p = schema.maintenanceIssues;
  return dbx
    .select({ ...issueCols, equipmentName: schema.equipment.name, by: schema.users.displayName })
    .from(p)
    .innerJoin(schema.equipment, eq(schema.equipment.id, p.equipmentId))
    .innerJoin(schema.users, eq(schema.users.id, p.reportedBy))
    .where(
      and(
        eq(p.organizationId, ctx.organizationId),
        eq(p.establishmentId, establishmentId),
        opts.openOnly
          ? and(
              isNull(schema.equipment.archivedAt),
              opts.repairedSince
                ? or(ne(p.status, "resolu"), gte(p.resolvedAt, opts.repairedSince))
                : ne(p.status, "resolu"),
            )
          : undefined,
        opts.equipmentId && isUuid(opts.equipmentId) ? eq(p.equipmentId, opts.equipmentId) : undefined,
      ),
    )
    .orderBy(
      sql`case ${p.status} when 'resolu' then 1 else 0 end`,
      // La gravité classe ce qui reste à faire. L'historique, lui, va du plus récent au plus ancien (C06-229).
      sql`case when ${p.status} = 'resolu' then 3 when ${p.severity} = 'bloquant' then 0 when ${p.severity} = 'genant' then 1 else 2 end`,
      desc(p.reportedAt),
    )
    .limit(500);
}

export async function getIssue(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!isUuid(id)) throw new MaintenanceError("Panne introuvable.", { code: "introuvable" });
  const p = schema.maintenanceIssues;
  const [r] = await dbx
    .select({
      ...issueCols,
      reportedBy: p.reportedBy,
      warrantyUntil: schema.equipment.warrantyUntil,
      servicePartner: schema.equipment.servicePartner,
      servicePhone: schema.equipment.servicePhone,
      equipmentName: schema.equipment.name,
      equipmentKind: schema.equipment.kind,
      // Ce que le dépanneur demande au téléphone (C06-200).
      brand: schema.equipment.brand,
      model: schema.equipment.model,
      serialNumber: schema.equipment.serialNumber,
      establishmentName: schema.establishments.name,
      address: sql<
        string | null
      >`nullif(concat_ws(', ', nullif(btrim(${schema.establishments.addressLine}), ''), nullif(concat_ws(' ', nullif(btrim(${schema.establishments.postalCode}), ''), nullif(btrim(${schema.establishments.city}), '')), '')), '')`,
      by: schema.users.displayName,
    })
    .from(p)
    .innerJoin(schema.equipment, eq(schema.equipment.id, p.equipmentId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, p.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, p.reportedBy))
    .where(and(eq(p.id, id), eq(p.organizationId, ctx.organizationId)));
  if (!r) throw new MaintenanceError("Panne introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

/**
 * Qui s'occupe de chaque panne prise en charge, et depuis quand : lu dans le journal, où la prise en charge est déjà écrite.
 * La fiche disait seulement « Prise en charge », deux responsables pouvaient appeler le même dépanneur (C06-182).
 */
export async function issuesTakenBy(
  ctx: AccessContext,
  issues: readonly { id: string; status: string }[],
  dbx: DB = defaultDb,
): Promise<Map<string, { by: string; at: Date }>> {
  assertPermission(ctx, "maintenance.view");
  const ids = issues.filter((i) => i.status === "en_cours").map((i) => i.id);
  if (!ids.length) return new Map();
  const G = schema.auditLog;
  const rows = await dbx
    .selectDistinctOn([G.entityId], { id: G.entityId, by: schema.users.displayName, at: G.createdAt })
    .from(G)
    .innerJoin(schema.users, eq(schema.users.id, G.userId))
    .where(
      and(
        eq(G.organizationId, ctx.organizationId),
        eq(G.entityType, "maintenance_issue"),
        inArray(G.entityId, ids),
        sql`${G.after}->>'status' = 'en_cours'`,
      ),
    )
    .orderBy(G.entityId, desc(G.createdAt), desc(G.id));
  return new Map(rows.map((r) => [r.id!, { by: r.by, at: r.at }]));
}

export async function readIssuePhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!isUuid(id)) throw new MaintenanceError("Photo introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({
      establishmentId: schema.maintenanceIssues.establishmentId,
      photo: schema.maintenanceIssues.photo,
      mime: schema.maintenanceIssues.photoMime,
    })
    .from(schema.maintenanceIssues)
    .where(and(eq(schema.maintenanceIssues.id, id), eq(schema.maintenanceIssues.organizationId, ctx.organizationId)));
  if (!r || !r.photo || !r.mime) throw new MaintenanceError("Photo introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return { data: r.photo, mime: r.mime };
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Panne réparée, depuis le suivi ou depuis une intervention : même effet, et la personne qui l'a signalée est prévenue.
 * Déjà réparée (double appui, deux personnes à la fois) : la première réparation notée reste, personne n'est prévenu deux fois.
 */
async function markRepaired(
  tx: Tx,
  ctx: AccessContext,
  issue: { id: string; status: string; equipmentName: string },
  resolution: string,
  visit?: { id: string; performedOn: string },
) {
  const p = schema.maintenanceIssues;
  // Visite notée après coup : la panne est réparée le jour de la visite, pas le jour de la saisie (C06-089).
  const now = new Date();
  const day = visit && visit.performedOn < parisDay(now) ? new Date(`${visit.performedOn}T12:00:00Z`) : now;
  const [row] = await tx
    .update(p)
    .set({
      status: "resolu",
      resolution,
      // Jamais avant le signalement : une panne peut être saisie après la visite.
      resolvedAt: sql`greatest(${day.toISOString()}::timestamptz, ${p.reportedAt})`,
      resolvedBy: ctx.userId,
    })
    .where(and(eq(p.id, issue.id), ne(p.status, "resolu")))
    .returning({ by: p.reportedBy, establishmentId: p.establishmentId });
  if (!row) return false;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issue.id,
    before: { status: issue.status },
    after: { status: "resolu", resolution, ...(visit ? { interventionId: visit.id } : {}) },
  });
  await settleNotifications(tx, ctx.organizationId, {
    kinds: ["panne_signalee", "petite_panne", "devis_a_valider", "panne_rouverte"],
    href: `/maintenance/pannes/${issue.id}`,
  });
  if (row.by !== ctx.userId)
    await dispatchNotification(tx, ctx.organizationId, [row.by], {
      category: "maintenance",
      kind: "panne_reparee",
      title: `Panne réparée : ${issue.equipmentName}`,
      body: resolution,
      establishmentId: row.establishmentId,
      stillAt: row.establishmentId,
      href: `/maintenance/pannes/${issue.id}`,
    });
  return true;
}

/** La personne qui a signalé avait reçu « Panne réparée » : elle apprend aussi que la panne est revenue (C06-044). */
async function tellReopened(
  tx: Tx,
  ctx: AccessContext,
  issue: { id: string; equipmentName: string; reportedBy: string; establishmentId: string },
  body: string,
) {
  // « Panne réparée » n'est plus vrai (C16-110).
  await settleNotifications(tx, ctx.organizationId, {
    kinds: ["panne_reparee"],
    href: `/maintenance/pannes/${issue.id}`,
  });
  if (issue.reportedBy === ctx.userId) return;
  await dispatchNotification(tx, ctx.organizationId, [issue.reportedBy], {
    category: "maintenance",
    kind: "panne_rouverte",
    title: `Panne rouverte : ${issue.equipmentName}`,
    body,
    establishmentId: issue.establishmentId,
    stillAt: issue.establishmentId,
    href: `/maintenance/pannes/${issue.id}`,
  });
}

/** Dernier changement d'étape d'une panne, lu dans le journal. */
export async function lastStep(tx: Tx, ctx: AccessContext, issueId: string) {
  const J = schema.auditLog;
  const [last] = await tx
    .select({ before: J.before, after: J.after, at: J.createdAt })
    .from(J)
    .where(
      and(
        eq(J.organizationId, ctx.organizationId),
        eq(J.entityType, "maintenance_issue"),
        eq(J.entityId, issueId),
        eq(J.action, "maintenance_issue.status"),
      ),
    )
    .orderBy(desc(J.createdAt))
    .limit(1);
  return last;
}

/**
 * Réparation saisie par erreur puis annulée : la panne qu'elle avait close reprend son étape d'avant (C06-261). Elle reste réparée si
 * la réparation vient d'ailleurs (suivi, autre intervention) ou si une autre intervention a été notée après elle (doublon).
 * Une visite notée avant n'avait pas réparé la panne : elle ne la garde pas close (C06-088).
 */
async function reopenIfRepairedBy(
  tx: Tx,
  ctx: AccessContext,
  { id: interventionId, createdAt }: { id: string; createdAt: Date },
  issueId: string,
  why: string,
) {
  const p = schema.maintenanceIssues,
    i = schema.maintenanceInterventions;
  const last = await lastStep(tx, ctx, issueId);
  const after = last?.after as { interventionId?: string; visitId?: string } | null;
  if (after?.visitId === interventionId) {
    await releaseIssue(tx, ctx, issueId, { cancelledInterventionId: interventionId }, last!.at);
    return false;
  }
  if (after?.interventionId !== interventionId) return false;
  const status = (last!.before as { status?: string } | null)?.status === "ouvert" ? "ouvert" : "en_cours";
  const [other] = await tx
    .select({ id: i.id })
    .from(i)
    .where(
      and(
        eq(i.issueId, issueId),
        eq(i.organizationId, ctx.organizationId),
        isNull(i.cancelledAt),
        gte(i.createdAt, createdAt),
      ),
    )
    .limit(1);
  if (other) return false;
  const [row] = await tx
    .update(p)
    .set({ status, resolution: null, resolvedAt: null, resolvedBy: null })
    .where(and(eq(p.id, issueId), eq(p.organizationId, ctx.organizationId), eq(p.status, "resolu")))
    .returning({ id: p.id, reportedBy: p.reportedBy, equipmentId: p.equipmentId, establishmentId: p.establishmentId });
  if (!row) return false;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issueId,
    before: { status: "resolu" },
    after: { status, resolution: null, cancelledInterventionId: interventionId },
  });
  const e = await loadEquipment(ctx, row.equipmentId, tx);
  await tellReopened(tx, ctx, { ...row, equipmentName: e.name }, `La réparation notée a été annulée : ${why}`);
  return true;
}

/**
 * Visite annulée qui avait seule mis la panne « prise en charge » : personne ne s'en occupe, elle redevient à prendre en charge
 * et ses rappels reprennent (C06-261). Un devis, une autre visite ou une nouvelle écrite depuis la gardent en cours.
 * Même règle pour un devis retiré parce qu'il était faux (C06-269).
 */
export async function releaseIssue(
  tx: Tx,
  ctx: AccessContext,
  issueId: string,
  cause: { cancelledInterventionId: string } | { withdrawnQuoteId: string },
  since: Date,
) {
  const p = schema.maintenanceIssues,
    i = schema.maintenanceInterventions,
    q = schema.maintenanceQuotes,
    J = schema.auditLog;
  const [row] = await tx
    .update(p)
    .set({ status: "ouvert" })
    .where(
      and(
        eq(p.id, issueId),
        eq(p.organizationId, ctx.organizationId),
        eq(p.status, "en_cours"),
        sql`not exists (select 1 from ${i} where ${i.issueId} = ${issueId} and ${i.cancelledAt} is null)`,
        sql`not exists (select 1 from ${q} where ${q.issueId} = ${issueId} and ${q.status} <> 'refuse')`,
        sql`not exists (select 1 from ${J} where ${and(
          eq(J.organizationId, ctx.organizationId),
          eq(J.entityType, "maintenance_issue"),
          eq(J.entityId, issueId),
          eq(J.action, "maintenance_issue.note"),
          gte(J.createdAt, since),
        )})`,
      ),
    )
    .returning({ id: p.id });
  if (!row) return;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issueId,
    before: { status: "en_cours" },
    after: { status: "ouvert", ...cause },
  });
}

/** Panne revenue : son auteur et les responsables l'apprennent. Leur alerte s'était éteinte avec la réparation (C06-090). */
async function tellBack(
  tx: Tx,
  ctx: AccessContext,
  issue: Pick<
    Awaited<ReturnType<typeof getIssue>>,
    "id" | "severity" | "equipmentName" | "establishmentId" | "reportedBy"
  >,
  text: string,
) {
  await tellReopened(tx, ctx, issue, text);
  return tellIssue(
    tx,
    ctx,
    { id: issue.id, title: text, severity: issue.severity as IssueSeverity },
    { name: issue.equipmentName, establishmentId: issue.establishmentId },
    "rouverte",
    issue.reportedBy,
  );
}

/**
 * « Toujours en panne » : qui signale les pannes rouvre une réparation qui n'a pas tenu, sans droit de gestion (C06-270).
 * L'appelant a vérifié le droit et le délai. Rend `null` si la panne n'est plus réparée.
 */
export async function reopenStillBroken(
  tx: Tx,
  ctx: AccessContext,
  issue: Awaited<ReturnType<typeof getIssue>>,
  text: string,
) {
  const p = schema.maintenanceIssues;
  const [row] = await tx
    .update(p)
    .set({ status: "ouvert", resolution: null, resolvedAt: null, resolvedBy: null })
    .where(and(eq(p.id, issue.id), eq(p.organizationId, ctx.organizationId), eq(p.status, "resolu")))
    .returning({ id: p.id });
  if (!row) return null;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issue.id,
    // Ce qui avait été fait reste écrit au journal.
    before: { status: "resolu", resolution: issue.resolution },
    after: { status: "ouvert", resolution: null },
  });
  return { told: await tellBack(tx, ctx, issue, text) };
}

/** Suivi d'une panne : prise en charge, réparée (avec ce qui a été fait), ou réouverte. */
export async function setIssueStatus(
  ctx: AccessContext,
  input: { id: string; status: string; resolution?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const status = z
    .enum(ISSUE_STATUSES.map((x) => x.code) as [IssueStatus, ...IssueStatus[]], { message: "Statut invalide" })
    .parse(input.status);
  const before = await getIssue(ctx, input.id, dbx);
  const resolution = input.resolution?.trim().slice(0, 2000) || null;
  if (status === "resolu" && !resolution) throw new MaintenanceError("Indiquez ce qui a été fait pour réparer.");
  return dbx.transaction(async (tx) => {
    if (status === "resolu") {
      if (await markRepaired(tx, ctx, before, resolution!)) return { id: before.id, status };
      // Une autre personne l'a close entre-temps : son texte reste, et celui qui vient d'être écrit n'est pas dit « enregistré ».
      const { resolution: kept } = await getIssue(ctx, before.id, tx as unknown as DB);
      return { id: before.id, status, ...(kept === resolution ? {} : { kept }) };
    }
    // Page restée ouverte : « Prendre en charge » ne rouvre pas une panne réparée entre-temps, « Rouvrir » n'annule pas une prise en charge.
    const p = schema.maintenanceIssues;
    const [row] = await tx
      .update(p)
      .set({ status, resolution: null, resolvedAt: null, resolvedBy: null })
      .where(and(eq(p.id, before.id), eq(p.status, status === "en_cours" ? "ouvert" : "resolu")))
      .returning({ id: p.id, status: p.status });
    if (!row) {
      const { status: current } = await getIssue(ctx, before.id, tx as unknown as DB);
      if (status === "en_cours" && current === "resolu")
        throw new MaintenanceError(
          "Cette panne vient d'être marquée réparée. Rechargez la page pour voir ce qui a été fait.",
        );
      return { id: before.id, status: current };
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_issue.status",
      entityType: "maintenance_issue",
      entityId: before.id,
      before: { status: before.status },
      after: { status, resolution: null },
    });
    if (status === "ouvert") await tellBack(tx, ctx, before, before.title);
    return row!;
  });
}

/* ──────────────── Interventions ──────────────── */

export const interventionSchema = z.object({
  equipmentId: z.string().uuid("Choisissez l'équipement"),
  issueId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Panne invalide"),
  performedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de l'intervention obligatoire")
    .refine(isCalendarDay, "Date de l'intervention obligatoire"),
  kind: z.enum(INTERVENTION_KINDS.map((x) => x.code) as [InterventionKind, ...InterventionKind[]], {
    message: "Type invalide",
  }),
  provider: optText(120),
  description: z.string().trim().min(3, "Décrivez l'intervention").max(2000),
  costHt: cost,
  invoiceRef: optText(80),
  nextDueOn: optDate,
  resolveIssue: z.boolean().default(false),
  /** Contrôle du registre de sécurité à noter en même temps (nettoyage de la hotte, extincteurs…) ; vide : aucun. */
  registerTopic: optText(40).refine((v) => v === null || (isSafetyTopic(v) && !isNamedTopic(v)), "Contrôle inconnu"),
});

export async function recordIntervention(
  ctx: AccessContext,
  input: z.input<typeof interventionSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const d = interventionSchema.parse(input);
  if (d.registerTopic) assertPermission(ctx, "compliance.manage");
  const e = await loadEquipment(ctx, d.equipmentId, dbx);
  const today = parisDay(now);
  if (d.performedOn > today) throw new MaintenanceError("L'intervention ne peut pas être datée dans le futur.");
  if (d.nextDueOn && d.nextDueOn <= d.performedOn)
    throw new MaintenanceError("La prochaine échéance doit être après l'intervention.");
  const far = yearTooFar(d.performedOn, d.nextDueOn);
  if (far) throw new MaintenanceError(far);
  // La date calculée n'est pas écrite sur l'intervention, qui ne se modifie plus : elle suit la périodicité de la fiche.
  const nextDueOn =
    d.nextDueOn ??
    (e.serviceEveryMonths && d.kind !== "curative" ? addMonths(d.performedOn, e.serviceEveryMonths) : null);
  const issue = d.issueId ? await getIssue(ctx, d.issueId, dbx) : null;
  if (issue) {
    if (issue.equipmentId !== e.id) throw new MaintenanceError("Cette panne concerne un autre équipement.");
  }
  return dbx.transaction(async (tx) => {
    const saisie = {
      organizationId: ctx.organizationId,
      establishmentId: e.establishmentId,
      equipmentId: e.id,
      issueId: d.issueId,
      performedOn: d.performedOn,
      kind: d.kind,
      provider: d.provider,
      description: d.description,
      costHt: d.costHt,
      invoiceRef: d.invoiceRef,
      nextDueOn: d.nextDueOn,
      recordedBy: ctx.userId,
      cancelledAt: null,
    };
    const deja = await dejaSaisi(tx, schema.maintenanceInterventions, `intervention:${e.id}`, saisie);
    const [row] = deja ? [deja] : await tx.insert(schema.maintenanceInterventions).values(saisie).returning();
    if (!deja)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "maintenance_intervention.create",
        entityType: "maintenance_intervention",
        entityId: row!.id,
        after: row,
      });
    // Renvoyée en cochant « panne réparée » ou un contrôle (C12-034) : la visite existe, ce qui manque est ajouté.
    if (issue && d.resolveIssue) await markRepaired(tx, ctx, issue, d.description, row!);
    else if (issue) await takeCharge(tx, ctx, issue.id, row!.id);
    const observations = `${e.name} : ${d.description}`.slice(0, 2000);
    if (d.registerTopic && !(deja && (await auRegistre(tx, ctx, row!, d.registerTopic, observations))))
      await addRegisterEntry(
        ctx,
        {
          establishmentId: e.establishmentId,
          kind: "controle",
          topic: d.registerTopic,
          organism: d.provider,
          performedOn: d.performedOn,
          nextDueOn,
          observations,
        },
        today,
        tx,
        interventionRef(row!.id),
      );
    // Date annoncée à la personne, calculée ou choisie.
    return { ...row!, nextDueOn };
  });
}

/** Lien entre une ligne du registre de sécurité et l'intervention qui l'a écrite. */
export const interventionRef = (id: string) => `intervention:${id}`;

/** Contrôle déjà noté pour cette visite : sa propre ligne, ou celle du rapport qu'elle a complétée. */
async function auRegistre(
  tx: Tx,
  ctx: AccessContext,
  visite: { id: string; establishmentId: string; performedOn: string },
  topic: string,
  observations: string,
) {
  const r = schema.registerEntries;
  const [ligne] = await tx
    .select({ id: r.id })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        isNull(r.cancelledAt),
        or(
          eq(r.sourceRef, interventionRef(visite.id)),
          and(
            eq(r.establishmentId, visite.establishmentId),
            eq(r.topic, topic),
            eq(r.performedOn, visite.performedOn),
            sql`position(${observations} in coalesce(${r.observations}, '')) > 0`,
          ),
        ),
      ),
    )
    .limit(1);
  return !!ligne;
}

/** Le réparateur est passé sans finir (pièce à commander) : la panne n'est plus « à prendre en charge » (C06-056). */
async function takeCharge(tx: Tx, ctx: AccessContext, issueId: string, interventionId: string) {
  const p = schema.maintenanceIssues;
  const [row] = await tx
    .update(p)
    .set({ status: "en_cours" })
    .where(and(eq(p.id, issueId), eq(p.status, "ouvert")))
    .returning({ id: p.id });
  if (!row) return;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issueId,
    before: { status: "ouvert" },
    after: { status: "en_cours", visitId: interventionId },
  });
}

/** Intervention saisie par erreur : elle reste visible avec le motif, mais ne compte plus (coût, prochain entretien). */
export async function cancelIntervention(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.manage");
  const why = motifSaisi(reason).slice(0, 300);
  if (why.length < 3) throw new MaintenanceError("Indiquez pourquoi l'intervention est annulée.");
  if (!isUuid(id)) throw new MaintenanceError("Intervention introuvable.", { code: "introuvable" });
  const i = schema.maintenanceInterventions;
  const [r] = await dbx
    .select({ id: i.id, createdAt: i.createdAt, establishmentId: i.establishmentId, issueId: i.issueId })
    .from(i)
    .where(and(eq(i.id, id), eq(i.organizationId, ctx.organizationId)));
  if (!r) throw new MaintenanceError("Intervention introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(i)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why })
      .where(and(eq(i.id, id), isNull(i.cancelledAt)))
      .returning({ id: i.id });
    if (!row) throw new MaintenanceError("Cette intervention est déjà annulée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_intervention.cancel",
      entityType: "maintenance_intervention",
      entityId: id,
      after: { reason: why },
    });
    const G = schema.registerEntries;
    const lines = await tx
      .update(G)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: `Intervention annulée : ${why}` })
      .where(and(eq(G.organizationId, ctx.organizationId), eq(G.sourceRef, interventionRef(id)), isNull(G.cancelledAt)))
      .returning({ id: G.id });
    for (const x of lines)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "register.cancel",
        entityType: "register_entry",
        entityId: x.id,
        before: { cancelledAt: null },
        after: { reason: why, interventionId: id },
      });
    await uncompleteReport(ctx, r.establishmentId, interventionRef(id), tx);
    return { reopened: r.issueId ? await reopenIfRepairedBy(tx, ctx, r, r.issueId, why) : false };
  });
}

export async function listInterventions(
  ctx: AccessContext,
  establishmentId: string,
  opts: { equipmentId?: string; issueId?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const i = schema.maintenanceInterventions;
  return dbx
    .select({ i, equipmentName: schema.equipment.name, by: schema.users.displayName })
    .from(i)
    .innerJoin(schema.equipment, eq(schema.equipment.id, i.equipmentId))
    .innerJoin(schema.users, eq(schema.users.id, i.recordedBy))
    .where(
      and(
        eq(i.organizationId, ctx.organizationId),
        eq(i.establishmentId, establishmentId),
        opts.equipmentId && isUuid(opts.equipmentId) ? eq(i.equipmentId, opts.equipmentId) : undefined,
        opts.issueId && isUuid(opts.issueId) ? eq(i.issueId, opts.issueId) : undefined,
      ),
    )
    .orderBy(desc(i.performedOn), desc(i.createdAt))
    .limit(1000);
}

/** Synthèse pour le tableau de bord et les alertes. */
export async function maintenanceStats(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  const reg = await equipmentRegister(ctx, establishmentId, now, dbx);
  return {
    equipment: reg.length,
    openIssues: reg.reduce((a, r) => a + r.openIssues, 0),
    blockingIssues: reg.reduce((a, r) => a + r.blockingIssues, 0),
    overdue: reg.filter((r) => r.due === "overdue").map((r) => r.equipment.name),
    soon: reg.filter((r) => r.due === "soon").map((r) => r.equipment.name),
  };
}
