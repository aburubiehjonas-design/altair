import { describe, expect, it } from "vitest";
import { fromTreasury, type TreasuryView } from "@/lib/home/todo-treasury";

const base: TreasuryView = { today: "2026-12-25", threshold: "5000.00", breach: null, due: [] };
const o = { establishmentId: "e1", place: null };
const plain = (v: string) => v.replace(/[\u00a0\u202f]/g, " ");
const due = (kind: string, date: string, amount: string, overdue = false) => ({
  kind,
  date,
  amount,
  overdue,
  ref: `${kind}-${date}`,
});

describe("trésorerie dans « À faire » (C08-170)", () => {
  it("passage sous le seuil dans les deux semaines : urgent, avec le montant et la date", () => {
    const [t] = fromTreasury({ ...base, breach: { date: "2027-01-04", balance: "3120.40" } }, o);
    expect(t).toMatchObject({ level: "urgent", title: "Trésorerie bientôt sous votre seuil", href: "/banque?e=e1" });
    expect(plain(t!.detail)).toBe("3 120 € prévus le 04/01/2027, seuil 5 000 €");
    // Plus loin, la prévision bouge trop.
    expect(fromTreasury({ ...base, breach: { date: "2027-01-10", balance: "10.00" } }, o)).toEqual([]);
    const [zero] = fromTreasury({ ...base, threshold: "0", breach: { date: "2026-12-30", balance: "-250.00" } }, o);
    expect(zero!.title).toBe("Trésorerie bientôt négative");
    expect(zero!.detail).not.toContain("seuil");
  });
  it("TVA de la semaine : estimée, urgente deux jours avant", () => {
    const vat = (date: string) => fromTreasury({ ...base, due: [due("tva", date, "-1840.00")] }, o)[0];
    expect(vat("2026-12-30")).toMatchObject({ level: "semaine", title: "TVA à payer" });
    expect(plain(vat("2026-12-30")!.detail)).toBe("le 30/12/2026 · environ 1 840 €, montant exact dans Pennylane");
    expect(vat("2026-12-27")!.level).toBe("urgent");
    expect(vat("2027-01-15")).toBeUndefined();
  });
  it("factures client : relancées après trois jours de retard, additionnées ; rien pour les fournisseurs", () => {
    const [t, ...rest] = fromTreasury(
      {
        ...base,
        due: [
          due("client", "2026-12-10", "1200.00", true),
          due("client", "2026-12-15", "300.00", true),
          due("client", "2026-12-24", "999.00", true),
          due("fournisseur", "2026-12-01", "-500.00", true),
        ],
      },
      { ...o, place: "Café Fictif" },
    );
    expect(rest).toEqual([]);
    expect(t).toMatchObject({ title: "2 factures client à relancer", level: "semaine", date: "2026-12-10" });
    expect(plain(t!.detail)).toBe("1 500 € non encaissés · Café Fictif");
  });
});
