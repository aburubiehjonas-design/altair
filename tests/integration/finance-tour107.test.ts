/** Finance, tours 107 et 108 : règles courantes appliquées, solde de la banque vérifié à l'import (C19-324, C19-325). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addRule, createDefaultRules, saveAccount } from "@/lib/services/finance/bank";
import { importStatement } from "@/lib/services/finance/bank-releves";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, est: string, estB: string;
beforeAll(async () => {
  await resetTestDatabase();
  const site = async (name: string) => {
    const t = await makeTenant(name);
    const co = await createCompany(t.ctx, { legalName: `${name} fictive SAS` });
    return [t, (await createEstablishment(t.ctx, { companyId: co.id, name })).id] as const;
  };
  [A, est] = await site("Règles");
  [B, estB] = await site("Voisin");
});
afterAll(async () => {
  await pool.end();
});

const compte = async (t: typeof A, establishmentId: string, name: string) =>
  (await saveAccount(t.ctx, null, { establishmentId, name, openingBalance: "1000", openingDate: "2026-12-01" })).id;
const classement = async (label: string, organizationId: string) => {
  const T = schema.bankTransactions;
  const [t] = await db
    .select()
    .from(T)
    .where(and(eq(T.label, label), eq(T.organizationId, organizationId)));
  return t!.category;
};

it("règles courantes ajoutées après l'import : classent ce qui attendait, sans toucher aux règles ni aux restaurants des autres", async () => {
  const content = "Date;Libellé;Montant\n02/12/2026;REM CB 0212;100,00\n03/12/2026;PRLV URSSAF;-40,00";
  await importStatement(A.ctx, { accountId: await compte(A, est, "A"), fileName: "a.csv", content });
  await importStatement(B.ctx, { accountId: await compte(B, estB, "B"), fileName: "b.csv", content });
  await addRule(A.ctx, { keyword: "urssaf", direction: "out", category: "autre_sortie" });
  expect(await classement("REM CB 0212", A.ctx.organizationId)).toBeNull();
  await createDefaultRules(A.ctx);
  expect(await classement("REM CB 0212", A.ctx.organizationId)).toBe("ventes_cb");
  expect(await classement("PRLV URSSAF", A.ctx.organizationId)).toBe("autre_sortie");
  expect(await classement("REM CB 0212", B.ctx.organizationId)).toBeNull();
  expect(await createDefaultRules(A.ctx)).toBe(0);
});

it("solde écrit dans un OFX : l'import dit l'écart, et se tait quand tout y est", async () => {
  const accountId = await compte(A, est, "OFX");
  const ofx = (rows: string[], balance: string) =>
    `<OFX><BANKTRANLIST><DTEND>20261210${rows
      .map((r) => r.split("|"))
      .map(([d, a]) => `<STMTTRN><DTPOSTED>${d}<TRNAMT>${a}<FITID>${d}<NAME>OP ${d}</STMTTRN>`)
      .join("")}</BANKTRANLIST><LEDGERBAL><BALAMT>${balance}<DTASOF>20261210</LEDGERBAL></OFX>`;
  const importer = async (rows: string[]) => {
    const r = await importStatement(A.ctx, { accountId, fileName: "r.ofx", content: ofx(rows, "1150.00") });
    if (!r.ok) throw new Error("refusé");
    return r.bankGap;
  };
  expect(await importer(["20261202|-50.00"])).toEqual({ date: "2026-12-10", bank: "1150.00", computed: "950.00" });
  expect(await importer(["20261202|-50.00", "20261205|200.00"])).toBeNull();
});
