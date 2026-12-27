import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createCleaningPreset } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { haccpVisiteBlanche } from "@/lib/services/haccp/haccp-visite-blanche";
import { startProductTemperature } from "@/lib/services/haccp/haccp-trace";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("VisiteBlanche");
  B = await makeTenant("VisiteBlancheVoisin");
  const co = await createCompany(A.ctx, { legalName: "Visite SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Visite" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("visite blanche HACCP (v0.384)", () => {
  it("établissement vide : aucun frigo suivi = à corriger d'urgence, avec les boutons vers les pages qui corrigent", async () => {
    const r = await haccpVisiteBlanche(A.ctx, est);
    expect(r.level).toBe("a_corriger_urgence");
    expect(r.gaps[0]).toMatchObject({ id: "froid-equipements", href: `/haccp/equipements?e=${est}` });
    expect(r.gaps.map((g) => g.id)).toEqual(
      expect.arrayContaining(["nettoyage-plan", "nuisibles-contrat", "reception-controles", "tracabilite-etiquettes"]),
    );
    expect(r.to < new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date())).toBe(true);
  });

  it("une fois les frigos et le plan de nettoyage paramétrés, ces deux écarts disparaissent", async () => {
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo cuisine",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
    });
    await createCleaningPreset(A.ctx, est);
    const ids = (await haccpVisiteBlanche(A.ctx, est)).gaps.map((g) => g.id);
    expect(ids).not.toContain("froid-equipements");
    expect(ids).not.toContain("nettoyage-plan");
  });

  it("C01-333 : le plan jamais validé et la formation non renseignée ont leur ligne", async () => {
    const gaps = (await haccpVisiteBlanche(A.ctx, est)).gaps;
    expect(gaps.find((g) => g.id === "documents-pms")).toMatchObject({
      severity: "majeur",
      href: `/haccp/pms?e=${est}`,
    });
    expect(gaps.find((g) => g.id === "documents-formation")?.title).toMatch(/donnée manquante/);
  });

  it("C01-334 : une remise en température en cours n'est un oubli qu'après deux heures", async () => {
    await startProductTemperature(A.ctx, {
      establishmentId: est,
      kind: "remise_en_temperature",
      productLabel: "Blanquette",
      temperature: "5",
    });
    const has = async (h: number) =>
      (await haccpVisiteBlanche(A.ctx, est, new Date(Date.now() + h * 3_600_000))).gaps.some(
        (g) => g.id === "cuisson-produit",
      );
    expect(await has(0)).toBe(false);
    expect(await has(3)).toBe(true);
  });

  it("un autre restaurant ne peut pas lire la visite blanche de cet établissement", async () => {
    await expect(haccpVisiteBlanche(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
  });

  it("sans droit HACCP, la visite blanche est refusée", async () => {
    await expect(haccpVisiteBlanche({ ...A.ctx, role: "module", permissions: null }, est)).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});
