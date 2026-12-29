/** Audit 360°, chantier 06, tours 141 à 143 : rappels sans fin et date d'un rapport corrigée. Données fictives. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveActivity } from "@/lib/services/administratif/administratif-activity";
import { adminBoard } from "@/lib/services/administratif/administratif-board";
import { depositPiece, setDocumentDates } from "@/lib/services/administratif/administratif-documents";
import {
  addSafetyDevice,
  archiveSafetyDevice,
  restoreSafetyDevice,
} from "@/lib/services/administratif/administratif-registre-equipements";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { restoreRegisterEntry } from "@/lib/services/compliance/registers-corrections";
import { repondre } from "@/lib/services/steering/ialtair";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
let A: Awaited<ReturnType<typeof makeTenant>>;
let company: string;
const restaurant = async (name: string) => (await createEstablishment(A.ctx, { companyId: company, name })).id;
const points = async (est: string) =>
  (await safetyPoints(A.ctx, est, { rh: false, today: T })).map((p) => p.key).filter((k) => k.startsWith("registre-"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours141");
  company = (await createCompany(A.ctx, { legalName: "Tours SAS" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("C06-339 : un défibrillateur retiré n'est plus rappelé", () => {
  it("se tait une fois retiré, revient s'il est remis ; les extincteurs restent dus", async () => {
    const est = await restaurant("Bistrot Retiré");
    const device = (kind: "defibrillateur" | "extincteur") =>
      addSafetyDevice(A.ctx, { establishmentId: est, kind, location: "Entrée" });
    const defib = await device("defibrillateur");
    const extincteur = await device("extincteur");
    for (const topic of ["defibrillateur", "extincteurs"])
      await addRegisterEntry(
        A.ctx,
        {
          establishmentId: est,
          kind: "controle",
          topic,
          performedOn: addDays(T, -400),
          nextDueOn: addDays(T, -10),
        },
        T,
      );
    const suivis = async () => (await safetyRegister(A.ctx, est, T)).due.map((d) => d.topic);
    expect(await points(est)).toEqual(expect.arrayContaining(["registre-defibrillateur", "registre-extincteurs"]));

    await archiveSafetyDevice(A.ctx, defib.id);
    await archiveSafetyDevice(A.ctx, extincteur.id);
    expect(await points(est)).toEqual(["registre-extincteurs"]);
    expect(await suivis()).not.toContain("defibrillateur");
    expect(await suivis()).toContain("extincteurs");
    // Le contrôle a bien eu lieu : sa ligne reste au registre.
    expect((await safetyRegister(A.ctx, est, T)).entries.some((e) => e.topic === "defibrillateur")).toBe(true);

    await restoreSafetyDevice(A.ctx, defib.id);
    expect(await points(est)).toContain("registre-defibrillateur");
  });

  it("sans appareil dans la liste, un contrôle noté reste suivi", async () => {
    const est = await restaurant("Bistrot Sans Liste");
    await addRegisterEntry(
      A.ctx,
      {
        establishmentId: est,
        kind: "controle",
        topic: "defibrillateur",
        performedOn: addDays(T, -400),
        nextDueOn: addDays(T, -10),
      },
      T,
    );
    expect(await points(est)).toEqual(["registre-defibrillateur"]);
  });
});

describe("C06-342 : un restaurant sans gaz ni hotte", () => {
  const file = { fileName: "ramonage.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% certificat fictif\n") };
  const suivis = async (est: string) => (await safetyRegister(A.ctx, est, T)).due.map((d) => d.topic);
  const piece = async (est: string, code: string) =>
    (await adminBoard(A.ctx, est, { only: [code] })).pieces.find((p) => p.code === code)!;

  it("« non » les retire du registre et des rappels, « oui » les remet", async () => {
    const est = await restaurant("Bar Électrique");
    const vieux = addDays(T, -500);
    await depositPiece(A.ctx, { establishmentId: est, piece: "hotte", issuedOn: vieux }, file);
    await addRegisterEntry(A.ctx, { establishmentId: est, kind: "controle", topic: "gaz", performedOn: vieux }, T);
    expect(await suivis(est)).toEqual(expect.arrayContaining(["gaz", "hotte"]));
    expect(await points(est)).toContain("registre-gaz");
    expect((await piece(est, "hotte")).state).toBe("verifier");

    await saveActivity(A.ctx, est, { gas: "non", hood: "non" });
    for (const topic of ["gaz", "hotte"]) expect(await suivis(est)).not.toContain(topic);
    expect(await suivis(est)).toContain("electricite");
    expect((await safetyPoints(A.ctx, est, { rh: false, today: T })).map((p) => p.key)).toEqual([]);
    expect(await piece(est, "hotte")).toMatchObject({ state: "na" });
    // Une cuisine électrique fait aussi vérifier ses appareils : la pièce reste, sous son vrai nom.
    expect(await piece(est, "gaz")).toMatchObject({
      state: "manquant",
      label: "Vérification des appareils de cuisson",
    });

    await saveActivity(A.ctx, est, { gas: "oui" });
    expect(await suivis(est)).toContain("gaz");
    // La réponse sur la hotte, donnée avant, n'a pas bougé.
    expect(await suivis(est)).not.toContain("hotte");
    await saveActivity(A.ctx, est, { hood: "" });
    expect((await adminBoard(A.ctx, est, { only: ["hotte"] })).activity).toMatchObject({ gas: true, hood: null });
  });

  it("chaque restaurant a sa réponse, et il faut le droit de gérer la conformité", async () => {
    const [un, deux] = [await restaurant("Un"), await restaurant("Deux")];
    await saveActivity(A.ctx, un, { hood: "non" });
    expect(await suivis(deux)).toContain("hotte");
    await expect(saveActivity({ ...A.ctx, role: "rh" }, un, { hood: "oui" })).rejects.toThrow(PermissionDeniedError);
  });
});

it.each([
  ["Je n'ai pas de hotte", true],
  ["On est tout électrique, faut-il une vérification gaz ?", true],
  ["Comment enlever le contrôle de la hotte, on n'en a pas ?", true],
  ["Mon restaurant est sans installation de gaz", true],
  // Une coupure de gaz garde sa réponse, une odeur de gaz aussi.
  ["Je n'ai pas de gaz", false],
  ["Ça sent le gaz et il n'y a pas de hotte", false],
  ["Combien coûte une hotte ?", false],
])("C06-343 : %s", async (q, attendu) => {
  const vue = {
    view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
    isDemo: false,
    guides: async () => HELP_GUIDES,
  };
  const bloc = (await repondre(A.ctx, q, vue)).blocs[0]!;
  expect(bloc.titre === "Un restaurant sans gaz ou sans hotte").toBe(attendu);
});

describe("la date d'un rapport déposé est corrigée dans Documents", () => {
  const file = { fileName: "rapport.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% rapport fictif\n") };
  const R = schema.registerEntries;
  const lines = (est: string) => db.select().from(R).where(eq(R.establishmentId, est));
  const [faux, juste] = [addDays(T, -40), addDays(T, -30)];

  it("C06-340 : l'organisme et la prochaine date notés à la main restent", async () => {
    const est = await restaurant("Bistrot Date");
    const { id } = await depositPiece(A.ctx, { establishmentId: est, piece: "elec", issuedOn: faux }, file);
    // Le contrôle du même jour est noté au registre : il complète la ligne du rapport.
    const nextDueOn = addDays(T, 90);
    await addRegisterEntry(
      A.ctx,
      {
        establishmentId: est,
        kind: "controle",
        topic: "electricite",
        performedOn: faux,
        organism: "Contrôleur Fictif",
        result: "conforme",
        nextDueOn,
      },
      T,
    );
    await setDocumentDates(A.ctx, id, { issuedOn: juste });
    const all = await lines(est);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      performedOn: juste,
      organism: "Contrôleur Fictif",
      result: "conforme",
      nextDueOn,
    });
  });

  it("une prochaine date seulement proposée suit la date corrigée", async () => {
    const est = await restaurant("Bistrot Proposé");
    const { id } = await depositPiece(A.ctx, { establishmentId: est, piece: "elec", issuedOn: faux }, file);
    const avant = (await lines(est))[0]!.nextDueOn!;
    await setDocumentDates(A.ctx, id, { issuedOn: juste });
    expect((await lines(est))[0]!.nextDueOn! > avant).toBe(true);
  });

  it("C06-341 : corrigée vers un passage déjà noté, il ne reste qu'une ligne", async () => {
    const est = await restaurant("Bistrot Doublon");
    const { id } = await depositPiece(A.ctx, { establishmentId: est, piece: "elec", issuedOn: faux }, file);
    const noted = await addRegisterEntry(
      A.ctx,
      {
        establishmentId: est,
        kind: "controle",
        topic: "electricite",
        performedOn: juste,
        organism: "Contrôleur Fictif",
        result: "reserves",
        observations: "Une prise à changer",
      },
      T,
    );
    await setDocumentDates(A.ctx, id, { issuedOn: juste });
    const all = await lines(est);
    const active = all.filter((l) => !l.cancelledAt);
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      documentId: id,
      performedOn: juste,
      organism: "Contrôleur Fictif",
      result: "reserves",
      observations: "Une prise à changer",
    });
    expect(all.find((l) => l.id === noted.id)!.cancelReason).toMatch(/rapport du même jour/);
    // La ligne réunie ne revient pas à côté : elle compterait deux fois.
    await expect(restoreRegisterEntry(A.ctx, noted.id)).rejects.toThrow(/même date/);
  });
});
