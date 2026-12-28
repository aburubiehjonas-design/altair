/** Offres fournisseurs : erreur, natures de prix et types partagés. */
import { eq } from "drizzle-orm";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";

export class SupplierOfferError extends DomainError {}

export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Nature d'un prix d'offre (lot 2 de l'audit Achats du 20/12/2026). */
export const PRICE_KINDS = ["tarif", "promotion", "negocie", "correction"] as const;
export type PriceKind = (typeof PRICE_KINDS)[number];
export const PRICE_KIND_LABELS: Record<PriceKind, string> = {
  tarif: "tarif",
  promotion: "promotion",
  negocie: "prix négocié",
  correction: "correction",
};

export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

export async function orgIsDemo(ctx: AccessContext, dbx: DB) {
  const [o] = await dbx
    .select({ d: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return !!o?.d;
}

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export type OfferRow = typeof schema.supplierOffers.$inferSelect;
