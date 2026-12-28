import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { importSalesFile } from "@/lib/services/finance/sales";
import { homeFigures } from "@/lib/services/steering/home-figures";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Finance, tour 185 (C19-478) : un restaurant ajouté sans aucune vente n'efface plus la prévision des autres. */
let A: Awaited<ReturnType<typeof makeTenant>>;
const id: Record<"bistrot" | "futur" | "recent", string> = { bistrot: "", futur: "", recent: "" };
const NEXT = { from: "2026-12-02", to: "2026-12-15" };

async function sell(est: string, from: string) {
  const lines = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
  for (let d = from; d <= "2026-12-01"; d = addDays(d, 1)) lines.push(`${d};${from}${d};Cuisine;110,00;10;4`);
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: `${from}.csv`,
    content: lines.join("\n"),
    today: "2026-12-02",
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour185");
  const co = await createCompany(A.ctx, { legalName: "Tour 185 SAS" });
  const add = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  id.bistrot = await add("Bistrot");
  id.futur = await add("Futur");
  id.recent = await add("Récent");
  await sell(id.bistrot, "2025-09-01");
  await sell(id.recent, "2026-11-01");
});
afterAll(async () => {
  await pool.end();
});

describe("prévision du groupe (C19-478)", () => {
  it("le restaurant sans aucune vente est mis à part et nommé", async () => {
    const f = await calendarForecast(A.ctx, [id.bistrot, id.futur], NEXT);
    const alone = await calendarForecast(A.ctx, [id.bistrot], NEXT);
    expect(alone.total.value).not.toBeNull();
    expect(f.total.value).toBe(alone.total.value);
    expect(f.leftOut).toEqual([id.futur]);
    expect(f.total.warnings[0]).toBe("Sans Futur : aucune vente connue à ce jour, donc rien à prévoir.");
    expect(alone.leftOutNote).toBeNull();
  });

  it("un restaurant qui vend déjà sans année passée laisse le total manquant", async () => {
    const f = await calendarForecast(A.ctx, [id.bistrot, id.recent], NEXT);
    expect(f.total.value).toBeNull();
    expect(f.leftOut).toEqual([]);
  });

  it("aucun restaurant n'a vendu : rien n'est inventé, rien n'est mis à part", async () => {
    const f = await calendarForecast(A.ctx, [id.futur], NEXT);
    expect(f.total.value).toBeNull();
    expect(f.leftOut).toEqual([]);
  });

  it("l'accueil prévoit la fin du mois des autres, et le dit", async () => {
    const end = async (ids: string[]) =>
      (await homeFigures(A.ctx, ["finance"], ids, "2026-12-02"))!.tiles.find((t) => t.key === "fin-mois")!.figure;
    const alone = await end([id.bistrot]);
    const group = await end([id.bistrot, id.futur]);
    expect(alone.value).not.toBeNull();
    expect(group.value).toBe(alone.value);
    expect(group.warnings[0]).toContain("Sans Futur");
  });
});
