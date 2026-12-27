"use client";
/** Inscription : cases remplies par l'annuaire public des entreprises. */
import type { CompanyFacts } from "@/lib/structure/company-facts";
/** Champs remplis par l'annuaire public : identifiant HTML = nom du champ envoyé. */
export const FILL = {
  legalName: "companyName",
  legalForm: "legalForm",
  vatNumber: "vatNumber",
  registeredAddress: "registeredAddress",
  representativeName: "representativeName",
  representativeTitle: "representativeTitle",
  urssaf: "urssaf",
  tradeName: "establishmentName",
  addressLine: "addressLine",
  postalCode: "postalCode",
  city: "city",
  apeCode: "apeCode",
} as const;

const setIfEmpty = (id: string, v: string | null | undefined) => {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el || !v || el.value.trim()) return false;
  el.value = v;
  return true;
};

/** Remplit ce qui est vide ; `remplies` : cases à signaler « auto », `extra` : ce que le message ajoute. */
export function remplirDepuisAnnuaire(f: CompanyFacts): { remplies: Set<string>; extra: string[] } {
  const done = new Set<string>(
    Object.entries(FILL)
      .filter(([k]) => {
        const v =
          k === "representativeName"
            ? f.representative?.name
            : k === "representativeTitle"
              ? f.representative?.title
              : k === "tradeName"
                ? (f.tradeName ?? f.legalName)
                : f[k as keyof CompanyFacts];
        return typeof v === "string" && !!v;
      })
      .map(([, id]) => id),
  );
  const extra: string[] = [];
  if (f.idcc && setIfEmpty("idcc", f.idcc)) {
    done.add("idcc");
    extra.push("convention collective");
  }
  // Dirigeant personne physique : son prénom et son nom deviennent ceux du compte, si la personne ne les a pas encore tapés.
  const r = f.representative;
  if (r && !r.isCompany) {
    const [first, ...rest] = r.name.split(" ");
    const last = rest.join(" ");
    if (first && last && setIfEmpty("firstName", first)) done.add("firstName");
    const nice = last.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_m, p: string, c: string) => p + c.toUpperCase());
    if (last && setIfEmpty("lastName", nice)) {
      done.add("lastName");
      extra.push("prénom et nom");
    }
  }
  return { remplies: done, extra };
}
