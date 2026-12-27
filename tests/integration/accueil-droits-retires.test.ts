/** Audit 360°, chantier 08, tour 66 : un droit retiré à la main n'est ni une panne, ni un module « à jour ». Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { assertPermission, effectivePermissions, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { compareEstablishments } from "@/lib/services/account/establishment-comparison";
import { listAlerts } from "@/lib/services/core/alerts";
import { customerAnalysis } from "@/lib/services/reservations/customer-analytics";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { ouvrirLecture } from "@/lib/services/steering/home-todo-lecture";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date("2026-12-23T14:00:00Z");
const PACKS = ["haccp", "rh", "achats", "finance", "marketing"] as const;
let owner: AccessContext, est: string;
const sans = (...p: Permission[]): AccessContext => ({
  ...owner,
  role: "director",
  permissions: effectivePermissions("director", [], p),
});

beforeAll(async () => {
  await resetTestDatabase();
  owner = (await makeTenant("Droits retirés")).ctx;
  const co = await createCompany(owner, { legalName: "Fictive SAS" });
  est = (await createEstablishment(owner, { companyId: co.id, name: "Restaurant fictif" })).id;
});
afterAll(() => pool.end());

describe("accueil d'un compte à qui un droit a été retiré", () => {
  it.each(["haccp.view", "purchases.view", "reviews.view", "team.view", "expenses.view", "stock.view"] as const)(
    "sans « %s », aucun module n'est annoncé illisible",
    async (droit) => {
      expect((await homeTodo(sans(droit), PACKS, now)).failed).toEqual([]);
    },
  );

  it("un module entièrement refusé n'est pas dit à jour ; une vraie panne reste annoncée", async () => {
    const l = await ouvrirLecture(owner, PACKS, now);
    await l.safe("marketing", "essai", async () => assertPermission(sans("reviews.view"), "reviews.view") ?? []);
    await l.safe("achats", "essai", async () => {
      throw new Error("table illisible");
    });
    expect([...l.failed]).toEqual(["achats"]);
    expect([...l.covered]).toEqual(["achats"]);
  });

  it("sans « Voir les dépenses », la cloche, les clients et le comparatif répondent encore (C08-227)", async () => {
    const c = sans("expenses.view");
    const period = { from: "2026-12-01", to: "2026-12-22" };
    await expect(listAlerts(c, [est], "2026-12-23")).resolves.toBeInstanceOf(Array);
    await expect(customerAnalysis(c, est, "2026-12-23")).resolves.toBeTruthy();
    const { rows } = await compareEstablishments(c, period, "2026-12-23");
    expect(rows).toHaveLength(1);
  });
});
