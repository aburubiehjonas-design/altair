import { sql, and, eq, desc } from "drizzle-orm";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  DUERP_DISCLAIMER,
  GRAVITY,
  PROBABILITY,
  hazardLabel,
  PRIORITY_LABEL,
  actionStatusLabel,
} from "@/lib/compliance/duerp";
import { type Block, renderPdf } from "@/lib/documents/pdf";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { DOUBLE_GESTE_SECONDES } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { myEmployee } from "@/lib/services/team/my-employee";
import { getDuerp } from "@/lib/services/compliance/compliance-duerp";
import { type DuerpSnapshot, V, audit, fr } from "@/lib/services/compliance/compliance-duerp-commun";

/** Publie le brouillon en version figée et numérotée. Exige au moins un risque et un motif de mise à jour. */
export async function publishDuerp(
  ctx: AccessContext,
  establishmentId: string,
  input: { note: string; authorName: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const note = input.note?.trim();
  if (!note)
    throw new ComplianceError(
      "Indiquez le motif de cette version (création, mise à jour annuelle, accident, nouvel équipement…).",
    );
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    // Verrou par établissement : deux publications simultanées ne prennent pas le même numéro.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`duerp:${est.id}`}))`);
    // Contenu lu après l'heure de publication (début de la transaction) : un risque modifié pendant ce temps par une autre
    // personne est dans la version, ou bien signalé « à publier ». Avant, il n'était ni l'un ni l'autre (C06-076).
    const d = await getDuerp(ctx, est.id, tx);
    if (!d.counts.risks) throw new ComplianceError("Le DUERP ne contient aucun risque : rien à publier.");
    const snapshot: DuerpSnapshot = {
      establishmentName: d.establishment.name,
      disclaimer: DUERP_DISCLAIMER,
      units: d.units.map((u) => ({
        name: u.name,
        description: u.description,
        headcount: u.headcount,
        risks: u.risks.map((r) => ({
          hazard: r.hazard,
          situation: r.situation,
          existingMeasures: r.existingMeasures,
          gravity: r.gravity,
          probability: r.probability,
          score: r.score,
          priority: r.priority,
          plannedAction: r.plannedAction,
          actionOwner: r.actionOwner,
          actionDue: r.actionDue,
          actionStatus: r.actionStatus,
          // Une fois évalué, le risque est celui de l'établissement, plus une proposition d'ALTAIR (C06-102).
          fromTemplate: r.fromTemplate && r.priority === "a_evaluer",
        })),
      })),
    };
    // Double appui : la même version, avec le même contenu, n'est figée qu'une fois (elle ne s'efface plus ensuite).
    const [deja] = await tx
      .select()
      .from(V)
      .where(
        and(
          eq(V.organizationId, ctx.organizationId),
          eq(V.establishmentId, d.establishment.id),
          eq(V.publishedBy, ctx.userId),
          eq(V.note, note.slice(0, 500)),
          eq(V.snapshot, snapshot),
          sql`${V.publishedAt} >= clock_timestamp() - make_interval(secs => ${DOUBLE_GESTE_SECONDES})`,
        ),
      )
      .limit(1);
    if (deja) return deja;
    const [{ max }] = (await tx
      .select({ max: sql<number>`coalesce(max(${V.versionNo}), 0)::int` })
      .from(V)
      .where(and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, d.establishment.id)))) as [
      { max: number },
    ];
    const [row] = await tx
      .insert(V)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishment.id,
        versionNo: Number(max) + 1,
        note: note.slice(0, 500),
        snapshot,
        publishedBy: ctx.userId,
        publishedByName: (input.authorName || "Utilisateur").slice(0, 120),
      })
      .returning();
    await audit(tx, ctx, "duerp.publish", "duerp_version", row!.id, null, {
      versionNo: row!.versionNo,
      note: row!.note,
      risks: d.counts.risks,
      toEvaluate: d.counts.toEvaluate,
    });
    return row!;
  });
}

export async function getDuerpVersion(
  ctx: AccessContext,
  establishmentId: string,
  versionNo: number | "latest",
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const where = and(
    eq(V.organizationId, ctx.organizationId),
    eq(V.establishmentId, est.id),
    versionNo === "latest" ? undefined : eq(V.versionNo, versionNo),
  );
  const [row] = await dbx.select().from(V).where(where).orderBy(desc(V.versionNo)).limit(1);
  return row ?? null;
}

/**
 * Dernière version publiée pour le salarié connecté : le document unique est tenu à la disposition de l'équipe (art. R4121-4),
 * dans Mon espace. Jamais le brouillon ; rien pour une personne partie, qui le demande à la direction (C06-149).
 */
export async function myDuerpVersion(ctx: AccessContext, dbx: DB = defaultDb) {
  const me = await myEmployee(ctx, dbx);
  if (!me || me.archivedAt) return null;
  const [row] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, me.establishmentId)))
    .orderBy(desc(V.versionNo))
    .limit(1);
  return row ?? null;
}

/** PDF d'une version publiée (instantané figé : il ne change plus si le brouillon évolue). */
export async function duerpPdf(v: {
  versionNo: number;
  note: string;
  publishedAt: Date;
  publishedByName: string;
  snapshot: unknown;
}) {
  const s = v.snapshot as DuerpSnapshot;
  const date = v.publishedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  const blocks: Block[] = [
    { kind: "title", text: "Document unique d'évaluation des risques professionnels" },
    {
      kind: "subtitle",
      text: `${s.establishmentName} · version ${v.versionNo} publiée le ${date} par ${v.publishedByName}`,
    },
    { kind: "para", bold: true, text: s.disclaimer },
    { kind: "para", text: `Motif de cette version : ${v.note}` },
    { kind: "heading", text: "Méthode de cotation proposée par ALTAIR (à valider)" },
    {
      kind: "list",
      items: [
        `Gravité : ${GRAVITY.map((g, i) => `${i + 1} = ${g}`).join(" ; ")}`,
        `Probabilité : ${PROBABILITY.map((p, i) => `${i + 1} = ${p}`).join(" ; ")}`,
        "Priorité = gravité × probabilité : 1 à 3 faible, 4 à 8 moyenne, 9 à 16 élevée.",
      ],
    },
  ];
  for (const u of s.units) {
    blocks.push({
      kind: "heading",
      text: `Unité de travail : ${u.name}${u.headcount !== null ? ` (${u.headcount} personne${u.headcount > 1 ? "s" : ""} exposée${u.headcount > 1 ? "s" : ""})` : ""}`,
    });
    if (u.description) blocks.push({ kind: "para", text: u.description });
    blocks.push(
      u.risks.length
        ? {
            kind: "table",
            columns: [
              { label: "Danger et situation", width: 3 },
              { label: "Mesures existantes", width: 2.5 },
              { label: "G", width: 0.4 },
              { label: "P", width: 0.4 },
              { label: "Priorité", width: 1.1 },
              { label: "Action prévue", width: 3 },
            ],
            rows: u.risks.map((r) => [
              `${hazardLabel(r.hazard)} : ${r.situation}${r.fromTemplate ? " (proposé par le modèle)" : ""}`,
              r.existingMeasures ?? "À compléter",
              r.gravity ? String(r.gravity) : "-",
              r.probability ? String(r.probability) : "-",
              PRIORITY_LABEL[r.priority as keyof typeof PRIORITY_LABEL] ?? r.priority,
              r.plannedAction
                ? `${r.plannedAction}${r.actionOwner ? ` · ${r.actionOwner}` : ""}${r.actionDue ? ` · ${fr(r.actionDue)}` : ""} · ${actionStatusLabel(r.actionStatus)}`
                : "Aucune",
            ]),
          }
        : { kind: "para", text: "Aucun risque saisi pour cette unité." },
    );
  }
  blocks.push(
    { kind: "space", size: 16 },
    {
      kind: "signatures",
      left: ["L'employeur", "Nom, date et signature"],
      right: ["Avis du professionnel consulté", "Nom, qualité, date"],
    },
  );
  return renderPdf(blocks, {
    title: `DUERP ${s.establishmentName} v${v.versionNo}`,
    author: "ALTAIR",
    subject: "Document unique (modèle à valider)",
    footer: "ALTAIR · modèle à valider par un professionnel",
  });
}
