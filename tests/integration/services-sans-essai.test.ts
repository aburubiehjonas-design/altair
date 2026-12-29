import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { alertAccountTargeted, alertPlatformBurst } from "@/lib/services/account/security-alerts";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { createProduct } from "@/lib/services/purchasing/products";
import { productionPlan } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { createRule, runAutomations } from "@/lib/services/steering/automations";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { planReview, reviewBoard } from "@/lib/services/team/team-development";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Audit 360° chantier 12, tour 20 : services qu'aucun essai n'exécutait. Données fictives, aucun envoi réel.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lina: string;
const JOUR = "2026-12-15";
const midi = new Date(`${JOUR}T12:00:00+01:00`);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("SansEssai");
  const co = await createCompany(A.ctx, { legalName: "Sans essai SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
  lina = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2020-01-06", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

const messages = (kind: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, kind)));

describe("automatisations", () => {
  it("retard au pointage : la situation attend une validation, une seule fois", async () => {
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: lina,
      date: JOUR,
      startTime: "10:00",
      endTime: "15:00",
    });
    await db.insert(schema.clockEvents).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: lina,
      day: JOUR,
      kind: "in",
      at: new Date(`${JOUR}T10:40:00+01:00`),
      source: "borne",
      status: "ok",
      createdBy: A.userId,
    });
    await createRule(A.ctx, {
      name: "Retards",
      trigger: "retard",
      recipientIds: [A.userId],
      approverId: A.userId,
      params: { minutes: 15 },
    });
    await runAutomations(A.org.id, JOUR, 12, db, midi);
    await runAutomations(A.org.id, JOUR, 12, db, midi);
    const attente = await db
      .select()
      .from(schema.automationApprovals)
      .where(eq(schema.automationApprovals.organizationId, A.org.id));
    expect(attente).toHaveLength(1);
    expect(attente[0]!.title).toBe("Lina Exemple : arrivée 40 min après le shift prévu");
    expect(await messages("automatisation_a_valider")).toHaveLength(1);
    // C16-216 : un second retard, le message précédent encore non lu : un seul reste, et il compte les deux.
    const tom = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Tom",
        birthName: "Exemple",
        contract: {
          kind: "cdi",
          startDate: "2020-01-06",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: tom,
      date: JOUR,
      startTime: "10:00",
      endTime: "15:00",
    });
    await db.insert(schema.clockEvents).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: tom,
      day: JOUR,
      kind: "in",
      at: new Date(`${JOUR}T10:30:00+01:00`),
      source: "borne",
      status: "ok",
      createdBy: A.userId,
    });
    await runAutomations(A.org.id, JOUR, 12, db, midi);
    const unread = (await messages("automatisation_a_valider")).filter((m) => !m.readAt);
    expect(unread.map((m) => m.title)).toEqual(["Retards : 2 situations à valider"]);
  });

  it("panne et entretien en retard : une demande d'intervention chacun, jamais en double", async () => {
    const appareil = (name: string, extra = {}) =>
      db
        .insert(schema.equipment)
        .values({ organizationId: A.org.id, establishmentId: est, name, kind: "autre", createdBy: A.userId, ...extra })
        .returning({ id: schema.equipment.id })
        .then((r) => r[0]!.id);
    const four = await appareil("Four fictif", { servicePartner: "Dépannage fictif" });
    await appareil("Hotte fictive", { serviceEveryMonths: 12, installedOn: "2024-01-10" });
    await reportIssue(A.ctx, { equipmentId: four, title: "Ne chauffe plus", severity: "bloquant" }, null);
    await createRule(A.ctx, {
      name: "Pannes",
      trigger: "maintenance",
      action: "draft_maintenance_request",
      recipientIds: [A.userId],
    });
    await runAutomations(A.org.id, JOUR, 12, db, midi);
    await runAutomations(A.org.id, JOUR, 12, db, midi);
    const brouillons = await db
      .select()
      .from(schema.automationDrafts)
      .where(eq(schema.automationDrafts.organizationId, A.org.id));
    expect(brouillons.map((b) => b.title).sort()).toEqual([
      "Demande d'intervention : Four fictif (Ne chauffe plus)",
      "Demande d'intervention : entretien de Hotte fictive",
    ]);
    const texte = (brouillons.find((b) => b.title.includes("Four"))!.payload as { text: string }).text;
    expect(texte).toContain("Panne : Ne chauffe plus");
    // Ce qui n'est pas connu est écrit comme tel, jamais inventé.
    expect(texte).toContain("marque Donnée manquante");
  });

  it("deux alertes sur la même page : une règle avec délai les annonce ensemble, sans erreur (C19-192)", async () => {
    await createRule(A.ctx, {
      name: "Pannes qui durent",
      trigger: "maintenance",
      recipientIds: [A.userId],
      delayMinutes: 60,
    });
    const recues = async () =>
      (await messages("automatisation")).filter((m) => m.body?.startsWith("Pannes qui durent"));
    await runAutomations(A.org.id, JOUR, 12, db, midi);
    expect(await recues()).toHaveLength(0);
    await runAutomations(A.org.id, JOUR, 13, db, new Date(midi.getTime() + 61 * 60_000));
    const [recue, ...autres] = await recues();
    expect(autres).toHaveLength(0);
    expect(recue!.title).toBe("Bistrot fictif : 1 panne bloquante");
    expect(recue!.body).toContain("Aussi : Bistrot fictif : entretien en retard");
  });

  it("une règle dont la lecture échoue n'empêche pas les suivantes (C19-193)", async () => {
    const regles = schema.automationRules;
    const lendemain = "2026-12-16";
    // Horaire illisible, comme une ancienne donnée abîmée : la première règle échoue à la lecture.
    const abimee = await createRule(A.ctx, { name: "Abîmée", trigger: "maintenance", recipientIds: [A.userId] });
    await db
      .update(regles)
      .set({ conditions: { keyword: 12 as unknown as string }, createdAt: new Date("2020-01-01") })
      .where(eq(regles.id, abimee.id));
    await createRule(A.ctx, { name: "Saine", trigger: "maintenance", recipientIds: [A.userId] });
    await runAutomations(A.org.id, lendemain, 12, db, new Date(`${lendemain}T12:00:00+01:00`));
    const recues = (await messages("automatisation")).map((m) => m.body ?? "");
    expect(recues.some((b) => b.startsWith("Saine"))).toBe(true);
    expect(recues.some((b) => b.startsWith("Abîmée"))).toBe(false);
  });
});

describe("alertes de sécurité", () => {
  it("rafale d'échecs : vingt refus au même instant préviennent le fondateur une seule fois (C12-068)", async () => {
    await connectPlatformMailbox(A.org.id);
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
    await Promise.all(Array.from({ length: 20 }, () => alertPlatformBurst()));
    const envois = () =>
      db
        .select()
        .from(schema.emailOutbox)
        .where(eq(schema.emailOutbox.subject, "Alerte ALTAIR : rafale d'échecs de connexion"));
    expect(await envois()).toHaveLength(1);
    expect(await alertPlatformBurst()).toBeNull();
    // Une heure plus tard, une nouvelle rafale prévient de nouveau.
    await alertPlatformBurst(db, new Date(Date.now() + 2 * 3_600_000));
    expect(await envois()).toHaveLength(2);
  });

  it("compte visé : le titulaire est prévenu dans sa cloche", async () => {
    await alertAccountTargeted(A.userId);
    expect(await messages("essais_mot_de_passe")).toHaveLength(1);
  });
});

describe("lectures", () => {
  it("mise en place : sous-recettes, pertes et couverts prévus donnent les quantités à sortir", async () => {
    const farine = (await createProduct(A.ctx, { name: "Farine fictive", unit: "kg", category: "food" })).id;
    const pate = await saveRecipe(A.ctx, null, {
      name: "Pâte fictive",
      course: "preparation",
      portions: "1",
      yieldQuantity: "2",
      yieldUnit: "kg",
      lines: [{ itemId: farine, quantity: "1", unit: "kg", wastePct: "20" }],
    });
    const tarte = await saveRecipe(A.ctx, null, {
      name: "Tarte fictive",
      course: "dessert",
      portions: "8",
      sellingPriceTtc: "6,60",
      lines: [{ subRecipeId: pate.id, quantity: "400", unit: "g" }],
    });
    await saveRecipe(A.ctx, null, {
      name: "Soupe sans prix",
      course: "entree",
      portions: "1",
      lines: [{ itemId: farine, quantity: "10", unit: "g" }],
    });
    const { dishes, unpriced, result } = await productionPlan(A.ctx, [
      { recipeId: tarte.id, servings: 40 },
      { recipeId: pate.id, servings: 10 }, // une préparation ne se vend pas : ignorée
    ]);
    expect(dishes.map((d) => d.name)).toEqual(["Tarte fictive"]);
    expect(unpriced.map((d) => d.name)).toEqual(["Soupe sans prix"]); // absente de la liste, l'écran dit pourquoi
    // 40 parts = 5 tartes = 2 kg de pâte = 1 kg net de farine, soit 1,25 kg à sortir avec 20 % de perte.
    expect(result.preparations.map((p) => [p.name, Number(p.quantity) * (p.unit === "g" ? 1 : 1000)])).toEqual([
      ["Pâte fictive", 2000],
    ]);
    expect(result.products.map((p) => [p.name, Number(p.quantity) * (p.unit === "g" ? 1 : 1000)])).toEqual([
      ["Farine fictive", 1250],
    ]);
    expect(result.unknownYield).toEqual([]);
  });

  it("tableau des entretiens : l'échéance légale en retard se voit, puis passe en « planifié », sans charger les signatures", async () => {
    const avant = await reviewBoard(A.ctx, [est], JOUR);
    const deLina = avant.rows.find((r) => r.employee.id === lina)!;
    expect(avant.late).toBeGreaterThan(0);
    await planReview(A.ctx, {
      employeeId: lina,
      kind: deLina.due[0]!.kind,
      scheduledOn: "2026-12-20",
      reviewerId: A.userId,
    });
    const apres = await reviewBoard(A.ctx, [est], JOUR);
    expect(apres.late).toBe(avant.late - 1);
    expect(apres.planned).toHaveLength(1);
    expect(apres.planned[0]).not.toHaveProperty("employeeSignature");
    expect(await reviewBoard(A.ctx, [], JOUR)).toMatchObject({ rows: [], late: 0 });
  });
});
