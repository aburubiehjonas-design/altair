import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance/money";
import { creditNoteKey, settleCredit } from "@/lib/purchasing/credit-settlement";

const m = (v: string) => Money.of(v);
const s = (requested: string, received: string[], sent = true, waived = false) =>
  settleCredit({ requestedHt: m(requested), receivedHt: received.map(m), sent, settledByDecision: waived });

describe("Solde d'une demande d'avoir", () => {
  it("sans avoir : à envoyer ou envoyée", () => {
    expect(s("30", [], false).status).toBe("open");
    expect(s("30", []).status).toBe("sent");
  });
  it("avoir partiel : reste ouvert avec le reste exact au centime", () => {
    const r = s("30", ["10", "9.99"]);
    expect([r.status, r.receivedHt.toFixed(), r.remainingHt.toFixed(), r.overHt.toFixed()]).toEqual([
      "partial",
      "19.99",
      "10.01",
      "0.00",
    ]);
  });
  it("couvert entièrement : soldé ; au-delà : soldé mais signalé", () => {
    expect(s("30", ["30"]).status).toBe("accepted");
    const over = s("30", ["25", "10"]);
    expect([over.status, over.remainingHt.toFixed(), over.overHt.toFixed()]).toEqual(["accepted", "0.00", "5.00"]);
  });
  it("reste abandonné par décision : soldé, mais le reste reste connu", () => {
    const r = s("30", ["25"], true, true);
    expect([r.status, r.remainingHt.toFixed()]).toEqual(["accepted", "5.00"]);
  });
  it("décision sans avoir reçu : rien n'est soldé", () => {
    expect(s("30", [], true, true).status).toBe("sent");
  });
  it("numéro d'avoir normalisé pour repérer les doublons", () => {
    expect(creditNoteKey("AV 100")).toBe(creditNoteKey("av-100"));
    expect(creditNoteKey("Avoir n°É12")).toBe("avoirne12");
    expect(creditNoteKey("AV-100")).not.toBe(creditNoteKey("AV-1000"));
  });
});
