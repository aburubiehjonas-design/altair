import { describe, expect, it } from "vitest";
import { isFresh, treasuryAlertsToSend, treasuryText } from "@/lib/finance/treasury-reminders";

const today = "2027-03-10";
const none = { today, breach: null, due: [] };
const now = new Date("2027-03-10T09:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000);

describe("alertes de trésorerie à envoyer (C16-114)", () => {
  it("seuil dans les deux semaines, TVA dans la semaine, factures en retard d'au moins trois jours", () => {
    expect(treasuryAlertsToSend({ ...none, breach: { date: "2027-03-24" } }, [{ id: "a", daysLate: 2 }])).toEqual([]);
    const list = treasuryAlertsToSend(
      {
        today,
        breach: { date: "2027-03-23" },
        due: [
          { kind: "tva", date: "2027-03-17", overdue: false, ref: null },
          { kind: "client", date: "2027-03-08", overdue: true, ref: "c1" },
        ],
      },
      [
        { id: "a", daysLate: 3 },
        { id: "b", daysLate: 40 },
      ],
    );
    expect(list.map((a) => a.text)).toEqual([
      "Trésorerie prévue sous votre seuil le 23/03",
      "TVA à payer le 17/03",
      "2 factures fournisseur en retard de paiement",
    ]);
    expect(treasuryText(list, "Le Comptoir").title).toBe("Trésorerie : 3 points à voir au Comptoir");
  });
  it("jamais répétée sans rien de nouveau, ni deux fois dans la semaine", () => {
    const a = { topic: "fournisseur" as const, refs: ["a", "b"], text: "" };
    expect(isFresh(a, [], now)).toBe(true);
    expect(isFresh(a, [{ topic: "fournisseur", refs: ["a", "b"], at: ago(60) }], now)).toBe(false);
    expect(isFresh(a, [{ topic: "fournisseur", refs: ["a"], at: ago(2) }], now)).toBe(false);
    expect(isFresh(a, [{ topic: "fournisseur", refs: ["a"], at: ago(8) }], now)).toBe(true);
    const s = { topic: "seuil" as const, refs: [""], text: "" };
    expect(isFresh(s, [{ topic: "seuil", refs: [""], at: ago(20) }], now)).toBe(false);
    expect(isFresh(s, [{ topic: "seuil", refs: [""], at: ago(31) }], now)).toBe(true);
  });
});
