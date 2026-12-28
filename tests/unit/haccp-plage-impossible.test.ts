import { expect, it } from "vitest";
import { plageImpossible } from "@/lib/haccp/plage-equipement";
import { EQUIPMENT_KINDS } from "@/lib/haccp/rules";
import { equipmentSchema } from "@/lib/services/haccp/haccp-materiel";

it("les plages proposées par ALTAIR sont toutes acceptées", () => {
  for (const k of EQUIPMENT_KINDS) if (k.min || k.max) expect(plageImpossible(k.code, k.min, k.max)).toBeNull();
});

it("congélateur à « 18 », frigo à « 40 », bain-marie à « 6,3 » : refusés avec la raison (tour 156)", () => {
  expect(plageImpossible("congelateur", null, "18")).toContain("«\u00a0−\u00a0»".replace(/\u00a0/g, " "));
  expect(plageImpossible("congelateur", "-25", null)).toContain("maximale");
  expect(plageImpossible("refrigerateur", "0", "40")).toContain("40 °C");
  expect(plageImpossible("maintien_chaud", "6.30", null)).toContain("6,3 °C");
  // Choix possibles de l'équipe : frigo à vin, congélateur à −12, matériel sans repère fixe.
  expect(plageImpossible("refrigerateur", "8", "18")).toBeNull();
  expect(plageImpossible("congelateur", null, "-12")).toBeNull();
  expect(plageImpossible("four", null, "300")).toBeNull();
});

it("le serveur refuse aussi, sauf si l'appareil n'est pas suivi", () => {
  const e = {
    establishmentId: "3629b7ff-79b6-4b64-b62f-f3b35807269e",
    name: "Congélateur",
    kind: "congelateur" as const,
    tempMax: "18",
  };
  expect(equipmentSchema.safeParse(e).success).toBe(false);
  expect(equipmentSchema.safeParse({ ...e, tempMax: "−18" }).success).toBe(true);
  expect(equipmentSchema.safeParse({ ...e, tempTracked: false }).success).toBe(true);
});
