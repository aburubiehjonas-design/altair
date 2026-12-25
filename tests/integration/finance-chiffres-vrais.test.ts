/**
 * Audit Finance lot 1 « Chiffres vrais » (v0.599) : avoirs fournisseurs déduits de « À payer » (FI-13) ; une société
 * Pennylane ne se relie qu'à un établissement (FI-09). Données fictives, Pennylane fictif (aucun appel réel).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { Money } from "@/lib/finance";
import type { Fetcher } from "@/lib/pennylane/client";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { payables, supplierCredits } from "@/lib/services/finance/payables";
import { getPennylaneSettings, savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est1: string, est2: string;
const TOKEN = "jeton_fictif_0123456789abcdef";
const res = (status: number, body: unknown) => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const fake: Fetcher = async (url) => {
  const path = new URL(url).pathname.replace(/^.*\/v2/, "");
  if (path === "/me") return res(200, { user: { first_name: "Test" }, company: { id: 77, name: "Exemple SAS" } });
  return res(200, { has_more: false, next_cursor: null, items: [] });
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Avoirs");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Avoirs SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Premier" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Second" })).id;
  const base = { organizationId: A.org.id, establishmentId: est1, kind: "supplier_invoice", paymentStatus: "unpaid" };
  await db.insert(schema.pennylaneRecords).values([
    {
      ...base,
      externalId: "1",
      number: "F-1",
      thirdParty: "MAREE",
      date: "2026-12-01",
      amount: "100.00",
      remaining: "100.00",
    },
    {
      ...base,
      externalId: "2",
      number: "AV-1",
      thirdParty: "MAREE",
      date: "2026-12-05",
      amount: "-30.00",
      remaining: "-30.00",
    },
    // Avoir déjà utilisé : plus rien à déduire.
    {
      ...base,
      externalId: "3",
      number: "AV-0",
      thirdParty: "MAREE",
      date: "2026-11-05",
      amount: "-10.00",
      remaining: "0.00",
      paymentStatus: "paid",
    },
  ]);
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    establishmentId: est1,
    provider: "pennylane",
    status: "connected",
    secretEnc: "jeton-fictif-chiffre",
    publicConfig: { companyId: "77", companyName: "Exemple SAS" },
  });
});
afterAll(() => pool.end());

describe("avoirs fournisseurs (FI-13)", () => {
  it("l'avoir non utilisé est listé à part, en positif ; la facture reste à payer", async () => {
    const credits = await supplierCredits(A.ctx, [est1]);
    expect(credits.map((c) => c.number)).toEqual(["AV-1"]);
    expect(credits[0]!.amountTtc.equals(Money.of("30"))).toBe(true);
    const list = await payables(A.ctx, [est1], "2026-12-18");
    expect(list.map((p) => p.number)).toEqual(["F-1"]);
  });
  it("un autre client ne voit rien", async () => {
    expect(await supplierCredits(B.ctx, [est1])).toEqual([]);
  });
});

describe("une société Pennylane, un établissement (FI-09)", () => {
  it("la même société sur un second établissement est refusée, sans rien lire", async () => {
    const r = await savePennylaneToken(A.ctx, est2, TOKEN, db, fake);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("déjà reliée à « Premier »");
    expect((await getPennylaneSettings(A.ctx, est2)).status).toBe("error");
  });
});
