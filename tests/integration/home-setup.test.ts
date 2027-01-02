import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { type AccessContext, type Permission, ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { saveClosedWeekdays } from "@/lib/services/haccp/haccp-now";
import { saveShiftTemplate } from "@/lib/services/team/planning-rapide";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { homeSetup } from "@/lib/services/steering/home-setup";
import { setupNeeded } from "@/lib/home/setup";
import { STARTER_SHIFTS } from "@/lib/team/starter-shifts";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit « nouveau membre autonome » (21/12/2026) : données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Nouveau");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Nouveau SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Nouveau" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Accueil › Mise en place", () => {
  it("compte neuf : toutes les étapes à faire, la carte s'affiche ; sans établissement : rien", async () => {
    const s = await homeSetup(A.ctx, ["haccp", "rh", "achats"]);
    expect(s?.establishmentId).toBe(est);
    expect(s!.steps.filter((x) => x.done)).toHaveLength(0);
    expect(setupNeeded(s!.steps)).toBe(true);
    expect(s!.steps.find((x) => x.key === "rh-employeur")?.hint).toContain("SIRET");
    expect(await homeSetup(B.ctx, ["haccp"])).toBeNull();
  });

  it("les horaires courants passent tous la validation du planning (coupure comprise)", async () => {
    for (const x of STARTER_SHIFTS)
      await saveShiftTemplate(A.ctx, null, {
        establishmentId: est,
        name: x.name,
        team: "",
        startTime: x.startTime,
        endTime: x.endTime,
        resumeStart: x.resumeStart ?? "",
        resumeEnd: x.resumeEnd ?? "",
        breakMinutes: String(x.breakMinutes),
        tag: "",
        color: "",
        meals: String(x.meals),
      });
  });

  it("les étapes se cochent d'après les enregistrements, module par module", async () => {
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo cuisine",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: 2,
    });
    await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Léa", birthName: "Durand" });
    await createSupplier(A.ctx, { name: "Primeur fictif" });
    const s = await homeSetup(A.ctx, ["haccp", "rh", "achats"]);
    const done = s!.steps.filter((x) => x.done).map((x) => x.key);
    expect(done).toEqual(expect.arrayContaining(["haccp-frigos", "rh-salaries", "rh-horaires", "achats-fournisseurs"]));
    expect(done).not.toContain("achats-prix");
    // Le premier relevé et le planning ne sont plus « en attente ».
    expect(s!.steps.find((x) => x.key === "haccp-releve")?.waitsFor).toBeUndefined();
    expect(s!.steps.find((x) => x.key === "rh-planning")?.waitsFor).toBeUndefined();
  });

  it("droit retiré à la main : ni étape ni tâche dont la page serait refusée (C07-243)", async () => {
    const sans = (p: Permission) => {
      const permissions = new Set(ROLE_PERMISSIONS.director);
      permissions.delete(p);
      return { ...A.ctx, role: "director" as const, permissions };
    };
    const etapes = async (ctx: AccessContext) => (await homeSetup(ctx, ["haccp"]))!.steps.map((x) => x.key);
    expect(await etapes(A.ctx)).toContain("haccp-releve");
    expect(await etapes(sans("haccp.record"))).not.toContain("haccp-releve");

    const [lea] = await db.select().from(schema.employees).where(eq(schema.employees.firstName, "Léa"));
    await db.insert(schema.shifts).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: lea!.id,
      team: "Salle",
      date: "2026-12-15",
      startTime: "10:00",
      endTime: "15:00",
      createdBy: A.userId,
    });
    const taches = async (ctx: AccessContext) =>
      (await homeTodo(ctx, ["rh"], new Date("2026-12-16T10:00:00+01:00"))).tasks.map((t) => t.href.split("?")[0]);
    expect(await taches(A.ctx)).toContain("/pointeuse/emargement");
    expect(await taches(sans("clock.manage"))).not.toContain("/pointeuse/emargement");
  });

  it("seulement les modules cochés et paramétrables : un rôle sans droit de paramétrage n'a pas la carte", async () => {
    const s = await homeSetup(A.ctx, ["achats"]);
    expect(new Set(s!.steps.map((x) => x.module))).toEqual(new Set(["achats"]));
    const staff = { ...A.ctx, role: "staff" as const };
    expect((await homeSetup(staff, ["haccp", "rh", "achats"]))?.steps ?? []).toEqual([]);
  });

  it("chaque rôle ne voit que les étapes qu'il peut faire ou lire", async () => {
    const as = async (role: "manager" | "accountant" | "purchasing") =>
      (await homeSetup({ ...A.ctx, role }, ["haccp", "rh", "achats"]))?.steps.map((x) => x.key) ?? [];
    // Le gérant ne lit pas la fiche employeur : l'étape n'est pas montrée, au lieu d'être cochée à tort.
    const manager = await as("manager");
    expect(manager).toContain("rh-salaries");
    expect(manager).not.toContain("rh-employeur");
    // Le comptable gère les factures d'achat ; on ne lui demande pas de passer la première commande.
    expect(await as("accountant")).toEqual([]);
    expect(await as("purchasing")).toEqual(["achats-fournisseurs", "achats-prix", "achats-commande"]);
  });

  it("jours de fermeture : l'étape se coche, même pour « ouvert tous les jours » enregistré exprès (C07-307)", async () => {
    const fait = async (ctx: AccessContext) =>
      (await homeSetup(ctx, ["haccp"]))!.steps.find((x) => x.key === "jours-ouverture")?.done;
    expect(await fait(A.ctx)).toBe(false);
    await saveClosedWeekdays(A.ctx, est, null);
    expect(await fait(A.ctx)).toBe(true);
    await saveClosedWeekdays(A.ctx, est, [0]);
    expect(await fait(A.ctx)).toBe(true);
  });

  it("deuxième restaurant choisi dans l'en-tête : sa propre mise en place, pas celle du premier", async () => {
    const co = await createCompany(A.ctx, { legalName: "Second SAS" });
    const second = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Second" })).id;
    const s = await homeSetup(A.ctx, ["haccp"], undefined, second);
    expect(s).toMatchObject({ establishmentId: second, establishmentName: "Le Second", multi: true });
    expect(s!.steps.find((x) => x.key === "haccp-frigos")?.done).toBe(false);
    expect((await homeSetup(A.ctx, ["haccp"], undefined, "inconnu"))?.establishmentId).not.toBe("inconnu");
  });
});
