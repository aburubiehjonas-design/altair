import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createUser } from "@/lib/services/core/auth";
import { clockEventPhoto, punchPhoto } from "@/lib/services/team/clock-preuves";
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import { punch } from "@/lib/services/team/clock";
import { testJpeg, testPng } from "../fixtures/png";
import {
  TabletError,
  createTablet,
  listTablets,
  tabletsByPack,
  loadTabletSession,
  chooseHaccpPerson,
  offlineSignerContext,
  haccpPeople,
  normalizePairingCode,
  pairTablet,
  PAIRING_MAX_FAILURES,
  renewPairingCode,
  revokeTablet,
  setTabletPhoto,
  tabletAllowedPath,
  unpairOwnDevice,
} from "@/lib/services/account/tablets";
import { PermissionDeniedError, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, lea: string, tom: string, leaUser: string;
const T0 = new Date("2026-11-24T09:00:00+01:00");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const JPEG = testJpeg();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tablettes");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Tablettes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tablettes Paris" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tablettes Lyon" })).id;
  const contract = {
    kind: "cdi" as const,
    startDate: "2026-01-01",
    position: "Commis",
    weeklyHours: "35",
    hourlyRateGross: "12",
  };
  lea = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Léa",
      birthName: "Exemple",
      contract,
    })
  ).id;
  tom = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Tom",
      birthName: "Fictif",
      contract,
    })
  ).id;
  // Léa a un accès salarié (compte relié à sa fiche) ; Tom n'en a pas.
  leaUser = await createUser({
    email: "lea-tablette@test.local",
    displayName: "Léa Exemple",
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId: leaUser, organizationId: A.org.id, role: "staff" });
  await db.update(schema.employees).set({ userId: leaUser }).where(eq(schema.employees.id, lea));
});
afterAll(async () => {
  await pool.end();
});

describe("Tablettes de l'établissement", () => {
  it("création : droits du type de tablette, établissement du tenant", async () => {
    await expect(
      createTablet(as("staff"), { establishmentId: est, mode: "pointeuse", name: "Entrée" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(createTablet(as("chef"), { establishmentId: est, mode: "pointeuse", name: "Entrée" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(createTablet(B.ctx, { establishmentId: est, mode: "pointeuse", name: "Entrée" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(createTablet(A.ctx, { establishmentId: est, mode: "pointeuse", name: " " })).rejects.toThrow(/nom/);
    const r = await createTablet(A.ctx, { establishmentId: est, mode: "pointeuse", name: "Entrée" }, T0);
    expect(r.code).toMatch(/^[A-HJ-KMNP-Z2-9]{8}$/);
    const [row] = await db.select().from(schema.tabletDevices).where(eq(schema.tabletDevices.id, r.id));
    expect(row!.pairingCodeHash).not.toContain(r.code);
    expect(row!.tokenHash).toBeNull();
    expect(await listTablets(B.ctx)).toHaveLength(0);
  });

  it("borne : appairage à usage unique, droits réduits au pointage, photo facultative", async () => {
    const { id, code } = await createTablet(
      A.ctx,
      { establishmentId: est, mode: "pointeuse", name: "Borne", photoOnPunch: true },
      T0,
    );
    await expect(pairTablet("ZZZZZZZZ", at(1))).rejects.toThrow(TabletError);
    const paired = await pairTablet(`${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`, at(1));
    await expect(pairTablet(code, at(2))).rejects.toThrow(/inconnu ou expiré/);
    const t = (await loadTabletSession(paired.token, null, at(2)))!;
    expect(t.device).toMatchObject({ id, mode: "pointeuse", establishmentId: est, photoOnPunch: true });
    // C07-189 : comptée avant de masquer RH & Planning ; un code jamais utilisé (« Entrée ») ne compte pas.
    expect(await tabletsByPack(A.ctx)).toEqual({ rh: 1 });
    expect(await tabletsByPack(B.ctx)).toEqual({});
    await expect(tabletsByPack(as("staff"))).rejects.toThrow(PermissionDeniedError);
    expect(t.ctx.role).toBe("staff");
    expect(t.ctx.establishmentIds).toEqual([est]);
    expect(hasPermission(t.ctx, "clock.kiosk")).toBe(true);
    for (const p of ["clock.manage", "team.view", "haccp.view", "dashboard.view"] as const)
      expect(hasPermission(t.ctx, p)).toBe(false);
    // Pointage avec photo depuis la borne ; la photo n'est lisible que par le responsable.
    const r = await punch(t.ctx, { establishmentId: est, employeeId: tom, kind: "in" }, at(3), undefined, JPEG, {
      signature: testPng(),
    });
    expect(r.photo).toBe(true);
    expect((await dayBoard(A.ctx, est, "2026-11-24", at(4))).photos).toContain(r.id);
    expect((await clockEventPhoto(A.ctx, r.id))!.mime).toBe("image/jpeg");
    await expect(clockEventPhoto(as("staff"), r.id)).rejects.toThrow(PermissionDeniedError);
    expect(await clockEventPhoto(B.ctx, r.id)).toBeNull();
    // Autre établissement : refusé.
    await expect(
      punch(t.ctx, { establishmentId: other, employeeId: tom, kind: "out" }, at(5), undefined, null, {
        signature: testPng(),
      }),
    ).rejects.toThrow();
    expect(() => punchPhoto(new Uint8Array([1, 2, 3, 4]))).toThrow(/JPEG/);
    expect(() => punchPhoto(new Uint8Array(400 * 1024).fill(0xff))).toThrow(/300 Ko/);
  });

  it("application d'un module : un code d'un autre module est refusé sans être consommé (v0.343)", async () => {
    const { code } = await createTablet(A.ctx, { establishmentId: est, mode: "haccp", name: "Cuisine (app)" }, T0);
    await expect(pairTablet(code, at(1), undefined, "10.9.1.1", "pointeuse")).rejects.toThrow(/ALTAIR - HACCP/);
    await expect(pairTablet(code, at(1), undefined, "10.9.1.1", "achats")).rejects.toThrow(/ALTAIR - HACCP/);
    // Toujours valable dans la bonne application.
    expect((await pairTablet(code, at(1), undefined, "10.9.1.1", "haccp")).mode).toBe("haccp");
  });

  it("déconnexion par l'appareil lui-même : son jeton seul est effacé, journalisé (v0.364)", async () => {
    const a = await createTablet(A.ctx, { establishmentId: est, mode: "haccp", name: "Téléphone plonge" }, T0);
    const b = await createTablet(A.ctx, { establishmentId: est, mode: "achats", name: "Téléphone réserve" }, T0);
    const pa = await pairTablet(a.code, at(1));
    const pb = await pairTablet(b.code, at(1));
    expect(await unpairOwnDevice("jeton-inconnu")).toBeNull();
    expect(await unpairOwnDevice(null)).toBeNull();
    expect(await unpairOwnDevice(pa.token, at(2))).toEqual({ mode: "haccp" });
    expect(await loadTabletSession(pa.token, null, at(3))).toBeNull();
    // L'autre module appairé sur le même téléphone reste ouvert.
    expect(await loadTabletSession(pb.token, null, at(3))).not.toBeNull();
    const [row] = await db.select().from(schema.tabletDevices).where(eq(schema.tabletDevices.id, a.id));
    expect(row!.tokenHash).toBeNull();
    expect(row!.revokedAt).toBeNull();
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, a.id));
    expect(logs.some((l) => l.action === "tablet.unpaired_on_device")).toBe(true);
    // Réappairable avec un nouveau code d'un responsable.
    const renewed = await renewPairingCode(A.ctx, a.id, at(5));
    expect((await pairTablet(renewed.code, at(6))).mode).toBe("haccp");
  });

  it("appairage : essais limités par connexion, sans gêner une autre connexion", async () => {
    const { code } = await createTablet(A.ctx, { establishmentId: est, mode: "pointeuse", name: "Essais" }, T0);
    for (let i = 0; i < PAIRING_MAX_FAILURES; i++)
      await expect(pairTablet("ZZZZZZZZ", at(1), undefined, "10.9.0.1")).rejects.toThrow(/inconnu ou expiré/);
    await expect(pairTablet(code, at(1), undefined, "10.9.0.1")).rejects.toThrow(/Trop d'essais/);
    expect((await pairTablet(code, at(1), undefined, "10.9.0.2")).token).toBeTruthy();
  });

  it("code expiré après 15 minutes ; réappairer déconnecte l'ancienne tablette ; retirer coupe l'accès", async () => {
    const { id, code } = await createTablet(A.ctx, { establishmentId: est, mode: "pointeuse", name: "Expire" }, T0);
    await expect(pairTablet(code, at(16))).rejects.toThrow(/expiré/);
    const renewed = await renewPairingCode(A.ctx, id, at(20));
    const first = await pairTablet(renewed.code, at(21));
    expect(await loadTabletSession(first.token, null, at(22))).not.toBeNull();
    const again = await renewPairingCode(A.ctx, id, at(30));
    expect(await loadTabletSession(first.token, null, at(31))).toBeNull();
    const second = await pairTablet(again.code, at(31));
    await expect(revokeTablet(B.ctx, id)).rejects.toThrow(TabletError);
    await revokeTablet(A.ctx, id, at(40));
    expect(await loadTabletSession(second.token, null, at(41))).toBeNull();
    expect((await listTablets(A.ctx)).some((x) => x.id === id)).toBe(false);
    expect(normalizePairingCode(" ab-cd ef gh ")).toBe("ABCDEFGH");
  });

  it("la tablette s'arrête si son créateur perd le droit de la gérer", async () => {
    const managerUser = await createUser({
      email: "resp-tablette@test.local",
      displayName: "Responsable",
      password: "MotDePasseTest-123",
    });
    const [m] = await db
      .insert(schema.memberships)
      .values({ userId: managerUser, organizationId: A.org.id, role: "manager" })
      .returning();
    const manager: AccessContext = {
      userId: managerUser,
      organizationId: A.org.id,
      role: "manager",
      establishmentIds: null,
    };
    const { code } = await createTablet(
      manager,
      { establishmentId: est, mode: "pointeuse", name: "Du responsable" },
      T0,
    );
    const { token } = await pairTablet(code, at(1));
    expect(await loadTabletSession(token, null, at(2))).not.toBeNull();
    await db.update(schema.memberships).set({ role: "staff" }).where(eq(schema.memberships.id, m!.id));
    expect(await loadTabletSession(token, null, at(3))).toBeNull();
  });

  it("tablette HACCP : ouverte directement, sans code ni salarié, signée par l'appareil, HACCP seulement", async () => {
    await expect(
      setTabletPhoto(
        A.ctx,
        (await createTablet(A.ctx, { establishmentId: est, mode: "haccp", name: "Essai" }, T0)).id,
        true,
      ),
    ).rejects.toThrow(/borne/);
    const { id, code } = await createTablet(A.ctx, { establishmentId: est, mode: "haccp", name: "Cuisine" }, T0);
    const { token } = await pairTablet(code, at(1));
    const t = (await loadTabletSession(token, null, at(2)))!;
    expect(t.operator).toMatchObject({ employeeId: null, name: "Tablette Cuisine" });
    expect(t.user.displayName).toBe("Tablette HACCP · Cuisine");
    expect(t.ctx.role).toBe("staff");
    expect(t.ctx.establishmentIds).toEqual([est]);
    expect(hasPermission(t.ctx, "haccp.view")).toBe(true);
    expect(hasPermission(t.ctx, "haccp.record")).toBe(true);
    for (const p of ["self.view", "haccp.manage", "clock.kiosk", "team.view"] as const)
      expect(hasPermission(t.ctx, p)).toBe(false);
    // Compte technique propre à l'appareil, désactivé pour la connexion, réutilisé à chaque ouverture.
    const [dev] = await db.select().from(schema.tabletDevices).where(eq(schema.tabletDevices.id, id));
    expect(t.ctx.userId).toBe(dev!.serviceUserId);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, dev!.serviceUserId!));
    expect(u!.disabledAt).not.toBeNull();
    expect((await loadTabletSession(token, null, at(3)))!.ctx.userId).toBe(dev!.serviceUserId);
    // Retirer l'appareil coupe l'accès.
    await revokeTablet(A.ctx, id);
    expect(await loadTabletSession(token, null, at(4))).toBeNull();
  });

  it("tablette Achats : ouverte directement sur les achats, compte technique, rien d'autre", async () => {
    await expect(createTablet(as("staff"), { establishmentId: est, mode: "achats", name: "Réserve" })).rejects.toThrow(
      PermissionDeniedError,
    );
    const { id, code } = await createTablet(A.ctx, { establishmentId: est, mode: "achats", name: "Réserve" }, T0);
    const { token, mode } = await pairTablet(code, at(1));
    expect(mode).toBe("achats");
    const t = (await loadTabletSession(token, null, at(2)))!;
    expect(t.user.displayName).toBe("Tablette Achats · Réserve");
    expect(t.ctx.establishmentIds).toEqual([est]);
    for (const p of ["purchases.view", "purchases.manage", "stock.view", "stock.manage", "recipes.view"] as const)
      expect(hasPermission(t.ctx, p)).toBe(true);
    for (const p of ["haccp.view", "clock.kiosk", "team.view", "expenses.view", "purchases.cancel"] as const)
      expect(hasPermission(t.ctx, p)).toBe(false);
    const [dev] = await db.select().from(schema.tabletDevices).where(eq(schema.tabletDevices.id, id));
    expect(t.ctx.userId).toBe(dev!.serviceUserId);
    expect((await listTablets(A.ctx)).find((x) => x.id === id)?.mode).toBe("achats");
    await revokeTablet(A.ctx, id);
    expect(await loadTabletSession(token, null, at(3))).toBeNull();
  });

  it("pages ouvertes sur la tablette", () => {
    expect(tabletAllowedPath("pointeuse", false, "/tablette")).toBe(true);
    expect(tabletAllowedPath("pointeuse", false, "/haccp")).toBe(false);
    expect(tabletAllowedPath("pointeuse", false, "/pointeuse/borne")).toBe(false);
    expect(tabletAllowedPath("haccp", false, "/haccp")).toBe(false);
    expect(tabletAllowedPath("haccp", true, "/haccp/releves")).toBe(true);
    expect(tabletAllowedPath("haccp", true, "/haccpx")).toBe(false);
    // HACCP-11 : la signature des règles reste sur la tablette, pas la consultation des attestations ni du dossier.
    expect(tabletAllowedPath("haccp", true, "/haccp/personnel")).toBe(true);
    for (const p of [
      "/haccp/personnel/attestation/x",
      "/haccp/personnel/signature/x",
      "/haccp/dossier",
      "/haccp/dossier/pdf",
    ])
      expect(tabletAllowedPath("haccp", true, p)).toBe(false);
    expect(tabletAllowedPath("haccp", true, "/equipe")).toBe(false);
    expect(tabletAllowedPath("haccp", true, "/")).toBe(false);
    for (const p of ["/achats/accueil", "/achats/catalogue", "/fournisseurs/x", "/stocks/inventaires", "/menus"])
      expect(tabletAllowedPath("achats", true, p)).toBe(true);
    for (const p of ["/produits/photo/tomate", "/produits/phototheque/x", "/produits/credits", "/media/x"])
      expect(tabletAllowedPath("achats", true, p)).toBe(true);
    expect(tabletAllowedPath("haccp", true, "/media/x")).toBe(false);
    expect(tabletAllowedPath("haccp", true, "/produits/phototheque/x")).toBe(false);
    for (const p of ["/haccp", "/equipe", "/", "/finance"]) expect(tabletAllowedPath("achats", true, p)).toBe(false);
    // Chaque appareil reste dans son module : ni les autres modules, ni la gestion des appareils (v0.213).
    for (const p of [
      "/achats",
      "/pointeuse",
      "/planning",
      "/maintenance/panne",
      "/taches",
      "/alertes",
      "/ventes",
      "/connect",
    ])
      expect(tabletAllowedPath("haccp", true, p)).toBe(false);
    for (const p of [
      "/pointeuse",
      "/pointeuse/borne",
      "/maintenance/panne",
      "/ventes",
      "/connect",
      "/banque/pennylane",
      "/alertes",
    ])
      expect(tabletAllowedPath("achats", true, p)).toBe(false);
    for (const m of ["haccp", "achats", "pointeuse"] as const) {
      for (const p of ["/tablettes", "/haccp/appareils", "/achats/appareils", "/pointeuse/appareils"])
        expect(tabletAllowedPath(m, true, p)).toBe(false);
    }
  });

  // Audit 60 métiers A-08 (v0.557) : « Qui enregistre ? » sur la tablette HACCP, sans code.
  it("tablette HACCP : la personne choisie signe les relevés, 30 minutes prolongées, jamais une autre organisation", async () => {
    const { code } = await createTablet(A.ctx, { establishmentId: est, mode: "haccp", name: "Cuisine A-08" }, T0);
    const { token } = await pairTablet(code, at(1));
    const t = (await loadTabletSession(token, null, at(2)))!;
    expect(t.user.displayName).toMatch(/^Tablette HACCP/);
    expect((await haccpPeople(t, "2026-11-24")).map((p) => p.name)).toEqual(["Léa E.", "Tom F."]);
    const op = (await chooseHaccpPerson(t, tom, at(3)))!;
    const withTom = (await loadTabletSession(token, op, at(4)))!;
    expect(withTom.operator).toMatchObject({ employeeId: tom, name: "Tom F." });
    expect(withTom.user.displayName).toBe("Tom F. · Tablette HACCP Cuisine A-08");
    expect(withTom.ctx.userId).not.toBe(t.ctx.userId);
    expect([...(withTom.ctx.permissions ?? [])].sort()).toEqual(["haccp.record", "haccp.view"]);
    // Tour 14 : l'écran qui se met à jour seul ne prolonge pas le prénom ; un vrai passage, si.
    const seul = (await loadTabletSession(token, op, at(15), undefined, false))!;
    expect(seul.operator).toMatchObject({ employeeId: tom, until: withTom.operator!.until });
    // Même compte à chaque choix ; prolongé à l'usage, expiré sans usage.
    const again = (await loadTabletSession(token, op, at(20)))!;
    expect(again.ctx.userId).toBe(withTom.ctx.userId);
    expect((await loadTabletSession(token, op, at(20 + 31)))!.operator?.employeeId).toBeNull();
    // Mauvais jeton : la tablette reste anonyme ; salarié d'un autre établissement : refusé.
    expect((await loadTabletSession(token, "faux", at(21)))!.operator?.employeeId).toBeNull();
    const lyon = (
      await createEmployee(A.ctx, {
        establishmentId: other,
        team: "Salle",
        firstName: "Zoé",
        birthName: "Ailleurs",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Commis",
          weeklyHours: "35",
          hourlyRateGross: "12",
        },
      })
    ).id;
    await expect(chooseHaccpPerson(t, lyon, at(22))).rejects.toThrow(TabletError);
    // C01-157 : prêtée ici ce jour-là, elle trouve son prénom et signe ; un autre jour, non.
    await db.insert(schema.shifts).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId: lyon,
      date: "2026-11-24",
      startTime: "09:00",
      endTime: "15:00",
      team: "Salle",
      createdBy: A.ctx.userId,
    });
    expect((await haccpPeople(t, "2026-11-24")).map((p) => p.name)).toEqual(["Zoé A.", "Léa E.", "Tom F."]);
    expect((await haccpPeople(t, "2026-11-25")).map((p) => p.name)).toEqual(["Léa E.", "Tom F."]);
    const opZoe = (await chooseHaccpPerson(t, lyon, at(22)))!;
    expect((await loadTabletSession(token, opZoe, at(22)))!.operator).toMatchObject({ employeeId: lyon });
    await db.delete(schema.shifts).where(eq(schema.shifts.employeeId, lyon));
    // Appli HACCP, tour 12 : saisie faite sans réseau par Tom, envoyée quand Léa ou personne n'est choisi : signée Tom.
    const byTom = withTom.ctx.userId;
    expect((await offlineSignerContext(t, t.ctx, tom)).userId).toBe(byTom);
    const opLea = (await chooseHaccpPerson(t, lea, at(22)))!;
    const withLea = (await loadTabletSession(token, opLea, at(22)))!;
    const signer = await offlineSignerContext(withLea, withLea.ctx, tom);
    expect(signer.userId).toBe(byTom);
    expect(signer.permissions).toEqual(withLea.ctx.permissions);
    // Salarié d'un autre établissement, identifiant abîmé, personne : la tablette signe, jamais Léa (tour 28).
    for (const id of [lyon, "abîmé", null])
      expect((await offlineSignerContext(withLea, withLea.ctx, id)).userId).toBe(t.ctx.userId);
    // Saisie d'avant le tour 12 (prénom pas noté) ou compte sans tablette : la session actuelle signe.
    expect((await offlineSignerContext(withLea, withLea.ctx, undefined)).userId).toBe(withLea.ctx.userId);
    // Tom a quitté l'équipe avant le retour du réseau : son relevé reste signé Tom, mais il ne peut plus être choisi.
    await db.update(schema.employees).set({ archivedAt: new Date() }).where(eq(schema.employees.id, tom));
    expect((await offlineSignerContext(withLea, withLea.ctx, tom)).userId).toBe(byTom);
    await expect(chooseHaccpPerson(t, tom, at(22))).rejects.toThrow(TabletError);
    // Parti depuis plus longtemps qu'une saisie ne se garde (72 h) : l'appareil signe, plus jamais Tom (cyber, tour 23).
    const old = new Date(Date.now() - 73 * 3_600_000);
    await db.update(schema.employees).set({ archivedAt: old }).where(eq(schema.employees.id, tom));
    expect((await offlineSignerContext(withLea, withLea.ctx, tom)).userId).toBe(t.ctx.userId);
    await db.update(schema.employees).set({ archivedAt: null }).where(eq(schema.employees.id, tom));
    expect(await offlineSignerContext(null, A.ctx, tom)).toBe(A.ctx);
    // « Personne » : plus de nom.
    await chooseHaccpPerson(t, null, at(23));
    expect((await loadTabletSession(token, op, at(24)))!.operator?.employeeId).toBeNull();
  });
});

it("C07-082 : l'appareil ajouté deux fois de suite (renvoi après une coupure) reste seul, avec le dernier code", async () => {
  const input = { establishmentId: est, mode: "haccp" as const, name: "Renvoi" };
  const a = await createTablet(A.ctx, input);
  const b = await createTablet(A.ctx, input);
  expect(b.id).toBe(a.id);
  expect((await listTablets(A.ctx)).filter((t) => t.name === "Renvoi")).toHaveLength(1);
  // Déjà appairé : le même nom est un second appareil voulu.
  await pairTablet(b.code);
  expect((await createTablet(A.ctx, input)).id).not.toBe(b.id);
});
