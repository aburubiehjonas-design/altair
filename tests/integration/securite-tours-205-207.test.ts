/** Audit 360°, chantier 06, tours 205 à 207 : la vie des moyens de secours. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { oldExtinguisher } from "@/lib/admin/safety";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addAccident } from "@/lib/services/administratif/administratif-registre-accidents";
import {
  addSafetyDevice,
  archiveSafetyDevice,
  updateSafetyDevice,
} from "@/lib/services/administratif/administratif-registre-equipements";
import { rescueCare } from "@/lib/services/administratif/administratif-secours";
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const T = todayParis();
const day = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
const fr = (d: string) => d.split("-").reverse().join("/");
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, est: string;

const point = async (key: string) =>
  (await safetyPoints(A.ctx, est, { rh: true, today: T })).find((p) => p.key === key) ?? null;
const device = (kind: string, location: string, installedOn: string | null) =>
  addSafetyDevice(A.ctx, { establishmentId: est, kind: kind as never, location, installedOn });
const check = (topic: string, performedOn: string, nextDueOn: string | null = null) =>
  addRegisterEntry(A.ctx, { establishmentId: est, kind: "controle", topic, performedOn, nextDueOn } as never, T);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Secours");
  B = await makeTenant("Voisins");
  const co = await createCompany(A.ctx, { legalName: "Secours SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-405 : une trousse sans prochaine date se rappelle au bout d'un an", async () => {
  const kit = await device("secours", "Cuisine", null);
  // Saisie aujourd'hui, sans date : rien n'est supposé.
  expect(await point("sans-date-trousse_secours")).toBeNull();
  await updateSafetyDevice(A.ctx, kit.id, { kind: "secours", location: "Cuisine", installedOn: day(-500) });
  expect(await point("sans-date-trousse_secours")).toMatchObject({ detail: "aucun contrôle noté depuis un an" });
  await check("trousse_secours", day(-400));
  expect((await point("sans-date-trousse_secours"))?.detail).toBe(
    `dernier contrôle le ${fr(day(-400))}, sans prochaine date`,
  );
  await check("trousse_secours", day(-40));
  expect(await point("sans-date-trousse_secours")).toBeNull();
  // Avec une prochaine date, le registre s'en charge déjà.
  await device("defibrillateur", "Entrée", day(-900));
  expect(await point("sans-date-defibrillateur")).not.toBeNull();
  await check("defibrillateur", day(-800), day(300));
  expect(await point("sans-date-defibrillateur")).toBeNull();
});

it("C06-406 : la révision d'un extincteur de plus de dix ans est demandée, jusqu'à ce qu'elle soit notée", async () => {
  const old = { kind: "extincteur" as const, location: "Bar", installedOn: day(-3700) };
  await device("extincteur", "Cave", day(-3000));
  expect(await point("extincteurs-age")).toBeNull();
  const { id } = await device("extincteur", "Bar", old.installedOn);
  expect(await point("extincteurs-age")).toMatchObject({
    label: "Extincteur de plus de 10 ans : révision à vérifier",
    detail: "Bar",
  });
  expect((await rescueCare(B.ctx.organizationId, est, T, db)).extinguishers).toEqual([]);
  await updateSafetyDevice(A.ctx, id, { ...old, detail: `Eau 6 L, révisé en ${T.slice(0, 4)}` });
  expect(await point("extincteurs-age")).toBeNull();
  await updateSafetyDevice(A.ctx, id, { ...old, detail: "Révisé en 2003" });
  expect(await point("extincteurs-age")).not.toBeNull();
  await archiveSafetyDevice(A.ctx, id);
  expect(await point("extincteurs-age")).toBeNull();
});

it("la révision se lit écrite de plusieurs façons, pas une date au hasard", () => {
  const old = (detail: string | null) =>
    oldExtinguisher({ kind: "extincteur", installedOn: "2010-05-01", detail }, "2026-12-29");
  for (const d of [
    "révisé en 2024",
    "Révision atelier le 12/03/2020",
    "revise 2017",
    "Révision faite en 2024, prochaine en 2034",
    "Prochaine révision en 2026, révisé en 2020",
    "Révisé 2018 à refaire 2028",
    "Révisé en 2024 et à revoir",
    "Révisé 2024 sans réserve",
  ])
    expect(old(d), d).toBe(false);
  // Une révision à venir n'est pas une révision faite (C06-421).
  for (const d of [
    "à réviser en 2026",
    "A REVISER 2026",
    "révision à faire en 2026",
    "Révision 2026 à faire",
    "révision prévue 2026",
    "prochaine révision 2026",
    "non révisé depuis 2024",
    "Révisé en 2012, à réviser en 2026",
  ])
    expect(old(d), d).toBe(true);
  for (const d of [null, "Eau 6 L", "acheté en 2024", "révisé en 2012", "révision prévue en 2027"])
    expect(old(d), String(d)).toBe(true);
  expect(oldExtinguisher({ kind: "alarme", installedOn: "2010-05-01", detail: null }, "2026-12-29")).toBe(false);
  expect(oldExtinguisher({ kind: "extincteur", installedOn: null, detail: null }, "2026-12-29")).toBe(false);
});

it("C06-407 : après un accident, la trousse est à compléter jusqu'à son contrôle", async () => {
  expect(await point("trousse-entamee")).toBeNull();
  await addAccident(
    A.ctx,
    {
      establishmentId: est,
      occurredOn: day(-2),
      occurredTime: "10:00",
      personName: "Sacha Fictif",
      place: "Cuisine",
      circumstances: "Coupure légère",
      injury: "Doigt",
    } as never,
    T,
  );
  const p = await point("trousse-entamee");
  expect(p?.detail).toBe(`accident noté au registre le ${fr(day(-2))}, trousse pas revue depuis`);
  expect(JSON.stringify(p)).not.toContain("Sacha");
  await check("trousse_secours", T);
  expect(await point("trousse-entamee")).toBeNull();
  // Sans trousse au registre, rien à compléter.
  await db.update(schema.safetyDevices).set({ archivedAt: new Date() }).where(eq(schema.safetyDevices.kind, "secours"));
  await db
    .delete(schema.registerEntries)
    .where(eq(schema.registerEntries.performedOn, T))
    .catch(() => {});
  expect(await point("trousse-entamee")).toBeNull();
});
