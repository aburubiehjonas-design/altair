import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importEmployeesFile } from "@/lib/services/account/setup-autofill";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (audit RH lot 3 : R-22, import de l'équipe avec contrats).
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const enc = (s: string) => new TextEncoder().encode(s);
const HEAD =
  "Prénom;Nom;Poste;Type de contrat;Date d'entrée;Date de fin;Motif du CDD;Heures par semaine;Taux horaire brut";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot3");
  const co = await createCompany(A.ctx, { legalName: "Lot3 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lot3 Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Importer son équipe avec les contrats (R-22)", () => {
  it("crée fiches et contrats, l'équipe suit le poste ; sans colonnes de contrat, fiche seule", async () => {
    const file = enc(
      `${HEAD}\nAna;Exemple;chef de partie;CDI;01/02/2027;;;39;12,50\nBob;Fictif;Serveur;CDD;01/03/2027;31/08/2027;Saisonnier;35;12,02\nCyd;Essai;;;;;;;\n`,
    );
    const p = await importEmployeesFile(A.ctx, {
      establishmentId: est,
      fileName: "equipe.csv",
      bytes: file,
      dryRun: true,
    });
    expect(p.lines.map((l) => [l.label, l.status, l.message])).toEqual([
      [
        "Ana Exemple",
        "new",
        "Avec contrat : CDI, Chef de partie. À vérifier : taux de 12,50 €, sous le minimum (13,59 €).",
      ],
      ["Bob Fictif", "new", "Avec contrat : CDD, Serveur. À vérifier : taux de 12,02 €, sous le SMIC (12,51 €)."],
      ["Cyd Essai", "new", "Sans contrat : à compléter sur la fiche."],
    ]);
    expect(
      (await importEmployeesFile(A.ctx, { establishmentId: est, fileName: "equipe.csv", bytes: file, dryRun: false }))
        .created,
    ).toBe(3);
    const emps = await db
      .select()
      .from(schema.employees)
      .where(eq(schema.employees.organizationId, A.ctx.organizationId));
    const ana = emps.find((e) => e.firstName === "Ana")!,
      bob = emps.find((e) => e.firstName === "Bob")!;
    expect([ana.team, bob.team]).toEqual(["Cuisine", "Salle"]);
    const cs = await db
      .select()
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.organizationId, A.ctx.organizationId));
    expect(cs).toHaveLength(2);
    expect(cs.find((c) => c.employeeId === ana.id)).toMatchObject({
      kind: "cdi",
      position: "Chef de partie",
      startDate: "2027-02-01",
      level: "III",
      step: "1",
    });
    expect(cs.find((c) => c.employeeId === bob.id)).toMatchObject({
      kind: "cdd",
      endDate: "2027-08-31",
      cddReason: "saisonnier",
    });
    expect(String(cs.find((c) => c.employeeId === bob.id)!.hourlyRateGross)).toMatch(/^12\.02/);
  });

  it("une ligne de contrat incomplète ou illisible est en erreur et rien n'est créé", async () => {
    const file = enc(
      `${HEAD}\nDan;Neuf;Barman;;01/02/2027;;;35;12\nEve;Neuve;Barman;Intérim;01/02/2027;;;35;12\nFlo;Neuve;Barman;CDD;01/02/2027;;;35;12\n`,
    );
    const p = await importEmployeesFile(A.ctx, { establishmentId: est, fileName: "e.csv", bytes: file, dryRun: true });
    expect(p.lines.map((l) => l.status)).toEqual(["error", "error", "error"]);
    expect(p.lines[0]!.message).toMatch(/il manque le type de contrat/);
    expect(p.lines[1]!.message).toMatch(/Type de contrat inconnu/);
    expect(p.lines[2]!.message).toMatch(/Date de fin obligatoire/);
    await expect(
      importEmployeesFile(A.ctx, { establishmentId: est, fileName: "e.csv", bytes: file, dryRun: false }),
    ).rejects.toThrow(/rien n'a été créé/);
  });

  it("signale dès l'aperçu une année de naissance, un taux ou un e-mail douteux, sans bloquer (C07-157)", async () => {
    const file = enc(
      "Prénom;Nom;E-mail;Date de naissance;Poste;Type de contrat;Date d'entrée;Heures par semaine;Taux horaire brut\n" +
        "Gil;Doute;g@exemple.invalid;15/04/2013;Serveur;CDI;01/02/2027;35;15\n" +
        "Hal;Doute;G@exemple.invalid;15/04/1998;Serveur;CDI;01/02/2027;35;8,00\n" +
        "Ida;Doute;i@exemple.invalid;15/04/1998;Serveur;CDI;01/02/2027;35;15\n",
    );
    const p = await importEmployeesFile(A.ctx, { establishmentId: est, fileName: "d.csv", bytes: file, dryRun: true });
    expect(p.lines.map((l) => l.status)).toEqual(["new", "new", "new"]);
    expect(p.lines[0]!.message).toBe("Avec contrat : CDI, Serveur. À vérifier : 13 ans à l'embauche.");
    expect(p.lines[1]!.message).toMatch(/À vérifier : taux de 8,00 €, sous le .+ ; même e-mail que la ligne 2\.$/);
    expect(p.lines[2]!.message).toBe("Avec contrat : CDI, Serveur");
    // Une année impossible serait refusée à la création : elle est en erreur dès l'aperçu (C02-303).
    const bad = enc("Prénom;Nom;Date de naissance\nJan;Impossible;15/04/2020\n");
    const q = await importEmployeesFile(A.ctx, { establishmentId: est, fileName: "f.csv", bytes: bad, dryRun: true });
    expect(q.lines[0]).toMatchObject({ status: "error", message: expect.stringContaining("Vérifiez l'année") });
  });

  it("« 35h30 » est lu, et deux noms chinois ne sont pas pris pour un doublon (v0.885)", async () => {
    const file = enc(`${HEAD}\n伟;李;Serveur;CDI;01/02/2027;;;35h30;12,50\n芳;王;Serveur;CDI;01/02/2027;;;39;12,50\n`);
    const r = await importEmployeesFile(A.ctx, {
      establishmentId: est,
      fileName: "noms.csv",
      bytes: file,
      dryRun: false,
    });
    expect(r.created).toBe(2);
    const cs = await db
      .select({ h: schema.employeeContracts.weeklyHours })
      .from(schema.employeeContracts)
      .innerJoin(schema.employees, eq(schema.employees.id, schema.employeeContracts.employeeId))
      .where(eq(schema.employees.firstName, "伟"));
    expect(cs.map((c) => Number(c.h))).toEqual([35.5]);
  });
});
