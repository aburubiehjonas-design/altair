/** Finance, tour 197 : un restaurant du groupe vendu ou fermé depuis des mois (C19-512). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { importSalesFile } from "@/lib/services/finance/sales";
import { homeFigures } from "@/lib/services/steering/home-figures";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
const id = { ouvert: "", arrete: "", ancien: "", plage: "", retard: "" };
const TODAY = "2026-12-02";
const NEXT = { from: TODAY, to: "2026-12-15" };
const prevoir = (ids: string[]) => calendarForecast(A.ctx, ids, NEXT, undefined, TODAY);

async function sell(est: string, ...spans: [string, string][]) {
  const lines = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
  for (const [from, to] of spans)
    for (let d = from; d <= to; d = addDays(d, 1)) lines.push(`${d};${est}${d};Cuisine;110,00;10;4`);
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: `${est}.csv`,
    content: lines.join("\n"),
    today: TODAY,
  });
  expect(r.ok).toBe(true);
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour197");
  const co = await createCompany(A.ctx, { legalName: "Tour 197 SAS" });
  for (const nom of Object.keys(id) as (keyof typeof id)[])
    id[nom] = (await createEstablishment(A.ctx, { companyId: co.id, name: nom })).id;
  await sell(id.ouvert, ["2025-09-01", "2026-12-01"]);
  await sell(id.arrete, ["2025-09-01", "2026-09-15"]);
  await sell(id.ancien, ["2025-01-01", "2025-08-31"]);
  await sell(id.plage, ["2025-04-01", "2025-09-20"], ["2026-04-01", "2026-09-20"]);
  await sell(id.retard, ["2025-09-01", "2026-11-05"]);
});
afterAll(async () => {
  await pool.end();
});

it("arrêté depuis plus de deux mois : mis à part et nommé, au lieu de compter les ventes de l'an dernier", async () => {
  const seul = await prevoir([id.ouvert]);
  expect(seul.total.value).not.toBeNull();
  expect(seul.leftOutNote).toBeNull();
  const f = await prevoir([id.ouvert, id.arrete]);
  expect(f.total.value).toBe(seul.total.value);
  expect(f.leftOut).toEqual([id.arrete]);
  expect(f.total.warnings[0]).toBe(
    "Aucune vente reçue : arrete depuis le 15/09/2026. Il n'est pas compté dans la prévision.",
  );
});

it("arrêté depuis plus d'un an : il n'efface plus la prévision et la fin de mois des autres", async () => {
  const seul = await prevoir([id.ouvert]);
  const f = await prevoir([id.ouvert, id.ancien]);
  expect(f.total.value).toBe(seul.total.value);
  const fin = async (ids: string[]) =>
    (await homeFigures(A.ctx, ["finance"], ids, TODAY))!.tiles.find((t) => t.key === "fin-mois")!.figure.value;
  expect(await fin([id.ouvert, id.ancien, id.arrete])).toBe(await fin([id.ouvert]));
});

it("fermé aussi à cette saison l'an dernier, ou ventes en retard d'un mois : il reste dans la prévision", async () => {
  expect((await prevoir([id.ouvert, id.plage])).leftOut).toEqual([]);
  const seul = await prevoir([id.ouvert]);
  const f = await prevoir([id.ouvert, id.retard]);
  expect(f.leftOut).toEqual([]);
  expect(Number(f.total.value)).toBeGreaterThan(Number(seul.total.value));
});

it("seul restaurant choisi : la prévision reste, et dit qu'elle suit l'année dernière", async () => {
  const f = await prevoir([id.arrete]);
  expect(f.total.value).not.toBeNull();
  expect(f.leftOut).toEqual([]);
  expect(f.leftOutNote).toContain("La prévision suit l'année dernière");
});

it("des couverts réservés pour ces jours : il rouvre, il compte", async () => {
  await db.insert(schema.reservations).values({
    organizationId: A.org.id,
    establishmentId: id.arrete,
    day: "2026-12-10",
    time: "20:00",
    startsAt: new Date("2026-12-10T19:00:00Z"),
    endsAt: new Date("2026-12-10T21:00:00Z"),
    covers: 4,
    status: "en_attente",
    name: "Client fictif",
    manageToken: "jeton-fictif-tour-197",
    createdBy: A.userId,
  } as never);
  expect((await prevoir([id.ouvert, id.arrete])).leftOut).toEqual([]);
});
