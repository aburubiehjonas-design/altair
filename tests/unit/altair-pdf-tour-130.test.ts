import { describe, expect, it } from "vitest";
import { checkFinancialText } from "@/lib/pdf-engine/finance-check";
import { footOf } from "@/lib/pdf-engine/scan-words";

const FOOT = "Total HT 100,00\nTVA 20 % 20,00\nTotal TTC 120,00";
const check = (rows: string) => checkFinancialText(`Facture du 12/03/2026\n${rows}\n${FOOT}`);
const said = (rows: string) => check(rows).findings.filter((f) => f.status !== "ok");

describe("Tour 130 : une facture juste n'est pas dite fausse", () => {
  it("un forfait sans quantité ni prix compte dans la somme des lignes", () => {
    expect(check("Farine T55 3 20,00 60,00\nMain d'oeuvre 40,00").verdict).toBe("ok");
    expect(check("Farine T55 3 20,00 60,00\nMain d'oeuvre 45,00").verdict).toBe("incoherent");
  });
  it.each([
    ["Sous-total epicerie 60,00", "160,00"],
    ["S/total épicerie 60,00", "160,00"],
    ["Sous-tota1 epicerie 60,00", "160,00"],
    ["Reste du 60,00", "160,00"],
    ["Report 100,00", "200,00"],
    ["A reporter 100,00", "200,00"],
    ["Solde antérieur 250,00", "350,00"],
    ["Poids total 45,20", "145,20"],
    ["dont écotaxe 1,20", "101,20"],
  ])("« %s » n'explique pas un total HT faux", (line, ht) => {
    const rows = `Farine T55 3 20,00 60,00\nRiz basmati 2 20,00 40,00\n${line}`;
    expect(checkFinancialText(`${rows}\nTotal HT ${ht}`).verdict).toBe("incoherent");
  });
  it("« Location reportage photo » est bien un forfait", () => {
    expect(check("Farine T55 3 20,00 60,00\nLocation reportage photo 40,00").verdict).toBe("ok");
  });
  it("un montant égal à tout ce qui précède, ou une partie seulement des forfaits, reste à vérifier", () => {
    const rows = "Farine T55 3 20,00 60,00\nRiz basmati 2 20,00 40,00";
    expect(checkFinancialText(`${rows}\nRepcrt 100,00\nTotal HT 200,00`).verdict).toBe("a_verifier");
    expect(checkFinancialText(`${rows}\nPose 30,00\nVisite 45,00\nTotal HT 130,00`).verdict).toBe("a_verifier");
    expect(checkFinancialText(`${rows}\nPose 30,00\nVisite 45,00\nTotal HT 175,00`).verdict).toBe("ok");
  });
  it("un montant écrit après le total HT n'entre pas dans la somme des lignes", () => {
    const rows = "Farine T55 3 20,00 60,00\nTotal HT 100,00\nMain d'oeuvre 40,00";
    expect(checkFinancialText(rows).verdict).toBe("incoherent");
  });
  it("une ligne à moitié lue est à vérifier, elle ne rend pas la facture fausse", () => {
    const rows = "Farine T55 3 20,00 60,00\nRiz basmati SL 20,00 40,00";
    expect(check(rows).verdict).toBe("a_verifier");
    expect(said(rows)[0]!.message).toContain("Quantité ou prix non lu");
  });
  it("une virgule perdue par la lecture est à relire", () => {
    const rows = "Farine T55 3 20,00 60,00\nRiz basmati 2 20,00 4000";
    expect(check(rows).verdict).toBe("a_verifier");
    expect(said(rows).map((f) => f.kind)).toEqual(["ligne", "total_ht"]);
  });
  it("une vraie erreur reste dite", () => {
    expect(check("Farine T55 3 20,00 60,00\nRiz basmati 2 20,00 50,00").verdict).toBe("incoherent");
  });
  it("reste rapide et court sur des milliers de forfaits", () => {
    const at = performance.now();
    const rows = Array.from({ length: 20_000 }, (_, i) => `Forfait nettoyage ${i % 90},50 7,00`).join("\n");
    const report = checkFinancialText(`Farine T55 3 20,00 60,00\n${rows}\nTotal HT 140 060,00`);
    expect(performance.now() - at).toBeLessThan(8000);
    expect(report.findings.find((f) => f.kind === "total_ht")!.message.length).toBeLessThan(400);
  });
  it("deux mots de la même ligne ont le même pied, jambage ou non", () => {
    const word = (text: string, y: number, h: number) => footOf({ text, box: { x: 0, y, w: 50, h } } as never);
    expect(Math.abs(word("Tomates", 100, 72) - word("Grappe", 100, 93))).toBeLessThan(1);
  });
});
