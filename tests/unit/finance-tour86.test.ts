import { describe, expect, it } from "vitest";
import { balanceGap, computeSig, type TrialBalanceLine } from "@/lib/finance";
import { readBooksRevenue, readTrialBalance } from "@/lib/pennylane/trial-balance";
import type { Fetcher } from "@/lib/pennylane/client";

const TOKEN = "pl_test_0123456789abcdefWXYZ";
const reply =
  (items: unknown[], more = false): Fetcher =>
  async () => ({
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify({ has_more: more, next_cursor: more ? "x" : null, items }),
  });
const ventes = { number: "706000", label: "Ventes", debits: "0.00", credits: "1000.00" };
const MONTH = { from: "2026-11-01", to: "2026-11-30" };

describe("chiffres du comptable", () => {
  it("un montant illisible arrête la lecture au lieu de faire disparaître le compte (C19-260)", async () => {
    const bad = [ventes, { number: "641000", label: "Salaires", debits: "4 000,00", credits: "0.00" }];
    await expect(readTrialBalance(TOKEN, MONTH, reply(bad))).rejects.toThrow("compte 641000");
    const books = await readBooksRevenue(TOKEN, ["2026-11"], reply(bad));
    expect([books.months, books.error]).toEqual([{}, "Montant illisible au compte 641000 : chiffres non calculés."]);
    // Une ligne sans numéro de compte (total, titre) reste ignorée.
    expect((await readTrialBalance(TOKEN, MONTH, reply([ventes, { label: "Total" }, null]))).lines).toHaveLength(1);
  });
  it("une balance trop longue ne donne pas un chiffre d'affaires partiel (C19-260)", async () => {
    const books = await readBooksRevenue(TOKEN, ["2026-11"], reply([ventes], true));
    expect([books.months, books.error]).toEqual([{}, "Balance trop longue : lue en partie seulement."]);
  });
  it("écart entre débits et crédits ; la balance de démonstration tombe juste", async () => {
    const L = (number: string, debits: string, credits: string): TrialBalanceLine => ({
      number,
      label: "",
      debits,
      credits,
    });
    expect(balanceGap([L("706000", "0", "1000.10"), L("512000", "1000.10", "0")])).toBe("0.00");
    expect(balanceGap([L("706000", "0", "1000.10"), L("512000", "900", "0")])).toBe("100.10");
    process.env.ALTAIR_PENNYLANE_TRANSPORT = "mock";
    const demo = await readTrialBalance(TOKEN, { from: "2099-01-01", to: "2099-12-31" });
    expect(balanceGap(demo.lines)).toBe("0.00");
  });
  it("chaque compte de charges et de produits compte une fois, et une seule, dans le résultat net", () => {
    for (let n = 600; n < 800; n++)
      for (const suffix of ["", "1", "2", "3", "7", "9"]) {
        const number = `${n}${suffix}`;
        const s = computeSig([{ number, label: "", debits: "30.00", credits: "130.00" }]);
        expect([number, s.resultatNet]).toEqual([number, "100.00"]);
        expect([number, s.chiffreAffaires]).toEqual([number, number.startsWith("70") ? "100.00" : "0.00"]);
      }
  });
});
