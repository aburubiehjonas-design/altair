import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pluriel } from "@/lib/format/pluriel";

const page = (p: string) => readFileSync(`src/app/(app)/plateforme/${p}/page.tsx`, "utf8");

/** Tour 59 du chantier 14 : textes et chiffres lisibles sur téléphone (C14-178 à C14-183). */
describe("Admin ALTAIR sur téléphone", () => {
  it("Santé : une taille ne se coupe jamais entre le nombre et l'unité, le nom de table cède la place", () => {
    const src = page("base-de-donnees/sante");
    for (const cell of ["bytes(t.bytes)", "delta(t.week)", "delta(t.month)"])
      expect(src).toContain(`<td className="whitespace-nowrap text-right tabular-nums">{${cell}}</td>`);
    expect(src).toContain("<TableName name={t.table} role={roles[t.table]} />");
    const name = readFileSync("src/app/(app)/plateforme/base-de-donnees/table-name.tsx", "utf8");
    expect(name).toMatch(/className="[^"]*break-all[^"]*font-mono/);
  });

  it("Vitesse réelle : les trois mesures tiennent sur une ligne, chacune sous son nom", () => {
    const phone = page("vitesse").split("data-vitesse-telephone")[1]!.split("</ul>")[0]!;
    expect(phone).toContain("grid-cols-[1fr_auto_auto]");
    expect(phone).toMatch(/<dt>\{METRIC_LABEL\[m\]\}<\/dt>/);
  });

  it("Réseaux sociaux et Google : le bouton passe sous le texte au lieu de le serrer", () => {
    expect(page("notoriete/reseaux")).toMatch(/flex-col [^"]*sm:flex-row[^"]*">\s*<p[^>]*>\{insecables\(n\.bio\)\}/);
    expect(page("notoriete")).toMatch(/<li\s+key=\{a\.id\}\s+className="flex flex-col [^"]*sm:flex-row/);
  });

  it("Fiche d'une table : « 0 contrôle », « 2 contrôles »", () => {
    expect(page("base-de-donnees/[table]")).toContain('pluriel(t.checks.length, "contrôle")');
    expect(pluriel(0, "contrôle")).toBe("0 contrôle");
    expect(pluriel(2, "contrôle")).toBe("2 contrôles");
  });
});
