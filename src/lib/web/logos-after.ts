import { after } from "next/server";
import type { AccessContext } from "@/lib/auth/permissions";
import { withoutTenant } from "@/lib/db/tenant";
import { fetchSupplierLogos } from "@/lib/services/purchasing/supplier-import";

/**
 * Logos cherchés sur le site des fournisseurs importés, après la réponse (C10-188) : un site muet retenait plus d'une minute
 * le résultat d'un import déjà enregistré. `fetchSupplierLogos` contrôle le droit et se limite à la société du contexte (ADR-180).
 */
export function logosApresReponse(ctx: AccessContext, supplierIds: string[]) {
  if (!supplierIds.length) return;
  after(() =>
    withoutTenant(() => fetchSupplierLogos(ctx, supplierIds)).catch((e) => console.error("[fournisseurs] logos", e)),
  );
}
