import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { seal } from "@/lib/auth/secret-box";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { accountingView, companyLoans } from "@/lib/services/finance/accounting-balance";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { Money } from "@/lib/finance";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Finance lot 4 : balance Pennylane fictive, lecture seule.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let e1: string, e2: string, e3: string;
const TOKEN = "pl_test_0123456789abcdefWXYZ";
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const calls: string[] = [];
const fake: Fetcher = async (url, init) => {
  const u = new URL(url);
  const path = u.pathname.replace(/^.*\/v2/, "");
  if (init.headers.Authorization !== `Bearer ${TOKEN}`) return res(401, {});
  if (path === "/me") return res(200, { user: { first_name: "Test" }, company: { id: 7, name: "Groupe SAS" } });
  if (path !== "/trial_balance") return res(403, {});
  const start = u.searchParams.get("period_start")!;
  calls.push(`${start}|${u.searchParams.get("cursor") ?? "-"}`);
  if (start.startsWith("2024")) return res(200, { has_more: false, next_cursor: null, items: [] });
  if (start.startsWith("2025"))
    return res(200, {
      has_more: false,
      next_cursor: null,
      items: [{ number: "706000", label: "Ventes", debits: "0", credits: "9000.00" }],
    });
  if (!u.searchParams.get("cursor"))
    return res(200, {
      has_more: true,
      next_cursor: "p2",
      items: [
        { number: "706000", label: "Ventes", debits: "0.00", credits: "10000.00" },
        { number: "601000", label: "Achats", debits: "3000.00", credits: "0.00" },
      ],
    });
  return res(200, {
    has_more: false,
    next_cursor: null,
    items: [
      { number: "641000", label: "Salaires", debits: "4000.00", credits: "0.00" },
      { number: "512000", label: "Banque", debits: "1", credits: "0" },
    ],
  });
};
const NOV = { from: "2026-11-01", to: "2026-11-30" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Compta");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Groupe SAS" })).id;
  e1 = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot 1" })).id;
  e2 = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot 2" })).id;
  e3 = (await createEstablishment(A.ctx, { companyId: co, name: "Sans Pennylane" })).id;
  await savePennylaneToken(A.ctx, e1, TOKEN, db, fake);
  // Audit Finance FI-09 (v0.599) : relier la même société à un second établissement est refusé ; une liaison en double
  // déjà en base (avant ce contrôle) reste lue une seule fois.
  const [c1] = await db
    .select()
    .from(schema.integrationConnections)
    .where(eq(schema.integrationConnections.establishmentId, e1));
  const { id: _ignored, ...copy } = c1!;
  void _ignored;
  await db.insert(schema.integrationConnections).values({ ...copy, establishmentId: e2 });
  const csv = [
    "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht",
    "vente;2026-11-10;12:00;T1;Cuisine;10450,00;10;9500,00",
  ].join("\n");
  expect(
    (await importSalesFile(A.ctx, { establishmentId: e1, fileName: "nov.csv", content: csv, today: "2026-12-01" })).ok,
  ).toBe(true);
  // Audit F-09 : un établissement sans Pennylane a aussi des ventes ; elles ne doivent pas gonfler la comparaison.
  const csv3 = [
    "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht",
    "vente;2026-11-12;12:00;T9;Cuisine;5500,00;10;5000,00",
  ].join("\n");
  expect(
    (await importSalesFile(A.ctx, { establishmentId: e3, fileName: "nov3.csv", content: csv3, today: "2026-12-01" }))
      .ok,
  ).toBe(true);
});
afterAll(async () => {
  await pool.end();
});

describe("Finance › Chiffres du comptable (SIG)", () => {
  it("une société lue une fois pour deux établissements, toutes les pages, N-1, et comparaison aux estimations", async () => {
    calls.length = 0;
    const v = await accountingView(A.ctx, [e1, e2, e3], NOV, { fetcher: fake });
    expect(v.connected).toBe(true);
    expect(v.companies).toEqual([{ name: "Groupe SAS", establishments: 2, error: null, accounts: 4, gap: "2999.00" }]);
    expect(calls.sort()).toEqual(["2024-11-01|-", "2025-11-01|-", "2026-11-01|-", "2026-11-01|p2"]);
    expect([v.sig!.chiffreAffaires, v.sig!.ebe, v.sig!.resultatNet]).toEqual(["10000.00", "3000.00", "3000.00"]);
    expect(v.sigPrevious!.chiffreAffaires).toBe("9000.00");
    expect(v.sigPrevious2).toBeNull(); // aucune écriture en 2024 : Donnée manquante
    const ca = v.compare.find((c) => c.key === "revenue")!;
    expect([ca.accountant, ca.altair, ca.diff]).toEqual(["10000.00", "9500.00", "-500.00"]); // sans les 5 000 € de l'établissement non relié
    expect([v.compareEstablishments, v.notLinked]).toEqual([2, 1]);
    // C19-067 : e3 est dans la même société : ses ventes sont dans les comptes du comptable, l'écart est expliqué.
    expect(v.sharedBooks).toBe(1);
    // Un seul des deux restaurants reliés à la même société choisi : l'autre est signalé aussi.
    expect((await accountingView(A.ctx, [e1], NOV, { fetcher: fake })).sharedBooks).toBe(2);
    expect(v.compare.find((c) => c.key === "payroll")!.altair).toBeNull(); // aucune estimation : Donnée manquante, jamais 0
  });

  it("février : le mois entier de l'an dernier, 29 février compris (C19-261)", async () => {
    const FEB = { from: "2026-02-01", to: "2026-02-28" };
    const v = await accountingView(A.ctx, [e1], FEB, { fetcher: fake });
    expect([v.previousPeriod.to, v.previousPeriod2]).toEqual(["2025-02-28", { from: "2024-02-01", to: "2024-02-29" }]);
  });

  it("ventes pas toutes reçues dans ALTAIR : dites à côté de l'écart, restaurants comparés seulement (C19-143)", async () => {
    const v = await accountingView(A.ctx, [e1, e2, e3], NOV, { fetcher: fake, today: "2026-12-01" });
    expect(v.sales.late.map((l) => [l.id, l.until, l.missing >= 2])).toEqual([[e1, "2026-11-10", true]]);
    // Période finie le jour de la dernière vente : rien ne manque.
    const ok = { from: "2026-11-10", to: "2026-11-10" };
    expect((await accountingView(A.ctx, [e1], ok, { fetcher: fake, today: "2026-12-01" })).sales.late).toEqual([]);
  });

  it("les salaires du comptable ne se comparent jamais à eux-mêmes (C19-079)", async () => {
    const IC = schema.integrationConnections;
    const [c1] = await db.select().from(IC).where(eq(IC.establishmentId, e1));
    const paid = { wages: "3000.00", social: "1000.00", total: "4000.00" };
    await db
      .update(IC)
      .set({ publicConfig: { ...(c1!.publicConfig as object), booksPayroll: { "2026-11": paid } } })
      .where(eq(IC.id, c1!.id));
    const own = await getOperatingResult(A.ctx, [e1], NOV);
    expect(Money.of(own.payrollChargesHt.value!).toFixed()).toBe("4000.00");
    const v = await accountingView(A.ctx, [e1], NOV, { fetcher: fake });
    expect(v.compare.find((c) => c.key === "payroll")!.altair).toBeNull();
    await db.update(IC).set({ publicConfig: c1!.publicConfig }).where(eq(IC.id, c1!.id));
  });

  it("une société illisible sort des deux côtés de la comparaison (C19-004)", async () => {
    // e3 reçoit un jeton refusé par Pennylane (401) : ses 5 000 € de ventes ne doivent pas créer un faux écart.
    const [c1] = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.establishmentId, e1));
    const { id: _ignored, ...copy } = c1!;
    void _ignored;
    const [bad] = await db
      .insert(schema.integrationConnections)
      .values({
        ...copy,
        establishmentId: e3,
        secretEnc: seal("pl_refuse_0123456789abcdef"),
        publicConfig: { companyId: 8, companyName: "Autre SAS" },
      })
      .returning({ id: schema.integrationConnections.id });
    const v = await accountingView(A.ctx, [e1, e2, e3], NOV, { fetcher: fake });
    await db.delete(schema.integrationConnections).where(eq(schema.integrationConnections.id, bad!.id));
    expect(v.sharedBooks).toBe(0); // e3 a sa propre société Pennylane : ses comptes ne sont pas dans cette balance
    expect(v.companies.map((c) => !!c.error)).toEqual([false, true]);
    expect([v.compareEstablishments, v.notLinked]).toEqual([2, 1]);
    const ca = v.compare.find((c) => c.key === "revenue")!;
    expect([ca.altair, ca.diff]).toEqual(["9500.00", "-500.00"]);
  });

  it("emprunts : balance lue depuis le début de l'exercice, une fois par société (C19-012)", async () => {
    const asked: string[] = [];
    const books: Fetcher = async (url, init) => {
      const u = new URL(url);
      if (init.headers.Authorization !== `Bearer ${TOKEN}`) return res(401, {});
      asked.push(`${u.searchParams.get("period_start")}|${u.searchParams.get("period_end")}`);
      return res(200, {
        has_more: false,
        next_cursor: null,
        items: [
          { number: "101000", label: "Capital", debits: "0", credits: "10000.00" },
          { number: "164100", label: "Prêt travaux", debits: "7500.60", credits: "80000.00" },
          { number: "661100", label: "Intérêts", debits: "800.00", credits: "0" },
        ],
      });
    };
    const loans = await companyLoans(A.ctx, [e1, e2, e3], "2026-11-30", { fetcher: books });
    expect(asked).toEqual(["2026-01-01|2026-11-30"]);
    expect(loans).toHaveLength(1);
    expect(loans[0]).toMatchObject({
      name: "Groupe SAS",
      assumedCalendarYear: true,
      error: null,
      summary: { repaid: "7500.60", remaining: "72499.40", interest: "800.00" },
    });
    // Pennylane refuse : l'erreur est dite, aucun chiffre inventé.
    const refused = await companyLoans(A.ctx, [e1], "2026-11-30", { fetcher: async () => res(403, {}) });
    expect([refused[0]!.summary, !!refused[0]!.error]).toEqual([null, true]);
    await expect(companyLoans(B.ctx, [e1], "2026-11-30", { fetcher: books })).rejects.toThrow();
  });

  it("sans Pennylane : rien d'inventé ; droits et isolation", async () => {
    const none = await accountingView(A.ctx, [e3], NOV, { fetcher: fake });
    expect([none.connected, none.sig]).toEqual([false, null]);
    await expect(
      accountingView({ ...A.ctx, role: "director", permissions: new Set(["sales.view"] as const) }, [e1], NOV, {
        fetcher: fake,
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(accountingView(B.ctx, [e1], NOV, { fetcher: fake })).rejects.toThrow();
  });
});
