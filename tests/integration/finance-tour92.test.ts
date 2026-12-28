/** Finance, tour 92 et 93 (C19-279 à C19-290) : suites d'une question d'argent, coût d'une plateforme, jours en perte, mois clôturés. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type Permission } from "@/lib/auth/permissions";
import { chargesWithoutSales } from "@/lib/finance";
import { pool } from "@/lib/db/pool";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment, listEstablishments } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { closePeriod } from "@/lib/services/finance/period-close";
import { getProfitBreakdown } from "@/lib/services/finance/profit";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { importSalesFile } from "@/lib/services/finance/sales";
import { saveFeeRule } from "@/lib/services/purchasing/fee-rules";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// Données fictives uniquement ; ALTAIR_PENNYLANE_TRANSPORT=mock : aucune requête vers Pennylane.
const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let lila: string;
let A: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const un = async (q: string, avant: Contexte | null = null, ctx = A.ctx) => {
  const r = await repondre(ctx, q, vue, avant, NOW);
  return { ...r.blocs[0]!, texte: plat(r.blocs[0]!.texte), contexte: r.contexte };
};

beforeAll(async () => {
  vi.stubEnv("ALTAIR_PENNYLANE_TRANSPORT", "mock");
  await resetTestDatabase();
  A = await makeTenant("Suites");
  const companyId = (await createCompany(A.ctx, { legalName: "Suites fictives SAS" })).id;
  const nino = (await createEstablishment(A.ctx, { companyId, name: "Chez Nino" })).id;
  lila = (await createEstablishment(A.ctx, { companyId, name: "Chez Lila" })).id;
  await savePennylaneToken(A.ctx, nino, "pl_test_0123456789abcdefWXYZ");
  // Novembre chez Lila : 28 bons jours à 1 000 € HT, deux jours à 100 € HT, dont une vente Uber Eats par jour les 1er et 2.
  const jours = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const ligne = (j: string, ref: string, ht: number, paiement: string) =>
    `vente;${j};12:00;${ref};Cuisine;${(ht * 11) / 10},00;10;${ht},00;${paiement}`;
  const content = [
    "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht;mode_paiement",
    ...jours.map((j, i) => ligne(j, `T${i}`, i === 9 || i === 19 ? 100 : 900, "CB")),
    ...jours.flatMap((j, i) => (i === 9 || i === 19 ? [] : [ligne(j, `U${i}`, 100, i < 2 ? "Uber Eats" : "CB")])),
  ].join("\n");
  const lu = await importSalesFile(A.ctx, { establishmentId: lila, fileName: "l.csv", content, today: "2026-12-24" });
  expect(lu.ok).toBe(true);
  for (const [category, amountHt] of [
    ["food", "8460"],
    ["payroll", "9000"],
    ["rent", "3000"],
  ] as const)
    await createExpense(A.ctx, {
      establishmentId: lila,
      category,
      label: "Charge fictive",
      amountHt,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      vatRate: "0",
      dataStatus: "real_unvalidated",
    });
  await saveFeeRule(A.ctx, null, {
    establishmentId: lila,
    kind: "plateforme",
    label: "Uber Eats",
    ratePct: "30",
    basis: "ttc",
    matchPayment: "uber",
    validFrom: "2026-01-01",
  });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pool.end();
});

describe("chiffres du comptable, en conversation", () => {
  it("garde l'EBE pour une autre période ou un autre restaurant", async () => {
    const debut = await un("Mon EBE de novembre chez Nino");
    expect(debut.portee).toBe("novembre 2026 · Chez Nino");
    const octobre = await un("et en octobre ?", debut.contexte);
    expect(octobre.titre).toBe("Excédent brut d'exploitation (EBE)");
    expect(octobre.portee).toBe("octobre 2026 · Chez Nino");
    expect((await un("et chez Nino ?", octobre.contexte)).portee).toBe("octobre 2026 · Chez Nino");
    expect((await un("et chez Lila ?", octobre.contexte)).texte).toBe(
      "Donnée manquante : Pennylane n'est pas relié pour Chez Lila.",
    );
    expect((await un("et le CA ?", debut.contexte)).titre).toBe("Chiffre d'affaires");
  });
});

describe("coût d'une plateforme", () => {
  it("estime la commission avec le taux noté, comme la page Commissions", async () => {
    const b = await un("Combien me prend Uber Eats ?");
    expect(b.texte).toBe("Environ 66,00 € HT de commission, pour 220,00 € de ventes Uber Eats.");
    expect([b.portee, b.certitude]).toEqual(["novembre 2026 · tous les établissements", "partielle"]);
    expect(b.aSavoir?.join(" ")).toContain("Aucun taux noté pour : Chez Nino.");
    expect((await un("et en octobre ?", b.contexte)).texte).toContain("Aucune vente Uber Eats n'est connue");
    expect((await un("et Deliveroo ?", b.contexte)).texte).toBe(
      "Donnée manquante : aucun taux Deliveroo n'est noté dans Commissions.",
    );
  });
  it("sans taux noté ou sans le droit Finance, aucun montant", async () => {
    expect((await un("Commission Deliveroo en novembre")).titre).toBe("Commission des plateformes");
    const ctx = { ...A.ctx, role: "manager" as const, permissions: new Set<Permission>(["ai.use", "sales.view"]) };
    expect((await un("Combien me prend Uber Eats ?", null, ctx)).texte).not.toMatch(/\d/);
  });
});

describe("jours en perte", () => {
  it("les compte et les nomme", async () => {
    // Marchandises 30 % du CA, 400 € de personnel et de loyer par jour : 100 × 0,7 − 400 = −330 € les deux jours faibles.
    const b = await un("Combien de jours j'ai perdu de l'argent en novembre chez Lila ?");
    expect(b.texte).toBe("2 jours en perte sur 30 jours de vente, pour 660,00 € en tout.");
    // Sans restaurant nommé : celui dont le chiffre d'affaires vient du comptable, au mois, n'ajoute pas ses seules charges.
    const tous = await un("Combien de jours j'ai perdu de l'argent en novembre ?");
    expect([tous.texte, tous.aSavoir?.[0]]).toEqual([b.texte, "Sans ventes jour par jour, non compris : Chez Nino."]);
    const semaine = await un("Quel jour de la semaine je perds de l'argent ?");
    expect(semaine.texte).toContain("aucun jour de la semaine n'est en perte");
    expect(semaine.aSavoir?.[0]).toContain("Chez Nino");
    expect(b.tableau?.lignes.map((l) => l.map(plat))).toEqual([
      ["Mardi 10/11/2026", "100,00 €", "−330,00 €"],
      ["Vendredi 20/11/2026", "100,00 €", "−330,00 €"],
    ]);
    expect((await un("Combien de jours à perte cette année chez Lila ?")).texte).toContain("2 jours en perte sur 30");
    expect((await un("Combien de jours à perte en octobre chez Lila ?")).certitude).toBe("absente");
  });
  it("« journées en perte », jours avec un gain, et la suite sur un autre mois (CA19-243)", async () => {
    const b = await un("Combien de journées en perte au mois de novembre chez Lila ?");
    expect(b.texte).toBe("2 jours en perte sur 30 jours de vente, pour 660,00 € en tout.");
    const gain = await un("Combien de jours j'ai gagné de l'argent en novembre chez Lila ?");
    // 28 bons jours à 1 000 × 0,7 − 400 = 300 €, moins 66 € de commission Uber Eats.
    expect(gain.texte).toBe("28 jours avec un gain sur 30 jours de vente, pour 8 334,00 € en tout.");
    expect((await un("Combien de jours rentables en novembre chez Lila ?")).texte).toBe(gain.texte);
    expect((await un("et en octobre ?", gain.contexte)).titre).toBe("Jours avec un gain");
    expect((await un("et en octobre ?", b.contexte)).titre).toBe("Jours en perte");
  });
  it("le jour où j'ai perdu ou gagné le plus, et non la meilleure journée de ventes (CA19-241)", async () => {
    const pire =
      /^Le jour où vous avez perdu le plus : mardi 10\/11\/2026, 330,00 € de perte estimée\. 2 jours en perte/;
    expect((await un("Quel jour de novembre j'ai perdu le plus chez Lila ?")).texte).toMatch(pire);
    expect((await un("Quel jour j'ai perdu le plus d'argent en novembre ?")).texte).toMatch(pire);
    expect((await un("Quel jour de novembre on a gagné le plus ?")).texte).toMatch(
      /^Le jour où vous avez gagné le plus : /,
    );
    // Le jour de la semaine reste une moyenne.
    expect((await un("Quel jour de la semaine je perds le plus ?")).titre).toContain("jour par jour de la semaine");
  });
});

describe("page Bénéfice par jour", () => {
  it("dit que le chiffre d'affaires du comptable n'est que dans le total", async () => {
    const ids = (await listEstablishments(A.ctx)).map((r) => r.e.id);
    const lire = async (sites: string[], granularity: "day" | "month") => {
      const b = await getProfitBreakdown(
        A.ctx,
        sites,
        { from: "2026-11-01", to: "2026-11-30" },
        { granularity, compare: "none" },
      );
      return chargesWithoutSales(b.rows, b.total.line, granularity);
    };
    expect(plat((await lire(ids, "day"))!)).toBe(
      "37 200,00 € de ventes viennent du comptable, au mois : comptées dans le total seulement. Le bénéfice de chaque jour est donc trop bas.",
    );
    expect(await lire(ids, "month")).toBeNull();
    expect(await lire([lila], "day")).toBeNull();
  });
});

describe("autres questions", () => {
  it("la TVA d'un autre taux, à la suite", async () => {
    const debut = await un("TVA de novembre");
    expect((await un("et à 10 % ?", debut.contexte)).texte).toContain("2 820,00 € de TVA à 10 %");
    expect((await un("TVA à 10 % à payer en novembre")).aSavoir?.[0]).toContain("tous taux ensemble");
  });
  it.each([
    ["Mon ratio masse salariale plus matière en novembre", "Prime cost"],
    ["Quel est mon plus gros client débiteur ?", "Factures de vos clients"],
    ["Mon prix de revient par couvert en novembre", "Charges"],
  ])("« %s » : %s", async (q, titre) => {
    expect((await un(q)).titre).toBe(titre);
  });
});

describe("mois clôturés", () => {
  it("dit l'état de chaque mois, jamais celui d'un mois en cours", async () => {
    expect((await un("Quel mois est clôturé ?")).texte).toBe("Aucun mois clôturé.");
    await closePeriod(A.ctx, { establishmentId: lila, month: "2026-10", today: "2026-12-24" });
    const b = await un("Est-ce que novembre est clôturé ?");
    expect(b.texte).toBe("Novembre 2026 n'est pas clôturé.");
    const octobre = await un("et octobre ?", b.contexte);
    expect(octobre.texte).toContain("Chez Lila : octobre 2026 est clôturé.");
    expect(octobre.texte).toContain("Chez Nino : octobre 2026 n'est pas clôturé.");
    expect((await un("et chez Lila ?", octobre.contexte)).texte).toBe("Octobre 2026 est clôturé.");
    expect((await un("Dernier mois clôturé chez Lila")).texte).toBe("Dernier mois clôturé, octobre 2026.");
    expect((await un("Décembre est clôturé ?")).texte).toContain("n'est pas terminé");
    const ctx = { ...A.ctx, role: "manager" as const, permissions: new Set<Permission>(["ai.use", "sales.view"]) };
    expect((await un("Octobre est clôturé ?", null, ctx)).titre).not.toBe("Mois clôturés");
  });
});

describe("suites qui gardent la question d'avant", () => {
  it("les charges fixes d'un autre mois", async () => {
    const debut = await un("Mes charges fixes de novembre chez Lila");
    const suite = await un("et en octobre ?", debut.contexte);
    expect([debut.titre, suite.titre]).toEqual(["Charges fixes", "Charges fixes"]);
    expect((await un("et le mois d'avant ?", debut.contexte)).titre).toBe("Charges fixes");
  });
  it("le 13 du même mois, et les mêmes dates un an plus tôt", async () => {
    const debut = await un("Combien j'ai fait le 10 novembre ?");
    expect((await un("et le 11 ?", debut.contexte)).texte).toContain("11/11/2026");
    const hier = await un("Combien j'ai fait hier ?");
    expect((await un("et le 28 ?", hier.contexte)).texte).toContain("28/11/2026");
    const mois = await un("CA de janvier à mars");
    expect((await un("et l'an dernier ?", mois.contexte)).portee).toContain("mars 2025");
  });
  it("sans Pennylane relié, le chiffre du comptable manque et l'estimation ne le remplace pas (CA19-242)", async () => {
    for (const q of [
      "C'est quoi le résultat net de mon comptable chez Lila ?",
      "Mon résultat net comptable chez Lila",
    ]) {
      const b = await un(q);
      expect(b.texte).toMatch(/^Donnée manquante : Pennylane n'est pas relié pour Chez Lila\. Le résultat net/);
      expect(b.texte).not.toMatch(/\d/);
    }
  });
  it("le résultat net du comptable, et non l'estimation", async () => {
    const b = await un("Mon résultat net comptable en novembre");
    expect([b.titre, b.certitude]).toEqual(["Résultat net du comptable", "partielle"]);
    expect((await un("et en octobre ?", b.contexte)).titre).toBe("Résultat net du comptable");
    // Une estimation aussi, après l'impôt depuis C19-437 : jamais celui du comptable.
    expect((await un("Mon résultat net de novembre")).titre).toBe("Bénéfice après impôt estimé");
  });
  it("ce qui manque pour le seuil n'est pas l'objectif du mois", async () => {
    expect((await un("Combien il me manque pour atteindre le seuil ce mois-ci ?")).titre).toBe("Seuil de rentabilité");
  });
});
