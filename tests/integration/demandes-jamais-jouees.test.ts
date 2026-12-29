import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { listAuditLog } from "@/lib/services/compliance/audit-journal";
import { savePlanItem } from "@/lib/services/finance/bank-tresorerie";
import { listServicePeriods, saveServicePeriod } from "@/lib/services/finance/sales-settings";
import { saveReputationPolicy } from "@/lib/services/marketing/reputation-policy";
import { readStudioPhoto, saveVisual } from "@/lib/services/marketing/studio";
import { convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { createFamily, listFamilySettings, renameFamily } from "@/lib/services/purchasing/purchase-families";
import { recipeNutritionFor, searchCiqual } from "@/lib/services/purchasing/recipe-nutrition";
import { createRoom, saveLayout } from "@/lib/services/reservations/floor-plan";
import { saveTask } from "@/lib/services/steering/tasks";
import { syncForecast } from "@/lib/services/steering/weather";
import {
  createCatalogItem,
  createCatalogSupplier,
  deleteCatalogSupplier,
  saveCatalogOffer,
  setOrganizationSuppliers,
} from "@/lib/services/platform/platform-catalog";
import { unzipSync } from "fflate";
import { collectStream, zipStream } from "@/lib/files/zip";
import { exportEmployeeData } from "@/lib/services/compliance/privacy-export-salarie";
import { printKitchenLabel } from "@/lib/services/haccp/kitchen-labels";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { setManager } from "@/lib/services/team/employee-file";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { createEmployee } from "@/lib/services/team/team";
import { teamAccounts } from "@/lib/services/team/team-lecture";
import { testPng } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Tour 180 : des demandes à la base qu'aucun essai n'avait jamais exécutées, jouées ici sur une vraie base (plan de salle,
 * catalogue commun, invitations, tâches, météo, journal, visuels). Données fictives.
 */
type Tenant = Awaited<ReturnType<typeof makeTenant>> & { est: string };
let A: Tenant;
async function tenant(name: string, packs?: string[]): Promise<Tenant> {
  const t = await makeTenant(name, "owner", packs);
  const c = await createCompany(t.ctx, { legalName: `${name} SAS` });
  return { ...t, est: (await createEstablishment(t.ctx, { companyId: c.id, name })).id };
}
const q = async <T>(text: string, values: unknown[] = []) => (await pool.query(text, values)).rows as T[];
type NewItem = typeof schema.purchaseItems.$inferInsert;
const item = async (t: Tenant, v: Partial<NewItem> & { name: string }) =>
  (
    await db
      .insert(schema.purchaseItems)
      .values({ organizationId: t.org.id, category: "food", createdBy: t.userId, ...v } as NewItem)
      .returning()
  )[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await tenant("Auberge");
});
afterAll(async () => {
  await pool.end();
});

describe("Plan de salle", () => {
  const table = (id: string | null, label: string, x: number) => ({
    id,
    kind: "table" as const,
    shape: "square" as const,
    label,
    seats: 2,
    x,
    y: 100,
    w: 80,
    h: 80,
    rotation: 0,
  });
  it("deux tables échangent leur numéro, une troisième part ; un numéro pris dans l'autre salle est refusé", async () => {
    const salle = await createRoom(A.ctx, { establishmentId: A.est, name: "Salle", widthCm: 1000, heightCm: 800 });
    const terrasse = await createRoom(A.ctx, { establishmentId: A.est, name: "Terrasse", widthCm: 900, heightCm: 600 });
    const rows = (room: string) =>
      db
        .select()
        .from(schema.floorItems)
        .where(and(eq(schema.floorItems.roomId, room), isNull(schema.floorItems.archivedAt)))
        .orderBy(schema.floorItems.label);
    const plan = async (room: string, items: ReturnType<typeof table>[], name: string, w: number, h: number) => {
      const [r] = await db.select().from(schema.floorRooms).where(eq(schema.floorRooms.id, room));
      return saveLayout(A.ctx, room, { name, widthCm: w, heightCm: h, version: r!.version, items });
    };
    await plan(salle.id, [table(null, "1", 100), table(null, "2", 300), table(null, "3", 500)], "Salle", 1000, 800);
    const [t1, t2, t3] = await rows(salle.id);
    await plan(salle.id, [table(t1!.id, "2", 100), table(t2!.id, "1", 300)], "Salle", 1000, 800);
    const after = await rows(salle.id);
    expect(after.map((t) => [t.id, t.label])).toEqual([
      [t2!.id, "1"],
      [t1!.id, "2"],
    ]);
    const [gone] = await db.select().from(schema.floorItems).where(eq(schema.floorItems.id, t3!.id));
    expect(gone!.archivedAt).not.toBeNull();
    await expect(plan(terrasse.id, [table(null, "1", 100)], "Terrasse", 900, 600)).rejects.toThrow(/« Salle »/);
    // Le numéro de la table retirée est de nouveau libre.
    await plan(terrasse.id, [table(null, "3", 100)], "Terrasse", 900, 600);
    expect((await rows(terrasse.id)).map((t) => t.label)).toEqual(["3"]);
  });
});

describe("Catalogue commun : fournisseur retiré d'un compte (C12-357)", () => {
  it("ce dont le restaurant se sert reste : commande type, seuil de stock ; le reste part", async () => {
    const admin = await makeTenant("Altair");
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, admin.userId));
    await db
      .update(schema.organizations)
      .set({ isTest: true, modulePacks: ["haccp"] })
      .where(eq(schema.organizations.id, admin.org.id));
    const R = await tenant("Resto");
    const base = async (name: string) => {
      const s = await createCatalogSupplier(admin.userId, { name });
      const id = (s as { supplier: { id: string } }).supplier.id;
      const ids: string[] = [];
      for (const p of ["servi", "neuf"]) {
        const { item: it } = await createCatalogItem(admin.userId, { name: `${name} ${p}`, unit: "kg" });
        await saveCatalogOffer(admin.userId, null, {
          supplierId: id,
          itemId: it.id,
          priceHt: "10",
          contentQuantity: "1",
          packLabel: "Colis",
        });
        const [mine] = await db
          .select()
          .from(schema.purchaseItems)
          .where(
            and(eq(schema.purchaseItems.organizationId, R.org.id), eq(schema.purchaseItems.platformItemId, it.id)),
          );
        ids.push(mine!.id);
      }
      const [mine] = await db
        .select()
        .from(schema.suppliers)
        .where(and(eq(schema.suppliers.organizationId, R.org.id), eq(schema.suppliers.platformSupplierId, id)));
      return { id, mine: mine!.id, servi: ids[0]!, neuf: ids[1]! };
    };
    const recurring = async (s: { mine: string; servi: string }) => {
      const [t] = await db
        .insert(schema.orderTemplates)
        .values({
          organizationId: R.org.id,
          establishmentId: R.est,
          supplierId: s.mine,
          name: "Lundi",
          weekdays: [1],
          createdBy: R.userId,
        })
        .returning();
      await db.insert(schema.orderTemplateLines).values({
        organizationId: R.org.id,
        templateId: t!.id,
        position: 0,
        itemId: s.servi,
        amount: "2",
      });
    };
    const archived = async (table: string, id: string) =>
      (await q<{ a: boolean }>(`SELECT archived_at IS NOT NULL AS a FROM ${table} WHERE id = $1`, [id]))[0]!.a;
    const [un, deux, trois] = [await base("Alpha"), await base("Bravo"), await base("Charlie")];
    await recurring(un);
    await recurring(trois);
    // « Delta » : aucun achat, mais une photo d'étiquette HACCP au nom du produit (C12-360).
    const quatre = await base("Delta");
    await db.insert(schema.traceLabels).values({
      organizationId: R.org.id,
      establishmentId: R.est,
      itemId: quatre.servi,
      productLabel: "Delta servi",
      usage: "ouverture",
      recordedBy: R.userId,
    });
    // « Bravo » : jamais utilisé ; « Alpha » : une commande type chaque lundi.
    await setOrganizationSuppliers(admin.userId, R.org.id, { restricted: true, supplierIds: [trois.id] });
    expect(await archived("suppliers", deux.mine)).toBe(true);
    expect([await archived("purchase_items", deux.servi), await archived("purchase_items", deux.neuf)]).toEqual([
      true,
      true,
    ]);
    expect(await archived("suppliers", un.mine)).toBe(false);
    expect([await archived("purchase_items", un.servi), await archived("purchase_items", un.neuf)]).toEqual([
      false,
      true,
    ]);
    expect([await archived("purchase_items", quatre.servi), await archived("purchase_items", quatre.neuf)]).toEqual([
      false,
      true,
    ]);
    // Fournisseur supprimé de la base commune : même règle.
    await deleteCatalogSupplier(admin.userId, trois.id);
    expect(await archived("suppliers", trois.mine)).toBe(false);
  });
});

describe("Comptes", () => {
  it("inviter une adresse d'inscription jamais confirmée : l'inscription est libérée, son mot de passe ne sert plus", async () => {
    const S = await makeTenant("Inscrit");
    const [before] = await db.select().from(schema.users).where(eq(schema.users.id, S.userId));
    await db.update(schema.users).set({ emailVerificationPending: true }).where(eq(schema.users.id, S.userId));
    await db
      .update(schema.organizations)
      .set({ createdVia: "inscription" })
      .where(eq(schema.organizations.id, S.org.id));
    await db.insert(schema.accountInvites).values({
      organizationId: S.org.id,
      userId: S.userId,
      tokenHash: "x".repeat(64),
      purpose: "invite",
      expiresAt: new Date(Date.now() + 86_400_000),
      createdBy: S.userId,
    });
    await inviteMember(A.ctx, {
      email: before!.email,
      name: "Personne invitée",
      role: "manager",
      allEstablishments: true,
    } as never);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, S.userId));
    expect(u!.passwordHash).toMatch(/^effacé:/);
    expect(u!.emailVerificationPending).toBe(false);
    const ms = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, S.userId));
    expect(ms.map((m) => m.organizationId)).toEqual([A.org.id]);
    const old = await db
      .select()
      .from(schema.accountInvites)
      .where(and(eq(schema.accountInvites.userId, S.userId), eq(schema.accountInvites.organizationId, S.org.id)));
    expect(old.every((i) => i.usedAt !== null)).toBe(true);
  });
  it("le journal nomme un membre, un compte et un salarié", async () => {
    const [m] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, A.userId));
    for (const [type, id] of [
      ["user", A.userId],
      ["membership", m!.id],
    ])
      await db.insert(schema.auditLog).values({
        organizationId: A.org.id,
        userId: A.userId,
        action: "member.update",
        entityType: type!,
        entityId: id!,
      });
    const { rows } = await listAuditLog(A.ctx, {} as never);
    const named = rows.filter((r) => r.entityType === "user" || r.entityType === "membership");
    expect(named.some((r) => r.entityType === "user" && r.entityName === "Auberge")).toBe(true);
    expect(named.some((r) => r.entityType === "membership" && r.entityName === "Auberge")).toBe(true);
  });
});

describe("Réglages modifiés", () => {
  it("tâche : changée en place, jours remis à vide quand elle devient mensuelle, personne d'ailleurs refusée", async () => {
    const base = { establishmentId: A.est, title: "Vider la hotte", frequency: "weekly" as const, weekdays: [5, 1, 1] };
    const t = await saveTask(A.ctx, null, base);
    const up = await saveTask(A.ctx, t!.id, { ...base, frequency: "monthly", monthDay: 31, assigneeUserId: A.userId });
    expect([up!.id, up!.weekdays, up!.monthDay, up!.assigneeUserId]).toEqual([t!.id, null, 31, A.userId]);
    const other = await makeTenant("Voisin");
    await expect(saveTask(A.ctx, t!.id, { ...base, assigneeUserId: other.userId })).rejects.toThrow("Personne");
    await expect(saveTask(other.ctx, t!.id, base)).rejects.toThrow();
  });
  it("trésorerie prévue et service : la ligne change, elle ne se double pas", async () => {
    const input = {
      establishmentId: A.est,
      label: "Loyer",
      category: "loyer",
      direction: "out" as const,
      amount: "1200",
      startDate: "2027-01-05",
      recurrence: "monthly" as const,
    };
    const p = await savePlanItem(A.ctx, null, input);
    await savePlanItem(A.ctx, p!.id, { ...input, amount: "1250,50" });
    const rows = await db.select().from(schema.cashPlanItems).where(eq(schema.cashPlanItems.organizationId, A.org.id));
    expect(rows.map((r) => [r.id, r.amount])).toEqual([[p!.id, "-1250.5000"]]);
    await saveServicePeriod(A.ctx, A.est, { name: "Midi", start: "11:30", end: "15:00" });
    const [s] = await listServicePeriods(A.ctx, [A.est]);
    await saveServicePeriod(A.ctx, A.est, { id: s!.id, name: "Déjeuner", start: "11:00", end: "14:30" });
    const after = await listServicePeriods(A.ctx, [A.est]);
    expect(after.map((x) => [x.id, x.name, x.startTime.slice(0, 5), x.endTime.slice(0, 5)])).toEqual([
      [s!.id, "Déjeuner", "11:00", "14:30"],
    ]);
  });
  it("signature des réponses aux avis : enregistrée puis changée", async () => {
    const sig = async () =>
      (
        await db
          .select({ s: schema.reputationSettings.signature })
          .from(schema.reputationSettings)
          .where(eq(schema.reputationSettings.establishmentId, A.est))
      ).map((r) => r.s);
    await saveReputationPolicy(A.ctx, { establishmentId: A.est, levels: {}, signature: "L'équipe" });
    await saveReputationPolicy(A.ctx, { establishmentId: A.est, levels: {}, signature: "Léa et l'équipe" });
    expect(await sig()).toEqual(["Léa et l'équipe"]);
  });
  it("visuel : modifié en place, sa photo reste tant qu'on ne la retire pas", async () => {
    const photo = testPng();
    const input = { establishmentId: A.est, template: "plat", format: "carre", content: { name: "Tarte" }, photo };
    const id = await saveVisual(A.ctx, input);
    const { photo: _p, ...sans } = input;
    expect(await saveVisual(A.ctx, { ...sans, id, content: { name: "Tarte fine" } })).toBe(id);
    expect((await readStudioPhoto(A.ctx, id)).mime).toBe("image/png");
    await saveVisual(A.ctx, { ...sans, id, content: { name: "Tarte fine" }, photo: "remove" });
    await expect(readStudioPhoto(A.ctx, id)).rejects.toThrow("Photo introuvable");
  });
});

describe("Achats", () => {
  it("catégorie vide renommée, puis regroupée avec une autre : une seule reste", async () => {
    await createFamily(A.ctx, { name: "Epices" });
    await renameFamily(A.ctx, { from: "Epices", to: "Épicerie fine" });
    await createFamily(A.ctx, { name: "Conserves" });
    await item(A, { name: "Olives", unit: "kg", family: "conserves" });
    await renameFamily(A.ctx, { from: "Épicerie fine", to: "Conserves" });
    const rows = await db
      .select()
      .from(schema.purchaseFamilies)
      .where(eq(schema.purchaseFamilies.organizationId, A.org.id));
    expect(rows.map((r) => r.family)).toEqual(["Conserves"]);
    const [o] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.name, "Olives"));
    expect(o!.family).toBe("Conserves");
    await listFamilySettings(A.ctx);
  });
  it("produit compté en fûts passé en litres : la commande en cours garde la même quantité réelle", async () => {
    const [s] = await db
      .insert(schema.suppliers)
      .values({ organizationId: A.org.id, name: "Brasseur", createdBy: A.userId })
      .returning();
    const fut = await item(A, { name: "Blonde", unit: "fût", netQuantity: "30", netUnit: "L", catalogPriceHt: "90" });
    const order = async (l: Partial<typeof schema.purchaseOrderLines.$inferInsert>) => {
      const [o] = await db
        .insert(schema.purchaseOrders)
        .values({
          organizationId: A.org.id,
          establishmentId: A.est,
          supplierId: s!.id,
          status: "draft",
          expectedDate: "2027-01-05",
          createdBy: A.userId,
        } as never)
        .returning();
      const [r] = await db
        .insert(schema.purchaseOrderLines)
        .values({ organizationId: A.org.id, orderId: o!.id, itemId: fut.id, position: 0, ...l } as never)
        .returning();
      return r!.id;
    };
    const parFut = await order({ quantity: "2", unitPriceHt: "90", lineHt: "180" } as never);
    const dejaEnLitres = await order({
      quantity: "60",
      packs: "2",
      packSize: "30",
      unitPriceHt: "3",
      lineHt: "180",
    } as never);
    await convertItemToContentUnit(A.ctx, fut.id);
    for (const id of [parFut, dejaEnLitres]) {
      const [l] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.id, id));
      // 2 fûts de 30 L à 90 € : 60 L à 3 €, 180 € en tout, comme avant.
      expect([l!.packs, l!.packSize, l!.packLabel, l!.quantity, l!.unitPriceHt, l!.lineHt]).toEqual([
        "2.0000",
        "30.0000",
        "Fût",
        "60.0000",
        "3.000000",
        "180.0000",
      ]);
    }
  });
  it("valeurs nutritives d'une fiche et recherche d'un aliment sans accents", async () => {
    await db.insert(schema.ciqualFoods).values([
      {
        code: 1,
        name: "Œuf, cru",
        subgroup: "œufs",
        kcal: "140",
        protein: "12.7",
        belowThreshold: ["fibre"],
        version: "t",
      },
      { code: 2, name: "Pâte brisée 100%", subgroup: "pâtes", kcal: "450", belowThreshold: [], version: "t" },
    ] as never);
    expect((await searchCiqual(A.ctx, "oeuf")).map((f) => f.code)).toEqual([1]);
    expect((await searchCiqual(A.ctx, "PATE")).map((f) => f.code)).toEqual([2]);
    expect((await searchCiqual(A.ctx, "0%")).map((f) => f.code)).toEqual([2]);
    expect(await searchCiqual(A.ctx, "__")).toEqual([]);
    const oeuf = await item(A, { name: "Œufs", unit: "kg", ciqualCode: 1, ciqualSource: "choisi" } as never);
    const [r] = await db
      .insert(schema.recipes)
      .values({ organizationId: A.org.id, name: "Omelette", course: "plat", portions: 1, createdBy: A.userId } as never)
      .returning();
    await db.insert(schema.recipeLines).values({
      organizationId: A.org.id,
      recipeId: r!.id,
      itemId: oeuf.id,
      quantity: "0.2",
      unit: "kg",
      position: 0,
    } as never);
    const n = await recipeNutritionFor(A.ctx, r!.id);
    expect(n!.tableLoaded).toBe(true);
    expect(n!.ingredients.map((i) => [i.name, i.ciqualName])).toEqual([["Œufs", "Œuf, cru"]]);
    // Une valeur que la table ne donne pas reste inconnue, jamais zéro.
    expect([n!.nutrition!.per100g?.kcal, n!.nutrition!.per100g?.salt]).toEqual(["140", null]);
  });
});

it("météo inchangée (réponse 304) : l'erreur d'avant est levée, la prochaine lecture repoussée", async () => {
  const [p] = await db
    .insert(schema.weatherPlaces)
    .values({
      place: "48.86,2.35",
      lat: "48.86",
      lng: "2.35",
      forecastLastModified: "hier",
      lastError: "panne",
    } as never)
    .returning();
  const now = new Date("2027-01-10T08:00:00Z");
  let asked: Record<string, string> = {};
  const n = await syncForecast(
    (async (_u: unknown, init?: RequestInit) => {
      asked = init?.headers as Record<string, string>;
      return new Response(null, { status: 304 });
    }) as never,
    db,
    p!,
    now,
  );
  expect([n, asked["If-Modified-Since"]]).toEqual([0, "hier"]);
  const [after] = await db.select().from(schema.weatherPlaces).where(eq(schema.weatherPlaces.place, p!.place));
  expect(after!.lastError).toBeNull();
  expect(after!.forecastExpiresAt!.getTime()).toBeGreaterThan(now.getTime());
});

describe("Salarié", () => {
  const fiche = async (firstName: string, email?: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: A.est,
        team: "Salle",
        firstName,
        birthName: "Exemple",
        email,
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      } as never)
    ).id;
  it("invité à une mauvaise adresse, puis à la bonne : le premier compte perd tout accès, son lien ne s'ouvre plus", async () => {
    const id = await fiche("Lina", "lina.faute@exemple.test");
    const first = await grantEmployeeAccess(A.ctx, id);
    const [avant] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
    await db.update(schema.employees).set({ email: "lina@exemple.test" }).where(eq(schema.employees.id, id));
    await grantEmployeeAccess(A.ctx, id);
    const [apres] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
    expect(apres!.userId).not.toBe(avant!.userId);
    const old = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, avant!.userId!));
    expect(old).toEqual([]);
    await expect(
      acceptInvite(first.token!, "MotDePasse-Essai-1", { ip: "203.0.113.9", userAgent: "vitest" }),
    ).rejects.toThrow();
    const accounts = await teamAccounts(A.ctx, [apres!.userId!, avant!.userId!]);
    expect([...accounts.entries()].map(([u, v]) => [u, v.accepted])).toEqual([[apres!.userId, false]]);
  });
  it("une boucle de responsables est refusée, même à trois", async () => {
    const [a, b, c] = [await fiche("Un"), await fiche("Deux"), await fiche("Trois")];
    await setManager(A.ctx, b, a);
    await setManager(A.ctx, c, b);
    await expect(setManager(A.ctx, a, c)).rejects.toThrow("boucle");
  });
  it("ses données remises : le fichier déposé en sort lisible, celui d'un collègue n'y est pas", async () => {
    const [moi, autre] = [await fiche("Nora"), await fiche("Paul")];
    const png = testPng(30, 30);
    await uploadEmployeeFile(A.ctx, moi, { category: "autre", title: "Attestation", fileName: "a.png", bytes: png });
    await uploadEmployeeFile(A.ctx, autre, { category: "autre", title: "Secret", fileName: "b.png", bytes: png });
    const zip = unzipSync(await collectStream(zipStream((await exportEmployeeData(A.ctx, moi)).entries)));
    const names = Object.keys(zip).filter((n) => n.startsWith("fichiers/"));
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/Attestation\.png$/);
    expect(Buffer.from(zip[names[0]!]!).equals(Buffer.from(png))).toBe(true);
    // Le dépôt est chiffré dans la base : c'est bien l'export qui l'ouvre.
    const [f] = await db.select().from(schema.employeeFiles).where(eq(schema.employeeFiles.employeeId, moi));
    expect(Buffer.from(f!.data).equals(Buffer.from(png))).toBe(false);
  });
});

describe("Étiquettes et photos", () => {
  it("« mémoriser la durée » : la fiche et le produit la gardent, chacun la sienne", async () => {
    const [r] = await db
      .insert(schema.recipes)
      .values({ organizationId: A.org.id, name: "Sauce verte", createdBy: A.userId } as never)
      .returning();
    const creme = await item(A, { name: "Crème", unit: "L" });
    const base = { establishmentId: A.est, remember: true };
    await printKitchenLabel(A.ctx, { ...base, kind: "production", recipeId: r!.id, days: 3 } as never);
    await printKitchenLabel(A.ctx, { ...base, kind: "ouverture", itemId: creme.id, days: 2 } as never);
    const [fiche] = await db.select().from(schema.recipes).where(eq(schema.recipes.id, r!.id));
    const [produit] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, creme.id));
    expect([fiche!.shelfLifeDays, produit!.openedShelfLifeDays, produit!.thawedShelfLifeDays]).toEqual([3, 2, null]);
  });
});
