/** Signalement d'une panne et correction d'un signalement. */
import { and, eq, sql, or, isNull, asc, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError as MaintenanceError } from "@/lib/haccp/errors";
import { ISSUE_SEVERITIES, type IssueSeverity } from "@/lib/ops/rules";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { PREMISES, PREMISES_NAME, isPremises } from "@/lib/maintenance/rules";
import { unSeulGeste, dejaSaisi } from "@/lib/services/core/double-geste";
import { settleNotifications, dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isUuid, optText, type Tx, loadEquipment } from "@/lib/services/compliance/maintenance-commun";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";

const MAX_PHOTO = 5 * 1024 * 1024;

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
