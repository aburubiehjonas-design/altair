/** Audit 360°, chantier 06, tour 5 : un restaurant en erreur ne prive pas les autres de leurs rappels. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";

vi.mock("@/lib/services/core/notification-center", async (original) => {
  const real = await original<typeof import("@/lib/services/core/notification-center")>();
  return {
    ...real,
    dispatchNotification: (...a: Parameters<typeof real.dispatchNotification>) => {
      if (a[3].title.startsWith("En erreur")) throw new Error("envoi impossible");
      return real.dispatchNotification(...a);
    },
  };
});

import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runMaintenanceReminders } from "@/lib/services/administratif/administratif-entretien";
import { runSafetyReminders } from "@/lib/services/administratif/administratif-securite";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { saveEquipment } from "@/lib/services/haccp/haccp";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date();
beforeAll(async () => {
  await resetTestDatabase();
  const A = await makeTenant("Isole");
  const co = await createCompany(A.ctx, { legalName: "Isole SAS" });
  for (const name of ["En erreur 1", "Sain", "En erreur 2"]) {
    const e = await createEstablishment(A.ctx, { companyId: co.id, name });
    const q = await saveEquipment(A.ctx, null, {
      establishmentId: e.id,
      name: "Hotte",
      kind: "hotte",
      location: "",
      tempTracked: false,
    });
    await saveEquipmentDetails(A.ctx, q.id, { serviceEveryMonths: "6", installedOn: "2024-01-10" });
    await addRegisterEntry(
      A.ctx,
      { establishmentId: e.id, kind: "controle", topic: "extincteurs", performedOn: "2024-01-10" },
      todayParis(now),
    );
  }
});
afterAll(async () => {
  await pool.end();
});

it("les restaurants sains reçoivent leur rappel, même entourés de restaurants en erreur", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  // Le restaurant sain est prévenu, puis l'étape échoue pour que la supervision voie les deux autres (C12-026).
  await expect(runMaintenanceReminders(now, 11)).rejects.toThrow("2 en échec");
  await expect(runSafetyReminders(now, 11)).rejects.toThrow("2 sur 3 en échec");
  const sent = await db
    .select({ title: schema.notifications.title })
    .from(schema.notifications)
    .where(like(schema.notifications.title, "Sain : %"));
  expect(sent.map((s) => s.title).sort()).toEqual([
    "Sain : pannes et entretien à suivre",
    "Sain : sécurité à mettre à jour",
  ]);
  expect(log).toHaveBeenCalledTimes(4);
  log.mockRestore();
});
