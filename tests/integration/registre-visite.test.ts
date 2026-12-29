/** Audit 360°, chantier 06, tour 62 : une visite qui couvre plusieurs contrôles (C06-185). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addControlVisit, addRegisterEntry, alreadyThatDay } from "@/lib/services/compliance/registers";
import { cancelRegisterEntry } from "@/lib/services/compliance/registers-corrections";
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

describe("un exercice d'évacuation (C06-203, C06-204)", () => {
  const drill = (o: object, also: string[] = []) =>
    addControlVisit(
      A.ctx,
      { establishmentId, topic: "evacuation", performedOn: "2026-10-08", ...o },
      also,
      T,
      undefined,
      "exercice_incendie",
    );
  it("les gestes du même jour se notent ensemble, avec les mêmes participants", async () => {
    await drill({ participants: "8", durationMinutes: "6", observations: "Porte de la cour bloquée" }, [
      "consignes",
      "evacuation",
    ]);
    const l = await lines("2026-10-08");
    expect(Object.keys(l).sort()).toEqual(["consignes", "evacuation"]);
    expect(l.evacuation).toMatchObject({ kind: "exercice_incendie", participants: 8, durationMinutes: 6 });
    expect(l.consignes).toMatchObject({
      kind: "exercice_incendie",
      participants: 8,
      durationMinutes: null,
      observations: null,
      nextDueOn: "2027-04-08",
    });
  });
  it("un exercice sans participant est refusé : il éteindrait le rappel", async () => {
    await expect(drill({ performedOn: "2026-10-09", participants: "0" })).rejects.toThrow(/au moins une personne/);
    await expect(drill({ performedOn: "2026-10-09", participants: "" })).rejects.toThrow(/nombre de participants/);
    expect(await lines("2026-10-09")).toEqual({});
  });
});

describe("deux personnes notent le même passage (C05-126)", () => {
  const visit = (topic: string, also: string[] = [], title?: string) =>
    addControlVisit(A.ctx, { establishmentId, topic, title, performedOn: "2026-11-12" }, also, T);

  it("la seconde ligne est gardée et la personne est prévenue, seulement pour ce qui y était", async () => {
    const [first] = await visit("extincteurs");
    expect(await alreadyThatDay(A.ctx, [first!])).toEqual([]);
    const again = await visit("extincteurs", ["gaz"]);
    expect(await alreadyThatDay(A.ctx, again)).toEqual([again[0]!.title]);
    // Une ligne annulée ne compte plus.
    await cancelRegisterEntry(A.ctx, first!.id, "Noté deux fois");
    expect(await alreadyThatDay(A.ctx, again)).toEqual([]);
  });

  it("deux « autres contrôles » du même jour ne se confondent pas, un exercice n'est pas un contrôle", async () => {
    await visit("autre", [], "Monte-charge fictif");
    expect(await alreadyThatDay(A.ctx, await visit("autre", [], "Porte coupe-feu fictive"))).toEqual([]);
    expect(await alreadyThatDay(A.ctx, await visit("autre", [], "monte-charge fictif"))).toEqual([
      "monte-charge fictif",
    ]);
    const drill = () =>
      addRegisterEntry(
        A.ctx,
        { establishmentId, kind: "exercice_incendie", topic: "evacuation", participants: 5, performedOn: "2026-11-12" },
        T,
      );
    const one = await drill();
    expect(await alreadyThatDay(A.ctx, [one])).toEqual([]);
    expect(await alreadyThatDay(A.ctx, [await drill()])).toEqual([one.title]);
    await expect(alreadyThatDay(B.ctx, [one])).rejects.toThrow();
  });
});
