/** Audit 360°, chantier 06, tour 43 : accident avec arrêt à déclarer, accident bénin qui ne l'est plus. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { effectivePermissions } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addAccident, cancelAccident, safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { runSafetyReminders, safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { markDeclared } from "@/lib/services/administratif/administratif-declaration";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const DAY = 86_400_000;
const now = new Date();
const day = (back: number) =>
  new Date(now.getTime() - back * DAY).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const T = day(0);
let A: Awaited<ReturnType<typeof makeTenant>>;
let company: string;

const place = async (name: string) => ({
  id: (await createEstablishment(A.ctx, { companyId: company, name })).id,
  name,
});
const person = (establishmentId: string, firstName: string) =>
  createEmployee(A.ctx, { establishmentId, team: "Cuisine", firstName, birthName: "Fictif", lastName: "Fictif" });
type Kind = "accident_travail" | "accident_trajet" | "maladie";
const stop = async (employeeId: string, kind: Kind, from: number, to: number, status = "acceptee", noted = 0) => {
  await db.insert(schema.absenceRequests).values({
    organizationId: A.ctx.organizationId,
    employeeId,
    kind,
    startDate: day(from),
    endDate: day(to),
    status,
    createdBy: A.ctx.userId,
    createdAt: new Date(now.getTime() - noted * DAY),
  });
};
const todo = async (e: { id: string; name: string }, rh = true) =>
  (await safetyTodos(A.ctx, e, { rh, multi: false, today: T })).filter((t) => /déclarer/.test(t.title));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Declaration");
  company = (await createCompany(A.ctx, { legalName: "Déclaration SAS" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("accident avec arrêt, à déclarer sous 48 heures (C06-151)", () => {
  it("maladie, refus, prolongation, vieil arrêt repris ou noté il y a longtemps : rien", async () => {
    const e = await place("Bistrot Calme");
    const p = await person(e.id, "Camille");
    await stop(p.id, "maladie", 1, 0);
    await stop(p.id, "accident_travail", 1, 0, "refusee");
    await stop(p.id, "accident_travail", 60, 50);
    await stop(p.id, "accident_travail", 20, 6, "acceptee", 20);
    await stop(p.id, "accident_travail", 4, 0);
    expect(await todo(e)).toEqual([]);
    expect((await safetyRegister(A.ctx, e.id, T)).toDeclare).toEqual([]);
  });

  it("arrêt noté ou seulement demandé par le salarié : urgent à l'accueil, date au registre, sans aucun nom", async () => {
    for (const [name, kind, status] of [
      ["Bistrot Travail", "accident_travail", "acceptee"],
      ["Bistrot Trajet", "accident_trajet", "en_attente"],
    ] as const) {
      const e = await place(name);
      await stop((await person(e.id, "Sacha")).id, kind, 1, 0, status);
      const list = await todo(e);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ level: "urgent", href: `/administratif/securite?e=${e.id}#accidents` });
      expect(JSON.stringify(list)).not.toMatch(/Sacha|Fictif/);
      expect((await safetyRegister(A.ctx, e.id, T)).toDeclare).toMatchObject([{ on: day(1), declared: false }]);
      // Sans le module RH, les absences ne sont pas à l'écran.
      expect(await todo(e, false)).toEqual([]);
    }
  });

  it("cloche : une seule fois, même dans un restaurant sans aucun document, sans nom", async () => {
    const at = new Date(now);
    await runSafetyReminders(at, 11);
    await runSafetyReminders(at, 12);
    const rows = await db
      .select({ title: schema.notifications.title, body: schema.notifications.body })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.ctx.userId), like(schema.notifications.title, "%à déclarer%")));
    expect(rows.map((r) => r.title).sort()).toEqual([
      "Bistrot Trajet : accident à déclarer sous 48 h",
      "Bistrot Travail : accident à déclarer sous 48 h",
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Sacha|Fictif/);
  });
});

describe("« C'est déclaré » arrête le rappel (C06-160)", () => {
  it("accueil et cloche s'éteignent, puis reviennent si c'était une erreur ; droits et autres comptes refusés", async () => {
    const e = await place("Bistrot Fait");
    await stop((await person(e.id, "Sacha")).id, "accident_travail", 1, 0);
    const [s] = (await safetyRegister(A.ctx, e.id, T)).toDeclare;
    expect(s!.late).toBe(false);
    expect((await todo(e))[0]!.detail).toContain(`au plus tard le ${s!.by.date.split("-").reverse().join("/")}`);
    await runSafetyReminders(now, 11);
    const unread = async () =>
      (
        await db
          .select({ readAt: schema.notifications.readAt })
          .from(schema.notifications)
          .where(like(schema.notifications.title, "Bistrot Fait : accident%"))
      ).filter((n) => !n.readAt).length;
    expect(await unread()).toBe(1);

    const other = await makeTenant("Declaration voisine");
    await expect(markDeclared(other.ctx, s!.id, true, now, T, db)).rejects.toThrow(/introuvable/);
    const viewer = { ...A.ctx, role: "viewer" as const };
    await expect(markDeclared(viewer, s!.id, true, now, T, db)).rejects.toThrow();

    await markDeclared(A.ctx, s!.id, true, now, T, db);
    expect(await todo(e)).toEqual([]);
    expect(await unread()).toBe(0);
    expect((await safetyRegister(A.ctx, e.id, T)).toDeclare).toMatchObject([{ declared: true }]);
    await expect(markDeclared(A.ctx, s!.id, true, now, T, db)).rejects.toThrow(/déjà/);
    await markDeclared(A.ctx, s!.id, false, now, T, db);
    expect(await todo(e)).toHaveLength(1);
  });

  it("noté il y a une semaine et jamais déclaré : le rappel dit que le délai est passé", async () => {
    const e = await place("Bistrot Tard");
    await stop((await person(e.id, "Sacha")).id, "accident_travail", 8, 5, "acceptee", 7);
    expect((await safetyRegister(A.ctx, e.id, T)).toDeclare).toMatchObject([{ late: true }]);
    expect((await todo(e))[0]!.detail).toContain("délai terminé");
  });
});

describe("accident bénin suivi d'un arrêt (C06-152)", () => {
  const fact = {
    occurredTime: "09:30",
    place: "Cuisine",
    circumstances: "Glissade",
    injury: "Genou",
    care: "Glace",
    caregiver: "",
    witness: "",
  };
  it("la ligne le dit pour la bonne personne et le bon accident ; annulée, plus rien", async () => {
    const e = await place("Bistrot Registre");
    const [a, b] = [await person(e.id, "Alix"), await person(e.id, "Noa")];
    const note = (employeeId: string, back: number) =>
      addAccident(A.ctx, { ...fact, establishmentId: e.id, employeeId, personName: "", occurredOn: day(back) }, T);
    const old = await note(a.id, 40);
    const recent = await note(a.id, 10);
    const other = await note(b.id, 10);
    const stopOn = async () =>
      new Map((await safetyRegister(A.ctx, e.id, T)).accidents!.map((x) => [x.id, x.stopOn] as const));
    expect([...(await stopOn()).values()]).toEqual([null, null, null]);
    await stop(a.id, "accident_travail", 8, 5);
    await stop(b.id, "maladie", 8, 5);
    const m = await stopOn();
    expect([m.get(old.id), m.get(recent.id), m.get(other.id)]).toEqual([null, day(8), null]);
    await cancelAccident(A.ctx, recent.id, "Saisi deux fois");
    expect((await stopOn()).get(recent.id)).toBeNull();
  });

  it("un arrêt trop ancien ou d'avant l'accident ne compte pas", async () => {
    const e = await place("Bistrot Ancien");
    const p = await person(e.id, "Lou");
    await addAccident(
      A.ctx,
      { ...fact, establishmentId: e.id, employeeId: p.id, personName: "", occurredOn: day(120) },
      T,
    );
    await stop(p.id, "accident_travail", 125, 121);
    await stop(p.id, "accident_travail", 10, 8);
    expect((await safetyRegister(A.ctx, e.id, T)).accidents!.map((x) => x.stopOn)).toEqual([null]);
  });

  it("voir l'équipe sans gérer ses dossiers : le motif et la date de l'arrêt ne se lisent pas (C13-143)", async () => {
    const e = await place("Bistrot Discret");
    const p = await person(e.id, "Lou");
    await addAccident(
      A.ctx,
      { ...fact, establishmentId: e.id, employeeId: p.id, personName: "", occurredOn: day(2) },
      T,
    );
    await stop(p.id, "accident_travail", 1, 0);
    const complet = await safetyRegister(A.ctx, e.id, T);
    expect([complet.toDeclare.map((s) => s.on), complet.accidents![0]!.stopOn]).toEqual([[day(1)], day(1)]);
    const chef = {
      ...A.ctx,
      role: "chef" as const,
      permissions: effectivePermissions("chef", ["compliance.view", "compliance.manage"]),
    };
    const vu = await safetyRegister(chef, e.id, T);
    expect([vu.toDeclare.map((s) => s.on), vu.accidents![0]!.stopOn]).toEqual([[null], null]);
  });
});
