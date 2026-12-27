/** Finance, tour 101 : relevés importés dans deux formats et contrôle du solde (C19-314, C19-315). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listAccounts, saveAccount } from "@/lib/services/finance/bank";
import { importStatement } from "@/lib/services/finance/bank-releves";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Relevés");
  const companyId = (await createCompany(A.ctx, { legalName: "Relevés fictifs SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId, name: "Relevés" })).id;
});
afterAll(async () => {
  await pool.end();
});

const compte = async (name: string) =>
  (await saveAccount(A.ctx, null, { establishmentId: est, name, openingBalance: "1000", openingDate: "2026-12-01" }))
    .id;
const lire = async (accountId: string, fileName: string, content: string) => {
  const r = await importStatement(A.ctx, { accountId, fileName, content });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return [r.inserted, r.duplicates];
};
const etat = async (id: string) => (await listAccounts(A.ctx, est)).find((a) => a.account.id === id)!;
const csv = (...rows: string[]) => ["Date;Libellé;Montant;Solde", ...rows].join("\n");
const ofx = (...rows: [string, string, string][]) =>
  `<OFX><BANKTRANLIST>${rows
    .map(([d, a, id]) => `<STMTTRN><DTPOSTED>${d}<TRNAMT>${a}<FITID>${id}<NAME>AUTRE LIBELLE ${id}</STMTTRN>`)
    .join("")}</BANKTRANLIST></OFX>`;

describe("relevés importés", () => {
  it("fichier du plus récent au plus ancien, ou l'inverse : aucun faux écart avec le solde du relevé", async () => {
    const rows = [
      "01/12/2026;REMISE CB;100,00;1100,00",
      "02/12/2026;LOYER;-300,00;800,00",
      "02/12/2026;EDF;-50,00;750,00",
      "02/12/2026;REMISE CB;200,00;950,00",
    ];
    for (const [name, order] of [
      ["Ancien d'abord", rows],
      ["Récent d'abord", [...rows].reverse()],
    ] as const) {
      const id = await compte(name);
      await lire(id, "r.csv", csv(...order));
      expect(await etat(id)).toMatchObject({ balance: "950.00", statementGap: null });
    }
  });

  it("même période en CSV puis en OFX, et l'inverse : chaque opération compte une fois, deux jumelles restent deux", async () => {
    const enCsv = csv("01/12/2026;VIR A;-50,00;", "01/12/2026;VIR A;-50,00;", "02/12/2026;REMISE CB;200,00;");
    const enOfx = ofx(
      ["20261201", "-50.00", "1"],
      ["20261201", "-50.00", "2"],
      ["20261202", "200.00", "3"],
      ["20261203", "-50.00", "4"],
    );
    const a = await compte("CSV puis OFX");
    expect(await lire(a, "a.csv", enCsv)).toEqual([3, 0]);
    expect(await lire(a, "a.ofx", enOfx)).toEqual([1, 3]);
    expect(await lire(a, "a.ofx", enOfx)).toEqual([0, 4]);
    expect(await lire(a, "a.csv", enCsv)).toEqual([0, 3]);
    expect((await etat(a)).balance).toBe("1050.00");
    const b = await compte("OFX puis CSV");
    expect(await lire(b, "b.ofx", enOfx)).toEqual([4, 0]);
    expect(await lire(b, "b.csv", enCsv)).toEqual([0, 3]);
    expect((await etat(b)).balance).toBe("1050.00");
  });

  it("dates décalées d'un jour entre les deux formats : rien n'est retiré, l'import prévient", async () => {
    const id = await compte("Dates décalées");
    await lire(id, "a.csv", csv("03/12/2026;A;-10,00;", "04/12/2026;B;-20,00;", "07/12/2026;C;30,00;"));
    const importer = (content: string) => importStatement(A.ctx, { accountId: id, fileName: "a.ofx", content });
    const decale: [string, string, string][] = [
      ["20261202", "-10.00", "1"],
      ["20261205", "-20.00", "2"],
      ["20261207", "31.00", "3"],
    ];
    // Deux jumelles seulement : ce peut être le hasard.
    expect(await importer(ofx(...decale))).toMatchObject({ inserted: 3, maybeTwice: 0 });
    const autre = await compte("Dates décalées, trois");
    await lire(autre, "a.csv", csv("03/12/2026;A;-10,00;", "04/12/2026;B;-20,00;", "07/12/2026;C;30,00;"));
    const r = await importStatement(A.ctx, {
      accountId: autre,
      fileName: "a.ofx",
      content: ofx(decale[0]!, decale[1]!, ["20261209", "30.00", "3"]),
    });
    expect(r).toMatchObject({ inserted: 3, duplicates: 0, maybeTwice: 3 });
  });
});
