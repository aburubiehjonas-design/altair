/**
 * Températures relevées pendant la réception d'une commande (v0.250, demande du porteur 07/12/2026) : versées au registre
 * HACCP des contrôles à réception, rattachées à la commande, sans seconde saisie. Seules les lignes avec une température
 * relevée y entrent. Un problème d'emballage ou d'étiquette y entre aussi sans aucune température (C01-081). Une température au-dessus du seuil : contrôle « accepté avec réserves » et action corrective notée.
 */
import { pluriel } from "@/lib/format/pluriel";
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import type { ReceptionCategory } from "@/lib/haccp/rules";
import { createReceptionControl, receptionLineCheck } from "@/lib/services/haccp/haccp-livraisons";
import { receivedWithOrder } from "@/lib/services/haccp/haccp-alerts";
import { recordTrace } from "@/lib/services/haccp/haccp-trace";

export type ReceptionTemperature = {
  lineId: string;
  category: ReceptionCategory;
  temperature: string;
  dlc?: string | null;
  lotNumber?: string | null;
};
/** Audit ChatGPT OPS-01 (v0.563) : ALTAIR n'écrit plus une action que personne n'a déclarée ; il dit ce qui reste à faire. */
export const TEMPERATURE_ACTION =
  "Température au-dessus du seuil à la livraison : décision à compléter selon le PMS (refus, isolement ou acceptation motivée).";

export const VISUAL_ACTION =
  "Emballage ou étiquette non conforme à la livraison : décision à compléter selon le PMS (refus, isolement ou acceptation motivée).";
export const VISUAL_PROBLEM = "Emballage ou étiquette non conforme, constaté à la réception de la commande";
export const DATE_ACTION =
  "Date limite dépassée à la livraison : décision à compléter selon le PMS (refus, isolement ou acceptation motivée).";

const REFUSED_NOTE = "Refusé à la livraison (quantité reçue : 0)";
/** Livraison gardée dont chaque produit non conforme a été refusé : rien de mauvais n'a été accepté (C01-399). */
export const badProductsRefused = (lines: readonly { conform: boolean; note: string | null }[]) => {
  const bad = lines.filter((l) => !l.conform);
  return bad.length > 0 && bad.every((l) => l.note === REFUSED_NOTE);
};

/**
 * Produits non conformes reçus avec une quantité 0 : le refus est déjà déclaré, le registre l'écrit au lieu de demander une
 * décision (C01-395). Null dès qu'un produit non conforme a été gardé. Rien de gardé sur toute la commande : livraison refusée.
 */
function refusedDecision(
  bad: { label: string; refused: boolean }[],
  nothingKept: boolean,
): { decision: "accepte_reserve" | "refuse"; action: string } | null {
  if (!bad.length || bad.some((b) => !b.refused)) return null;
  const names = [...new Set(bad.map((b) => b.label))];
  const shown = names.slice(0, 5).join(", ") + (names.length > 5 ? ` et ${pluriel(names.length - 5, "autre")}` : "");
  return {
    decision: nothingKept ? "refuse" : "accepte_reserve",
    action: `Produit non conforme refusé à la livraison, quantité reçue 0 : ${shown}.`,
  };
}

export async function recordReceptionTemperatures(
  ctx: AccessContext,
  orderId: string,
  temps: ReceptionTemperature[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Contrôle visuel déclaré à la réception : « ok », « ko », ou null (non vérifié). */
  opts: {
    visual?: "ok" | "ko" | null;
    /** Note écrite sur chaque ligne de la commande : dit quel produit est abîmé. */
    notes?: Record<string, string>;
    /**
     * N° de lot notés sans température ni date limite (C01-386), retrouvés par la recherche d'un lot. Seuls, ils vont à la
     * traçabilité : un contrôle à réception ferait croire que la livraison a été vérifiée (CA01-10).
     */
    lots?: { lineId: string; lotNumber: string }[];
  } = {},
) {
  const visual = opts.visual ?? null;
  const lots = opts.lots ?? [];
  if ((!temps.length && !lots.length && visual !== "ko") || !hasPermission(ctx, "haccp.record")) return null;
  const O = schema.purchaseOrders,
    L = schema.purchaseOrderLines,
    I = schema.purchaseItems;
  const [o] = await dbx
    .select()
    .from(O)
    .where(and(eq(O.id, orderId), eq(O.organizationId, ctx.organizationId)));
  if (!o) return null;
  const lines = await dbx
    .select({ id: L.id, itemId: L.itemId, name: I.name, received: L.receivedQuantity })
    .from(L)
    .innerJoin(I, eq(I.id, L.itemId))
    .where(eq(L.orderId, orderId));
  const byId = new Map(lines.map((l) => [l.id, l]));
  const refused = (l: { received: string | null }) => l.received !== null && !/[1-9]/.test(l.received);
  const measured = temps
    .filter((t) => byId.has(t.lineId))
    .map((t) => ({
      itemId: byId.get(t.lineId)!.itemId,
      label: byId.get(t.lineId)!.name,
      category: t.category,
      temperature: t.temperature,
      dlc: t.dlc || null,
      lotNumber: t.lotNumber || null,
      // Non vérifié : enregistré « sans problème constaté », et le commentaire dit que rien n'a été regardé.
      packagingOk: visual !== "ko",
      labelOk: visual !== "ko",
      ...(refused(byId.get(t.lineId)!) ? { note: REFUSED_NOTE } : {}),
    }));
  // Sans seuil : la catégorie du produit réclamerait une température que personne n'a relevée.
  const traced = lots
    .filter((l) => byId.has(l.lineId))
    .map((l) => ({
      itemId: byId.get(l.lineId)!.itemId,
      label: byId.get(l.lineId)!.name,
      category: "autres" as const,
      temperature: null,
      dlc: null,
      lotNumber: l.lotNumber,
      note: "N° de lot noté, température non relevée",
    }));
  if (!measured.length && visual !== "ko") {
    await dbx.transaction(async (tx) => {
      const [sup] = await tx
        .select({ name: schema.suppliers.name })
        .from(schema.suppliers)
        .where(and(eq(schema.suppliers.id, o.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
      for (const t of traced)
        await recordTrace(
          ctx,
          {
            establishmentId: o.establishmentId,
            itemId: t.itemId,
            productLabel: t.label.slice(0, 160),
            supplierName: sup?.name.slice(0, 120),
            usage: "reception",
            lotNumber: t.lotNumber,
            comment: receivedWithOrder(o.number ?? "sans numéro"),
          },
          null,
          tx,
          now,
        );
    });
    return null;
  }
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
  const noted = lines.flatMap((l) => {
    const note = opts.notes?.[l.id]?.trim();
    return note ? [`${l.name} (${note})`] : [];
  });
  const checked = measured.map((r) => ({
    label: r.label,
    refused: "note" in r,
    problems: receptionLineCheck({ ...r, temperature: r.temperature.replace(",", ".") }, day).problems,
  }));
  const problems = new Set(checked.flatMap((r) => r.problems));
  const nothingKept = lines.every(refused);
  // Emballage abîmé : déclaré pour toute la livraison, on ne sait pas de quel produit il s'agit s'il en reste un.
  const refusal =
    visual === "ko" && !nothingKept
      ? null
      : refusedDecision(
          visual === "ko"
            ? lines.map((l) => ({ label: l.name, refused: true }))
            : checked.filter((r) => r.problems.length),
          nothingKept,
        );
  const action = refusal
    ? refusal.action
    : problems.has("température trop élevée")
      ? TEMPERATURE_ACTION
      : visual === "ko"
        ? VISUAL_ACTION
        : problems.has("DLC dépassée")
          ? DATE_ACTION
          : null;
  return createReceptionControl(
    ctx,
    {
      establishmentId: o.establishmentId,
      supplierId: o.supplierId,
      purchaseOrderId: o.id,
      deliveryNote: o.deliveryNoteNumber,
      decision: refusal?.decision ?? (action ? "accepte_reserve" : "accepte"),
      correctiveAction: action,
      ...(visual === "ko"
        ? { declaredConform: false, problem: [VISUAL_PROBLEM, ...noted].join(" ; ").slice(0, 1000) }
        : {}),
      comment: `Relevé pendant la réception de la commande. Emballages et étiquettes : ${
        visual === "ok" ? "vérifiés, intacts et lisibles" : visual === "ko" ? "problème constaté" : "non vérifiés"
      }.`,
      lines: [...measured, ...traced],
    },
    now,
    dbx,
  );
}
