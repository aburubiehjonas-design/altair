/**
 * Plan de maîtrise sanitaire (v0.390) : rassemble les réglages et enregistrements d'un établissement, les passe à
 * `buildPms` (texte du plan) et rend la page ou le PDF. Le responsable complète ce qu'ALTAIR ne peut pas savoir
 * (responsable, activité, eau, déchets) puis valide le plan : la validation garde l'empreinte du plan validé.
 *
 * Droits : lecture haccp.view ; réglages et validation haccp.manage. Filtrage organization_id + requireEstablishment,
 * writeAudit pour chaque écriture. Aucune donnée salarié dans le plan (le nom du responsable est saisi par l'établissement).
 */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { fmtDateTime } from "@/lib/haccp/format";
import { HaccpError } from "@/lib/haccp/errors";
import { buildPms, PMS_STATUS_LABEL, WATER_SOURCES, type PmsInput, type PmsSection } from "@/lib/haccp/pms";
import { listEquipment } from "@/lib/services/haccp/haccp";
import { cleaningPlan, listChecklistTemplates } from "@/lib/services/haccp/haccp-routines";
import { listCoolingMethods } from "@/lib/services/haccp/haccp-cooling";
import { shelfLifeSettings } from "@/lib/services/haccp/kitchen-labels";
import { haccpPeriodSummary } from "@/lib/services/haccp/haccp-inspector-share";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";

const P = schema.haccpPmsProfiles;
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const minusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/** Empreinte du contenu du plan (sans la date d'édition) : change dès qu'un réglage repris dans le plan change. */
export function pmsFingerprint(sections: PmsSection[]): string {
  // Les compteurs d'enregistrements (section 5) bougent chaque jour : ils ne comptent pas dans l'empreinte.
  const stable = sections.map((s) =>
    s.id === "enregistrements"
      ? { ...s, blocks: s.blocks.filter((b) => b.kind !== "table" || b.columns[0] !== "Enregistrement") }
      : s,
  );
  return createHash("sha256").update(JSON.stringify(stable)).digest("hex");
}

async function loadInput(
  ctx: AccessContext,
  establishmentId: string,
  now: Date,
  dbx: DB,
): Promise<{ input: PmsInput; profile: typeof P.$inferSelect | null }> {
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const today = parisDay(now);
  const [company] = await dbx
    .select({ name: schema.companies.legalName })
    .from(schema.companies)
    .where(and(eq(schema.companies.id, est.companyId), eq(schema.companies.organizationId, ctx.organizationId)));
  const [profile] = await dbx
    .select()
    .from(P)
    .where(and(eq(P.establishmentId, establishmentId), eq(P.organizationId, ctx.organizationId)));
  const [reg] = await dbx
    .select()
    .from(schema.establishmentRegulatoryProfiles)
    .where(
      and(
        eq(schema.establishmentRegulatoryProfiles.establishmentId, establishmentId),
        eq(schema.establishmentRegulatoryProfiles.organizationId, ctx.organizationId),
      ),
    );
  const PC = schema.pestControlContracts,
    LC = schema.labContracts,
    SU = schema.suppliers,
    TS = schema.temperatureSensors;
  const [equipment, cleaning, checklists, cooling, shelf, suppliers, [pest], [lab], sensors, summary] =
    await Promise.all([
      listEquipment(ctx, [establishmentId], {}, dbx),
      cleaningPlan(ctx, establishmentId, { now }, dbx),
      listChecklistTemplates(ctx, establishmentId, { now }, dbx),
      listCoolingMethods(ctx, establishmentId, {}, dbx),
      shelfLifeSettings(ctx, dbx),
      dbx
        .select({ name: SU.name, siret: SU.siret, family: SU.family })
        .from(SU)
        .where(and(eq(SU.organizationId, ctx.organizationId), isNull(SU.archivedAt), isNull(SU.deletedAt)))
        .orderBy(asc(SU.name)),
      dbx
        .select()
        .from(PC)
        .where(
          and(
            eq(PC.organizationId, ctx.organizationId),
            eq(PC.establishmentId, establishmentId),
            isNull(PC.archivedAt),
          ),
        )
        .orderBy(desc(PC.createdAt))
        .limit(1),
      dbx
        .select()
        .from(LC)
        .where(
          and(
            eq(LC.organizationId, ctx.organizationId),
            eq(LC.establishmentId, establishmentId),
            isNull(LC.archivedAt),
          ),
        )
        .orderBy(desc(LC.createdAt))
        .limit(1),
      dbx
        .select({ equipmentId: TS.equipmentId })
        .from(TS)
        .where(
          and(
            eq(TS.organizationId, ctx.organizationId),
            eq(TS.establishmentId, establishmentId),
            isNull(TS.archivedAt),
          ),
        ),
      haccpPeriodSummary(ctx.organizationId, establishmentId, { from: minusDays(today, 29), to: today }, dbx),
    ]);
  const withSensor = new Set(sensors.map((s) => s.equipmentId));
  const pick = <T>(a: T | null | undefined, b: T | null | undefined) => a ?? b ?? null;
  const activity = {
    onSite: pick(profile?.onSite, reg?.onSite),
    takeaway: pick(profile?.takeaway, reg?.takeaway),
    delivery: pick(profile?.delivery, reg?.delivery),
    seatingCapacity: reg?.seatingCapacity ?? null,
  };
  const input: PmsInput = {
    establishment: {
      name: est.name,
      company: company?.name ?? null,
      addressLine: est.addressLine,
      postalCode: est.postalCode,
      city: est.city,
      siret: est.siret,
      apeCode: est.apeCode,
    },
    activity: activity.onSite === null && activity.takeaway === null && activity.delivery === null ? null : activity,
    profile: profile
      ? {
          responsibleName: profile.responsibleName,
          waterSource: profile.waterSource,
          waterNote: profile.waterNote,
          wasteNote: profile.wasteNote,
        }
      : null,
    equipment: equipment.map((x) => ({
      name: x.name,
      kind: x.kind,
      location: x.location,
      tempTracked: x.tempTracked,
      tempMin: x.tempMin,
      tempMax: x.tempMax,
      readingsPerDay: x.readingsPerDay,
      serviceEveryMonths: x.serviceEveryMonths,
      servicePartner: x.servicePartner,
      sensor: withSensor.has(x.id),
    })),
    cleaning: cleaning
      .map((z0) => ({
        zone: z0.zone.name,
        tasks: z0.tasks.map((t) => ({ name: t.name, frequency: t.frequency, method: t.method })),
      }))
      .filter((z0) => z0.tasks.length),
    checklists: checklists.map(({ template: c }) => ({
      name: c.name,
      moment: c.moment,
      items: c.items.length,
      dueBy: c.dueBy,
    })),
    coolingMethods: cooling.map(({ method: m }) => ({
      name: m.name,
      method: m.method,
      targetTemp: m.targetTemp,
      maxMinutes: m.maxMinutes,
      maxQuantityKg: m.maxQuantityKg,
    })),
    shelfLife: {
      recipes: shelf.recipes.map((r) => ({ name: r.name, days: r.shelfLifeDays, storageNote: r.storageNote })),
      items: shelf.items.map((i) => ({ name: i.name, days: i.openedShelfLifeDays })),
    },
    suppliers,
    pest: pest
      ? {
          provider: pest.providerName,
          certibiocide: pest.certibiocideNumber,
          visitsPerYear: pest.visitsPerYear,
          endsOn: pest.endsOn,
        }
      : null,
    lab: lab ? { provider: lab.providerName, visitsPerYear: lab.visitsPerYear, endsOn: lab.endsOn } : null,
    records: summary.counts,
    corrective: summary.corrective,
    today,
  };
  return { input, profile: profile ?? null };
}

export type PmsValidation = { at: Date; by: string; upToDate: boolean } | null;

/** Plan de maîtrise sanitaire d'un établissement, prêt à afficher. */
export async function haccpPms(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  const { input, profile } = await loadInput(ctx, establishmentId, now, dbx);
  const plan = buildPms(input);
  const fingerprint = pmsFingerprint(plan.sections);
  const validation: PmsValidation = profile?.validatedAt
    ? {
        at: profile.validatedAt,
        by: profile.validatedByName ?? "Responsable",
        upToDate: profile.validatedFingerprint === fingerprint,
      }
    : null;
  return {
    establishmentName: input.establishment.name,
    ...plan,
    fingerprint,
    validation,
    settings: {
      responsibleName: profile?.responsibleName ?? null,
      onSite: input.activity?.onSite ?? null,
      takeaway: input.activity?.takeaway ?? null,
      delivery: input.activity?.delivery ?? null,
      waterSource: profile?.waterSource ?? null,
      waterNote: profile?.waterNote ?? null,
      wasteNote: profile?.wasteNote ?? null,
    },
  };
}

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `${max} caractères au plus`)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optBool = z
  .union([z.boolean(), z.literal("oui"), z.literal("non"), z.literal("")])
  .optional()
  .nullable()
  .transform((v) => (v === "oui" ? true : v === "non" ? false : v === "" || v === undefined ? null : v));
const settingsSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  responsibleName: optText(120),
  onSite: optBool,
  takeaway: optBool,
  delivery: optBool,
  waterSource: z
    .enum(WATER_SOURCES.map((w) => w.code) as [string, ...string[]])
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => v || null),
  waterNote: optText(300),
  wasteNote: optText(600),
});

/** Réglages du plan (ce qu'ALTAIR ne peut pas déduire). Ne touche pas à la validation : le plan affichera « modifié » si besoin. */
export async function savePmsSettings(ctx: AccessContext, raw: z.input<typeof settingsSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const input = settingsSchema.parse(raw);
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const { establishmentId, ...values } = input;
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(P)
      .where(and(eq(P.establishmentId, establishmentId), eq(P.organizationId, ctx.organizationId)));
    await tx
      .insert(P)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        ...values,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: P.establishmentId,
        set: { ...values, updatedBy: ctx.userId, updatedAt: new Date() },
        where: eq(P.organizationId, ctx.organizationId),
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp.pms_settings",
      entityType: "haccp_pms_profile",
      entityId: establishmentId,
      before: before
        ? {
            responsibleName: before.responsibleName,
            onSite: before.onSite,
            takeaway: before.takeaway,
            delivery: before.delivery,
            waterSource: before.waterSource,
            waterNote: before.waterNote,
            wasteNote: before.wasteNote,
          }
        : null,
      after: { ...values, establishmentId },
    });
  });
}

/**
 * Validation du plan tel qu'il est affiché : empreinte gardée ; chaque validation est au journal d'audit.
 * Sans responsable désigné, celui qui valide le devient (une saisie de moins), avant le calcul de l'empreinte.
 * HX-05 (v0.612) : refusée tant qu'une section est « Donnée manquante » ; chaque validation garde sa version (copie figée
 * du plan + empreinte, table en ajout seul), jamais écrasée.
 */
export async function validatePms(
  ctx: AccessContext,
  establishmentId: string,
  byName: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const name = (byName || "Responsable").trim().slice(0, 120);
  return dbx.transaction(async (tx) => {
    const t = tx as unknown as DB;
    await tx
      .insert(P)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        responsibleName: name,
        updatedBy: ctx.userId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: P.establishmentId,
        set: { responsibleName: sql`coalesce(${P.responsibleName}, ${name})` },
        where: eq(P.organizationId, ctx.organizationId),
      });
    // Verrou sur la fiche : deux validations simultanées prennent des numéros de version différents.
    await tx.execute(
      sql`SELECT 1 FROM haccp_pms_profiles WHERE establishment_id = ${establishmentId} AND organization_id = ${ctx.organizationId} FOR UPDATE`,
    );
    const plan = await haccpPms(ctx, establishmentId, now, t);
    const missing = plan.sections.filter((x) => x.status === "manquant");
    if (missing.length)
      throw new HaccpError(
        `Plan incomplet : ${missing.length} section(s) avec donnée manquante (${missing.map((x) => `${x.number}. ${x.title}`).join(", ")}). Complétez-les avant de valider.`,
      );
    const V = schema.haccpPmsVersions;
    const [{ last }] = (await tx
      .select({ last: sql<number>`coalesce(max(${V.version}), 0)::int` })
      .from(V)
      .where(and(eq(V.establishmentId, establishmentId), eq(V.organizationId, ctx.organizationId)))) as [
      { last: number },
    ];
    const content: PmsSnapshot = {
      establishmentName: plan.establishmentName,
      settings: plan.settings,
      sections: plan.sections,
      counts: plan.counts,
    };
    const [version] = await tx
      .insert(V)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        version: Number(last) + 1,
        fingerprint: plan.fingerprint,
        content,
        validatedBy: ctx.userId,
        validatedByName: name,
        validatedAt: now,
      })
      .returning({ id: V.id, version: V.version });
    await tx
      .update(P)
      .set({ validatedAt: now, validatedBy: ctx.userId, validatedByName: name, validatedFingerprint: plan.fingerprint })
      .where(and(eq(P.establishmentId, establishmentId), eq(P.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp.pms_validate",
      entityType: "haccp_pms_profile",
      entityId: establishmentId,
      after: {
        establishmentId,
        fingerprint: plan.fingerprint,
        sections: plan.counts,
        missing: plan.todo.length,
        version: version!.version,
        versionId: version!.id,
      },
    });
    return { fingerprint: plan.fingerprint, missing: plan.todo.length, version: version!.version };
  });
}

/** Copie figée d'un plan validé (HX-05). */
export type PmsSnapshot = {
  establishmentName: string;
  settings: { responsibleName: string | null } & Record<string, unknown>;
  sections: PmsSection[];
  counts: Record<string, number>;
};

/** Versions validées du plan d'un établissement, la plus récente d'abord (sans le contenu). */
export async function listPmsVersions(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const V = schema.haccpPmsVersions;
  return dbx
    .select({
      id: V.id,
      version: V.version,
      fingerprint: V.fingerprint,
      validatedByName: V.validatedByName,
      validatedAt: V.validatedAt,
    })
    .from(V)
    .where(and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, establishmentId)))
    .orderBy(desc(V.version));
}

/** PDF d'une version validée, tel qu'elle était au moment de la validation (lecture seule). */
export async function pmsVersionPdf(ctx: AccessContext, versionId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!/^[0-9a-f-]{36}$/i.test(versionId)) throw new HaccpError("Version introuvable.");
  const V = schema.haccpPmsVersions;
  const [v] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.id, versionId), eq(V.organizationId, ctx.organizationId)));
  if (!v) throw new HaccpError("Version introuvable.");
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const c = v.content as PmsSnapshot;
  const head = `Version ${v.version} validée par ${v.validatedByName} le ${fmtDateTime(v.validatedAt)} (copie figée, empreinte ${v.fingerprint.slice(0, 16)}).`;
  const bytes = await renderPdf(pmsBlocks(c, head, null), {
    title: `Plan de maîtrise sanitaire · ${c.establishmentName} · version ${v.version}`,
    author: c.establishmentName,
    footer: `${c.establishmentName} · Plan de maîtrise sanitaire · version ${v.version} du ${fmtDateTime(v.validatedAt)}`,
  });
  return { bytes, establishmentName: c.establishmentName, version: v.version };
}

/** Blocs PDF d'un plan (actuel ou version figée). */
function pmsBlocks(plan: PmsSnapshot, head: string, seal: { qr: Uint8Array; lines: string[] } | null): Block[] {
  const counts = plan.counts as Record<"renseigne" | "a_valider" | "manquant", number>;
  const blocks: Block[] = [
    { kind: "title", text: "Plan de maîtrise sanitaire" },
    { kind: "subtitle", text: plan.establishmentName },
    // H-15 : PMS scellé (QR de vérification, comme le dossier HACCP).
    ...(seal ? [{ kind: "seal" as const, qr: seal.qr, lines: seal.lines }] : []),
    { kind: "para", size: 9, text: head },
    {
      kind: "para",
      size: 9,
      text: `Sections : ${counts.renseigne} renseignée(s), ${counts.a_valider} à valider, ${counts.manquant} avec donnée manquante. « À valider » : texte type proposé par ALTAIR, à relire et adopter par le responsable. Ce document n'est ni une certification ni une attestation de conformité.`,
    },
  ];
  for (const s of plan.sections) {
    blocks.push({ kind: "heading", text: `${s.number}. ${s.title} · ${PMS_STATUS_LABEL[s.status]}` });
    for (const b of s.blocks) {
      if (b.kind === "text") blocks.push({ kind: "para", text: b.text, size: 9 });
      else if (b.kind === "verify") blocks.push({ kind: "para", text: `À VALIDER : ${b.text}`, size: 9 });
      else if (b.kind === "missing")
        blocks.push({ kind: "para", text: `DONNÉE MANQUANTE : ${b.text}`, size: 9, bold: true });
      else if (b.kind === "team") blocks.push({ kind: "para", text: `Pour l'équipe : ${b.text}`, size: 9 });
      else if (b.kind === "list") blocks.push({ kind: "list", items: b.items });
      else
        blocks.push({
          kind: "table",
          columns: b.columns.map((label, i) => ({ label, width: i === 0 ? 2.4 : 2 })),
          rows: b.rows,
          size: 8,
        });
    }
  }
  blocks.push({ kind: "space", size: 12 });
  blocks.push({
    kind: "signatures",
    left: ["Responsable du plan", plan.settings.responsibleName ?? "", "Date et signature :"],
    right: ["Exploitant", "", "Date et signature :"],
  });
  return blocks;
}

/** PDF du plan : mêmes sections que la page, marques « À valider » et « Donnée manquante » comprises. */
export async function haccpPmsPdf(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  seal: { qr: Uint8Array; lines: string[] } | null = null,
) {
  const plan = await haccpPms(ctx, establishmentId, now, dbx);
  const head = `Édité le ${fmtDateTime(now)} avec ALTAIR. ${
    plan.validation
      ? `Validé par ${plan.validation.by} le ${fmtDateTime(plan.validation.at)}${plan.validation.upToDate ? "." : " ; le plan a changé depuis : NOUVELLE VALIDATION NÉCESSAIRE."}`
      : "PLAN NON VALIDÉ par le responsable."
  }`;
  const blocks = pmsBlocks(plan, head, seal);
  const bytes = await renderPdf(blocks, {
    title: `Plan de maîtrise sanitaire · ${plan.establishmentName}`,
    author: plan.establishmentName,
    footer: `${plan.establishmentName} · Plan de maîtrise sanitaire · édité le ${fmtDateTime(now)}`,
  });
  return { bytes, establishmentName: plan.establishmentName };
}
