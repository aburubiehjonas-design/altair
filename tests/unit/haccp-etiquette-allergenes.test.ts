import { describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { LABEL_FORMATS, allergensToCheck, type KitchenLabelIngredient } from "@/lib/haccp/kitchen-labels";
import { ALLERGENS, allergenLabel } from "@/lib/recipes/allergens";
import { renderKitchenLabelsPdf } from "@/lib/haccp/label-pdf";

/** C01-096 : une étiquette ne présente jamais comme sûre une liste d'allergènes que personne n'a vérifiée. */
const beurre: KitchenLabelIngredient = { name: "Beurre doux", allergens: ["lait"] };
const farine: KitchenLabelIngredient = { name: "Farine", allergens: [], toCheck: true };

async function text(
  format: string,
  kind: "production" | "temoin" | "ouverture",
  allergens: string[],
  ingredients: KitchenLabelIngredient[],
  allergenTraces: string[] = [],
) {
  const b = await renderKitchenLabelsPdf(
    [
      {
        kind,
        productLabel: "Sauce",
        lotNumber: "L1",
        supplierLot: null,
        producedAt: "01/12/2026 14:05",
        dlc: "2026-12-04",
        service: null,
        quantity: null,
        allergens,
        allergenTraces,
        ingredients,
        storageNote: null,
        establishment: "Brasserie",
        printedBy: "Max F.",
        copies: 1,
        qrUrl: null,
      },
    ],
    format as (typeof LABEL_FORMATS)[number]["code"],
  );
  const r = await extractText(await getDocumentProxy(new Uint8Array(b)), { mergePages: true });
  return r.text.replace(/\s+/g, " ");
}

describe("allergènes à vérifier", () => {
  it("un doute dans une sous-recette remonte ; une fiche sans ingrédient n'est jamais sûre", () => {
    expect(allergensToCheck([beurre])).toBe(false);
    expect(allergensToCheck([beurre, farine])).toBe(true);
    expect(allergensToCheck([beurre, { name: "Roux", allergens: [], parts: [beurre, farine] }])).toBe(true);
    expect(allergensToCheck([])).toBe(true);
  });
  it.each(LABEL_FORMATS.map((f) => f.code))("étiquette %s : le doute est imprimé, puis disparaît", async (format) => {
    for (const kind of ["production", "temoin"] as const) {
      expect(await text(format, kind, ["lait"], [beurre, farine])).toMatch(/Allergènes \((liste )?à vérifier\) :/);
      expect(await text(format, kind, [], [farine])).toContain("à vérifier, aucun déclaré");
      expect(await text(format, kind, ["lait"], [beurre])).not.toContain("à vérifier");
    }
    // C01-102 : les 14 allergènes tiennent, aucun ne disparaît en « ... » (même sur la petite étiquette).
    const all = ALLERGENS.map((a) => a.code);
    const full = await text(format, "production", all, [beurre, farine]);
    for (const a of ALLERGENS) expect(full).toContain(allergenLabel(a.code).toUpperCase());
    expect(full).not.toContain("...");
    expect(full).toContain("Préparé par Max F.");
    // CA01-05 : les traces sont imprimées, ou l'étiquette dit où les lire ; jamais coupées, jamais passées sous silence.
    const some = await text(format, "production", ["lait"], [beurre], ["soja", "sesame"]);
    expect(some).toMatch(/Traces (possibles )?: SOJA, SÉSAME/);
    const both = await text(format, "production", all, [beurre], all);
    expect(both).not.toContain("...");
    expect(both).toMatch(/Traces : voir fiche|MOLLUSQUES.*Traces.*MOLLUSQUES/);
    const long = Array.from({ length: 80 }, (_, i) => ({ ...beurre, name: `Ingrédient numéro ${i}` }));
    const busy = await text(format, "production", all, long);
    for (const a of ALLERGENS) expect(busy).toContain(allergenLabel(a.code).toUpperCase());
    expect(await text(format, "ouverture", ["lait"], [])).not.toContain("à vérifier");
  });
  // Contre-audit v0.1138 : « mollusques » manquait sur la petite étiquette quand tous les champs étaient longs.
  const kinds = ["production", "temoin", "ouverture", "decongelation"] as const;
  it.each(LABEL_FORMATS.flatMap((f) => kinds.map((k) => [f.code, k] as const)))(
    "étiquette %s, %s : 14 allergènes et tous les champs longs, aucun ne manque",
    async (format, kind) => {
      const all = ALLERGENS.map((a) => a.code);
      const qr = "https://exemple.test/haccp/tracabilite/lot?q=L261224-01";
      const b = await renderKitchenLabelsPdf(
        [
          {
            kind,
            productLabel: "Épaule d'agneau confite sept heures aux épices douces et légumes anciens rôtis au four",
            lotNumber: "L261224-01",
            supplierLot: "FOURNISSEUR-2026-000123456789",
            producedAt: "24/12/2026 14:05",
            dlc: "2026-12-26",
            service: "midi",
            quantity: "12 barquettes de 2,5 kg environ pour le banquet",
            originalDlc: "2026-12-31",
            originalDateKind: "dlc",
            allergens: all,
            allergenTraces: all,
            ingredients: [farine],
            storageNote: "À conserver entre 0 et 3 °C, en bas de la chambre froide positive, bien filmé",
            establishment: "Brasserie du Grand Boulevard",
            printedBy: "Maximilien-Alexandre F.",
            copies: 1,
            qrUrl: qr,
          },
        ],
        format,
      );
      const r = await extractText(await getDocumentProxy(new Uint8Array(b)), { mergePages: true });
      const out = r.text.replace(/\s+/g, " ");
      const contains = out.slice(out.indexOf("Allergènes")).split("Traces")[0]!;
      for (const a of ALLERGENS) expect(contains).toContain(allergenLabel(a.code).toUpperCase());
      expect(out).toMatch(/Traces/);
    },
  );
});
