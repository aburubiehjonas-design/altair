import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { phraseTapee } from "@/lib/haccp/phrase-tapee";
import { bonLivraison } from "@/lib/haccp/bon-livraison";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, eq, inArray, isNull, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { isCalendarDay } from "@/lib/format/date-heure";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import {
  RECEPTION_GOODS,
  type ReceptionGoods,
  RECEPTION_CATEGORIES,
  type ReceptionCategory,
  dlcTropLoin,
  DLC_TROP_LOIN,
  isConform,
  dlcExpired,
  formatTemperature,
  receptionCategoryLabel,
  EXTRA_CONTROL_LABELS,
  strictColdCategories,
} from "@/lib/haccp/rules";
import { toDecimal } from "@/lib/finance";
import { tenirFournisseurUnchecked } from "@/lib/services/purchasing/produits-tenus";
import { writeAudit } from "@/lib/services/core/audit";
import { correctiveTextProblem } from "@/lib/haccp/corrective-text";
import { proofPhoto } from "@/lib/services/haccp/photo-proof";
import { requireEstablishment } from "@/lib/services/core/scope";
import { closeForCancelledSourceTx, closeForSettledLotsTx } from "@/lib/services/haccp/haccp-corrective";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { membersWith } from "@/lib/services/core/notification-commun";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { HaccpError } from "@/lib/haccp/errors";
import { motifSaisi } from "@/lib/format/motif";
import { isUuid, optLot, optText, optTemp, parisDay } from "@/lib/services/haccp/haccp-commun";
import { getReceptionControl } from "@/lib/services/haccp/haccp-livraisons-lecture";

/* ──────────────── Contrôles à réception ──────────────── */

export const DECISIONS = [
  { code: "accepte", label: "Livraison acceptée" },
  { code: "accepte_reserve", label: "Acceptée avec réserves" },
  { code: "refuse", label: "Livraison refusée" },
] as const;
export type Decision = (typeof DECISIONS)[number]["code"];
export const decisionLabel = (c: string) => DECISIONS.find((d) => d.code === c)?.label ?? c;

export const receptionSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  supplierId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Fournisseur invalide"),
  supplierName: optText(120),
  purchaseOrderId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Commande invalide"),
  deliveryNote: optText(80),
  truckTemperature: optTemp,
  vehicleClean: z.boolean().nullable().default(null),
  decision: z.enum(DECISIONS.map((d) => d.code) as [Decision, ...Decision[]], { message: "Décision invalide" }),
  correctiveAction: optText(1000),
  comment: optText(1000),
  /** Réception simplifiée (v0.350) : catégories livrées, état déclaré, problème et une température par catégorie. */
  goods: z
    .array(
      z.enum(RECEPTION_GOODS.map((g) => g.code) as [ReceptionGoods, ...ReceptionGoods[]], {
        message: "Catégorie de produits invalide",
      }),
    )
    .max(4)
    .default([])
    .transform((v) => RECEPTION_GOODS.map((g) => g.code).filter((c) => v.includes(c))),
  declaredConform: z.boolean().nullable().default(null),
  problem: optText(1000),
  temperatures: z.object({ frais: optTemp, surgele: optTemp, autres: optTemp }).partial().default({}),
  /** Correction historisée : le contrôle remplacé est annulé avec le motif, dans la même transaction. */
  replacesId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Contrôle à corriger invalide"),
  correctionReason: optText(300),
  lines: z
    .array(
      z.object({
        itemId: z
          .string()
          .optional()
          .nullable()
          .transform((v) => v || null)
          .refine((v) => v === null || isUuid(v), "Produit invalide"),
        /** Facultatif depuis v0.350 : un contrôle complémentaire sans nom prend le nom de sa catégorie (fin du blocage « Produit obligatoire »). */
        label: optText(160),
        category: z.enum(RECEPTION_CATEGORIES.map((c) => c.code) as [ReceptionCategory, ...ReceptionCategory[]], {
          message: "Catégorie invalide",
        }),
        temperature: optTemp,
        dlc: z
          .string()
          .optional()
          .nullable()
          .transform((v) => v || null)
          .refine((v) => v === null || isCalendarDay(v), "DLC invalide")
          .refine((v) => v === null || !dlcTropLoin(v), DLC_TROP_LOIN),
        lotNumber: optLot,
        /** Quantité reçue en unité de stock (facultative) : avec un produit et une DLC, crée le lot à date limite du stock (v0.136). */
        quantity: z
          .string()
          .optional()
          .nullable()
          .transform((v) => typedNumber(v ?? "", "") || null)
          .refine(pasTropGrand, tropGrand("Quantité"))
          .refine(
            (v) => v === null || (/^\d{1,13}(\.\d{1,4})?$/.test(v) && Number(v) > 0),
            "Quantité invalide (ex. 2,5)",
          ),
        packagingOk: z.boolean().default(true),
        labelOk: z.boolean().default(true),
        note: optText(300),
      }),
    )
    // Autant que de lignes dans une commande : au-delà de 100, le registre refusait toute la livraison (C01-396).
    .max(300, "300 contrôles au maximum")
    .default([]),
});
export type ReceptionInput = z.input<typeof receptionSchema>;

/** Conformité d'une ligne : température sous le maximum de sa catégorie, DLC non dépassée, emballage et étiquetage corrects. */
export function receptionLineCheck(
  l: {
    category: ReceptionCategory;
    temperature: string | null;
    dlc: string | null;
    packagingOk: boolean;
    labelOk: boolean;
  },
  day: string,
) {
  const max = RECEPTION_CATEGORIES.find((c) => c.code === l.category)!.max;
  const problems: string[] = [];
  if (max !== null && l.temperature === null) problems.push("température manquante");
  if (max !== null && l.temperature !== null && !isConform(l.temperature, null, max))
    problems.push("température trop élevée");
  if (l.dlc && dlcExpired(l.dlc, day)) problems.push("DLC dépassée");
  if (!l.packagingOk) problems.push("emballage abîmé");
  if (!l.labelOk) problems.push("étiquetage absent ou illisible");
  return { max, conform: problems.length === 0, problems };
}

type SavedLine = Pick<
  typeof schema.receptionControlLines.$inferSelect,
  "label" | "temperature" | "tempMax" | "dlc" | "packagingOk" | "labelOk" | "conform"
>;

/** Pourquoi une ligne enregistrée n'est pas conforme, avec le maximum qui valait ce jour-là (C01-327). */
export function savedLineProblems(l: SavedLine, receivedAt: Date): string[] {
  if (l.conform) return [];
  const out: string[] = [];
  if (l.temperature !== null && l.tempMax !== null && !isConform(l.temperature, null, l.tempMax))
    out.push(`${formatTemperature(l.temperature)} pour ${formatTemperature(l.tempMax)} au plus`);
  if (l.dlc && dlcExpired(l.dlc, parisDay(new Date(receivedAt)))) out.push("DLC dépassée");
  if (!l.packagingOk) out.push("emballage abîmé");
  if (!l.labelOk) out.push("étiquetage absent ou illisible");
  return out.length ? out : ["non conforme"];
}

/** Les mêmes raisons sous le badge « Non conforme » (fiche et PDF), où la température et son maximum se lisent déjà (C01-339). */
export const savedLineReasons = (l: SavedLine, receivedAt: Date): string[] =>
  savedLineProblems(l, receivedAt)
    .filter((p) => p !== "non conforme")
    .map((p) => (p.endsWith("au plus") ? "Température trop élevée" : p[0]!.toUpperCase() + p.slice(1)));

/** Problèmes d'un contrôle enregistré, en une phrase : produits, camion, texte de l'équipe. Null si tout est conforme. */
export function receptionProblemText(
  c: { receivedAt: Date; vehicleClean: boolean | null; problem: string | null },
  lines: readonly SavedLine[],
): string | null {
  return (
    [
      ...lines.flatMap((l) => {
        // Le formulaire propose souvent la température dans le texte du problème : elle n'est pas répétée.
        const why = savedLineProblems(l, c.receivedAt).filter(
          (p) => !(l.temperature && p.includes("au plus") && c.problem?.includes(formatTemperature(l.temperature))),
        );
        return why.length ? [`${l.label} (${why.join(", ")})`] : [];
      }),
      ...(c.vehicleClean === false ? ["camion sale"] : []),
      ...(c.problem ? [c.problem] : []),
    ].join(" ; ") || null
  );
}

/** Détail d'une livraison au journal (C01-365) : bon, camion, puis température, date limite et lot de chaque produit. */
export const receptionDetailText = (
  c: { deliveryNote: string | null; truckTemperature: string | null },
  lines: readonly Pick<
    typeof schema.receptionControlLines.$inferSelect,
    "label" | "temperature" | "dlc" | "lotNumber" | "note"
  >[],
): string =>
  [
    c.deliveryNote && bonLivraison(c.deliveryNote),
    c.truckTemperature && `camion ${formatTemperature(c.truckTemperature)}`,
    ...lines.map((l) =>
      [
        [l.label, l.temperature && formatTemperature(l.temperature)].filter(Boolean).join(" "),
        l.dlc && `DLC ${l.dlc.split("-").reverse().join("/")}`,
        l.lotNumber && `lot ${l.lotNumber}`,
        l.note,
      ]
        .filter(Boolean)
        .join(", "),
    ),
  ]
    .filter(Boolean)
    .join(" · ");

/** Lignes enregistrées : une par catégorie livrée qui demande une température, puis les contrôles complémentaires. */
function receptionLines(data: z.output<typeof receptionSchema>) {
  const out: {
    itemId: string | null;
    label: string;
    category: ReceptionCategory;
    temperature: string | null;
    dlc: string | null;
    lotNumber: string | null;
    quantity: string | null;
    packagingOk: boolean;
    labelOk: boolean;
    note: string | null;
  }[] = [];
  for (const g of RECEPTION_GOODS) {
    if (!data.goods.includes(g.code) || !g.category) continue;
    const t = data.temperatures[g.code as "frais" | "surgele" | "autres"] ?? null;
    if (g.required && t === null) throw new HaccpError(`${g.tempLabel} : saisissez la température relevée.`);
    if (t === null) continue;
    out.push({
      itemId: null,
      label: receptionCategoryLabel(g.category),
      category: g.category,
      temperature: t,
      dlc: null,
      lotNumber: null,
      quantity: null,
      packagingOk: true,
      labelOk: true,
      note: null,
    });
  }
  for (const l of data.lines)
    out.push({
      ...l,
      label:
        l.label ??
        `Contrôle complémentaire : ${EXTRA_CONTROL_LABELS[l.category] ?? receptionCategoryLabel(l.category)}`,
    });
  return out;
}

/** Contrôle à corriger : encore valable, même établissement, motif donné. */
async function controlToCorrect(ctx: AccessContext, data: z.output<typeof receptionSchema>, dbx: DB) {
  const old = await getReceptionControl(ctx, data.replacesId!, dbx);
  if (old.control.cancelledAt)
    throw new HaccpError("Ce contrôle est déjà annulé ou corrigé : corrigez sa dernière version.");
  if (old.control.establishmentId !== data.establishmentId)
    throw new HaccpError("Une correction reste dans le même établissement.");
  if (!data.correctionReason || data.correctionReason.length < 3)
    throw new HaccpError("Indiquez le motif de la correction.");
  return old;
}

/** Problèmes d'un contrôle, sans les textes : sert à voir si une correction en ajoute (C01-295). */
function problemCodes(
  c: { vehicleClean: boolean | null; declaredConform: boolean | null },
  lines: readonly Parameters<typeof receptionLineCheck>[0][],
  day: string,
) {
  return new Set([
    ...lines.flatMap((l) => receptionLineCheck(l, day).problems.map((p) => `${l.category}:${p}`)),
    ...(c.vehicleClean === false ? ["camion"] : []),
    ...(c.declaredConform === false ? ["declare"] : []),
  ]);
}

type Reception = z.output<typeof receptionSchema>;

async function supplierNameOf(ctx: AccessContext, data: Reception, dbx: DB) {
  if (!data.supplierId) return data.supplierName;
  const [s] = await dbx
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, data.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
  if (!s) throw new HaccpError("Fournisseur introuvable.", { code: "introuvable" });
  return s.name;
}

/** Commande de cet établissement, et température relevée à part pour ses produits les plus fragiles. */
async function checkOrder(ctx: AccessContext, data: Reception, orderId: string, dbx: DB) {
  const [po] = await dbx
    .select()
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.id, orderId), eq(schema.purchaseOrders.organizationId, ctx.organizationId)));
  if (!po || po.establishmentId !== data.establishmentId)
    throw new HaccpError("Commande introuvable pour cet établissement.", { code: "introuvable" });
  // HACCP-05 : viande hachée ou poisson frais dans la commande : leur température se relève à part (≤ 2 °C).
  if (data.goods.includes("frais") && data.decision !== "refuse") {
    const names = await dbx
      .select({ name: schema.purchaseItems.name })
      .from(schema.purchaseOrderLines)
      .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
      .where(
        and(eq(schema.purchaseOrderLines.orderId, po.id), eq(schema.purchaseItems.organizationId, ctx.organizationId)),
      );
    const missing = strictColdCategories(names.map((n) => n.name)).filter(
      (c) => !data.lines.some((l) => l.category === c),
    );
    if (missing.length)
      throw new HaccpError(
        `${missing.map((c) => EXTRA_CONTROL_LABELS[c]).join(" et ")} dans la commande : ajoutez un contrôle complémentaire avec sa température (2 °C maximum).`,
      );
  }
}

export async function createReceptionControl(
  ctx: AccessContext,
  input: ReceptionInput,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  photoBytes: Uint8Array | null = null,
) {
  assertPermission(ctx, "haccp.record");
  const data = receptionSchema.parse(input);
  const photo = proofPhoto(photoBytes, "La photo de la livraison");
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const old = data.replacesId ? await controlToCorrect(ctx, data, dbx) : null;
  const replaced = old?.control ?? null;
  if (replaced) {
    // C01-293 : ce que l'écran de correction ne montre pas reste acquis (commande, camion). Tout disparaissait en silence.
    if (data.supplierId === replaced.supplierId) data.purchaseOrderId ??= replaced.purchaseOrderId;
    data.vehicleClean ??= replaced.vehicleClean;
    data.truckTemperature ??= replaced.truckTemperature;
  }
  // C01-081 : un problème déclaré à la réception d'une commande s'enregistre même sans produit pointé ni température.
  const reported = !!data.purchaseOrderId && data.declaredConform === false && !!data.problem;
  if (!data.goods.length && !data.lines.length && !reported)
    throw new HaccpError("Cochez au moins une catégorie de produits livrés (frais, surgelé, sec ou autres).");
  const supplierName = await supplierNameOf(ctx, data, dbx);
  if (!supplierName) throw new HaccpError("Indiquez le fournisseur.");
  if (data.purchaseOrderId) await checkOrder(ctx, data, data.purchaseOrderId, dbx);
  const lines = receptionLines(data);
  const itemIds = [...new Set(lines.map((l) => l.itemId).filter((v): v is string => !!v))];
  if (itemIds.length) {
    const found = await dbx
      .select({ id: schema.purchaseItems.id })
      .from(schema.purchaseItems)
      .where(
        and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, itemIds)),
      );
    if (found.length !== itemIds.length) throw new HaccpError("Un produit est introuvable.", { code: "introuvable" });
  }
  // HACCP-04 : une correction garde la date de la livraison ; la DLC se juge ce jour-là, pas le jour de la correction.
  const day = parisDay(replaced?.receivedAt ?? now);
  const checks = lines.map((l) => receptionLineCheck(l, day));
  const missingTemp = checks.findIndex((c) => c.problems.includes("température manquante"));
  if (missingTemp >= 0)
    throw new HaccpError(`${lines[missingTemp]!.label} : température obligatoire pour un produit frais ou surgelé.`);
  if (data.declaredConform === false && !data.problem)
    throw new HaccpError("Livraison non conforme : décrivez le problème constaté.");
  const conform = checks.every((c) => c.conform) && data.vehicleClean !== false && data.declaredConform !== false;
  if (!conform && !data.correctiveAction && replaced && data.vehicleClean === false && checks.every((c) => c.conform))
    throw new HaccpError(
      "Le camion était noté sale à la livraison : gardez « Non conforme » et l'action corrective, ou annulez ce contrôle.",
    );
  if (!conform && !data.correctiveAction)
    throw new HaccpError(
      "Non-conformité constatée : indiquez l'action corrective (refus, reprise par le livreur, avoir demandé, produit isolé…).",
    );
  if (!conform && correctiveTextProblem(data.correctiveAction))
    throw new HaccpError(`Non-conformité constatée : ${correctiveTextProblem(data.correctiveAction)}`);
  if (!conform && data.decision === "accepte")
    throw new HaccpError(
      "Non-conformité constatée : choisissez « Accepter avec réserves » ou « Refuser la livraison ».",
    );
  return dbx.transaction(async (tx) => {
    // Fournisseur supprimé à l'instant (C12-374) : le contrôle a bien eu lieu, il se garde avec son nom.
    if (data.supplierId && !(await tenirFournisseurUnchecked(tx, ctx.organizationId, data.supplierId, true)))
      data.supplierId = null;
    // C01-004 : une correction reprend les lots créés par le contrôle corrigé au lieu d'en créer d'autres.
    const replacedLots = replaced ? await controlOwnLots(tx, ctx, replaced.id, true) : [];
    const [row] = await tx
      .insert(schema.receptionControls)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        supplierId: data.supplierId,
        supplierName,
        purchaseOrderId: data.purchaseOrderId,
        receivedAt: replaced?.receivedAt ?? now,
        deliveryNote: data.deliveryNote,
        truckTemperature: data.truckTemperature,
        vehicleClean: data.vehicleClean,
        conform,
        decision: data.decision,
        correctiveAction: data.correctiveAction,
        comment: data.comment,
        goods: data.goods,
        declaredConform: data.declaredConform,
        problem: data.problem,
        replacesId: replaced?.id ?? null,
        recordedBy: ctx.userId,
      })
      .returning();
    const lotIds =
      data.decision === "refuse" || !lines.length
        ? lines.map(() => null)
        : await linkReceptionLots(
            tx,
            ctx,
            data.establishmentId,
            data.purchaseOrderId,
            day,
            lines.map((l, i) => ({ ...l, conform: checks[i]!.conform })),
            replacedLots,
          );
    if (lines.length)
      await tx.insert(schema.receptionControlLines).values(
        lines.map((l, i) => ({
          organizationId: ctx.organizationId,
          controlId: row!.id,
          position: i + 1,
          itemId: l.itemId,
          label: l.label,
          category: l.category,
          temperature: l.temperature,
          tempMax: checks[i]!.max,
          dlc: l.dlc,
          lotNumber: l.lotNumber,
          quantity: l.quantity,
          stockLotId: lotIds[i] ?? null,
          packagingOk: l.packagingOk,
          labelOk: l.labelOk,
          conform: checks[i]!.conform,
          note: l.note,
        })),
      );
    if (photo)
      await tx.insert(schema.receptionControlPhotos).values({
        controlId: row!.id,
        organizationId: ctx.organizationId,
        data: photo.data,
        mime: photo.mime,
        size: photo.data.length,
      });
    else if (replaced) {
      // La photo du BL suit la correction : copiée, l'originale reste attachée au contrôle remplacé.
      const [old] = await tx
        .select()
        .from(schema.receptionControlPhotos)
        .where(
          and(
            eq(schema.receptionControlPhotos.controlId, replaced.id),
            eq(schema.receptionControlPhotos.organizationId, ctx.organizationId),
          ),
        );
      if (old)
        await tx.insert(schema.receptionControlPhotos).values({
          controlId: row!.id,
          organizationId: ctx.organizationId,
          data: old.data,
          mime: old.mime,
          size: old.size,
        });
    }
    if (replaced) {
      const [after] = await tx
        .update(schema.receptionControls)
        .set({
          cancelledAt: now,
          cancelledBy: ctx.userId,
          cancelReason: `Corrigé : ${data.correctionReason}`.slice(0, 300),
        })
        .where(
          and(
            eq(schema.receptionControls.id, replaced.id),
            eq(schema.receptionControls.organizationId, ctx.organizationId),
            isNull(schema.receptionControls.cancelledAt),
          ),
        )
        .returning();
      if (!after) throw new HaccpError("Ce contrôle vient d'être corrigé ou annulé : rouvrez la page.");
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "reception_control.correct",
        entityType: "reception_control",
        entityId: replaced.id,
        before: replaced,
        after: { ...after, replacedBy: row!.id },
      });
      await closeOwnLots(
        tx,
        ctx,
        replacedLots.filter((l) => !l.closedAt && !lotIds.includes(l.id)),
      );
    }
    const chain = replaced ? await receptionChain(tx, ctx, replaced.id) : [];
    // Un salarié peut corriger sa saisie, mais seul un responsable clôt un écart (HX-01) : sinon l'écart reste à valider.
    if (replaced && conform && hasPermission(ctx, "haccp.manage"))
      await closeForCancelledSourceTx(tx, ctx, {
        source: "reception",
        sourceIds: chain,
        why: data.correctionReason!,
        label: "Contrôle corrigé, livraison conforme",
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "reception_control.create",
      entityType: "reception_control",
      entityId: row!.id,
      after: { ...row, lines: lines.length, stockLots: lotIds.filter(Boolean).length, photo: !!photo },
    });
    // HX-03 (audit v0.610) : une livraison non conforme (réserves ou refus) entre au registre des écarts et prévient les
    // responsables. Une correction ne rouvre rien pour un problème déjà suivi ; un nouveau problème ouvre le sien (C01-295).
    const known = !conform && replaced ? await receptionActions(tx, ctx, chain) : [];
    const before =
      old && !old.control.conform
        ? problemCodes(old.control, old.lines as Parameters<typeof problemCodes>[1], day)
        : null;
    const worse = !!before && [...problemCodes(data, lines, day)].some((p) => !before.has(p));
    const followed = replaced && known.length > 0 && (known.some((a) => !a.closedAt) || !replaced.conform) && !worse;
    if (!conform && !followed) {
      const bad = lines.flatMap((l, i) =>
        checks[i]!.conform ? [] : [`${l.label} (${checks[i]!.problems.join(", ") || "non conforme"})`],
      );
      const what = [
        ...bad,
        ...(data.vehicleClean === false ? ["véhicule sale"] : []),
        ...(data.problem ? [data.problem] : []),
      ].join(" ; ");
      await openCorrectiveActionTx(tx, {
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        source: "reception",
        sourceId: row!.id,
        dedupKey: `reception:${row!.id}`,
        title: `Livraison ${supplierName} : ${decisionLabel(data.decision).toLowerCase()}`,
        detail: `${phraseTapee(what || "Non-conformité constatée")} Action indiquée : ${phraseTapee(data.correctiveAction!)}`,
        detectedAt: replaced?.receivedAt ?? now,
        createdBy: ctx.userId,
      });
      const who = await membersWith(tx, ctx.organizationId, "haccp.manage", data.establishmentId, ctx.userId);
      await dispatchNotification(tx, ctx.organizationId, who, {
        category: "hygiene",
        kind: "ecart_ouvert",
        title: `Livraison non conforme : ${supplierName}`.slice(0, 200),
        body: `${decisionLabel(data.decision)} · ${data.correctiveAction}`.slice(0, 300),
        href: `/haccp/actions-correctives?e=${data.establishmentId}`,
        // Deux livraisons du même fournisseur refusées pour le même motif : deux alertes, pas un doublon (C16-209).
        sansDoublon: true,
      });
    }
    return row!;
  });
}

/**
 * Relie chaque ligne contrôlée (produit + DLC) au lot à date limite du stock, sans double saisie (K-155) :
 * - livraison d'une commande : le lot déjà créé par la réception de la commande (même produit, même date) est repris ;
 * - sinon, avec une quantité : le lot est créé ici (DLC, n° de lot, reçu aujourd'hui) et tracé.
 * Une ligne non conforme ne crée pas de lot (produit refusé ou isolé) ; une livraison refusée n'en crée aucun.
 */
async function linkReceptionLots(
  dbx: DB,
  ctx: AccessContext,
  establishmentId: string,
  purchaseOrderId: string | null,
  day: string,
  lines: {
    itemId: string | null;
    dlc: string | null;
    lotNumber: string | null;
    quantity: string | null;
    conform: boolean;
  }[],
  reuse: readonly (typeof schema.stockExpiryLots.$inferSelect)[] = [],
): Promise<(string | null)[]> {
  const L = schema.stockExpiryLots;
  const out: (string | null)[] = [];
  for (const l of lines) {
    if (!l.itemId || !l.dlc || !l.conform) {
      out.push(null);
      continue;
    }
    if (purchaseOrderId) {
      const [lot] = await dbx
        .select({ id: L.id })
        .from(L)
        .innerJoin(schema.purchaseOrderLines, eq(schema.purchaseOrderLines.id, L.orderLineId))
        .where(
          and(
            eq(L.organizationId, ctx.organizationId),
            eq(schema.purchaseOrderLines.orderId, purchaseOrderId),
            eq(L.itemId, l.itemId),
            eq(L.expiresOn, l.dlc),
          ),
        )
        .limit(1);
      if (lot) {
        out.push(lot.id);
        continue;
      }
    }
    const free = reuse.filter((r) => r.itemId === l.itemId && !out.includes(r.id));
    const same =
      free.find(
        (r) =>
          r.expiresOn === l.dlc &&
          (r.lotNumber ?? null) === (l.lotNumber ?? null) &&
          (!l.quantity || toDecimal(r.quantity).eq(toDecimal(l.quantity))),
      ) ??
      // C01-293 : lot déjà sorti du stock (écoulé, jeté) : corriger le contrôle ne le fait pas réapparaître.
      free.find((r) => r.closedAt && r.closedReason !== "erreur");
    if (same) {
      out.push(same.id);
      continue;
    }
    if (!l.quantity) {
      out.push(null);
      continue;
    }
    const { itemId, dlc, quantity } = l;
    const lot = await dbx.transaction(async (tx) => {
      const [lot] = await tx
        .insert(L)
        .values({
          organizationId: ctx.organizationId,
          establishmentId,
          itemId,
          kind: "dlc",
          expiresOn: dlc,
          receivedOn: day,
          quantity,
          lotNumber: l.lotNumber,
          createdBy: ctx.userId,
        })
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "stock.expiry_lot.create",
        entityType: "stock_expiry_lot",
        entityId: lot!.id,
        after: { ...lot, origin: "controle_reception_haccp" },
      });
      return lot;
    });
    out.push(lot!.id);
  }
  return out;
}

/** Lots encore ouverts (ou tous, `withClosed`) créés par ce contrôle (pas ceux d'une commande reçue dans Achats, qui ont leur propre suivi). */
async function controlOwnLots(tx: DB, ctx: AccessContext, controlId: string, withClosed = false) {
  const L = schema.stockExpiryLots,
    RL = schema.receptionControlLines;
  const ids = (
    await tx
      .select({ id: RL.stockLotId })
      .from(RL)
      .where(and(eq(RL.controlId, controlId), eq(RL.organizationId, ctx.organizationId), isNotNull(RL.stockLotId)))
  ).map((x) => x.id!);
  if (!ids.length) return [];
  return tx
    .select()
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        inArray(L.id, ids),
        isNull(L.orderLineId),
        withClosed ? undefined : isNull(L.closedAt),
      ),
    );
}

/** Contrôle annulé ou corrigé : ses lots mal saisis sortent des dates limites (motif « erreur »), jamais supprimés. */
async function closeOwnLots(tx: DB, ctx: AccessContext, lots: (typeof schema.stockExpiryLots.$inferSelect)[]) {
  const ids = lots.map((l) => l.id);
  await closeForSettledLotsTx(tx, ctx, ids, "contrôle à réception annulé ou corrigé");
  const L = schema.stockExpiryLots;
  for (const before of lots) {
    const [after] = await tx
      .update(L)
      .set({ closedReason: "erreur", closedAt: new Date(), closedBy: ctx.userId })
      .where(and(eq(L.id, before.id), isNull(L.closedAt)))
      .returning();
    if (after)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "stock.expiry_lot.close",
        entityType: "stock_expiry_lot",
        entityId: before.id,
        before,
        after: { ...after, origin: "controle_reception_annule_ou_corrige" },
      });
  }
}

/** Toutes les versions corrigées d'un même contrôle, de la plus récente à la première. */
async function receptionChain(tx: DB, ctx: AccessContext, id: string): Promise<string[]> {
  const RC = schema.receptionControls;
  const out: string[] = [];
  for (let cur: string | null = id; cur && !out.includes(cur);) {
    out.push(cur);
    const [p]: { prev: string | null }[] = await tx
      .select({ prev: RC.replacesId })
      .from(RC)
      .where(and(eq(RC.id, cur), eq(RC.organizationId, ctx.organizationId)));
    cur = p?.prev ?? null;
  }
  return out;
}

async function receptionActions(tx: DB, ctx: AccessContext, controlIds: string[]) {
  const CA = schema.haccpCorrectiveActions;
  return tx
    .select({ id: CA.id, closedAt: CA.closedAt })
    .from(CA)
    .where(
      and(eq(CA.organizationId, ctx.organizationId), eq(CA.source, "reception"), inArray(CA.sourceId, controlIds)),
    );
}

export async function cancelReceptionControl(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  const c = await getReceptionControl(ctx, id, dbx);
  if (c.control.cancelledAt) throw new HaccpError("Ce contrôle est déjà annulé.");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.receptionControls)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(schema.receptionControls.id, id), isNull(schema.receptionControls.cancelledAt)))
      .returning();
    if (!row) throw new HaccpError("Ce contrôle est déjà annulé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "reception_control.cancel",
      entityType: "reception_control",
      entityId: id,
      before: c.control,
      after: row,
    });
    await closeForCancelledSourceTx(tx, ctx, {
      source: "reception",
      sourceIds: await receptionChain(tx, ctx, id),
      why,
    });
    await closeOwnLots(tx, ctx, await controlOwnLots(tx, ctx, id));
  });
}
