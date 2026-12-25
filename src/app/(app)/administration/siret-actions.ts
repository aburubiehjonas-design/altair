"use server";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DirectoryError, lookupCompanyForForm } from "@/lib/services/account/company-autofill";
import type { CompanyFacts } from "@/lib/structure/company-facts";
import { AddressDirectoryError, searchAddresses, type AddressKind } from "@/lib/structure/address-directory";
import type { AddressLookupState } from "@/app/(app)/equipe/actions";
import { asText } from "@/lib/web/action-args";

export type SiretLookupResult = { ok: true; facts: CompanyFacts } | { ok: false; error: string };

/** Fiche de l'annuaire public pour un SIRET ou un SIREN tapé (Structure et administration, Mentions employeur). */
export async function lookupSiretAction(raw: string): Promise<SiretLookupResult> {
  raw = asText(raw);
  const s = await requirePage();
  try {
    return { ok: true, facts: await lookupCompanyForForm(s.ctx, String(raw ?? "").slice(0, 30)) };
  } catch (e) {
    if (e instanceof DirectoryError) return { ok: false, error: e.message };
    if (e instanceof PermissionDeniedError)
      return { ok: false, error: "Votre accès ne permet pas de changer cette fiche. Demandez à la direction." };
    console.error("[siret]", e);
    return {
      ok: false,
      error: "Annuaire des entreprises indisponible pour le moment : remplissez la fiche à la main.",
    };
  }
}

/** Suggestions d'adresses (IGN / Base Adresse Nationale) pendant la saisie des fiches société et établissement. Seul le texte tapé est envoyé. */
export async function lookupStructureAddressAction(
  q: string,
  kind: AddressKind = "address",
): Promise<AddressLookupState> {
  q = asText(q);
  await requirePage("structure.manage");
  try {
    return {
      ok: true,
      results: await searchAddresses(String(q ?? ""), kind === "municipality" ? "municipality" : "address"),
    };
  } catch (e) {
    if (e instanceof AddressDirectoryError) return { ok: false, error: e.message };
    console.error("[structure] adresses", e);
    return { ok: false, error: "Suggestions indisponibles pour le moment : saisissez à la main." };
  }
}
