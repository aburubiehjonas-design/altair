import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import { listReadings } from "@/lib/services/haccp/haccp-temperatures";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import {
  createSensor,
  ingestSensorReading,
  listSensors,
  rotateSensorToken,
  setSensorArchived,
  simulateSensorReading,
  SensorAuthError,
} from "@/lib/services/haccp/haccp-sensors";
import {
  closeCorrectiveAction,
  decideCorrectiveAction,
  listCorrectiveActions,
  openCorrectiveCount,
  reportCorrectiveAction,
} from "@/lib/services/haccp/haccp-corrective";
import { runHaccpAutomation } from "@/lib/services/haccp/haccp-corrective-auto";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import { recordTrace } from "@/lib/services/haccp/haccp-trace";
import { saveClosure } from "@/lib/services/haccp/haccp-now";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { openedProductsWatch, openedStatus } from "@/lib/services/haccp/haccp-opened";
import { listAlerts } from "@/lib/services/core/alerts";
import { POST } from "@/app/api/haccp/sondes/route";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { haccpDossier } from "@/lib/services/haccp/haccp-dossier";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, frigo: string, _frigo2: string, item: string;
let cuisine: AccessContext, viewer: AccessContext;
const T0 = new Date("2026-11-30T09:00:00Z"); // 10 h à Paris
const mins = (n: number) => new Date(T0.getTime() + n * 60_000);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Auto");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Auto SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Auto" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Annexe Auto" })).id;
  frigo = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo 1",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
    })
  ).id;
  _frigo2 = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est2,
      name: "Frigo annexe",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: 1,
    })
  ).id;
  // Équipements créés « avant hier » : la détection de la veille les concerne.
  await db.update(schema.equipment).set({ createdAt: new Date("2026-11-20T08:00:00Z") });
  [{ id: item }] = (await db
    .insert(schema.purchaseItems)
    .values({ organizationId: A.ctx.organizationId, name: "Saumon frais", unit: "kg", category: "poisson" })
    .returning({ id: schema.purchaseItems.id })) as [{ id: string }];
  cuisine = { ...A.ctx, role: "cuisine" };
  viewer = { ...A.ctx, role: "viewer" };
});
afterAll(async () => {
  await pool.end();
});

describe("sondes connectées", () => {
  let token: string, sensorId: string;
  it("crée une sonde : jeton rendu une fois, seule l'empreinte est stockée", async () => {
    const r = await createSensor(A.ctx, { equipmentId: frigo, name: "Sonde frigo 1" });
    token = r.token;
    sensorId = r.sensor.id;
    expect(token).toMatch(/^alts_/);
    const [row] = await db.select().from(schema.temperatureSensors).where(eq(schema.temperatureSensors.id, sensorId));
    expect(row!.tokenHash).not.toContain(token);
    expect(row!.tokenHint).toBe(token.slice(-4));
    expect(JSON.stringify(await listSensors(A.ctx, est, T0))).not.toContain(row!.tokenHash);
  });
  it("seule la direction ou le chef configure les sondes", async () => {
    await expect(createSensor(cuisine, { equipmentId: frigo, name: "X" })).rejects.toThrow(PermissionDeniedError);
    await expect(createSensor(B.ctx, { equipmentId: frigo, name: "X" })).rejects.toThrow(/introuvable/);
  });
  it("mesure conforme : relevé signé par la sonde, puis une seule mesure conforme par intervalle", async () => {
    expect(await ingestSensorReading(token, { temperature: "3.2" }, T0)).toMatchObject({ stored: true, conform: true });
    expect(await ingestSensorReading(token, { temperature: 3.1 }, mins(5))).toMatchObject({
      stored: false,
      conform: true,
    });
    expect(await ingestSensorReading(token, { temperature: "3,0" }, mins(16))).toMatchObject({
      stored: true,
      conform: true,
    });
    const rows = await listReadings(A.ctx, [est], { from: "2026-11-30", to: "2026-11-30" });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.by).toBe("Sonde «\u00a0frigo 1\u00a0»"); // C01-248 : « Sonde » n'est pas écrit deux fois
    expect(rows[0]!.reading.recordedBy).toBeNull();
  });
  it("hors plage : relevé non conforme et UNE action corrective ouverte pour l'épisode", async () => {
    const r1 = await ingestSensorReading(token, { temperature: "7.5" }, mins(20));
    expect(r1).toMatchObject({ stored: true, conform: false });
    expect(r1.correctiveActionId).toBeTruthy();
    const r2 = await ingestSensorReading(token, { temperature: "8" }, mins(21));
    expect(r2.stored).toBe(true);
    expect(r2.correctiveActionId).toBe(r1.correctiveActionId);
    // Alerte au début de l'écart seulement (cloche + e-mail/téléphone selon préférences), pas une par mesure.
    const alerts = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.kind, "temperature_hors_plage"),
        ),
      );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.userId).toBe(A.ctx.userId);
    expect(alerts[0]!.title).toBe("Frigo 1 : 7,5 °C hors plage");
    // Retour dans la plage : conservé (fin de l'écart visible).
    expect((await ingestSensorReading(token, { temperature: "3.9" }, mins(22))).stored).toBe(true);
    const open = await listCorrectiveActions(A.ctx, [est]);
    expect(open).toHaveLength(1);
    expect(open[0]!.action.source).toBe("sonde_hors_plage");
    expect(open[0]!.action.title).toContain("7,5 °C");
  });
  it("HACCP-07 : dans le dossier, sondes conformes résumées par jour, écarts détaillés", async () => {
    const d = await haccpDossier(A.ctx, est, { from: "2026-11-30", to: "2026-11-30" }, mins(60));
    expect(d.sensorSummaryRows).toBe(1);
    expect(d.counts.find((x) => x.label === "Relevés de température")).toMatchObject({ n: 5, nc: 2 });
  });
  it("refuse une mesure illisible, future ou trop ancienne, et un jeton inconnu", async () => {
    await expect(ingestSensorReading(token, { temperature: "chaud" }, T0)).rejects.toThrow(/illisible/);
    await expect(
      ingestSensorReading(token, { temperature: "3", measuredAt: "2026-12-01T09:00:00Z" }, T0),
    ).rejects.toThrow(/futur/);
    await expect(
      ingestSensorReading(token, { temperature: "3", measuredAt: "2026-11-28T09:00:00Z" }, T0),
    ).rejects.toThrow(/24 h/);
    await expect(
      ingestSensorReading("alts_inconnu_aaaaaaaaaaaaaaaaaaaaaaaa", { temperature: "3" }, T0),
    ).rejects.toThrow(SensorAuthError);
  });
  it("nouveau jeton : l'ancien est refusé ; sonde archivée : mesures refusées", async () => {
    const t2 = await rotateSensorToken(A.ctx, sensorId);
    await expect(ingestSensorReading(token, { temperature: "3" }, mins(40))).rejects.toThrow(SensorAuthError);
    token = t2;
    await setSensorArchived(A.ctx, sensorId, true);
    await expect(ingestSensorReading(token, { temperature: "3" }, mins(41))).rejects.toThrow(SensorAuthError);
    await setSensorArchived(A.ctx, sensorId, false);
  });
  it("point d'entrée HTTPS : 401 sans jeton, 201 relevé, 202 non conservé, 400 illisible", async () => {
    const call = (auth: string | null, body: unknown) =>
      POST(
        new Request("http://localhost/api/haccp/sondes", {
          method: "POST",
          headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
          body: JSON.stringify(body),
        }),
      );
    expect((await call(null, { temperature: "3" })).status).toBe(401);
    expect((await call("Bearer alts_faux_jeton_aaaaaaaaaaaaaaaaaaaaaaaa", { temperature: "3" })).status).toBe(401);
    const ok = await call(`Bearer ${token}`, { temperature: "2.5" });
    expect([201, 202]).toContain(ok.status);
    expect((await call(`Bearer ${token}`, { temperature: "2.4" })).status).toBe(202);
    expect((await call(`Bearer ${token}`, { temperature: "brûlant" })).status).toBe(400);
  });
  it("mesure de démonstration refusée hors organisation de démonstration", async () => {
    await expect(simulateSensorReading(A.ctx, sensorId, "3")).rejects.toThrow(/démonstration/);
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    expect((await simulateSensorReading(A.ctx, sensorId, "9", mins(200))).stored).toBe(true);
    await db
      .update(schema.organizations)
      .set({ isDemo: false })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
  });
});

describe("registre des actions correctives", () => {
  it("la cuisine propose l'action, un responsable valide ; un lecteur ne peut pas ; une autre organisation non plus ; un nouvel écart rouvre", async () => {
    const [a] = await listCorrectiveActions(A.ctx, [est]);
    await expect(closeCorrectiveAction(cuisine, a!.action.id, "ok")).rejects.toThrow(/quelques mots/);
    await expect(closeCorrectiveAction(viewer, a!.action.id, "Porte réglée et fermée")).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(closeCorrectiveAction(B.ctx, a!.action.id, "Porte réglée et fermée")).rejects.toThrow(/introuvable/);
    // HX-01 : un salarié propose, l'écart reste ouvert « à valider ».
    expect(
      await closeCorrectiveAction(cuisine, a!.action.id, {
        immediateAction: "deplaces",
        actionTaken: "Produits mis dans la chambre froide, porte réglée",
      }),
    ).toEqual({ closed: false });
    const [pending] = await listCorrectiveActions(A.ctx, [est]);
    expect(pending!.action.proposedAt).not.toBeNull();
    await decideCorrectiveAction(A.ctx, a!.action.id, "valider");
    await expect(closeCorrectiveAction(cuisine, a!.action.id, "Porte réglée à nouveau")).rejects.toThrow(/déjà close/);
    expect(await listCorrectiveActions(A.ctx, [est])).toHaveLength(0);
    const closed = await listCorrectiveActions(A.ctx, [est], { status: "closes" });
    expect(closed[0]!.closedByName).toBe("Auto");
    expect(closed[0]!.action.actionTaken).toContain("Produits mis dans un autre froid");
    const [sensor] = await db
      .select()
      .from(schema.temperatureSensors)
      .where(eq(schema.temperatureSensors.equipmentId, frigo));
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    const again = await simulateSensorReading(A.ctx, sensor!.id, "10", mins(300));
    await db
      .update(schema.organizations)
      .set({ isDemo: false })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    expect(again.correctiveActionId).not.toBe(a!.action.id);
    await closeCorrectiveAction(A.ctx, again.correctiveActionId!, {
      immediateAction: "jetes",
      actionTaken: "Groupe froid redémarré, produits jetés",
    });
  });
  it("un écart signalé reste au registre, sans alerte vers la page retirée (v0.249)", async () => {
    await reportCorrectiveAction(cuisine, { establishmentId: est, title: "Colis de viande ouvert à la réception" });
    expect((await openCorrectiveCount(A.ctx, est)).open).toBe(1);
    const alerts = await listAlerts(A.ctx, [est], "2026-11-30");
    expect(alerts.some((x) => x.href.startsWith("/haccp/actions-correctives"))).toBe(false);
  });
});

describe("détection automatique (planificateur)", () => {
  it("relevés et nettoyage de la veille non faits, sonde muette, DLC dépassée : ouverts une seule fois", async () => {
    const zone = (await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" })).id;
    await saveCleaningTask(A.ctx, null, {
      zoneId: zone,
      name: "Plans de travail",
      frequency: "jour",
      method: "Dégraissant puis désinfectant",
    });
    await db.update(schema.cleaningTasks).set({ createdAt: new Date("2026-11-20T08:00:00Z") });
    await db.insert(schema.stockExpiryLots).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      itemId: item,
      kind: "dlc",
      expiresOn: "2026-11-27",
      receivedOn: "2026-11-24",
      quantity: "2",
      lotNumber: "PERIME1",
      createdBy: A.userId,
    });
    await db.insert(schema.stockExpiryLots).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      itemId: item,
      kind: "ddm",
      expiresOn: "2026-11-27",
      receivedOn: "2026-11-24",
      quantity: "2",
      createdBy: A.userId,
    });
    // Dernière mesure de la sonde fixée à 13 h (Paris) : muette à 18 h (plus de 2 h sans mesure).
    await db.update(schema.temperatureSensors).set({ lastSeenAt: new Date("2026-11-30T12:00:00Z") });
    const now = new Date("2026-11-30T17:00:00Z");
    // Accès arrêté : personne ne peut rien noter, aucun écart n'est mis à la charge du restaurant (C16-166).
    await accesArrete(A.ctx.organizationId, true);
    expect(await runHaccpAutomation(now)).toMatchObject({ opened: 0 });
    await accesArrete(A.ctx.organizationId, false);
    const r = await runHaccpAutomation(now);
    expect(r).toMatchObject({ silent: 1, missingReadings: 2, missingCleaning: 1, expired: 1 });
    expect(await runHaccpAutomation(now)).toMatchObject({ opened: 0 });
    const open = await listCorrectiveActions(A.ctx, [est, est2]);
    const sources = open.map((o) => o.action.source).sort();
    expect(sources).toEqual([
      "date_limite",
      "manuel",
      "nettoyage_manquant",
      "releves_manquants",
      "releves_manquants",
      "sonde_muette",
    ]);
    expect(
      open.find((o) => o.action.source === "releves_manquants" && o.action.establishmentId === est)!.action.detail,
    ).toContain("Frigo 1 (0/2)");
  });
  it("un jour sans personne au planning (alors que l'établissement en a un) ne compte pas comme oubli", async () => {
    const emp = (
      await createEmployee(A.ctx, {
        establishmentId: est2,
        team: "Cuisine",
        firstName: "Lina",
        birthName: "Exemple",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Cuisinière",
          weeklyHours: "39",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await createShift(A.ctx, {
      establishmentId: est2,
      employeeId: emp,
      date: "2026-11-28",
      startTime: "09:00",
      endTime: "15:00",
    });
    // Le 30/11 à 15 h, la veille (29/11) est un jour fermé pour l'annexe : rien n'aurait été ouvert pour elle.
    // Mise en place du scénario : le registre refuse toute suppression hors purge d'établissement.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('altair.purge_establishment', ${est2}, true)`);
      await tx
        .delete(schema.haccpCorrectiveActions)
        .where(
          and(
            eq(schema.haccpCorrectiveActions.establishmentId, est2),
            eq(schema.haccpCorrectiveActions.source, "releves_manquants"),
          ),
        );
    });
    const r = await runHaccpAutomation(new Date("2026-11-30T17:00:00Z"));
    expect(r.missingReadings).toBe(0);
  });
});

describe("traçabilité reliée au stock", () => {
  it("un contrôle à réception avec produit, DLC et quantité crée le lot à date limite ; refusé : aucun lot", async () => {
    const c = await createReceptionControl(
      cuisine,
      {
        establishmentId: est,
        supplierName: "Marée",
        decision: "accepte",
        lines: [
          {
            itemId: item,
            label: "Saumon frais",
            category: "frais",
            temperature: "2",
            dlc: "2026-12-04",
            lotNumber: "L2311A",
            quantity: "3,5",
          },
          { label: "Citrons", category: "ambiant" },
        ],
      },
      T0,
    );
    const lines = await db
      .select()
      .from(schema.receptionControlLines)
      .where(eq(schema.receptionControlLines.controlId, c.id));
    const linked = lines.find((l) => l.label === "Saumon frais")!;
    expect(linked.stockLotId).toBeTruthy();
    const [lot] = await db
      .select()
      .from(schema.stockExpiryLots)
      .where(eq(schema.stockExpiryLots.id, linked.stockLotId!));
    expect(lot).toMatchObject({
      itemId: item,
      expiresOn: "2026-12-04",
      lotNumber: "L2311A",
      quantity: "3.5000",
      receivedOn: "2026-11-30",
    });
    const before = (await db.select({ n: sql<number>`count(*)::int` }).from(schema.stockExpiryLots))[0]!.n;
    await createReceptionControl(
      cuisine,
      {
        establishmentId: est,
        supplierName: "Marée",
        decision: "refuse",
        correctiveAction: "Livraison refusée, reprise par le livreur",
        lines: [
          {
            itemId: item,
            label: "Saumon frais",
            category: "frais",
            temperature: "9",
            dlc: "2026-12-04",
            lotNumber: "L2311B",
            quantity: "2",
          },
        ],
      },
      T0,
    );
    expect((await db.select({ n: sql<number>`count(*)::int` }).from(schema.stockExpiryLots))[0]!.n).toBe(before);
  });
  it("retrouve un lot : livraison et lot du stock", async () => {
    const r = await searchLot(cuisine, [est], "L2311A");
    expect(r.receptions).toHaveLength(1);
    expect(r.lots).toHaveLength(1);
    expect((await searchLot(cuisine, [est], "x")).receptions).toHaveLength(0);
    await expect(searchLot(B.ctx, [est], "L2311A")).rejects.toThrow(PermissionDeniedError);
  });
  it("rappel : une recherche coupée le dit, au lieu d'oublier une livraison en silence", async () => {
    const tout = await searchLot(cuisine, [est], "Saumon");
    expect(tout.receptions.length).toBeGreaterThan(1);
    expect(tout.incomplete).toBe(false);
    const coupe = await searchLot(cuisine, [est], "Saumon", undefined, 1);
    expect(coupe.receptions).toHaveLength(1);
    expect(coupe.incomplete).toBe(true);
  });
});

describe("DLC des entamés et préparations maison", () => {
  it("rappelle les étiquettes d'ouverture ou de production à DLC hier, aujourd'hui ou demain ; jamais une étiquette de réception", async () => {
    const now = new Date();
    const day = (n: number) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(now.getTime() + n * 86_400_000));
    const label = (
      productLabel: string,
      usage: "reception" | "ouverture" | "production",
      dlc: string,
      productionName?: string,
    ) => recordTrace(cuisine, { establishmentId: est, productLabel, usage, dlc, productionName }, null);
    await label("Crème entamée", "ouverture", day(0));
    await label("Fond de veau", "production", day(-1), "Sauce du jour");
    await label("Lait ouvert", "ouverture", day(1));
    await label("Beurre ouvert", "ouverture", day(3));
    await label("Œufs", "reception", day(0));
    await label("Ancien", "ouverture", day(-5));
    const w = await openedProductsWatch(cuisine, est, now);
    expect(w.map((o) => [o.productionName ?? o.productLabel, o.status])).toEqual([
      ["Sauce du jour", "depassee"],
      ["Crème entamée", "aujourdhui"],
      ["Lait ouvert", "demain"],
    ]);
    // C01-109 : ouverte il y a deux mois, valable deux mois : elle n'était jamais signalée.
    await label("Moutarde ouverte", "ouverture", day(0));
    await db.execute(sql`ALTER TABLE trace_labels DISABLE TRIGGER USER`);
    await db
      .update(schema.traceLabels)
      .set({ takenAt: new Date(now.getTime() - 60 * 86_400_000) })
      .where(eq(schema.traceLabels.productLabel, "Moutarde ouverte"));
    await db.execute(sql`ALTER TABLE trace_labels ENABLE TRIGGER USER`);
    expect((await openedProductsWatch(cuisine, est, now)).map((o) => o.productLabel)).toContain("Moutarde ouverte");
    const alerts = await listAlerts(cuisine, [est], day(0));
    expect(alerts.find((a) => a.title.includes("entamé"))).toMatchObject({ severity: "danger" });
    await expect(openedProductsWatch(B.ctx, est, now)).rejects.toThrow();
    expect(openedStatus("2026-12-02", "2026-12-01")).toBe("demain");
    expect(openedStatus("2026-12-05", "2026-12-01")).toBeNull();
  });
  it("tour 165 : la veille d'une fermeture, les DLC qui tombent pendant sont annoncées, pas celles d'après", async () => {
    // Dates fixes et lointaines : aucune étiquette des autres essais n'y tombe.
    const now = new Date("2031-06-13T10:00:00+02:00");
    const label = (productLabel: string, dlc: string) =>
      db.insert(schema.traceLabels).values({
        organizationId: cuisine.organizationId,
        establishmentId: est,
        productLabel,
        usage: "ouverture",
        dlc,
        recordedBy: cuisine.userId,
      } as typeof schema.traceLabels.$inferInsert);
    await label("Pesto", "2031-06-14");
    await label("Coulis", "2031-06-20");
    await label("Moutarde", "2031-06-30");
    const vus = async (d = now) =>
      (await openedProductsWatch(cuisine, est, d)).filter((o) => o.dlc > "2031").map((o) => [o.productLabel, o.status]);
    expect(await vus()).toEqual([["Pesto", "demain"]]);
    await saveClosure(A.ctx, est, { from: "2031-06-14", to: "2031-06-29" });
    expect(await vus()).toEqual([
      ["Pesto", "demain"],
      ["Coulis", "fermeture"],
    ]);
    // L'accueil le dit le même jour, « Avant ce soir », et se tait une fois le restaurant fermé (C08-300).
    const accueil = async (d: Date) =>
      (await homeTodo(cuisine, ["haccp"], d, [est])).tasks.find((t) => t.key.startsWith("haccp-avant-fermeture"));
    expect(await accueil(now)).toMatchObject({
      level: "jour",
      title: "2 produits à finir ou à jeter avant la fermeture",
      detail: expect.stringContaining("Pesto, Coulis · périmés avant la réouverture du 30"),
      href: `/haccp?e=${est}#entames`,
    });
    expect(await accueil(new Date("2031-06-12T10:00:00+02:00"))).toBeUndefined();
    expect(await accueil(new Date("2031-06-14T10:00:00+02:00"))).toBeUndefined();
    // Au retour, le 30 : les deux sont à jeter, la moutarde est au dernier jour.
    expect(await vus(new Date("2031-06-30T10:00:00+02:00"))).toEqual([
      ["Pesto", "depassee"],
      ["Coulis", "depassee"],
      ["Moutarde", "aujourdhui"],
    ]);
  });
});
