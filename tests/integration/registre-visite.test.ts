/** Audit 360°, chantier 06, tour 62 : une visite qui couvre plusieurs contrôles (C06-185). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addControlVisit } from "@/lib/services/compliance/registers";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = "2026-12-23";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let establishmentId: string;
const R = schema.registerEntries;
const lines = async (performedOn: string) =>
  Object.fromEntries(
    (
      await db
        .select()
        .from(R)
        .where(and(eq(R.establishmentId, establishmentId), eq(R.performedOn, performedOn), isNull(R.cancelledAt)))
    ).map((r) => [r.topic, r]),
  );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Visite");
  B = await makeTenant("VisiteVoisin");
  const co = await createCompany(A.ctx, { legalName: "Visite SAS" });
  establishmentId = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("une visite, plusieurs contrôles (C06-185)", () => {
  it("une ligne par contrôle, chacune avec sa propre échéance", async () => {
    const rows = await addControlVisit(
      A.ctx,
      {
        establishmentId,
        topic: "electricite",
        performedOn: "2026-10-05",
        organism: "Contrôle Fictif",
        result: "conforme",
        nextDueOn: "2027-04-05",
      },
      ["gaz", "extincteurs", "gaz", "electricite"],
      T,
    );
    expect(rows).toHaveLength(3);
    const l = await lines("2026-10-05");
    expect(Object.keys(l).sort()).toEqual(["electricite", "extincteurs", "gaz"]);
    expect(l.electricite!.nextDueOn).toBe("2027-04-05");
    // La date écrite ne vaut que pour le premier : les autres gardent leur périodicité.
    expect(l.gaz).toMatchObject({ nextDueOn: "2027-10-05", organism: "Contrôle Fictif", result: "conforme" });
  });

  it("des réserves et une observation restent sur le contrôle visé", async () => {
    await addControlVisit(
      A.ctx,
      {
        establishmentId,
        topic: "extincteurs",
        performedOn: "2026-10-06",
        result: "reserves",
        observations: "Extincteur de la cave à remplacer",
      },
      ["alarme"],
      T,
    );
    const l = await lines("2026-10-06");
    expect(l.extincteurs!.result).toBe("reserves");
    expect(l.alarme).toMatchObject({ result: null, observations: null });
  });

  it("tout ou rien, et jamais chez le voisin", async () => {
    const visit = { establishmentId, topic: "gaz", performedOn: "2026-10-07" };
    await expect(addControlVisit(A.ctx, visit, ["inconnu"], T)).rejects.toThrow(/Type inconnu/);
    await expect(addControlVisit(A.ctx, visit, ["autre"], T)).rejects.toThrow(/à part/);
    await expect(addControlVisit(B.ctx, visit, ["alarme"], T)).rejects.toThrow();
    expect(await lines("2026-10-07")).toEqual({});
  });
});
