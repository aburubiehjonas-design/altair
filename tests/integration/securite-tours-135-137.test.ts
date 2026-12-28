/** Audit 360°, chantier 06, tours 135 à 137 : ce que chaque rôle reçoit d'IA.LTAIR sur la sécurité. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Role } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { repondre } from "@/lib/services/steering/ialtair";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false, guides: async () => HELP_GUIDES };
let A: Awaited<ReturnType<typeof makeTenant>>;
const bloc = async (role: Role, q: string) => (await repondre({ ...A.ctx, role }, q, vue)).blocs[0]!;
const internes = (b: Awaited<ReturnType<typeof bloc>>) => (b.liens ?? []).filter((l) => l.href.startsWith("/"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours135");
  const co = await createCompany(A.ctx, { legalName: "Tours SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  await addRegisterEntry(
    A.ctx,
    {
      establishmentId: est,
      kind: "controle",
      topic: "extincteurs",
      performedOn: "2025-10-01",
      nextDueOn: "2026-10-01",
      result: "conforme",
    },
    todayParis(),
  );
});
afterAll(async () => {
  await pool.end();
});

it("C06-323 : aucun bouton vers une page que le compte ne peut pas ouvrir", async () => {
  const q = "Que contient une trousse de secours ?";
  expect(internes(await bloc("owner", q)).map((l) => l.href)).toEqual(["/administratif/securite"]);
  for (const role of ["staff", "cuisine", "chef", "purchasing"] as const) {
    const b = await bloc(role, q);
    expect(internes(b), role).toEqual([]);
    expect(b.liens!.length, role).toBeGreaterThan(0); // la source officielle reste
    expect(b.aSavoir!.join(" "), role).toContain("La page de ce sujet est réservée");
  }
});

it("C06-324 : « accidents à déclarer » ne parle jamais d'impôts", async () => {
  for (const role of ["rh", "accountant", "staff", "viewer"] as const) {
    const b = await bloc(role, "Accidents à déclarer");
    expect(b.titre, role).toBe("Accidents à déclarer");
    expect(b.texte, role).toContain("48 heures");
    expect(b.texte, role).toContain("réservée");
  }
  expect((await bloc("owner", "Accidents à déclarer")).sujet).toBe("documents");
});

it("C06-325 : les contrôles en retard se comptent à part des contrôles jamais notés", async () => {
  const b = await bloc("owner", "Quels contrôles de sécurité en retard ?");
  expect(b.certitude).toBe("sure");
  expect(b.texte).toMatch(/: 1 en retard, \d+ jamais notés\.$/);
});

it("C06-326 : « qui est secouriste ? » a une réponse en cuisine et en salle", async () => {
  const b = await bloc("staff", "Qui est secouriste ?");
  expect(b.titre).toBe("Secouristes");
  expect(b.texte).toContain("le 112");
});

it("C06-324 : les équipements remis, et non la masse salariale", async () => {
  expect((await bloc("owner", "Équipements remis aux salariés")).titre).toBe("Équipements remis");
  expect((await bloc("rh", "Équipements remis aux salariés")).texte).toContain("réservée");
});
