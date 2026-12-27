/** Finance, tour 98 : moyens de paiement écrits par la caisse (C19-310), rapprochements sûrs d'abord (C19-313). */
import { describe, expect, it } from "vitest";
import { CARD_METHOD, CASH_METHOD, VOUCHER_METHOD, paymentLabel } from "@/lib/finance/payment-kind";
import { classifiedTransactions } from "@/lib/services/finance/cash-position-mouvements";

const kind = (method: string) => {
  const m = paymentLabel(method);
  return [CARD_METHOD.test(m) && "carte", CASH_METHOD.test(m) && "especes", VOUCHER_METHOD.test(m) && "titre"].filter(
    Boolean,
  );
};

describe("moyens de paiement", () => {
  it.each([
    "CB",
    "Carte bancaire",
    "carte_bleue",
    "Visa",
    "MasterCard",
    "AMEX",
    "TPE 2",
    "Sans contact",
    "CB Restaurant",
  ])("%s : carte", (m) => expect(kind(m)).toEqual(["carte"]));
  it.each(["Espèces", "ESPECES", "Liquide", "Cash", "esp."])("%s : espèces", (m) =>
    expect(kind(m)).toEqual(["especes"]),
  );
  // Versés par leur émetteur, jamais dans la remise carte de la banque.
  it.each([
    "Titre restaurant",
    "Carte titre-restaurant",
    "Ticket Restaurant",
    "Carte restaurant",
    "CB TR",
    "Carte Swile",
    "Carte Edenred",
    "Chèque déjeuner",
  ])("%s : titre-restaurant, pas carte", (m) => expect(kind(m)).toEqual(["titre"]));
  it.each(["Carte cadeau", "Carte de fidélité", "Chèque", "Uber Eats", "Virement", "Avoir", ""])(
    "%s : ni carte ni espèces",
    (m) => expect(kind(m)).toEqual([]),
  );
});

describe("rapprochement des opérations de la banque", () => {
  type Args = Parameters<typeof classifiedTransactions>;
  const rec = (x: Record<string, unknown>) =>
    ({ label: null, number: null, dueDate: null, thirdParty: null, bankAccountRef: null, raw: {}, ...x }) as never;
  const lire = (plTx: never[], suppliers: never[], sales: Args[3] = []) => {
    const all = (() => true) as unknown as Args[5];
    const { txs } = classifiedTransactions(
      "2026-11-30",
      { banks: [], plTx, suppliers, customers: [] },
      [],
      sales,
      [],
      all,
    );
    return Object.fromEntries(
      txs.map((t) => [t.id, t.match?.kind === "invoice" ? t.match.invoice.ref : (t.match?.date ?? null)]),
    );
  };
  const facture = rec({
    externalId: "F1",
    number: "OR-88",
    thirdParty: "Orange",
    amount: "49.90",
    date: "2026-11-01",
    paymentStatus: "paid",
  });

  it("la facture va à l'opération qui la nomme, pas à celle du même montant passée la veille", () => {
    const autre = rec({ externalId: "autre", date: "2026-11-04", amount: "-49.90", label: "PRLV ASSURANCE" });
    const orange = rec({ externalId: "orange", date: "2026-11-05", amount: "-49.90", label: "PRLV ORANGE OR-88" });
    expect(lire([autre, orange], [facture])).toEqual({ autre: null, orange: "pl:F1" });
    // Seule, l'opération sans nom reste rapprochée, comme probable.
    expect(lire([autre], [facture])).toEqual({ autre: "pl:F1" });
  });
  it("une remise carte au montant exact garde sa journée, même après une remise nette de commission", () => {
    const remise = (id: string, date: string, amount: string) =>
      rec({ externalId: id, date, amount, label: "REMISE", raw: { categories: [{ label: "Ventes" }] } });
    const sales = [
      { date: "2026-11-06", card: "1000.00", cash: "0" },
      { date: "2026-11-07", card: "990.00", cash: "0" },
    ];
    const vu = lire([remise("nette", "2026-11-09", "985.00"), remise("exacte", "2026-11-10", "990.00")], [], sales);
    expect(vu).toEqual({ nette: "2026-11-06", exacte: "2026-11-07" });
  });
});
