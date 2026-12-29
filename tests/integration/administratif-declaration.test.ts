/** Audit 360°, chantier 06, tours 43, 48 et 52 : accident avec arrêt à déclarer, accident bénin qui ne l'est plus. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { and, eq, like, sql } from "drizzle-orm";
import { effectivePermissions } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addAccident, cancelAccident } from "@/lib/services/administratif/administratif-registre-accidents";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { runSafetyReminders, safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { markDeclared } from "@/lib/services/administratif/administratif-declaration";
import { moveAbsences, removeAbsence, setAbsence } from "@/lib/services/team/planning-absences";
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
/** Le vrai geste du responsable au planning. `noted` : jours écoulés depuis, au planning comme au journal. */
const stop = async (employeeId: string, kind: Kind, from: number, to: number, noted = 0) => {
  await setAbsence(A.ctx, { employeeId, date: day(from), until: day(to), kind });
  if (!noted) return;
  const at = new Date(now.getTime() - noted * DAY).toISOString();
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL session_replication_role = replica`);
    await tx.execute(
      sql`update planning_absences set created_at = ${at}::timestamptz where employee_id = ${employeeId} and date between ${day(from)}::date and ${day(to)}::date`,
    );
    await tx.execute(
      sql`update audit_log set created_at = ${at}::timestamptz where action = 'absence.set' and entity_id = ${employeeId} and after->>'from' = ${day(from)}`,
    );
  });
};
const daysOf = async (employeeId: string) =>
  db
    .select({ id: schema.planningAbsences.id, date: schema.planningAbsences.date })
    .from(schema.planningAbsences)
    .where(eq(schema.planningAbsences.employeeId, employeeId))
    .orderBy(schema.planningAbsences.date);
const reminders = async (e: { id: string }) =>
  (await safetyRegister(A.ctx, e.id, T)).toDeclare.map((s) => [s.on, s.declared]);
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
  it("maladie, vieil arrêt repris, noté il y a longtemps ou pas encore commencé : rien", async () => {
    const e = await place("Bistrot Calme");
    const p = await person(e.id, "Camille");
    await stop(p.id, "maladie", 1, 0);
    await stop(p.id, "accident_travail", 60, 50);
    await stop(p.id, "accident_travail", 20, 6, 20);
    await stop((await person(e.id, "Noa")).id, "accident_travail", -3, -5);
    expect(await todo(e)).toEqual([]);
    expect((await safetyRegister(A.ctx, e.id, T)).toDeclare).toEqual([]);
  });

  it("arrêt noté au planning : urgent à l'accueil, date au registre, sans aucun nom", async () => {
    for (const [name, kind] of [
      ["Bistrot Travail", "accident_travail"],
      ["Bistrot Trajet", "accident_trajet"],
    ] as const) {
      const e = await place(name);
      await stop((await person(e.id, "Sacha")).id, kind, 1, 0);
      const list = await todo(e);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ level: "urgent", href: `/administratif/securite?e=${e.id}#a-declarer` });
      expect(JSON.stringify(list)).not.toMatch(/Sacha|Fictif/);
      expect((await safetyRegister(A.ctx, e.id, T)).toDeclare).toMatchObject([{ on: day(1), declared: false }]);
      // Sans le module RH, les absences ne sont pas à l'écran.
      expect(await todo(e, false)).toEqual([]);
    }
  });

  it("cloche : une seule fois, même dans un restaurant sans aucun document, sans nom", async () => {
    const at = new Date(now);
    // C16-217 : sujet coupé par tous, elle n'est pas notée comme envoyée et repart ensuite.
    const cut = async (enabled: boolean) => {
      for (const who of [A.ctx])
        for (const channel of ["in_app", "email", "push"] as const)
          await setPreference(who, { category: "securite_restaurant", channel, enabled });
    };
    await cut(false);
    expect(await runSafetyReminders(at, 11)).toBe(0);
    await cut(true);
    await runSafetyReminders(at, 11);
    await runSafetyReminders(at, 12);
    const rows = await db
      .select({
        title: schema.notifications.title,
        body: schema.notifications.body,
        href: schema.notifications.href,
      })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.ctx.userId), like(schema.notifications.title, "%à déclarer%")));
    expect(rows.map((r) => r.title).sort()).toEqual([
      "Bistrot Trajet : accident à déclarer sous 48 h",
      "Bistrot Travail : accident à déclarer sous 48 h",
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Sacha|Fictif/);
    // Au rappel lui-même : la carte des accidents bénins, plus bas, est le mauvais geste (C06-169).
    for (const r of rows) expect(r.href).toMatch(/#a-declarer$/);
  });
});

describe("un autre accident la même semaine (C16-170)", () => {
  it("il a son propre délai : annoncé aussi, une seule fois, que le premier soit déclaré ou non", async () => {
    const e = await place("Bistrot Série");
    const bodies = async () =>
      (
        await db
          .select({ body: schema.notifications.body })
          .from(schema.notifications)
          .where(like(schema.notifications.title, "Bistrot Série : accident%"))
          .orderBy(schema.notifications.createdAt)
      ).map((n) => n.body);
    // Alerte déjà envoyée il y a `jours` : la trace et la cloche reculent ensemble.
    const recule = async (jours: number) => {
      const age = sql`now() - make_interval(days => ${jours}::int)`;
      await db.update(schema.notifications).set({ createdAt: age });
      await db.update(schema.notificationDeliveries).set({ createdAt: age });
    };
    await stop((await person(e.id, "Sacha")).id, "accident_travail", 4, 0, 3);
    await runSafetyReminders(now, 11);
    expect(await bodies()).toHaveLength(1);
    await recule(2);
    await runSafetyReminders(now, 11);
    expect(await bodies()).toHaveLength(1);

    await stop((await person(e.id, "Noa")).id, "accident_travail", 1, 0);
    await runSafetyReminders(now, 11);
    await runSafetyReminders(new Date(now.getTime() + 60_000), 12);
    const two = await bodies();
    expect(two).toHaveLength(2);
    expect(two[1]).toMatch(/au plus tard le .*1 autre accident attend aussi d'être déclaré\.$/);

    await recule(1);
    const list = (await safetyRegister(A.ctx, e.id, T)).toDeclare;
    for (const s of list) await markDeclared(A.ctx, e.id, s.id, true, now, T, db);
    await runSafetyReminders(now, 11);
    expect(await bodies()).toHaveLength(2);
    await stop((await person(e.id, "Lou")).id, "accident_trajet", 1, 0);
    await runSafetyReminders(now, 11);
    const three = await bodies();
    expect(three).toHaveLength(3);
    expect(three.at(-1)).not.toMatch(/autre accident/);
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
    await expect(markDeclared(other.ctx, e.id, s!.id, true, now, T, db)).rejects.toThrow();
    const viewer = { ...A.ctx, role: "viewer" as const };
    await expect(markDeclared(viewer, e.id, s!.id, true, now, T, db)).rejects.toThrow();

    await markDeclared(A.ctx, e.id, s!.id, true, now, T, db);
    expect(await todo(e)).toEqual([]);
    expect(await unread()).toBe(0);
    expect((await safetyRegister(A.ctx, e.id, T)).toDeclare).toMatchObject([{ declared: true }]);
    await expect(markDeclared(A.ctx, e.id, s!.id, true, now, T, db)).rejects.toThrow(/déjà/);
    await markDeclared(A.ctx, e.id, s!.id, false, now, T, db);
    expect(await todo(e)).toHaveLength(1);
    // C16-282 : la cloche aussi, une seule fois. Le délai de 48 heures court toujours.
    await runSafetyReminders(now, 11);
    expect(await unread()).toBe(1);
    await runSafetyReminders(now, 11);
    expect(await unread()).toBe(1);
  });

  it("noté il y a une semaine et jamais déclaré : le rappel dit que le délai est passé", async () => {
    const e = await place("Bistrot Tard");
    await stop((await person(e.id, "Sacha")).id, "accident_travail", 8, 5, 7);
    expect((await safetyRegister(A.ctx, e.id, T)).toDeclare).toMatchObject([{ late: true }]);
    expect((await todo(e))[0]!.detail).toContain("délai terminé");
  });
});

describe("un arrêt se suit jour après jour au planning (C06-168)", () => {
  it("repos au milieu, prolongation, jour effacé ou changé : toujours un seul arrêt, déjà déclaré", async () => {
    const e = await place("Bistrot Suite");
    const p = await person(e.id, "Sacha");
    await stop(p.id, "accident_travail", 6, 5);
    await setAbsence(A.ctx, { employeeId: p.id, date: day(4), until: day(3), kind: "repos_hebdo" });
    await stop(p.id, "accident_travail", 2, 0);
    expect(await reminders(e)).toEqual([[day(6), false]]);
    const [s] = (await safetyRegister(A.ctx, e.id, T)).toDeclare;
    await markDeclared(A.ctx, e.id, s!.id, true, now, T, db);
    expect(await reminders(e)).toEqual([[day(6), true]]);
    // Prolongé, puis raccourci par le début, puis reposé en entier : rien à redire.
    await stop(p.id, "accident_travail", -1, -10);
    await removeAbsence(A.ctx, (await daysOf(p.id))[0]!.id);
    expect(await reminders(e)).toEqual([[day(5), true]]);
    await stop(p.id, "accident_travail", 5, -10);
    expect(await reminders(e)).toEqual([[day(5), true]]);
    await moveAbsences(
      A.ctx,
      (await daysOf(p.id)).map((d) => d.id),
      { dayOffset: 1 },
    );
    expect(await reminders(e)).toEqual([[day(4), true]]);
    // Effacé en entier : saisi par erreur, plus rien à rappeler.
    for (const d of await daysOf(p.id)) await removeAbsence(A.ctx, d.id);
    expect(await reminders(e)).toEqual([]);
  });

  it("reposer un arrêt ne repousse pas le délai", async () => {
    const e = await place("Bistrot Reposé");
    const p = await person(e.id, "Sacha");
    await stop(p.id, "accident_travail", 8, 6, 7);
    await stop(p.id, "accident_travail", 8, 0);
    expect((await safetyRegister(A.ctx, e.id, T)).toDeclare).toMatchObject([{ on: day(8), late: true }]);
  });

  it("un autre accident de la même personne, ou d'une autre, se déclare à part", async () => {
    const e = await place("Bistrot Deux");
    const p = await person(e.id, "Sacha");
    await stop(p.id, "accident_travail", 12, 10);
    const [s] = (await safetyRegister(A.ctx, e.id, T)).toDeclare;
    await markDeclared(A.ctx, e.id, s!.id, true, now, T, db);
    await stop(p.id, "accident_travail", 2, 0);
    await stop((await person(e.id, "Noa")).id, "accident_travail", 12, 10);
    expect((await reminders(e)).sort()).toEqual(
      [
        [day(12), false],
        [day(12), true],
        [day(2), false],
      ].sort(),
    );
    expect(await todo(e)).toHaveLength(1);
  });

  it("ni la page ni le journal ne permettent de retrouver la personne", async () => {
    const e = await place("Bistrot Muet");
    const p = await person(e.id, "Sacha");
    await stop(p.id, "accident_travail", 1, 0);
    const seen = (await safetyRegister(A.ctx, e.id, T)).toDeclare;
    await markDeclared(A.ctx, e.id, seen[0]!.id, true, now, T, db);
    const log = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "accident.declare"));
    const text = JSON.stringify([seen, log]);
    expect(log.length).toBeGreaterThan(0);
    expect(text).not.toContain(p.id);
    for (const d of await daysOf(p.id)) expect(text).not.toContain(d.id);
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

  it("noté comme déclaré : sa ligne ne le redemande plus, et le redemande si on revient dessus (C06-460)", async () => {
    const e = await place("Bistrot Déclaré");
    const p = await person(e.id, "Lou");
    const lie = { ...fact, establishmentId: e.id, personName: "" };
    await addAccident(A.ctx, { ...lie, employeeId: p.id, occurredOn: day(2) }, T);
    await addAccident(A.ctx, { ...lie, employeeId: (await person(e.id, "Noa")).id, occurredOn: day(1) }, T);
    await stop(p.id, "accident_travail", 1, 0);
    const lu = async () => {
      const r = await safetyRegister(A.ctx, e.id, T);
      return { id: r.toDeclare[0]!.id, dit: r.accidents!.map((x) => [x.occurredOn, x.declared]).sort() };
    };
    const { id, dit } = await lu();
    expect(dit).toEqual(
      [
        [day(2), false],
        [day(1), false],
      ].sort(),
    );
    await markDeclared(A.ctx, e.id, id, true, new Date(), T, db);
    expect((await lu()).dit).toEqual(
      [
        [day(2), true],
        [day(1), false],
      ].sort(),
    );
    await markDeclared(A.ctx, e.id, id, false, new Date(), T, db);
    expect((await lu()).dit).toEqual(
      [
        [day(2), false],
        [day(1), false],
      ].sort(),
    );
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

it("deux restaurants du même nom : chacun a son alerte d'accident, « déclaré » n'éteint que la sienne (C16-320)", async () => {
  const one = await place("Bistrot Jumeau"),
    two = await place("Bistrot Jumeau");
  await stop((await person(one.id, "Alix")).id, "accident_travail", 1, 0);
  await stop((await person(two.id, "Charlie")).id, "accident_travail", 1, 0);
  await runSafetyReminders(now, 11);
  const N = schema.notifications;
  const waiting = async () =>
    (
      await db
        .select({ href: N.href })
        .from(N)
        .where(and(eq(N.title, "Bistrot Jumeau : accident à déclarer sous 48 h"), sql`${N.readAt} is null`))
    )
      .map((n) => (n.href!.includes(one.id) ? "un" : "deux"))
      .sort();
  expect(await waiting()).toEqual(["deux", "un"]);
  const id = (await safetyRegister(A.ctx, one.id, T)).toDeclare[0]!.id;
  await markDeclared(A.ctx, one.id, id, true, now, T, db);
  expect(await waiting()).toEqual(["deux"]);
});
