/** Audit 360°, chantier 06 : rappels de sécurité (accueil et cloche). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/team/planning";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { depositPiece } from "@/lib/services/administratif/administratif-documents";
import { adminBoard } from "@/lib/services/administratif/administratif-board";
import { runSafetyReminders, safetyPoints, safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { duerpReminders, getDuerp } from "@/lib/services/compliance/compliance-duerp";
import { loadDuerpTemplate } from "@/lib/services/compliance/compliance-duerp-modele";
import { publishDuerp } from "@/lib/services/compliance/compliance-duerp-versions";
import { saveDuerpRisk } from "@/lib/services/compliance/compliance-duerp-saisie";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { createUser } from "@/lib/services/core/auth";
import { todayParis } from "@/lib/web/scope";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

const now = new Date("2026-12-23T10:00:00Z");
const T = "2026-12-23";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: { id: string; name: string }, estB: { id: string; name: string };
const o = { rh: true, multi: false, today: T };
const deposit = (piece: string, issuedOn: string, expiresOn?: string) =>
  depositPiece(
    A.ctx,
    { establishmentId: est.id, piece, issuedOn, expiresOn },
    { fileName: `${piece}.pdf`, bytes: new TextEncoder().encode(`%PDF-1.4\n% ${piece} ${issuedOn}\n`) },
  );
const sent = () =>
  db
    .select()
    .from(schema.notificationDeliveries)
    .where(
      and(
        eq(schema.notificationDeliveries.organizationId, A.ctx.organizationId),
        eq(schema.notificationDeliveries.category, "securite_restaurant"),
      ),
    );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Securite");
  B = await makeTenant("SecuriteVoisin");
  const make = async (t: typeof A, name: string) => {
    const co = await createCompany(t.ctx, { legalName: `${name} SAS` });
    return { id: (await createEstablishment(t.ctx, { companyId: co.id, name })).id, name };
  };
  est = await make(A, "Bistrot Fictif");
  estB = await make(B, "Voisin");
});
afterAll(async () => {
  await pool.end();
});

describe("rappels de sécurité", () => {
  it("rien de déposé : aucun rappel, aucune notification", async () => {
    expect(await safetyTodos(A.ctx, est, o)).toEqual([]);
    expect(await runSafetyReminders(now, 11)).toBe(0);
  });

  it("ancien rapport et action dépassée : deux tâches, l'action en urgent, et le dossier n'est plus complet à tort", async () => {
    await deposit("ext", "2019-03-10");
    // Ancien, mais sa date de fin, plausible (C06-344), n'est pas passée.
    await deposit("elec", addDays(todayParis(), -800), addDays(todayParis(), 800));
    await loadDuerpTemplate(A.ctx, est.id);
    const r = (await getDuerp(A.ctx, est.id)).units[0]!.risks[0]!;
    await saveDuerpRisk(A.ctx, {
      id: r.id,
      unitId: r.unitId,
      hazard: r.hazard,
      situation: r.situation,
      plannedAction: "Poser un tapis antidérapant",
      actionDue: "2026-12-01",
    });
    const list = await safetyTodos(A.ctx, est, o);
    expect(list.map((t) => [t.module, t.level, t.date])).toEqual([
      ["administratif", "urgent", "2026-12-01"],
      ["administratif", "semaine", null],
    ]);
    expect(list[1]!.href).toBe(`/administratif/documents?e=${est.id}&piece=ext#deposer`);
    expect(list[0]!.href).toBe(`/rh/duerp?e=${est.id}#actions`);
    expect(list[0]!.detail).toContain("tapis antidérapant");
    const b = await adminBoard(A.ctx, est.id, { only: ["ext", "elec"] });
    expect(b.pieces.find((p) => p.code === "ext")!.state).toBe("verifier");
    expect(b.pieces.find((p) => p.code === "elec")!.state).toBe("pret");
    const home = await homeTodo(A.ctx, ["rh"], now);
    expect(home.tasks.some((t) => t.key === `securite-controle-ext-${est.id}`)).toBe(true);
  });

  it("droits et isolation : un autre compte est refusé, sans le module RH le DUERP n'est pas rappelé", async () => {
    await expect(safetyTodos(B.ctx, est, o)).rejects.toThrow(PermissionDeniedError);
    await expect(safetyTodos({ ...A.ctx, role: "staff" }, est, o)).rejects.toThrow(PermissionDeniedError);
    expect(await safetyTodos(A.ctx, est, { ...o, rh: false })).toHaveLength(1);
    expect(await safetyTodos(B.ctx, estB, o)).toEqual([]);
  });

  it("unité du document unique modifiée après la publication, puis oubliée : à publier (C06-092)", async () => {
    const org = A.ctx.organizationId;
    const state = () => duerpReminders(org, est.id, T, db).then((r) => r.draft);
    const at = (d: string) => new Date(`${d}T10:00:00Z`);
    await db.update(schema.duerpRisks).set({ updatedAt: at("2026-11-01") });
    await db.update(schema.duerpUnits).set({ updatedAt: at("2026-11-01") });
    await publishDuerp(A.ctx, est.id, { note: "Création", authorName: "Test" });
    // `published_at` est ajout seul en base : la lecture se fait plus tard que la version, au lieu de la vieillir.
    const [unit] = await db.select().from(schema.duerpUnits).where(eq(schema.duerpUnits.establishmentId, est.id));
    expect(await state()).toBeNull();
    const [v] = await db.select().from(schema.duerpVersions).where(eq(schema.duerpVersions.establishmentId, est.id));
    const touched = new Date(v!.publishedAt.getTime() + 86_400_000);
    const after = todayParis(new Date(touched.getTime() + 8 * 86_400_000));
    const save = (name: string) =>
      db.update(schema.duerpUnits).set({ name, updatedAt: touched }).where(eq(schema.duerpUnits.id, unit!.id));
    await save("Unité renommée");
    expect((await duerpReminders(org, est.id, after, db)).draft).toBe("modifie");
    // Son nom d'avant est remis : le contenu est celui de la version, il n'y a rien à publier (C06-373).
    await save(unit!.name);
    expect((await duerpReminders(org, est.id, after, db)).draft).toBeNull();
    await db
      .update(schema.duerpUnits)
      .set({ updatedAt: at("2026-11-01") })
      .where(eq(schema.duerpUnits.id, unit!.id));
  });

  it("cloche : une seule notification par semaine, jamais la nuit", async () => {
    const accountant = await createUser({
      email: "compta@test.local",
      displayName: "Compta",
      password: "MotDePasseTest-123",
    });
    await db
      .insert(schema.memberships)
      .values({ userId: accountant, organizationId: A.ctx.organizationId, role: "accountant" });
    expect(await runSafetyReminders(now, 3)).toBe(0);
    // C16-217 : sujet coupé par tous, elle n'est pas notée comme envoyée et repart ensuite.
    const cut = async (enabled: boolean) => {
      for (const who of [A.ctx, { ...A.ctx, userId: accountant, role: "accountant" as const }])
        for (const channel of ["in_app", "email", "push"] as const)
          await setPreference(who, { category: "securite_restaurant", channel, enabled });
    };
    await cut(false);
    expect(await runSafetyReminders(now, 11)).toBe(0);
    await cut(true);
    expect(await runSafetyReminders(now, 11)).toBe(1);
    const first = await sent();
    expect(first.length).toBeGreaterThan(0);
    expect(first[0]!.title).toBe("Bistrot Fictif : sécurité à mettre à jour");
    const [bell] = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.kind, "securite_a_jour"),
          eq(schema.notifications.userId, A.ctx.userId),
        ),
      );
    // Le comptable dépose des documents mais ne tient pas la sécurité : il ne reçoit que ce qu'il peut faire (C06-091).
    const [other] = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, accountant));
    expect(other!.body).not.toContain("tapis antidérapant");
    expect(other!.href).toContain("/administratif/documents");
    expect(bell!.body).toContain("tapis antidérapant");
    expect(bell!.href).toBe(`/administratif/securite?e=${est.id}#a-faire`);
    expect(await runSafetyReminders(now, 12)).toBe(0);
    expect(await sent()).toHaveLength(first.length);
    // Semaine suivante, accès arrêté : le rappel non lu reste, puisque rien ne le remplace (C16-190).
    const D = schema.notificationDeliveries;
    await db
      .update(D)
      .set({ createdAt: new Date(now.getTime() - 8 * 86_400_000) })
      .where(eq(D.category, "securite_restaurant"));
    await accesArrete(A.ctx.organizationId, true);
    expect(await runSafetyReminders(now, 12)).toBe(0);
    await accesArrete(A.ctx.organizationId, false);
    const [still] = await db.select().from(schema.notifications).where(eq(schema.notifications.id, bell!.id));
    expect(still!.readAt).toBeNull();
    await db.update(D).set({ createdAt: now }).where(eq(D.category, "securite_restaurant"));
  });

  it("beaucoup de rappels : ce qui est urgent est nommé d'abord, à l'accueil et dans la cloche (C06-104)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Chargé SAS" });
    const busy = { id: (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Chargé" })).id, name: "" };
    for (const piece of ["elec", "gaz", "hotte", "ext", "alarme"])
      await depositPiece(
        A.ctx,
        { establishmentId: busy.id, piece, issuedOn: "2019-03-10" },
        { fileName: `${piece}.pdf`, bytes: new TextEncoder().encode(`%PDF-1.4\n% chargé ${piece}\n`) },
      );
    await addRegisterEntry(
      A.ctx,
      {
        establishmentId: busy.id,
        kind: "controle",
        topic: "eclairage_securite",
        performedOn: "2026-12-01",
        result: "non_conforme",
      },
      T,
    );
    const list = await safetyTodos(A.ctx, busy, o);
    expect(list).toHaveLength(4);
    expect(list[0]).toMatchObject({ level: "urgent", title: expect.stringMatching(/non conforme/) });
    expect(list[3]).toMatchObject({ level: "semaine", title: "3 autres points de sécurité à voir" });
    // « 3 autres points » mène à la liste entière, chacun avec son geste (C06-173).
    expect(list[3]!.href).toBe(`/administratif/securite?e=${busy.id}#a-faire`);
    const points = await safetyPoints(A.ctx, busy.id, o);
    expect(points).toHaveLength(6);
    for (const t of list.slice(0, 3)) expect(points.map((p) => p.label)).toContain(t.title);
    expect(points.every((p) => p.href.includes(busy.id) && p.href.includes("#"))).toBe(true);
    // Sans la gestion de la conformité : seulement les rapports à déposer, comme à l'accueil et dans la cloche.
    const compta = { ...A.ctx, role: "accountant" as const, permissions: null };
    expect((await safetyPoints(compta, busy.id, o)).every((p) => p.href.includes("/administratif/documents"))).toBe(
      true,
    );
    expect(await runSafetyReminders(now, 11)).toBe(1);
    const bells = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.kind, "securite_a_jour"), eq(schema.notifications.userId, A.ctx.userId)));
    const bell = bells.find((b) => b.title.startsWith("Bistrot Chargé"))!;
    expect(bell.body).toMatch(/^[^,]*non conforme, à reprendre/);
    expect(bell.body).toMatch(/ et 2 autres\.$/);
  });
});
