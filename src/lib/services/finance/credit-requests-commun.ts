import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { D, Money } from "@/lib/finance";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

export class CreditRequestError extends DomainError {}

/** Commentaire d'une demande préparée toute seule à la réception : une note pour l'équipe, jamais écrite au fournisseur. */
export const AUTO_CREDIT_COMMENT = "Créée automatiquement à la réception : écarts entre la livraison et la commande.";
/** Commentaire à montrer au fournisseur (e-mail et PDF), ou null. */
export const supplierComment = (comment: string | null) => (comment === AUTO_CREDIT_COMMENT ? null : comment);

export type CreditStatus = "open" | "sent" | "partial" | "accepted" | "refused" | "cancelled";
export const CREDIT_STATUS_LABELS: Record<CreditStatus, string> = {
  open: "À envoyer",
  sent: "Envoyée",
  partial: "Avoir partiel reçu",
  accepted: "Avoir reçu",
  refused: "Refusée",
  cancelled: "Annulée",
};
export const CREDIT_REASONS = [
  { code: "manquant", label: "Produit manquant" },
  { code: "abime", label: "Produit abîmé" },
  { code: "non_conforme", label: "Non conforme à la commande" },
  { code: "erreur_prix", label: "Erreur de prix" },
  { code: "erreur_quantite", label: "Erreur de quantité facturée" },
  { code: "dlc_courte", label: "Date limite trop courte" },
  { code: "autre", label: "Autre" },
] as const;
export type CreditReason = (typeof CREDIT_REASONS)[number]["code"];
export const creditReasonLabel = (code: string) => CREDIT_REASONS.find((r) => r.code === code)?.label ?? code;

export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const parisDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
export const today = () => parisDate(new Date());
export const num = (label: string, scale: number) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine(pasTropGrand, tropGrand(label))
    .refine((v) => new RegExp(`^\\d{1,13}(\\.\\d{1,${scale}})?$`).test(v), `${label} invalide`)
    .refine((v) => !/^\d{1,13}(\.\d+)?$/.test(v) || new D(v).gt(0), `${label} : doit être supérieur à 0`);
export const optUuid = (msg: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), msg);

const decimalText = (v: unknown) => typedNumber(typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
/**
 * Erreur de prix (v0.250, demande du porteur : « prix mercuriale, prix du BL et automatiquement le calcul de la différence ») :
 * avec les deux prix, le prix unitaire réclamé est leur différence, calculée ici (le prix saisi est ignoré). Un prix du BL
 * qui ne dépasse pas la mercuriale est refusé ; sans les deux prix (ou pour un autre motif), la ligne garde son prix saisi.
 */
export function priceGapLine(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const l = raw as Record<string, unknown>;
  const e = decimalText(l.expectedUnitPriceHt),
    d = decimalText(l.deliveredUnitPriceHt);
  const ok = (v: string) => /^\d{1,13}(\.\d{1,6})?$/.test(v);
  if (l.reason !== "erreur_prix" || !e || !d) return { ...l, expectedUnitPriceHt: null, deliveredUnitPriceHt: null };
  if (!ok(e) || !ok(d)) return { ...l, unitPriceHt: "x", expectedUnitPriceHt: null, deliveredUnitPriceHt: null };
  const gap = new D(d).minus(e);
  if (gap.lte(0)) return { ...l, unitPriceHt: "0", expectedUnitPriceHt: null, deliveredUnitPriceHt: null };
  return {
    ...l,
    unitPriceHt: gap.toFixed(),
    expectedUnitPriceHt: new D(e).toFixed(6),
    deliveredUnitPriceHt: new D(d).toFixed(6),
  };
}

/** Montant d'une ligne : quantité × prix unitaire HT, arrondi au centime. */
export const creditLineAmount = (quantity: string, unitPriceHt: string) =>
  Money.of(new D(quantity).times(unitPriceHt)).round();

export async function loadRequest(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) return null;
  const [r] = await dbx
    .select()
    .from(schema.creditRequests)
    .where(and(eq(schema.creditRequests.id, id), eq(schema.creditRequests.organizationId, ctx.organizationId)));
  if (!r) return null;
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}
export const CHANGED_MEANWHILE =
  "La demande d'avoir vient d'être modifiée (envoyée, soldée ou annulée) : rechargez la page.";
export async function mustLoad(ctx: AccessContext, id: string, dbx: DB, allowed: CreditStatus[]) {
  const r = await loadRequest(ctx, id, dbx);
  if (!r) throw new CreditRequestError("Demande d'avoir introuvable.", { code: "introuvable" });
  if (!allowed.includes(r.status as CreditStatus))
    throw new CreditRequestError(
      `Action impossible : demande ${CREDIT_STATUS_LABELS[r.status as CreditStatus].toLowerCase()}.`,
    );
  return r;
}

/** Reste à récupérer d'une demande : montant demandé moins les avoirs déjà reçus, jamais négatif. */
export function remainingOf(req: { status: string; totalHt: string; creditedHt: string | null }): Money {
  if (req.status !== "open" && req.status !== "sent" && req.status !== "partial") return Money.zero();
  const rest = Money.of(req.totalHt).sub(Money.of(req.creditedHt ?? "0"));
  return rest.isNegative() ? Money.zero() : rest;
}

export const fmt = (d: D) => d.toDecimalPlaces(4).toString().replace(".", ",");
