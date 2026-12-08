"use server";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DirectoryError, lookupCompanyForForm } from "@/lib/services/company-autofill";
import type { CompanyFacts } from "@/lib/structure/company-facts";

export type SiretLookupResult = { ok: true; facts: CompanyFacts } | { ok: false; error: string };

/** Fiche de l'annuaire public pour un SIRET ou un SIREN tapé (Structure et administration, Mentions employeur). */
export async function lookupSiretAction(raw: string): Promise<SiretLookupResult> {
  const s = await requirePage();
  try {
    return { ok: true, facts: await lookupCompanyForForm(s.ctx, String(raw ?? "").slice(0, 30)) };
  } catch (e) {
    if (e instanceof DirectoryError) return { ok: false, error: e.message };
    if (e instanceof PermissionDeniedError) return { ok: false, error: "Vous n'avez pas le droit de modifier cette fiche." };
    console.error("[siret]", e);
    return { ok: false, error: "Annuaire des entreprises indisponible pour le moment : remplissez la fiche à la main." };
  }
}
