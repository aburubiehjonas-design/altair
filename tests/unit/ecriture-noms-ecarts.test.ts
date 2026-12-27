// Audit 360°, chantier 11, tour 65 : ce que l'appli écrit devant un nom et pour un écart nul.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deLieu, deNom } from "@/lib/format/lieu";
import { Money, formatEcart, nombreSigne } from "@/lib/finance";

describe("« de » devant un nom", () => {
  it("s'élide devant une voyelle, pas devant « Ya », « Yo »", () => {
    expect(["Alex", "Épicerie", "ÉLODIE", "Œufs", "Yves", "Yvonne"].map(deNom)).toEqual([
      "d'Alex",
      "d'Épicerie",
      "d'ÉLODIE",
      "d'Œufs",
      "d'Yves",
      "d'Yvonne",
    ]);
    expect(["Yanis", "Hugo", "Le Grossiste", "3 fromages"].map(deNom)).toEqual([
      "de Yanis",
      "de Hugo",
      "de Le Grossiste",
      "de 3 fromages",
    ]);
  });
  it("un restaurant prend « du », « des », « d' », et « de Yuzu »", () => {
    expect(["Le Patio", "Les Halles", "Allard", "Yuzu"].map(deLieu)).toEqual([
      "du Patio",
      "des Halles",
      "d'Allard",
      "de Yuzu",
    ]);
  });
  it("aucune page ni aucun document n'écrit « de » ou « que » suivi directement d'un nom variable", () => {
    const NOM =
      /(?<![\w'’])(?:de|que) (?:\$\{|\{)[^{}`]*(?:\.(?:name|firstName|displayName|supplierName|employeeName|providerName|productLabel|position|organization|establishmentName|family)|\bsupplierName|\bposition)\}/;
    const fautes = ["src/app", "src/components", "src/lib"]
      .flatMap((d) => readdirSync(d, { recursive: true, encoding: "utf8" }).map((p) => join(d, p)))
      // IA.LTAIR a ses propres tournures ; les textes juridiques d'ALTAIR nomment une société fixe (EDITOR).
      .filter((p) => /\.tsx?$/.test(p) && !/ialtair/.test(p))
      .flatMap((p) =>
        readFileSync(p, "utf8")
          .split("\n")
          .filter((l) => NOM.test(l.replace(/EDITOR\.name/g, "EDITOR")))
          .map((l) => `${p} : ${l.trim().slice(0, 120)}`),
      );
    expect(fautes).toEqual([]);
  });
});

describe("écart nul", () => {
  it("s'écrit sans signe", () => {
    expect(formatEcart(Money.of("0.00"))).toMatch(/^0,00\s€$/);
    expect(formatEcart(Money.of("-0.004"))).toMatch(/^0,00\s€$/);
    expect(formatEcart(Money.of("12.5"))).toMatch(/^\+12,50\s€$/);
    expect(formatEcart(Money.of("-12.5"))).toMatch(/^−12,50\s€$/);
    expect(["0.0", "-0.0", "1.5", "-2"].map(nombreSigne)).toEqual(["0,0", "0,0", "+1,5", "−2"]);
  });
});

/** « Ajouter un Crème entière » : le genre d'un produit n'est pas connu (lecteur d'écran, tour 71). */
it("aucun article « un » devant un nom variable", () => {
  const fautes = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((p) => p.endsWith(".tsx"))
    .filter((p) => /(?:Ajouter|Retirer|Enlever|Supprimer) une? \$\{/.test(readFileSync(join("src", p), "utf8")));
  expect(fautes).toEqual([]);
});
