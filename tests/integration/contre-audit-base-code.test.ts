import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { Fetcher } from "@/lib/pennylane/client";
import type { MetaFetcher } from "@/lib/social/meta";
import { runAutoSyncs } from "@/lib/services/account/connect";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addQuote } from "@/lib/services/compliance/maintenance-devis";
import { disconnectPennylane, savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { syncPennylane } from "@/lib/services/finance/pennylane";
import { adjustLoyalty, saveProgram } from "@/lib/services/marketing/loyalty";
import { connectClub, disconnectClub, syncClub } from "@/lib/services/marketing/group-bookings";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { addHourBankCorrection } from "@/lib/services/team/hour-bank";
import { addLeaveAdjustment } from "@/lib/services/team/leave";
import { createEmployee } from "@/lib/services/team/team";
import { deleteEmployee } from "@/lib/services/team/team-depart";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Audit 360°, contre-audit indépendant des tours 2 à 8 (C12-034 à C12-037). Données fictives, aucun appel extérieur.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, equipment: string;
const PNG = (n: number) =>
  Buffer.concat([
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
    Buffer.from([n]),
  ]);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Contre-audit");
  const co = await createCompany(A.ctx, { legalName: "Contre-audit SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
  emp = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Léa", birthName: "Fictive" }))
    .id;
  const [e] = await db
    .insert(schema.equipment)
    .values({ organizationId: A.org.id, establishmentId: est, name: "Four fictif", kind: "autre", createdBy: A.userId })
    .returning({ id: schema.equipment.id });
  equipment = e!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("connexion changée pendant une lecture (C12-036)", () => {
  const R = schema.pennylaneRecords,
    IC = schema.integrationConnections;
  const reponse = (body: unknown): Awaited<ReturnType<Fetcher>> => ({
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  });
  const JETON = { alpha: "pl_test_alpha_0123456789abcdef", beta: "pl_test_beta_0123456789abcdefg" };
  /** Deux sociétés fictives ; `pendant` est lancé une fois, au milieu de la lecture d'Alpha. */
  let pendant: (() => Promise<unknown>) | null = null;
  const faux: Fetcher = async (url, init) => {
    const beta = JSON.stringify(init).includes(JETON.beta);
    const path = new URL(url).pathname.replace(/^.*\/v2/, "");
    if (path === "/me")
      return reponse({ user: {}, company: beta ? { id: 2, name: "Beta SAS" } : { id: 1, name: "Alpha SAS" } });
    if (path === "/supplier_invoices" && !beta && pendant) {
      const geste = pendant;
      pendant = null;
      await geste();
    }
    const items =
      path === "/supplier_invoices"
        ? [
            {
              id: beta ? 20 : 10,
              invoice_number: beta ? "BETA-1" : "ALPHA-1",
              date: "2026-12-01",
              amount: "10.00",
              payment_status: "to_be_paid",
            },
          ]
        : [];
    return reponse({ has_more: false, next_cursor: null, items });
  };
  const pieces = async () =>
    (await db.select({ n: R.number }).from(R).where(eq(R.organizationId, A.org.id)).orderBy(asc(R.number))).map(
      (r) => r.n,
    );
  const connexion = async () =>
    (
      await db
        .select()
        .from(IC)
        .where(and(eq(IC.organizationId, A.org.id), eq(IC.provider, "pennylane")))
    )[0]!;

  it("Pennylane relié à une autre société : aucune pièce de l'ancienne ne revient, la nouvelle est lue", async () => {
    await savePennylaneToken(A.ctx, est, JETON.alpha, db, faux);
    expect(await pieces()).toEqual(["ALPHA-1"]);
    pendant = async () => {
      await disconnectPennylane(A.ctx, est);
      // La première lecture de Beta est refusée : celle d'Alpha n'est pas encore finie.
      await savePennylaneToken(A.ctx, est, JETON.beta, db, faux).catch((e: Error) =>
        expect(e.message).toContain("déjà en cours"),
      );
    };
    await syncPennylane(A.ctx, est, db, faux);
    expect(await pieces()).toEqual([]);
    expect((await connexion()).nextSyncAt).not.toBeNull();
    await runAutoSyncs(new Date(Date.now() + 60_000), db, faux);
    expect(await pieces()).toEqual(["BETA-1"]);
    expect((await connexion()).lastSyncAt).not.toBeNull();
  });

  it("compte du Club retiré pendant la lecture : ses groupes ne sont pas ajoutés", async () => {
    const vide = { read: async () => ({ groups: [], skipped: [] }) } as never;
    await connectClub(A.ctx, est, { login: "resto", password: "fictif" }, new Date(), db, vide);
    const lecteur = {
      read: async () => {
        await disconnectClub(A.ctx, est);
        return { groups: [], skipped: [] };
      },
    } as never;
    await expect(syncClub(A.ctx, est, new Date(), db, lecteur)).rejects.toThrow("pendant la lecture");
  });

  it("autre page Meta enregistrée pendant la vérification de la première : la seconde reste", async () => {
    let relie = false;
    const meta: MetaFetcher = async (url) => {
      if (!relie) {
        relie = true;
        await saveMetaConnection(A.ctx, est, "EAAfictifDeux0123456789abcdef01234", "222222", db, meta);
      }
      const id = /\/(111111|222222)/.exec(url)?.[1];
      return { status: 200, text: async () => JSON.stringify({ id, name: `Page ${id}` }) };
    };
    await saveMetaConnection(A.ctx, est, "EAAfictifUn0123456789abcdef0123456", "111111", db, meta);
    const lignes = await db.select().from(IC).where(eq(IC.organizationId, A.org.id));
    const c = lignes.find((l) => (l.publicConfig as { pageId?: string }).pageId);
    expect(c).toMatchObject({ status: "connected", publicConfig: { pageId: "222222", pageName: "Page 222222" } });
  });
});

describe("saisie renvoyée avec une correction (C12-034)", () => {
  const embauche = (plus: object = {}, contrat: object = {}) =>
    createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Tom",
      birthName: "Exemple",
      ...plus,
      contract: {
        kind: "cdi",
        startDate: "2026-12-01",
        position: "Cuisinier fictif",
        weeklyHours: "35",
        hourlyRateGross: "13",
        ...contrat,
      },
    });

  it("embauche : identique, une seule fiche ; corrigée, refus clair au lieu d'une perte", async () => {
    const iban = "FR14 2004 1010 0505 0001 3M02 606";
    const a = await embauche({ iban });
    expect((await embauche({ iban })).id).toBe(a.id);
    for (const [plus, contrat] of [
      [{ iban }, { hourlyRateGross: "15" }],
      [{ iban, city: "Paris" }, {}],
      [{}, {}],
    ])
      await expect(embauche(plus, contrat)).rejects.toThrow("vient d'être créée avec d'autres informations");
    expect(await db.$count(schema.employees, eq(schema.employees.firstName, "Tom"))).toBe(1);
  });

  it("intervention renvoyée en cochant « réparée » et un contrôle : les deux sont faits, une seule visite", async () => {
    const panne = await reportIssue(A.ctx, { equipmentId: equipment, title: "Fuite", severity: "genant" }, null);
    const visite = (plus: object) =>
      recordIntervention(A.ctx, {
        equipmentId: equipment,
        issueId: panne.id,
        performedOn: "2026-12-01",
        kind: "curative",
        provider: "Réparateur fictif",
        description: "Joint changé",
        ...plus,
      } as never);
    const v = await visite({});
    const complet = { resolveIssue: true, registerTopic: "gaz" };
    expect((await visite(complet)).id).toBe(v.id);
    await visite(complet);
    const [p] = await db.select().from(schema.maintenanceIssues).where(eq(schema.maintenanceIssues.id, panne.id));
    expect(p!.status).toBe("resolu");
    expect(await db.$count(schema.registerEntries, eq(schema.registerEntries.topic, "gaz"))).toBe(1);
    expect(await db.$count(schema.maintenanceInterventions)).toBe(1);
    // Le rapport était déjà au registre : la visite complète sa ligne, une seule fois.
    await db.insert(schema.registerEntries).values({
      organizationId: A.org.id,
      establishmentId: est,
      kind: "controle",
      topic: "gaz",
      title: "Installation de gaz",
      performedOn: "2026-11-15",
      source: "document",
      createdBy: A.userId,
    });
    for (let i = 0; i < 2; i++) await visite({ performedOn: "2026-11-15", registerTopic: "gaz" });
    const lignes = await db
      .select({ o: schema.registerEntries.observations })
      .from(schema.registerEntries)
      .where(eq(schema.registerEntries.performedOn, "2026-11-15"));
    expect(lignes).toEqual([{ o: "Four fictif : Joint changé" }]);
  });

  it("deux photos ou deux devis différents sont gardés ; le même fichier renvoyé, non", async () => {
    const panne = (n: number) =>
      reportIssue(A.ctx, { equipmentId: equipment, title: "Voyant", severity: "mineur" }, PNG(n));
    const p = await panne(1);
    expect((await panne(1)).id).toBe(p.id);
    expect((await panne(2)).id).not.toBe(p.id);
    const devis = (n: number) =>
      addQuote(A.ctx, { issueId: p.id, repairer: "Réparateur fictif", amountHt: "300" }, {
        name: "image.jpg",
        bytes: PNG(n),
      } as never);
    const d = await devis(1);
    expect((await devis(1)).id).toBe(d.id);
    expect((await devis(2)).id).not.toBe(d.id);
  });

  it("+1, −1, +1 dans la minute : les trois comptent ; un double appui, une fois", async () => {
    await saveProgram(A.ctx, {
      establishmentId: est,
      visitsPerReward: 10,
      rewardLabel: "Dessert",
      active: true,
      startsOn: "2026-01-01",
    } as never);
    const [c] = await db
      .insert(schema.customers)
      .values({ organizationId: A.org.id, firstName: "Client", lastName: "Fictif", createdBy: A.userId } as never)
      .returning({ id: schema.customers.id });
    const suites: [Parameters<typeof db.$count>[0], (n: number) => Promise<unknown>][] = [
      [
        schema.loyaltyEvents,
        (n) =>
          adjustLoyalty(A.ctx, { establishmentId: est, customerId: c!.id, visits: n, reason: "Erreur" }, "2026-12-23"),
      ],
      [
        schema.leaveAdjustments,
        (n) =>
          addLeaveAdjustment(A.ctx, {
            employeeId: emp,
            counter: "cp_n",
            effectiveDate: "2026-12-01",
            amount: String(n),
            reason: "Reprise",
          }),
      ],
      [
        schema.hourBankAdjustments,
        (n) =>
          addHourBankCorrection(A.ctx, {
            establishmentId: est,
            employeeId: emp,
            minutes: n * 60,
            date: "2026-12-10",
            reason: "Reprise",
          }),
      ],
    ];
    for (const [table, ajouter] of suites) {
      for (const n of [1, 1, -1, 1, 1]) await ajouter(n);
      expect(await db.$count(table)).toBe(3);
    }
  });
});

describe("suppression d'une fiche salarié (C12-037)", () => {
  it("un accident du travail au registre bloque, avec un message clair", async () => {
    const id = (
      await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Max", birthName: "Fictif" })
    ).id;
    await db.insert(schema.accidentRecords).values({
      organizationId: A.org.id,
      establishmentId: est,
      recordNo: 1,
      employeeId: id,
      personName: "Max Fictif",
      occurredOn: "2026-12-01",
      occurredTime: "12:00",
      place: "Cuisine",
      circumstances: "Fictif",
      injury: "Coupure au doigt",
      createdBy: A.userId,
    });
    await expect(deleteEmployee(A.ctx, id)).rejects.toThrow("1 accident du travail au registre");
  });
});
