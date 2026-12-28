import { describe, expect, it } from "vitest";
import { anneeDouteuse } from "@/lib/format/date-lointaine";
import { dossierPeriodError } from "@/lib/services/haccp/haccp-dossier";
import { contractSchema } from "@/lib/services/haccp/pest-control";
import { labContractSchema } from "@/lib/services/haccp/lab-sampling";

const contrat = (d: object) => ({
  establishmentId: "820d8800-f51b-4d0f-9da5-6d042bfa3436",
  providerName: "Prestataire fictif",
  ...d,
});

describe("Année mal tapée dans les registres HACCP (tour 137, C01-523, C01-524)", () => {
  it("accepte les dates plausibles, refuse 1950 et 2062", () => {
    for (const d of ["1980-06-01", "2026-12-28", "2036-12-28"]) expect(anneeDouteuse(d, "2026-12-28")).toBeNull();
    expect(anneeDouteuse("1950-01-01", "2026-12-28")).toMatch(/plus de 50 ans/);
    expect(anneeDouteuse("2062-01-01", "2026-12-28")).toMatch(/plus de 10 ans/);
  });
  it.each([
    ["nuisibles", contractSchema],
    ["laboratoire", labContractSchema],
  ])("contrat %s", (_n, schema) => {
    expect(schema.safeParse(contrat({ startsOn: "2020-01-01", endsOn: "2027-12-31" })).success).toBe(true);
    const r = schema.safeParse(contrat({ startsOn: "2026-01-01", endsOn: "2062-12-31" }));
    expect(r.error?.issues[0]).toMatchObject({ path: ["endsOn"], message: expect.stringMatching(/vérifiez l'année/) });
  });
  it("une période à l'envers dit ce qui ne va pas", () => {
    expect(dossierPeriodError({ from: "2026-12-20", to: "2026-12-01" })).toBe(
      "Période invalide : la date de début est après la date de fin.",
    );
  });
});
