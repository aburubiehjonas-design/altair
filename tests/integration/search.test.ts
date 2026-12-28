import { searchSuggestion, suggestionFor } from "@/lib/services/core/search-suggest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import * as customersBase from "@/lib/services/reservations/customers";
import * as customersCommun from "@/lib/services/reservations/customers-commun";
import * as customersDoublons from "@/lib/services/reservations/customers-doublons";
import * as customersEffacement from "@/lib/services/reservations/customers-effacement";
import { createCustomer } from "@/lib/services/reservations/customers";
import { createEmployee } from "@/lib/services/team/team";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createLead } from "@/lib/services/marketing/commercial";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { createReservation } from "@/lib/services/reservations/reservations";
import { globalSearch, searchFamily, type SearchFamily, likePattern } from "@/lib/services/core/search";
import { makeTenant, resetTestDatabase } from "./helpers";

const customers = { ...customersBase, ...customersCommun, ...customersDoublons, ...customersEffacement };

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, estB: string;
const TODAY = "2026-11-29";
const keys = async (ctx: Parameters<typeof globalSearch>[0], q: string) =>
  (await globalSearch(ctx, q, TODAY)).groups.map((g) => g.key).sort();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Recherche");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Recherche SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Phare" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "L'Annexe" })).id;
  await createCustomer(A.ctx, { lastName: "Marinier", firstName: "Lou" });
  await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Iris",
    birthName: "Marinier",
    contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveuse", weeklyHours: "35", hourlyRateGross: "13" },
  });
  await createSupplier(A.ctx, { name: "Marée Marinier" });
  await db
    .insert(schema.purchaseItems)
    .values({ organizationId: A.org.id, name: "Sel marin de Guérande", unit: "kg", category: "food" });
  await db
    .insert(schema.recipes)
    .values({ organizationId: A.org.id, name: "Bar mariné aux agrumes", createdBy: A.ctx.userId });
  await createDefaultServices(A.ctx, est2);
  await createReservation(A.ctx, {
    establishmentId: est2,
    day: "2026-12-05",
    time: "20:00",
    covers: 4,
    name: "Marinier",
  });
  await createLead(A.ctx, { establishmentId: est, title: "Séminaire équipe", contactName: "Paul Marinier" });
  await createCustomer(B.ctx, { lastName: "Marinier", firstName: "Secret" });
  // Audit 100/100 C-12 : un congélateur de chaque organisation.
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
  await db.insert(schema.equipment).values([
    {
      organizationId: A.org.id,
      establishmentId: est,
      name: "Grand froid",
      kind: "congelateur",
      location: "Réserve",
      createdBy: A.ctx.userId,
    },
    {
      organizationId: B.org.id,
      establishmentId: estB,
      name: "Congélateur voisin",
      kind: "congelateur",
      createdBy: B.ctx.userId,
    },
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("recherche globale", () => {
  it("une saisie sans aucune lettre ne sort pas tous les restaurants (C08-263)", async () => {
    for (const q of ["🍕🍕", "%%%%", "((((", "مطعم"])
      expect((await globalSearch(A.ctx, q, TODAY)).groups.filter((g) => g.key === "restaurants")).toEqual([]);
  });

  it("un de ses restaurants : son accueil, jamais un restaurant hors de son accès", async () => {
    const found = async (ctx: typeof A.ctx, q: string) =>
      (await globalSearch(ctx, q, TODAY)).groups
        .filter((g) => g.key === "restaurants")
        .flatMap((g) => g.items.map((i) => [i.title, i.href]));
    expect(await found(A.ctx, "phare")).toEqual([["Le Phare", `/?e=${est}`]]);
    expect(await found(A.ctx, "ailleurs")).toEqual([]);
    // Milieu d'un mot, ou deux lettres : trop vague.
    expect([await found(A.ctx, "hare"), await found(A.ctx, "le")]).toEqual([[], []]);
    // Un seul restaurant : l'accueil le montre déjà, sa fiche est plus utile, à qui peut la modifier.
    const only = { ...A.ctx, establishmentIds: [est2] };
    expect(await found(only, "phare")).toEqual([]);
    expect(await found(only, "annexe")).toEqual([["L'Annexe", `/administration/etablissements/${est2}`]]);
    expect(await found({ ...only, role: "manager" }, "annexe")).toEqual([]);
  });

  it("un caractère invisible collé dans la recherche ne casse rien", async () => {
    const r = await globalSearch(A.ctx, "\u0000Mari\u0007nier\u0000", TODAY);
    expect(r).toMatchObject({ q: "Mari nier", incomplete: false });
    expect((await globalSearch(A.ctx, "\u0000Marinier", TODAY)).groups.length).toBeGreaterThan(0);
  });

  it("cherche dans toutes les familles accessibles, insensible à la casse", async () => {
    expect(await keys(A.ctx, "MARIN")).toEqual([
      "clients",
      "commercial",
      "equipe",
      "fiches",
      "fournisseurs",
      "produits",
      "reservations",
    ]);
    const r = await globalSearch(A.ctx, "  marinier ", TODAY);
    expect(r.q).toBe("marinier");
    expect(r.groups.find((g) => g.key === "reservations")!.items[0]).toMatchObject({
      title: "Marinier",
      detail: "05/12/2026 à 20:00 · 4 couverts · L'Annexe",
    });
    expect(r.groups.find((g) => g.key === "clients")!.items.map((i) => i.title)).toEqual(["Lou Marinier"]);
  });

  it("les mots dans n'importe quel ordre, même s'ils sont dans deux colonnes", async () => {
    expect(await keys(A.ctx, "marinier lou")).toEqual(["clients"]);
    expect(await keys(A.ctx, "Lou Marinier")).toEqual(["clients"]);
    expect(await keys(A.ctx, "marinier iris")).toEqual(["equipe"]);
    expect(await keys(A.ctx, "guerande sel")).toEqual(["produits"]);
    expect(await keys(A.ctx, "agrumes bar")).toEqual(["fiches"]);
    // Tous les mots sont exigés : sinon chaque famille dit qu'elle n'en contient qu'un (C08-252).
    const apart = (await globalSearch(A.ctx, "sel agrumes", TODAY)).groups;
    expect(apart.length).toBeGreaterThan(0);
    expect(apart.every((g) => g.split)).toBe(true);
  });

  it("plus de six résultats : six affichés, « Voir tous » les montre ; six exactement : rien à voir de plus", async () => {
    const item = (name: string) => ({
      organizationId: B.org.id,
      name,
      unit: "kg" as const,
      category: "food" as const,
    });
    const tomates = async (family: SearchFamily | null = null) =>
      (await globalSearch(B.ctx, "tomate", TODAY, db, family)).groups;
    await db.insert(schema.purchaseItems).values([1, 2, 3, 4, 5, 6].map((n) => item(`Tomate ${n}`)));
    expect(await tomates()).toMatchObject([{ key: "produits", items: { length: 6 }, more: false }]);
    await db.insert(schema.purchaseItems).values(item("Tomate 7"));
    expect(await tomates()).toMatchObject([{ key: "produits", items: { length: 6 }, more: true }]);
    expect(await tomates("produits")).toMatchObject([{ key: "produits", items: { length: 7 }, more: false }]);
    expect(await tomates("equipe")).toEqual([]);
  });

  it("« Voir tous » garde les droits et refuse une famille inventée", async () => {
    expect((await globalSearch({ ...A.ctx, role: "purchasing" }, "marinier", TODAY, db, "equipe")).groups).toEqual([]);
    expect(searchFamily("produits")).toBe("produits");
    expect([searchFamily("salaires"), searchFamily(["produits"]), searchFamily(undefined)]).toEqual([null, null, null]);
  });

  it("fournisseur par téléphone, ville ou SIRET ; facture par montant exact ; jamais ceux d'un autre compte", async () => {
    const siret = "12345678900012";
    const [sup] = await db
      .insert(schema.suppliers)
      .values({
        organizationId: B.org.id,
        name: "Cave fictive",
        phone: "01 99 00 12 34",
        city: "Nîmes",
        siret,
        createdBy: B.ctx.userId,
      })
      .returning();
    const items = async (ctx: typeof B.ctx, q: string, key = "fournisseurs") =>
      ((await globalSearch(ctx, q, TODAY)).groups.find((g) => g.key === key)?.items ?? []).map((x) => x.id);
    for (const q of ["0199001234", "+33 1 99 00 12", "nimes", "123 456 789 00012", "caves nimes"]) {
      expect(await items(B.ctx, q), q).toEqual([sup!.id]);
      expect(await items(A.ctx, q), q).toEqual([]);
    }
    const [inv] = await db
      .insert(schema.purchaseInvoices)
      .values({
        organizationId: B.org.id,
        establishmentId: estB,
        supplierId: sup!.id,
        invoiceNumber: "F-77",
        invoiceDate: "2026-12-01",
        totalHt: "1000.00",
        totalVat: "200.00",
        totalTtc: "1200.00",
        createdBy: B.ctx.userId,
      })
      .returning();
    for (const q of ["1 200,00", "1000.00 €"]) expect(await items(B.ctx, q, "factures"), q).toEqual([inv!.id]);
    // Tour 39 : mêmes informations, écrites ou collées autrement.
    for (const q of ["SIRET : 123.456.789.00012", "siren 123 456 789", "FR12123456789", "tel:+33199001234"])
      expect(await items(B.ctx, q), q).toEqual([sup!.id]);
    for (const q of ["€ 1 200,00", "-1200,00 EUR", "montant 1200,00", "1,200.00"])
      expect(await items(B.ctx, q, "factures"), q).toEqual([inv!.id]);
    // Un avoir n'est pas une facture à payer (C08-254).
    const titles = async (q: string) =>
      (await globalSearch(B.ctx, q, TODAY)).groups.find((g) => g.key === "factures")?.items.map((x) => x.title);
    expect(await titles("F-77")).toEqual(["Facture F-77"]);
    await db.insert(schema.purchaseInvoices).values({
      organizationId: B.org.id,
      establishmentId: estB,
      supplierId: sup!.id,
      kind: "credit_note",
      invoiceNumber: "AV-88",
      invoiceDate: "2026-12-02",
      totalHt: "10.00",
      totalVat: "2.00",
      totalTtc: "12.00",
      createdBy: B.ctx.userId,
    });
    expect(await titles("AV-88")).toEqual(["Avoir AV-88"]);
    // C08-252 : aucune fiche ne contient les deux mots, chacune est montrée pour ce qu'elle est.
    const both = await globalSearch(B.ctx, "F-77 roussillon", TODAY);
    expect(both.groups.find((g) => g.key === "factures")).toMatchObject({ split: true, items: [{ id: inv!.id }] });
    expect((await globalSearch(A.ctx, "F-77 roussillon", TODAY)).groups.filter((g) => g.split)).toEqual([]);
    await db
      .update(schema.purchaseInvoices)
      .set({ invoiceNumber: "FA-2026-77" })
      .where(eq(schema.purchaseInvoices.id, inv!.id));
    for (const q of ["FA202677", "FA/2026/77", "facture n°FA‑2026‑77"]) {
      expect(await items(B.ctx, q, "factures"), q).toEqual([inv!.id]);
      expect(await items(A.ctx, q, "factures"), q).toEqual([]);
    }
    expect(await items(B.ctx, "1200,01", "factures")).toEqual([]);
    expect(await items(A.ctx, "1200,00", "factures")).toEqual([]);
  });

  it("le nom exact d'abord, puis ceux qui commencent ainsi : « riz » sans les six « chorizo » (CA08-02)", async () => {
    const row = (name: string) => ({ organizationId: A.org.id, name, unit: "kg" as const, category: "food" as const });
    const others = ["A", "B", "C", "D", "E", "F"].map((x) => row(`${x} chorizo`));
    await db.insert(schema.purchaseItems).values([...others, row("Farine de riz"), row("Riz rond"), row("Riz")]);
    const { groups } = await globalSearch(A.ctx, "riz", TODAY);
    const names = groups.find((g) => g.key === "produits")!.items.map((x) => x.title);
    expect(names).toEqual(["Riz", "Riz rond", "Farine de riz"]);
    // Un caractère spécial tapé reste un caractère.
    expect((await globalSearch(A.ctx, "riz%", TODAY)).groups).toEqual([]);
  });

  it("une réservation ou un salarié par téléphone ou e-mail ; jamais ceux d'un autre compte", async () => {
    await createReservation(A.ctx, {
      establishmentId: est2,
      day: "2026-12-06",
      time: "20:00",
      covers: 2,
      name: "Client Fictif",
      phone: "06 99 88 77 66",
    });
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Fictive",
      phone: "07 11 22 33 44",
      email: "zoe.fictive@exemple.test",
    });
    expect(await keys(A.ctx, "06 99 88 77 66")).toContain("reservations");
    expect(await keys(A.ctx, "+33 7 11 22 33 44")).toContain("equipe");
    expect(await keys(A.ctx, "zoe.fictive@exemple.test")).toEqual(["equipe"]);
    expect(await keys(B.ctx, "06 99 88 77 66")).not.toContain("reservations");
    expect(await keys(B.ctx, "+33 7 11 22 33 44")).not.toContain("equipe");
  });

  it("faute de frappe : proposition selon les droits, jamais avec un nom d'un autre compte", async () => {
    expect(await searchSuggestion(A.ctx, "guérnade", TODAY)).toBe("guérande");
    expect(await searchSuggestion(A.ctx, "sel guérnade", TODAY)).toBe("sel guérande");
    expect(await searchSuggestion(B.ctx, "guérnade", TODAY)).toBeNull();
    expect(await searchSuggestion({ ...A.ctx, role: "staff" }, "guérnade", TODAY)).toBeNull();
    expect(await searchSuggestion(A.ctx, "zzqxwv", TODAY)).toBeNull();
    expect(await searchSuggestion(A.ctx, "BC-2026-9999", TODAY)).toBeNull();
    // Écrit collé (C08-244) : la proposition trouve, et le raccourci « Chercher le lot » ne la cache pas.
    expect(await searchSuggestion(A.ctx, "baraux", TODAY)).toBeNull();
    await db
      .insert(schema.purchaseItems)
      .values({ organizationId: A.org.id, name: "7 Zest 33cl", unit: "pièce", category: "food" });
    const typed = await globalSearch(A.ctx, "7zest", TODAY);
    expect(typed.groups.map((g) => g.key)).toEqual(["lots"]);
    expect(await suggestionFor(A.ctx, "7zest", TODAY, typed.groups)).toBe("7 Zest");
  });

  it("deux personnes du même nom se distinguent, un nom unique ne change pas (C08-238)", async () => {
    await createCustomer(A.ctx, { firstName: "Paul", lastName: "Homonyme", phone: "0600000201" });
    await createCustomer(A.ctx, { firstName: "Paul", lastName: "Homonyme", email: "paul@exemple.test" });
    for (const startDate of ["2025-03-01", "2026-04-02"]) {
      const { id } = await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Paul",
        birthName: "Homonyme",
        contract: { kind: "cdi", startDate, position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
      });
      // Embauchée un autre jour : deux envois à la suite seraient pris pour un double appui.
      await db
        .update(schema.employees)
        .set({ createdAt: new Date("2026-01-01T08:00:00Z") })
        .where(eq(schema.employees.id, id));
    }
    const { groups } = await globalSearch(A.ctx, "paul homonyme", TODAY);
    const said = (key: string) =>
      groups
        .find((g) => g.key === key)!
        .items.map((i) => i.detail)
        .sort();
    expect(said("clients")).toEqual(["06 00 00 02 01 · 0 visite", "paul@exemple.test · 0 visite"]);
    expect(said("equipe").map((d) => d.split(" · ")[0])).toEqual(["depuis le 01/03/2025", "depuis le 02/04/2026"]);
    const alone = await globalSearch(A.ctx, "lou marinier", TODAY);
    expect(alone.groups.find((g) => g.key === "clients")!.items[0]!.detail).toBe("0 visite");
    expect(JSON.stringify(groups)).not.toContain("repere");
  });

  it("faute de frappe sur un client, un équipement, un prestataire ou un restaurant (C08-182)", async () => {
    await createCustomer(A.ctx, { lastName: "Roussel", firstName: "Fictif" });
    await db.insert(schema.directoryContacts).values({
      organizationId: A.org.id,
      establishmentId: est,
      name: "Dépannage Fictivolt",
      trade: "autre",
      createdBy: A.ctx.userId,
    });
    const say = (ctx: Parameters<typeof searchSuggestion>[0], q: string) => searchSuggestion(ctx, q, TODAY);
    expect(await say(A.ctx, "rousel")).toBe("roussel");
    expect(await say(A.ctx, "fictivlot")).toBe("fictivolt");
    expect(await say(A.ctx, "anexe")).toBe("annexe");
    // Le nom d'un client ne sort pas pour qui n'a pas le droit de voir les clients, ni dans un autre compte.
    expect(await say({ ...A.ctx, role: "cuisine" }, "rousel")).toBeNull();
    expect(await say(B.ctx, "rousel")).toBeNull();
    expect(await say({ ...A.ctx, establishmentIds: [est2] }, "fictivlot")).toBeNull();
  });

  it("une page au nom voisin ne cache plus la proposition ; une vraie réponse, si", async () => {
    const page = { key: "pages", label: "Pages", items: [{ id: "x", title: "Équipe", detail: "", href: "/equipe" }] };
    expect(await suggestionFor(A.ctx, "rousel", TODAY, [{ ...page, weak: true }])).toBe("roussel");
    expect(await suggestionFor(A.ctx, "rousel", TODAY, [page])).toBeNull();
    expect(await suggestionFor(A.ctx, "housel", TODAY, [{ ...page, weak: true }])).toBeNull();
  });

  it("documents : pas de résultat sans le droit d'ouvrir la page Documents", async () => {
    await db.insert(schema.businessDocuments).values({
      organizationId: A.org.id,
      establishmentId: est,
      category: "autre",
      title: "Bail",
      createdBy: A.ctx.userId,
    });
    expect(await keys(A.ctx, "bail")).toContain("documents");
    expect(await keys({ ...A.ctx, role: "purchasing" }, "bail")).not.toContain("documents");
  });

  it("un bon de commande par numéro ou fournisseur, selon le droit et le périmètre", async () => {
    const [sup] = await db.select().from(schema.suppliers).where(eq(schema.suppliers.organizationId, A.org.id));
    await db.insert(schema.purchaseOrders).values({
      organizationId: A.org.id,
      establishmentId: est2,
      supplierId: sup!.id,
      number: "BC-2026-0042",
      status: "sent",
      expectedDate: "2026-12-03",
      totalHt: "120.5",
      createdBy: A.ctx.userId,
    });
    const found = async (ctx: typeof A.ctx, q: string) =>
      (await globalSearch(ctx, q, TODAY)).groups.find((g) => g.key === "commandes")?.items ?? [];
    expect((await found(A.ctx, "bc-2026-0042"))[0]).toMatchObject({
      title: "Commande BC-2026-0042",
      detail: expect.stringMatching(/^Marée Marinier · envoyée · livraison 03\/12\/2026 · 120,50\s€ HT · L'Annexe$/),
    });
    expect(await found(A.ctx, "0042 marée")).toHaveLength(1);
    expect(await found({ ...A.ctx, role: "manager", establishmentIds: [est] }, "0042")).toEqual([]);
    expect(await found(B.ctx, "0042")).toEqual([]);
    // Annulée, elle passe après les autres, même si sa livraison était prévue plus tard (C08-202).
    await db.insert(schema.purchaseOrders).values({
      organizationId: A.org.id,
      establishmentId: est2,
      supplierId: sup!.id,
      number: "BC-2026-0099",
      status: "sent",
      cancelledAt: new Date(),
      expectedDate: "2027-01-15",
      totalHt: "80",
      createdBy: A.ctx.userId,
    });
    expect((await found(A.ctx, "marée")).map((x) => x.title)).toEqual([
      "Commande BC-2026-0042",
      "Commande BC-2026-0099",
    ]);
    await db.delete(schema.purchaseOrders).where(eq(schema.purchaseOrders.organizationId, A.org.id));
  });

  it("un document trouvé par son contenu le dit, et passe après ceux trouvés par leur titre", async () => {
    const doc = { organizationId: A.org.id, establishmentId: est, category: "autre", createdBy: A.ctx.userId };
    await db.insert(schema.businessDocuments).values([
      {
        ...doc,
        title: "Attestation",
        contentText: "contrat ramonage hotte",
        fileVersion: 1,
        contentVersion: 1,
      },
      { ...doc, title: "Ramonage 2026" },
    ]);
    const docs = (await globalSearch(A.ctx, "ramonage", TODAY)).groups.find((g) => g.key === "documents")!.items;
    expect(docs.map((d) => [d.title, d.detail])).toEqual([
      ["Ramonage 2026", "Le Phare"],
      ["Attestation", "trouvé dans le texte du document · Le Phare"],
    ]);
  });

  it("les anciens salariés ne cachent pas la personne présente ; ils passent après et le disent (C08-193)", async () => {
    const add = (firstName: string) =>
      createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Tamaris",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Runner",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      });
    const E = schema.employees;
    for (const n of ["Abel", "Basile", "Côme", "Denis", "Élie", "Fabien"]) await add(n);
    await db.update(E).set({ archivedAt: new Date() }).where(eq(E.birthName, "Tamaris"));
    await add("Zacharie");
    const team = (await globalSearch(A.ctx, "tamaris", TODAY)).groups.find((g) => g.key === "equipe")!;
    expect(team.more).toBe(true);
    expect(team.items[0]).toMatchObject({ title: "Zacharie Tamaris", detail: "Runner · Salle · Le Phare" });
    expect(team.items[1]!.detail).toContain("sorti(e) des effectifs");
    await db.update(E).set({ archivedAt: new Date() }).where(eq(E.birthName, "Tamaris"));
  });

  it("une demande close passe après et le dit ; une échéance dépassée aussi (C08-195)", async () => {
    const lead = {
      organizationId: A.org.id,
      establishmentId: est,
      contactName: "Agence Fictive",
      createdBy: A.ctx.userId,
    };
    await db.insert(schema.leads).values([
      { ...lead, title: "Banquet ouvert", createdAt: new Date("2026-01-01T10:00:00Z") },
      { ...lead, title: "Banquet perdu", stage: "perdu", lostReason: "Trop cher" },
    ]);
    const items = async (q: string, key: string) =>
      (await globalSearch(A.ctx, q, TODAY)).groups.find((g) => g.key === key)!.items.map((x) => [x.title, x.detail]);
    expect(await items("banquet", "commercial")).toEqual([
      ["Banquet ouvert", "Agence Fictive · Le Phare"],
      ["Banquet perdu", "Agence Fictive · perdue · Le Phare"],
    ]);
    const doc = { organizationId: A.org.id, establishmentId: est, category: "autre", createdBy: A.ctx.userId };
    await db.insert(schema.businessDocuments).values([
      { ...doc, title: "Bail Verveine A", expiresOn: "2026-01-31" },
      { ...doc, title: "Bail Verveine A", expiresOn: "2024-01-31" },
      { ...doc, title: "Bail Verveine B", expiresOn: "2027-01-31" },
      { ...doc, title: "Bail Verveine B", expiresOn: "2030-01-31" },
    ]);
    // Celui qui vaut encore d'abord, puis les anciennes versions, la plus récente en premier (C08-197).
    expect(await items("verveine", "documents")).toEqual([
      ["Bail Verveine B", "échéance 31/01/2030 · Le Phare"],
      ["Bail Verveine B", "échéance 31/01/2027 · Le Phare"],
      ["Bail Verveine A", "échéance dépassée depuis le 31/01/2026 · Le Phare"],
      ["Bail Verveine A", "échéance dépassée depuis le 31/01/2024 · Le Phare"],
    ]);
    // Deux papiers du même nom, sans échéance : le jour d'ajout les distingue (C08-254).
    const at = (d: string) => ({ ...doc, title: "Notice Glycine", createdAt: new Date(`${d}T10:00:00Z`) });
    await db.insert(schema.businessDocuments).values([at("2026-03-02"), at("2026-05-04")]);
    expect((await items("glycine", "documents")).map((x) => x[1])).toEqual([
      "ajouté le 04/05/2026 · Le Phare",
      "ajouté le 02/03/2026 · Le Phare",
    ]);
  });

  it("une phrase : la fiche citée, sa famille d'abord ; la date d'une phrase ouvre la journée", async () => {
    const all = await keys(A.ctx, "congelateur");
    expect(all).toContain("haccp");
    // « température » n'est écrit dans aucune fiche : le nom de l'équipement suffit.
    expect(await keys(A.ctx, "température du grand froid")).toContain("haccp");
    const day = await globalSearch(A.ctx, "ventes du 15 décembre", TODAY);
    expect(day.q).toBe("ventes du 15 décembre");
    expect(day.groups[0]!.key).toBe("jour");
    // Un mot inconnu de plus ne fait rien inventer, et l'autre organisation reste invisible.
    expect(await keys(A.ctx, "contrat introuvablissime")).toEqual([]);
    expect(await keys(B.ctx, "température du grand froid")).toEqual([]);
  });

  it("C-12 : équipements HACCP par type sans accent, numéro de lot ; jamais l'autre organisation", async () => {
    const r = await globalSearch(A.ctx, "congelateur", TODAY);
    expect(r.groups.find((g) => g.key === "haccp")!.items.map((i) => [i.title, i.detail])).toEqual([
      ["Grand froid", "Congélateur · Réserve · Le Phare"],
    ]);
    // Le lien arrive sur la ligne de l'équipement, pas en haut de la liste.
    const cold = r.groups.find((g) => g.key === "haccp")!.items[0]!;
    expect(cold.href).toMatch(new RegExp(`^/haccp/equipements\\?e=[^#]+#equipement-${cold.id}$`));
    expect(r.groups.some((g) => g.key === "lots")).toBe(false);
    expect(await keys(A.ctx, "congélateurs")).toContain("haccp");
    expect((await globalSearch(A.ctx, "LOT-2412", TODAY)).groups.find((g) => g.key === "lots")!.items[0]!.href).toBe(
      "/haccp/tracabilite/lot?e=all&q=LOT-2412",
    );
    expect((await globalSearch(B.ctx, "grand froid", TODAY)).groups.some((g) => g.key === "haccp")).toBe(false);
  });

  it("chaque résultat nomme son restaurant et s'ouvre dessus ; un accès à un seul restaurant reste simple (C08-190)", async () => {
    const team = async (ctx: typeof A.ctx) =>
      (await globalSearch(ctx, "iris marinier", TODAY)).groups.find((g) => g.key === "equipe")!.items[0]!;
    const all = await team(A.ctx);
    expect(all).toMatchObject({ detail: "Serveuse · Salle · Le Phare", href: `/equipe/${all.id}?e=${est}` });
    const one = await team({ ...A.ctx, role: "manager", establishmentIds: [est] });
    expect(one).toMatchObject({ detail: "Serveuse · Salle", href: `/equipe/${one.id}` });
    // Une fiche commune à tous les restaurants (client, fournisseur, produit) n'en nomme aucun.
    const shared = (await globalSearch(A.ctx, "marinier", TODAY)).groups.filter((g) =>
      ["clients", "fournisseurs"].includes(g.key),
    );
    expect(shared.flatMap((g) => g.items).filter((x) => x.href.includes("e="))).toEqual([]);
  });

  it("moins de 2 caractères : rien ; jokers SQL échappés", async () => {
    expect((await globalSearch(A.ctx, "m", TODAY)).groups).toEqual([]);
    expect(likePattern("50%_x\\")).toBe("%50\\%\\_x\\\\%");
    expect(await keys(A.ctx, "%%")).toEqual([]);
  });

  it("selon le rôle et le périmètre ; jamais une autre organisation", async () => {
    // Chef : pas de demandes commerciales ni de devis.
    expect(await keys({ ...A.ctx, role: "chef" }, "marin")).toEqual([
      "clients",
      "equipe",
      "fiches",
      "fournisseurs",
      "produits",
      "reservations",
    ]);
    // Responsable limité au premier établissement : la réservation de l'Annexe disparaît.
    expect(await keys({ ...A.ctx, role: "manager", establishmentIds: [est] }, "marin")).not.toContain("reservations");
    const other = await globalSearch(B.ctx, "marinier", TODAY);
    expect(other.groups.map((g) => g.key)).toEqual(["clients"]);
    expect(other.groups[0]!.items.map((i) => i.title)).toEqual(["Secret Marinier"]);
  });
});

describe("Recherche incomplète (audit 360°, chantier 08)", () => {
  it("une famille en panne ne cache pas les autres, et la page le sait", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const spy = vi.spyOn(customers, "listCustomers").mockRejectedValue(new Error("panne"));
    const r = await globalSearch(A.ctx, "Iris", TODAY);
    expect(r.incomplete).toBe(true);
    expect(r.groups.map((g) => g.key)).toContain("equipe");
    spy.mockRestore();
    warn.mockRestore();
    expect((await globalSearch(A.ctx, "Iris", TODAY)).incomplete).toBe(false);
  });
});
