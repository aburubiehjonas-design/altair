/** Audit 360°, chantier 06, tours 90 à 92 : équipements et moyens de secours trouvés par la recherche. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Permission } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addSafetyDevice } from "@/lib/services/administratif/administratif-registre-equipements";
import { globalSearch } from "@/lib/services/core/search";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, hotte: string;
const avec = (droits: Permission[]) => ({ ...A.ctx, role: "director" as const, permissions: new Set(droits) });
const groupe = async (q: string, key: string, ctx = A.ctx) =>
  (await globalSearch(ctx, q, T)).groups.find((g) => g.key === key)?.items ?? [];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("RechercheSecurite");
  B = await makeTenant("RechercheVoisin");
  const co = await createCompany(A.ctx, { legalName: "Recherche SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  await addStarterEquipment(A.ctx, est, [
    { name: "Caisson du fond", kind: "hotte", location: "Cuisine" },
    { name: "Grand froid", kind: "congelateur", location: "Réserve" },
  ]);
  hotte = (await listEquipment(A.ctx, [est])).find((x) => x.name === "Caisson du fond")!.id;
  await addSafetyDevice(A.ctx, { establishmentId: est, kind: "extincteur", location: "Entrée de service" });
  await addSafetyDevice(A.ctx, { establishmentId: est, kind: "coupure", location: "Derrière le bar" });
});
afterAll(async () => {
  await pool.end();
});

describe("recherche générale (C06-236, C06-237)", () => {
  it("une hotte s'ouvre sur sa fiche, un congélateur sur ses relevés", async () => {
    expect((await groupe("hotte", "haccp")).map((x) => [x.title, x.href])).toEqual([
      ["Caisson du fond", `/administratif/pannes/${hotte}`],
    ]);
    expect((await groupe("congelateur", "haccp"))[0]!.href).toContain("/haccp/equipements?e=");
  });

  it("sans accès aux pannes, le lien reste dans HACCP ; sans aucun des deux, rien", async () => {
    expect((await groupe("hotte", "haccp", avec(["haccp.view"])))[0]!.href).toContain("/haccp/equipements?e=");
    expect((await groupe("congelateur", "haccp", avec(["maintenance.view"])))[0]!.href).toContain(
      "/administratif/pannes/",
    );
    expect(await groupe("hotte", "haccp", avec(["dashboard.view"]))).toEqual([]);
  });

  it("« extincteurs », « coupure gaz » : l'emplacement noté au registre, pour qui peut le voir", async () => {
    const [x] = await groupe("extincteurs", "securite");
    expect([x!.title, x!.href]).toEqual(["Extincteur : Entrée de service", `/administratif/securite?e=${est}#moyens`]);
    expect((await groupe("coupure gaz", "securite")).map((d) => d.title)).toEqual([
      "Coupure gaz ou électricité : Derrière le bar",
    ]);
    expect(await groupe("extincteur", "securite", avec(["haccp.view"]))).toEqual([]);
    expect(await groupe("extincteur", "securite", B.ctx)).toEqual([]);
  });
});

it("IA.LTAIR répond par la règle et sa source, sans chiffre du restaurant (C06-238)", async () => {
  const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
  const b = (await repondre(A.ctx, "Faut-il des chaussures de sécurité en cuisine ?", vue)).blocs[0]!;
  expect([b.sujet, b.titre]).toEqual(["definition", "Chaussures de sécurité et protections"]);
  expect(b.liens!.map((l) => l.href)).toContain("/administratif/securite#equipements");
});
