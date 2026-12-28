/** Finance, tour 90 (C19-268 à C19-273) : IA.LTAIR lit l'EBE, les intérêts et les emprunts chez le comptable. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { type Permission } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { type CompanyLoans } from "@/lib/services/finance/accounting-balance";
import { blocEmprunts } from "@/lib/services/steering/ialtair-comptable";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// Données fictives uniquement ; ALTAIR_PENNYLANE_TRANSPORT=mock : aucune requête vers Pennylane.
const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let relie: Tenant, seul: Tenant;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const un = async (t: Tenant, q: string, ctx = t.ctx) => (await repondre(ctx, q, vue, null, NOW)).blocs[0]!;

beforeAll(async () => {
  vi.stubEnv("ALTAIR_PENNYLANE_TRANSPORT", "mock");
  await resetTestDatabase();
  relie = await makeTenant("Relie");
  seul = await makeTenant("Seul");
  for (const t of [relie, seul]) {
    const companyId = (await createCompany(t.ctx, { legalName: "Bistrot fictif SAS" })).id;
    const id = (await createEstablishment(t.ctx, { companyId, name: "Bistrot fictif" })).id;
    if (t === relie) await savePennylaneToken(t.ctx, id, "pl_test_0123456789abcdefWXYZ");
    else {
      await createEstablishment(t.ctx, { companyId, name: "Tout neuf" });
      for (const [category, amountHt] of [
        ["franchise_royalties", "700"],
        ["marketing", "250"],
      ] as const)
        await createExpense(t.ctx, {
          establishmentId: id,
          category,
          label: "Charge fictive",
          amountHt,
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
          vatRate: "0",
          dataStatus: "real_unvalidated",
        });
      const jours = Array.from({ length: 440 }, (_, i) =>
        new Date(Date.UTC(2025, 9, 10 + i)).toISOString().slice(0, 10),
      );
      const content = [
        "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht",
        ...jours.map((j, i) => `vente;${j};12:00;T${i};Cuisine;1100,00;10;1000,00`),
      ].join("\n");
      const lu = await importSalesFile(t.ctx, { establishmentId: id, fileName: "v.csv", content, today: "2026-12-24" });
      expect(lu.ok).toBe(true);
    }
  }
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pool.end();
});

describe("chiffres du comptable", () => {
  it.each(["Quel est mon excédent brut d'exploitation ?", "Mon EBE de novembre", "Quelle est ma CAF ?"])(
    "« %s » : l'EBE de la balance, jamais présenté comme définitif",
    async (q) => {
      const b = await un(relie, q);
      expect(plat(b.texte)).toContain("Votre EBE est de 12 740,00 €");
      expect([b.portee, b.certitude]).toEqual(["novembre 2026 · Bistrot fictif", "partielle"]);
      expect(b.sources?.join()).toContain("Pennylane");
      expect(b.liens?.[0]?.href).toBe("/finance/comptable?from=2026-11-01&to=2026-11-30");
    },
  );

  it.each([
    "Combien je paie d'intérêts ?",
    "Combien d'intérêts sur mon crédit ?",
    "Mes intérêts bancaires cette année",
  ])("« %s » : les intérêts depuis le début de l'exercice, et non un salaire ni la banque", async (q) => {
    const b = await un(relie, q);
    expect(plat(b.texte)).toBe("320,00 € d'intérêts et de charges d'emprunt depuis le début de l'exercice.");
  });

  it("sans compte d'emprunt, ne parle pas d'une dette de 0 €", async () => {
    const b = await un(relie, "Combien je dois à la banque ?");
    expect(b.texte).toContain("Aucun compte d'emprunt dans la balance");
    expect(b.chiffres?.map((c) => c.figure.key)).toEqual(["loan_interest"]);
  });

  it("sans Pennylane ou sans le droit : aucun chiffre du comptable, et la page où le lire", async () => {
    expect((await un(seul, "Mon EBE de novembre")).titre).toBe("EBE, EBITDA et autofinancement");
    expect((await un(seul, "Combien je paie d'intérêts ?")).titre).toBe("Intérêts d'emprunt");
    const sansDroit = {
      ...relie.ctx,
      role: "manager" as const,
      permissions: new Set<Permission>(["ai.use", "finance.view", "dashboard.view"]),
    };
    for (const q of ["Mon EBE de novembre", "Combien je paie d'intérêts ?"])
      expect(JSON.stringify(await un(relie, q, sansDroit))).not.toMatch(/12.740|320,00/);
  });

  it("une définition, un calcul ou une échéance gardent leur réponse", async () => {
    expect((await un(relie, "C'est quoi l'EBE ?")).sujet).toBe("definition");
    expect((await un(relie, "C'est quoi un amortissement ?")).sujet).toBe("definition");
    expect((await un(relie, "Crédit de 30 000 € sur 5 ans à 4 %")).texte).toContain("par mois");
    expect((await un(relie, "Quelle est la mensualité de mon prêt ?")).titre).toBe("Emprunts");
    expect((await un(relie, "Combien d'amortissements cette année ?")).titre).toBe("Investissements et amortissements");
  });
});

describe("emprunts", () => {
  const societe = (name: string, remaining: string | null, error: string | null = null): CompanyLoans => ({
    name,
    period: { from: "2026-01-01", to: "2026-12-23" },
    assumedCalendarYear: false,
    error,
    summary: error
      ? null
      : {
          loans: [{ number: "164000", label: "Emprunt", repaid: "1000.00", remaining }],
          repaid: "1000.00",
          remaining,
          interest: "50.10",
        },
  });
  const dire = (...lues: CompanyLoans[]) => {
    const b = blocEmprunts(lues, {
      au: "2026-12-23",
      demandee: null,
      dit: "tous les établissements",
      surInterets: false,
      liens: () => [],
    });
    return { ...b, texte: plat(b.texte) };
  };

  it("additionne les sociétés", () => {
    expect(dire(societe("A", "20000.05"), societe("B", "5000.00")).texte).toBe(
      "Il vous reste 25 000,05 € de capital à rembourser. 2 000,00 € remboursés depuis le début de l'exercice. 100,20 € d'intérêts et de charges d'emprunt depuis le début de l'exercice.",
    );
  });
  it("un seul capital inconnu rend le total inconnu", () => {
    const b = dire(societe("A", "20000.00"), societe("B", null));
    expect(b.texte).toContain("donnée manquante");
    expect(b.texte).not.toContain("20 000");
  });
  it("une société illisible est nommée, et aucune société lue ne donne aucun chiffre", () => {
    expect(dire(societe("A", "20000.00"), societe("B", null, "Accès refusé.")).aSavoir).toContain(
      "B n'est pas comprise : Accès refusé.",
    );
    const b = dire(societe("B", null, "Accès refusé."));
    expect([b.certitude, b.chiffres]).toEqual(["absente", undefined]);
  });
});

describe("questions d'argent mal comprises", () => {
  it.each([
    ["Combien de redevances je paie en novembre ?", "700,00 €"],
    ["Combien j'ai dépensé en publicité en novembre ?", "250,00 €"],
  ])("« %s » : la charge", async (q, montant) => {
    const b = await un(seul, q);
    expect([b.sujet, plat(b.texte)]).toEqual(["charges", expect.stringContaining(montant)]);
  });
  it.each([
    ["Combien me doivent mes fournisseurs ?", "avoirs"],
    ["Mes fournisseurs me doivent combien ?", "avoirs"],
    ["Combien je dois aux impôts ?", "resultat"],
  ])("« %s » : %s", async (q, sujet) => {
    const r = await repondre(seul.ctx, q, vue, null, NOW);
    expect(r.blocs.map((b) => b.sujet)).toEqual([sujet]);
  });
  it("la prévision nomme le restaurant sans ventes passées", async () => {
    const b = await un(seul, "Quel sera mon CA la semaine prochaine ?");
    // C19-478 : il n'efface plus la prévision des autres, il est mis à part et nommé.
    expect(b.texte).toMatch(/^Environ 7\s000,00\s€ HT prévus/);
    expect(b.texte).toContain("Sans Tout neuf : aucune vente connue à ce jour");
    expect(b.certitude).toBe("partielle");
  });
});
