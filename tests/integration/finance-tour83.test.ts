import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultRules } from "@/lib/services/finance/bank";
import { savePlanItem } from "@/lib/services/finance/bank-tresorerie";
import { cashPosition, saveCashSettings } from "@/lib/services/finance/cash-position";
import { importSalesFile } from "@/lib/services/finance/sales";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { addDays } from "@/lib/reservations/rules";
import type { Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let co: { id: string };
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const list = (items: unknown[]) => res(200, { has_more: false, next_cursor: null, items });
type Tx = { date: string; label: string; amount: string };
let n = 0;
/** Restaurant relié à un faux Pennylane : 10 000 € en banque, ces opérations et ces factures fournisseurs. */
async function restaurant(txs: Tx[], invoices: Record<string, unknown>[] = []) {
  const e = (await createEstablishment(A.ctx, { companyId: co.id, name: `Essai ${++n}` })).id;
  const bank: Fetcher = async (url) => {
    const path = new URL(url).pathname.replace(/^.*\/v2/, "");
    if (path === "/me") return res(200, { company: { id: n, name: "Essai SAS" }, user: { first_name: "E" } });
    if (path === "/bank_accounts") return list([{ id: 1, name: "Compte", currency: "EUR", balance: "10000.00" }]);
    if (path === "/transactions")
      return list(txs.map((x, i) => ({ id: i + 1, bank_account: { id: 1 }, categories: [], ...x })));
    if (path === "/supplier_invoices") return list(invoices);
    if (path === "/customer_invoices") return list([]);
    return res(404, {});
  };
  expect((await savePennylaneToken(A.ctx, e, `pl_tour83_${n}_0123456789abcdef`, db, bank)).ok).toBe(true);
  return e;
}
const cards = (from: string, to: string): Tx[] => {
  const out: Tx[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, label: "REMISE CARTE", amount: "500.00" });
  return out;
};
const habitual = (p: Awaited<ReturnType<typeof cashPosition>>) =>
  p.due.filter((d) => d.kind === "habituel").map((d) => [d.date, d.amount]);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("tour83");
  co = await createCompany(A.ctx, { legalName: "Essai SAS" });
  await createDefaultRules(A.ctx);
});
afterAll(() => pool.end());

describe("trésorerie : rien d'oublié, rien compté deux fois (tour 83)", () => {
  it("une prime ponctuelle s'ajoute aux salaires au lieu de les effacer (C19-249)", async () => {
    const today = "2026-11-30";
    const e = await restaurant([
      ...cards("2026-09-01", "2026-11-29"),
      ...["09", "10", "11"].map((m) => ({ date: `2026-${m}-28`, label: "VIR SALAIRES", amount: "-3000.00" })),
    ]);
    expect((await cashPosition(A.ctx, e, today, 30)).figures.end.value).toBe("22000.00");
    const item = { establishmentId: e, label: "Prime", category: "salaires", direction: "out" as const };
    await savePlanItem(A.ctx, null, { ...item, amount: "500", startDate: "2026-12-20", recurrence: "once" });
    const p = await cashPosition(A.ctx, e, today, 30);
    expect(habitual(p)).toEqual([["2026-12-28", "-3000.00"]]);
    expect(p.figures.end.value).toBe("21500.00"); // 10 000 + 15 000 − 3 000 − 500
    // Un 13e mois le 20 s'ajoute au salaire du 28, et l'écran le dit (C19-258).
    await savePlanItem(A.ctx, null, { ...item, amount: "3000", startDate: "2026-12-20", recurrence: "once" });
    const q = await cashPosition(A.ctx, e, today, 30);
    expect(q.figures.end.value).toBe("18500.00");
    expect(q.planNotes.join()).toContain("s'ajoutent aux");
  });

  it("loyer trimestriel payé sur facture : seule la prochaine facture compte (C19-251)", async () => {
    const today = "2026-09-30";
    const invoice = (id: number, date: string, paid: boolean) => ({
      id,
      invoice_number: `L-${id}`,
      label: `SCI Mur L-${id}`,
      date,
      deadline: date,
      amount: "6000.00",
      currency_amount_before_tax: "5000.00",
      remaining_amount_with_tax: paid ? "0.00" : "6000.00",
      paid,
      payment_status: paid ? "fully_paid" : "to_be_paid",
      currency: "EUR",
    });
    const e = await restaurant(
      [
        ...cards("2026-07-20", "2026-09-29"),
        { date: "2026-04-01", label: "VIR LOYER", amount: "-6000.00" },
        { date: "2026-07-01", label: "VIR LOYER", amount: "-6000.00" },
      ],
      [invoice(1, "2026-04-01", true), invoice(2, "2026-07-01", true), invoice(3, "2026-10-01", false)],
    );
    const p = await cashPosition(A.ctx, e, today, 30);
    expect(habitual(p)).toEqual([]);
    expect(p.figures.end.value).toBe("19000.00"); // 10 000 + 15 000 − 6 000
    // Les opérations affichées restent celles des 90 derniers jours.
    expect(p.txs.some((t) => t.date < "2026-07-02")).toBe(false);
  });

  it("TVA prélevée avant le jour renseigné et cartes du jour déjà reçues : pas recomptées (C19-252, 253, 255)", async () => {
    const today = "2026-12-18";
    const base = cards("2026-10-01", "2026-12-17");
    const setup = async (more: Tx[]) => {
      const e = await restaurant([...base, ...more]);
      // 10 € de TVA collectée par jour en novembre, soit 300 €.
      const rows = ["date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement"];
      for (let d = "2026-11-01"; d < today; d = addDays(d, 1)) rows.push(`${d};${d};Cuisine;110,00;10;2;CB`);
      const file = { establishmentId: e, fileName: "c.csv", today, content: rows.join("\n") };
      expect((await importSalesFile(A.ctx, file)).ok).toBe(true);
      await saveCashSettings(A.ctx, e, { vatRegime: "monthly", vatDueDay: "20", alertThreshold: "" });
      return { est: e, ...(await cashPosition(A.ctx, e, today, 30)) };
    };
    const dueNow = (p: Awaited<ReturnType<typeof cashPosition>>) =>
      p.due.filter((d) => d.kind === "tva" && d.date === "2026-12-20").map((d) => d.amount);
    const open = await setup([]);
    expect(dueNow(open)).toEqual(["-300.00"]);
    expect(open.salesTotal).toBe("15000.00");
    // TVA saisie à la main dans Flux prévus, comme le guide le propose : comptée une fois, au montant saisi (C19-255).
    await savePlanItem(A.ctx, null, {
      establishmentId: open.est,
      label: "TVA de novembre",
      category: "impots_tva",
      direction: "out",
      amount: "280",
      startDate: "2026-12-21",
      recurrence: "once",
    });
    const typed = await cashPosition(A.ctx, open.est, today, 30);
    expect(dueNow(typed)).toEqual([]);
    expect(typed.vat[0]!.warnings.join(" ")).toContain("TVA déjà saisie dans Flux prévus le 21/12/2026");
    expect(Number(typed.figures.end.value) - Number(open.figures.end.value)).toBe(20);
    // Prélèvement de l'échéance d'avant, en retard : novembre reste à payer.
    const old = await setup([{ date: "2026-12-02", label: "PRLV DGFIP TVA1-102026-3310CA3", amount: "-900.00" }]);
    expect(dueNow(old)).toEqual(["-300.00"]);
    const paid = await setup([
      { date: today, label: "PRLV DGFIP TVA1-112026-3310CA3", amount: "-900.00" },
      { date: today, label: "REMISE CARTE", amount: "300.00" },
    ]);
    expect(paid.salesTotal).toBe("14700.00");
    expect(dueNow(paid)).toEqual([]);
    expect(paid.vat[0]!.warnings.join(" ")).toContain("TVA prélevée le 18/12/2026");
  });
});
