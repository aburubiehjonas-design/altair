/** Audit 360°, chantier 08, tour 14 : fiches que la recherche ne trouvait pas. Données fictives. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { issueRepairs } from "@/lib/services/compliance/maintenance-repairs";
import { globalSearch } from "@/lib/services/core/search";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-24";
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, est2: string;

const find = async (ctx: AccessContext, q: string, key: string) =>
  (await globalSearch(ctx, q, TODAY)).groups.find((g) => g.key === key)?.items ?? [];

async function fill(t: Tenant, establishmentId: string, tag: string) {
  const at = { organizationId: t.ctx.organizationId, establishmentId };
  const by = { ...at, createdBy: t.ctx.userId };
  await db.insert(schema.pennylaneRecords).values([
    {
      ...at,
      kind: "supplier_invoice",
      externalId: `${tag}1`,
      number: "FA-7781",
      thirdParty: `Marée ${tag}`,
      date: "2026-12-02",
      amount: "185.26",
      paymentStatus: "unpaid",
    },
    { ...at, kind: "customer_invoice", externalId: `${tag}2`, number: "FC-1", thirdParty: `Marée ${tag}` },
    { ...at, kind: "transaction", externalId: `${tag}3`, label: `PRLV ${tag}`, date: "2026-12-05", amount: "-185.26" },
  ]);
  await db.insert(schema.directoryContacts).values([
    { ...by, name: `Dupont ${tag}`, trade: "plomberie", phone: "01 23 45 67 89", contactName: "Alix" },
    { ...by, name: `Retiré ${tag}`, trade: "plomberie", archivedAt: new Date() },
  ]);
  await db.insert(schema.jobSheets).values({ ...by, title: `Commis ${tag}`, team: "Cuisine", positions: ["Plongeur"] });
  const [eq] = await db
    .insert(schema.equipment)
    .values({ ...by, name: "Appareil fictif", kind: "vitrine" })
    .returning({ id: schema.equipment.id });
  const issue = { ...at, equipmentId: eq!.id, reportedBy: t.ctx.userId };
  await db.insert(schema.maintenanceIssues).values([
    { ...issue, title: `Four ${tag}`, severity: "bloquant", status: "resolu" },
    { ...issue, title: `Porte du four ${tag}`, severity: "mineur" },
  ]);
  await db.insert(schema.reviews).values({
    ...by,
    source: "google",
    reviewedOn: "2026-12-01",
    rating: 2,
    author: `Camille ${tag}`,
    text: "Service trop long, mais le tartare était bon.",
    fingerprint: tag,
  });
  await db.insert(schema.groupBookings).values({
    ...at,
    externalRef: `REF-${tag}`,
    day: "2027-01-10",
    time: "12:30",
    service: "dejeuner",
    state: "option",
    pax: 42,
    agency: "Agence Fictive",
    groupName: `Chorale ${tag}`,
    origin: "compte",
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Recherche");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Recherche SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Phare" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "L'Annexe" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  const estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
  await fill(A, est, "Zinnia");
  await fill(A, est2, "Annexe");
  await fill(B, estB, "Secret");
});
afterAll(async () => {
  await pool.end();
});

describe("recherche : fiches ajoutées", () => {
  it("facture et opération Pennylane, par nom, numéro ou montant exact", async () => {
    const [f] = await find(A.ctx, "marée zinnia", "pennylane");
    expect(f).toMatchObject({ title: "Marée Zinnia · n° FA-7781", href: `/finance/factures/${f!.id}?e=${est}` });
    expect(f!.detail).toMatch(/^02\/12\/2026 · 185,26\s€ TTC · à payer · Le Phare$/);
    expect(await find(A.ctx, "FA-7781", "pennylane")).toHaveLength(2);
    // C19-201 : retirée de Pennylane, elle reste trouvable, en dernier, sans « à payer ».
    const other = (await find(A.ctx, "FA-7781", "pennylane"))[0]!;
    const R = schema.pennylaneRecords;
    await db
      .update(R)
      .set({ raw: { archived_at: "2026-12-06T08:00:00Z" } })
      .where(eq(R.id, other.id));
    const last = (await find(A.ctx, "FA-7781", "pennylane"))[1]!;
    expect(last.id).toBe(other.id);
    expect(last.detail).toMatch(/ · retirée de Pennylane · /);
    await db.update(R).set({ raw: {} }).where(eq(R.id, other.id));
    // Un débit est négatif en base : le montant du relevé suffit.
    expect((await find(A.ctx, "185,26", "operations")).map((x) => x.title).sort()).toEqual([
      "PRLV Annexe",
      "PRLV Zinnia",
    ]);
  });

  it("ligne d'un relevé importé : par montant ou libellé, sans doublon, ni compte retiré, ni autre compte (tour 27)", async () => {
    const add = async (
      t: Tenant,
      establishmentId: string,
      name: string,
      label: string,
      amount: string,
      off = false,
    ) => {
      const at = { organizationId: t.ctx.organizationId, establishmentId };
      const [a] = await db
        .insert(schema.bankAccounts)
        .values({
          ...at,
          name,
          openingBalance: "0",
          openingDate: "2026-01-01",
          createdBy: t.ctx.userId,
          archivedAt: off ? new Date() : null,
        })
        .returning({ id: schema.bankAccounts.id });
      const line = { ...at, accountId: a!.id, bookingDate: "2026-12-05", label, amount, rowHash: label };
      await db.insert(schema.bankTransactions).values(line);
    };
    await add(A, est, "Courant", "REMISE CARTE FICTIVE", "4883.39");
    await add(A, est, "Double", "PRLV RELEVE ZINNIA", "-185.26");
    await add(A, est, "Retiré", "REMISE CARTE RETIREE", "4883.39", true);
    const other = (await db.select().from(schema.establishments)).find((e) => e.name === "Ailleurs")!;
    await add(B, other.id, "Voisin", "REMISE CARTE SECRET", "4883.39");

    for (const q of ["4 883,39", "4883,39 €", "remise carte fictive", "virement de 4883,39"]) {
      const list = await find(A.ctx, q, "operations");
      expect(
        list.map((x) => x.title),
        q,
      ).toEqual(["REMISE CARTE FICTIVE"]);
      expect(list[0]!.href).toBe(`/banque/operations/${list[0]!.id}?e=${est}`);
    }
    const keys = (await globalSearch(A.ctx, "4883,39", TODAY)).groups.map((g) => g.key);
    // Un montant n'est pas un numéro de lot (C08-248) ; l'ordre du raccourci est vérifié avec un code-barres.
    expect(keys).not.toContain("lots");
    // Déjà lue dans Pennylane le même jour pour le même montant : une seule ligne.
    expect((await find(A.ctx, "185,26", "operations")).map((x) => x.title).sort()).toEqual([
      "PRLV Annexe",
      "PRLV Zinnia",
    ]);
    const one: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    expect(await find(one, "4883,39", "operations")).toEqual([]);
  });

  it("facture par son numéro écrit « n° » (tour 27)", async () => {
    expect(await find(A.ctx, "facture n° FA-7781", "pennylane")).toHaveLength(2);
  });

  it("prestataire par métier, nom ou téléphone, sans les contacts retirés", async () => {
    for (const q of ["plombier", "Plomberie", "dupont", "0123456789"]) {
      const list = await find(A.ctx, q, "annuaire");
      expect(list.map((x) => x.title).sort()).toEqual(["Dupont Annexe", "Dupont Zinnia"]);
    }
    const [c] = await find(A.ctx, "dupont zinnia", "annuaire");
    expect(c).toMatchObject({ detail: "Plomberie · Alix · 01 23 45 67 89 · Le Phare" });
    expect(c!.href).toBe(`/administratif/annuaire?e=${est}&q=Dupont+Zinnia#prestataires`);
  });

  it("panne à réparer avant celle déjà réparée, fiche de poste, avis et groupe", async () => {
    const issues = await find(A.ctx, "four zinnia", "pannes");
    // Le lien ouvre la page de la panne : devis, réparation et facture y sont (C06-128).
    expect(issues[0]!.href).toMatch(/^\/maintenance\/pannes\//);
    const page = await issueRepairs(A.ctx, issues[0]!.id);
    expect(page.issue.title).toBe("Porte du four Zinnia");
    expect(issues.map((x) => x.title)).toEqual(["Porte du four Zinnia", "Four Zinnia"]);
    expect((await find(A.ctx, "plongeur", "postes")).map((x) => x.title)).toContain("Commis Zinnia");
    const [v] = await find(A.ctx, "tartare camille zinnia", "avis");
    expect(v).toMatchObject({ title: "Camille Zinnia · 2/5" });
    const [g] = await find(A.ctx, "chorale zinnia", "groupes");
    expect(g).toMatchObject({ detail: "Agence Fictive · 10/01/2027 à 12:30 · 42 personnes · en option · Le Phare" });
  });

  it("groupes : le prochain d'abord, puis les passés, les annulés en dernier (C08-194)", async () => {
    const G = schema.groupBookings;
    const row = (groupName: string, day: string, state = "confirmee") => ({
      organizationId: A.org.id,
      establishmentId: est,
      externalRef: `REF-${groupName}`,
      day,
      time: "12:30",
      service: "dejeuner",
      state,
      pax: 20,
      agency: "Agence Lilas",
      groupName,
      origin: "compte",
    });
    await db
      .insert(G)
      .values([
        row("Loin", "2027-09-01"),
        row("Annulé", "2026-12-20", "annulee"),
        row("Passé", "2026-03-01"),
        row("Prochain", "2026-12-24"),
      ]);
    expect((await find(A.ctx, "lilas", "groupes")).map((x) => x.title)).toEqual([
      "Prochain",
      "Loin",
      "Passé",
      "Annulé",
    ]);
  });

  it("rien d'un autre compte ni d'un restaurant hors de l'accès", async () => {
    for (const q of ["secret", "marée secret", "FA-7781"]) {
      const text = JSON.stringify((await globalSearch(A.ctx, q, TODAY)).groups);
      expect(text).not.toContain("Secret");
    }
    const one: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    expect(JSON.stringify((await globalSearch(one, "zinnia", TODAY)).groups)).not.toContain("Zinnia");
  });

  it("chaque famille suit le droit de sa page", async () => {
    const keys = async (role: AccessContext["role"]) =>
      (await globalSearch({ ...A.ctx, role }, "zinnia", TODAY)).groups.map((g) => g.key);
    expect(await keys("owner")).toEqual(
      expect.arrayContaining(["pennylane", "operations", "annuaire", "pannes", "postes", "avis", "groupes"]),
    );
    // Un salarié ouvre les pannes de son restaurant (il peut en signaler), rien d'autre ici.
    expect(await keys("staff")).toEqual(["pannes"]);
  });
});
