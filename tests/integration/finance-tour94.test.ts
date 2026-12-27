/** Finance, tour 94 (C19-295) : l'an dernier, les ventes n'ont commencé qu'en cours de période. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Permission } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { lateStarts, lateStartsNotice } from "@/lib/home/late-sales";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { salesStarts } from "@/lib/services/finance/forecast";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const NOV25 = { from: "2025-11-01", to: "2025-11-30" };
let A: Awaited<ReturnType<typeof makeTenant>>;
let nino: string;
let lila: string;
const un = async (q: string) => (await repondre(A.ctx, q, vue, null, NOW)).blocs[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Ouverture");
  const companyId = (await createCompany(A.ctx, { legalName: "Ouverture fictive SAS" })).id;
  nino = (await createEstablishment(A.ctx, { companyId, name: "Chez Nino" })).id;
  lila = (await createEstablishment(A.ctx, { companyId, name: "Chez Lila" })).id;
  const jours = (mois: string, de: number) =>
    Array.from({ length: 31 - de }, (_, i) => `${mois}-${String(de + i).padStart(2, "0")}`);
  // Chez Nino : première vente le 16 novembre 2025. Chez Lila : dès octobre 2025.
  for (const [establishmentId, dates] of [
    [nino, [...jours("2025-11", 16), ...jours("2026-10", 1), ...jours("2026-11", 1)]],
    [lila, [...jours("2025-10", 1), ...jours("2025-11", 1), ...jours("2026-11", 1)]],
  ] as const) {
    const content = [
      "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht;mode_paiement",
      ...dates.map((j, i) => `vente;${j};12:00;T${i};Cuisine;110,00;10;100,00;CB`),
    ].join("\n");
    const lu = await importSalesFile(A.ctx, { establishmentId, fileName: "v.csv", content, today: "2026-12-24" });
    expect(lu.ok).toBe(true);
  }
});
afterAll(() => pool.end());

describe("première vente au milieu de la période comparée", () => {
  it("nomme le restaurant et la date, dans son organisation seulement", async () => {
    const lus = await salesStarts(A.ctx, [nino, lila], NOV25);
    expect(lus).toEqual([{ id: nino, from: "2025-11-16" }]);
    const noms = new Map([
      [nino, "Chez Nino"],
      [lila, "Chez Lila"],
    ]);
    expect(lateStartsNotice(lus, noms)).toContain("Premières ventes connues : Chez Nino le 16/11/2025.");
    expect(await salesStarts(A.ctx, [lila], NOV25)).toEqual([]);
    const B = await makeTenant("Voisin");
    await expect(salesStarts(B.ctx, [nino], NOV25)).rejects.toThrow();
    const sansVentes = { ...A.ctx, role: "manager" as const, permissions: new Set<Permission>(["ai.use"]) };
    await expect(salesStarts(sansVentes, [nino], NOV25)).rejects.toThrow();
  });
  it("ne dit rien d'une ouverture la première semaine, ni quand personne ne vendait", () => {
    expect(lateStarts([{ id: "a", from: "2025-11-07" }], NOV25)).toEqual([]);
    expect(lateStarts([{ id: "a", from: "2025-11-08" }], NOV25)).toHaveLength(1);
    expect(lateStarts([{ id: "a", from: "2026-01-10" }], NOV25)).toEqual([]);
    // Un autre restaurant vendait déjà : l'ouverture d'après gonfle tout l'écart.
    expect(
      lateStarts(
        [
          { id: "a", from: "2026-01-10" },
          { id: "b", from: "2024-01-10" },
        ],
        NOV25,
      ),
    ).toEqual([{ id: "a", from: "2026-01-10" }]);
  });
  it("IA.LTAIR prévient avant de comparer à un mois incomplet", async () => {
    // 3 000 € contre 1 500 € sur 15 jours : « +100 % » ne mesure que l'ouverture. Demandé, il est donné avec cette réserve.
    const b = await un("CA de novembre chez Nino par rapport à l'an dernier");
    expect(b.certitude).toBe("partielle");
    expect(b.points?.[0]).toContain("La période comparée n'est pas complète");
    expect(b.points?.[0]).toContain("16/11/2025");
    // Chez Lila, le mois d'avant est entier : la comparaison reste.
    expect((await un("CA de novembre chez Lila par rapport à l'an dernier")).texte).toContain("novembre 2025");
    // Octobre 2026 est entier : la comparaison au mois d'avant reste, et l'année partielle est expliquée.
    const mois = await un("CA de novembre chez Nino");
    expect(JSON.stringify(mois)).not.toContain("+100");
    expect(mois.points?.[0]).toContain("octobre 2026");
    expect(mois.aSavoir?.join(" ")).toContain("Premières ventes connues : le 16/11/2025");
  });
});
