/** Audit 360°, chantier 06, tours 217 à 219 : long registre, lectures refaites, changement d'équipe. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";

/** `cache` de React imité : un seul affichage à la fois ; `partage` éteint, chaque appel lit la base. */
const { affichage, cache } = vi.hoisted(() => {
  let garde = new Map<unknown, unknown>(),
    partage = false;
  return {
    affichage: (oui: boolean) => {
      garde = new Map();
      partage = oui;
    },
    cache: (f: (...a: unknown[]) => unknown) =>
      f.length
        ? f
        : () => {
            if (!partage) return f();
            if (!garde.has(f)) garde.set(f, f());
            return garde.get(f);
          },
  };
});
vi.mock("react", async (vrai) => ({ ...(await vrai<typeof import("react")>()), cache }));
vi.mock("server-only", () => ({}));

import { eq } from "drizzle-orm";
import { Client } from "pg";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { safetyArrivals } from "@/lib/services/administratif/administratif-arrivees";
import { addSafetyTraining } from "@/lib/services/administratif/administratif-formations";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const day = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
const R = schema.registerEntries;
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, long: string;

const hire = async (firstName: string, team: string, start = day(-400)) => {
  const input = { establishmentId: est, team, firstName, birthName: "Fictif", lastName: firstName };
  const { id } = await createEmployee(A.ctx, input);
  await db.insert(schema.employeeContracts).values({
    organizationId: A.ctx.organizationId,
    employeeId: id,
    kind: "cdi",
    startDate: start,
    position: "Employé polyvalent",
    createdBy: A.ctx.userId,
  });
  return { id, to: (t: string) => updateEmployee(A.ctx, id, { ...input, team: t }) };
};
const train = (employeeId: string, doneOn: string) =>
  addSafetyTraining(A.ctx, { establishmentId: est, employeeId, category: "accueil", doneOn }, T);
const line = (topic: string, performedOn: string, more: Partial<typeof R.$inferInsert> = {}) => ({
  organizationId: A.ctx.organizationId,
  establishmentId: long,
  kind: "controle",
  topic,
  title: topic,
  performedOn,
  createdBy: A.ctx.userId,
  ...more,
});
const points = (id: string) => safetyPoints(A.ctx, id, { rh: true, today: T });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Équipes");
  const co = await createCompany(A.ctx, { legalName: "Équipes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot du Port" })).id;
  long = (await createEstablishment(A.ctx, { companyId: co.id, name: "Grande Brasserie" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-417 : un contrôle rare reste suivi derrière plus de 1 000 lignes plus récentes", async () => {
  await db
    .insert(R)
    .values([
      line("gaz", day(-700), { nextDueOn: day(-335) }),
      line("electricite", day(-650), { result: "non_conforme" }),
      line("electricite", day(-600), { nextDueOn: day(200) }),
      line("autre", day(-690), { title: "Monte-charge", nextDueOn: day(-300) }),
      line("autre", day(-680), { title: "Porte coupe-feu", nextDueOn: day(300) }),
      ...Array.from({ length: 1005 }, (_, i) => line("trousse_secours", day(-(i % 500)), { nextDueOn: day(30) })),
    ]);
  const keys = (await points(long)).map((p) => p.key);
  expect(keys).toContain("registre-gaz");
  expect(keys).toContain("registre-electricite");
  expect(keys.filter((k) => k.startsWith("registre-autre"))).toEqual(["registre-autre:monte charge"]);
  // La page dit la même chose que le rappel : elle affichait « Jamais noté » pour le gaz.
  const r = await safetyRegister(A.ctx, long, T);
  const due = (topic: string) => r.due.find((d) => d.topic === topic);
  expect(due("gaz")?.last?.performedOn).toBe(day(-700));
  expect(due("electricite")?.rework).toBe("non_conforme");
  // Une ligne annulée ne revient pas.
  await db
    .update(R)
    .set({ cancelledAt: new Date(), cancelledBy: A.ctx.userId, cancelReason: "Essai" })
    .where(eq(R.topic, "gaz"));
  expect((await points(long)).map((p) => p.key)).not.toContain("registre-gaz");
});

it("C06-419 : passer de la salle à la cuisine demande une formation à la sécurité, sans nom à l'accueil", async () => {
  const [ana, leo] = [await hire("Ana", "Salle"), await hire("Léo", "Salle")];
  await hire("Sam", "Cuisine");
  await train(ana.id, day(-399));
  await train(leo.id, day(-399));
  const arrivals = () => safetyArrivals(A.ctx.organizationId, est, T, db);
  expect((await arrivals()).untrained).toEqual([]);
  await ana.to("Cuisine");
  expect((await arrivals()).untrained).toEqual([{ id: ana.id, name: "Ana Ana", on: T, moved: false, from: "Salle" }]);
  const p = (await points(est)).find((x) => x.key === "arrivee-formation");
  expect(p?.label).toBe("Formation à la sécurité à noter pour une personne qui change d'équipe");
  expect(JSON.stringify(p)).not.toContain("Ana");
  // Revenue en salle : rien à demander. Repartie, puis formée : c'est réglé.
  await ana.to("Salle");
  expect((await arrivals()).untrained).toEqual([]);
  await ana.to("Cuisine");
  await train(ana.id, T);
  expect((await arrivals()).untrained).toEqual([]);
  // Équipe corrigée dans la semaine de l'arrivée : une erreur de saisie, l'arrivée seule est signalée.
  const zoe = await hire("Zoé", "Salle", day(-2));
  await zoe.to("Cuisine");
  expect((await arrivals()).untrained.map((x) => [x.name, x.from])).toEqual([["Zoé Zoé", null]]);
  await train(zoe.id, T);
  // Équipe renommée : plus personne dans l'ancienne, personne n'a changé de travail.
  await leo.to("Service");
  expect((await arrivals()).untrained).toEqual([]);
});

it("C06-418 : les rappels d'un restaurant ne posent pas deux fois la même question", async () => {
  const asked = async (partage: boolean) => {
    affichage(partage);
    const seen = new Map<string, number>(),
      real = Client.prototype.query;
    const spy = vi.spyOn(Client.prototype, "query").mockImplementation(function (this: Client, ...args: unknown[]) {
      const [q, v] = args as [string | { text: string; values?: unknown[] }, unknown[]?];
      const text = typeof q === "string" ? q : q.text;
      const key = `${text} ${JSON.stringify((typeof q === "string" ? v : (v ?? q.values)) ?? [])}`;
      if (/^\s*select/i.test(text)) seen.set(key, (seen.get(key) ?? 0) + 1);
      return (real as (...a: unknown[]) => unknown).apply(this, args);
    } as never);
    try {
      const list = await points(est);
      return { list, twice: [...seen].filter(([, n]) => n > 1).map(([q, n]) => `${n} × ${q}`) };
    } finally {
      spy.mockRestore();
      affichage(false);
    }
  };
  const before = await asked(false),
    after = await asked(true);
  expect(after.list).toEqual(before.list);
  expect(before.twice.length).toBeGreaterThan(3);
  expect(after.twice).toEqual([]);
});
