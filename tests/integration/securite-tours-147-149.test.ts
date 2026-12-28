/** Audit 360°, chantier 06, tours 147 à 149 : dates déjà enregistrées avec une année mal tapée. Données fictives. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { nextServiceOn } from "@/lib/ops/rules";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { depositPiece } from "@/lib/services/administratif/administratif-documents";
import { addSafetyTraining, trainingsDue } from "@/lib/services/administratif/administratif-formations";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { repondre } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const FAUX = "2072-05-01";
const VIEUX = addDays(T, -900);
let A: Awaited<ReturnType<typeof makeTenant>>;
let company: string;
const restaurant = async (name: string) => (await createEstablishment(A.ctx, { companyId: company, name })).id;
const points = async (est: string) =>
  (await safetyPoints(A.ctx, est, { rh: false, today: T })).map((p) => p.key).filter((k) => k.startsWith("registre-"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours147");
  company = (await createCompany(A.ctx, { legalName: "Tours SAS" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("C06-353 : une année mal tapée avant la v0.18500 ne cache plus un retard", () => {
  it("contrôle noté à la main : rappelé avec sa périodicité connue", async () => {
    const est = await restaurant("Bistrot Main");
    const { id } = await addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "controle", topic: "extincteurs", performedOn: VIEUX },
      T,
    );
    await db.update(schema.registerEntries).set({ nextDueOn: FAUX }).where(eq(schema.registerEntries.id, id));
    const [suivi] = (await safetyRegister(A.ctx, est, T)).due.filter((d) => d.topic === "extincteurs");
    expect(suivi).toMatchObject({ state: "expired", last: { nextDueOn: addMonthsClamped(VIEUX, 12) } });
    expect(await points(est)).toEqual(["registre-extincteurs"]);
  });

  it("rapport déposé avec une date de fin fausse : le registre prévient", async () => {
    const est = await restaurant("Bistrot Rapport");
    const { id } = await depositPiece(
      A.ctx,
      { establishmentId: est, piece: "elec", issuedOn: VIEUX },
      { fileName: "rapport.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% rapport fictif\n") },
    );
    await db.update(schema.businessDocuments).set({ expiresOn: FAUX }).where(eq(schema.businessDocuments.id, id));
    await db.update(schema.registerEntries).set({ nextDueOn: FAUX }).where(eq(schema.registerEntries.documentId, id));
    expect(await points(est)).toEqual(["registre-electricite"]);
  });

  it("sans périodicité connue, rien n'est supposé", async () => {
    const est = await restaurant("Bistrot Autre");
    const { id } = await addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "controle", topic: "autre", title: "Rideau fictif", performedOn: VIEUX },
      T,
    );
    await db.update(schema.registerEntries).set({ nextDueOn: FAUX }).where(eq(schema.registerEntries.id, id));
    expect(await points(est)).toEqual([]);
  });

  it("entretien d'un appareil : la périodicité de la fiche reprend la main", () => {
    const passage = [{ kind: "preventive", performedOn: "2026-01-10", nextDueOn: FAUX }];
    expect(nextServiceOn(passage, { serviceEveryMonths: 6, installedOn: null })).toBe("2026-07-10");
    expect(nextServiceOn(passage, { serviceEveryMonths: null, installedOn: null })).toBe(FAUX);
    // Une date lointaine mais plausible reste celle choisie.
    expect(
      nextServiceOn([{ ...passage[0]!, nextDueOn: "2030-01-10" }], { serviceEveryMonths: 6, installedOn: null }),
    ).toBe("2030-01-10");
  });

  it("formation d'un secouriste", async () => {
    const est = await restaurant("Bistrot Secours");
    const lou = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "salle",
      firstName: "Lou",
      birthName: "Fictif",
    });
    await addSafetyTraining(A.ctx, { establishmentId: est, employeeId: lou.id, category: "sst", doneOn: VIEUX }, T);
    await db
      .update(schema.employeeTrainings)
      .set({ validUntil: FAUX })
      .where(eq(schema.employeeTrainings.employeeId, lou.id));
    expect(await trainingsDue(A.ctx.organizationId, est, T, db)).toEqual([addMonthsClamped(VIEUX, 24)]);
  });
});

const PIQURE = "Une piqûre de guêpe ou d'abeille";
const DECES = "Un décès au travail";
it.each([
  // C06-354 : des urgences qui donnaient autre chose.
  ["Une guêpe a piqué un client allergique", PIQURE],
  ["Une abeille m'a piqué", PIQURE],
  ["Il y a un nid de guêpes sur la terrasse", `!${PIQURE}`],
  ["J'ai pris un coup de jus", "Une personne électrocutée"],
  ["Un coup de jus d'orange pour la table 4", "!Une personne électrocutée"],
  ["Le lave-vaisselle a brûlé un plongeur", "Une brûlure à soigner tout de suite"],
  ["Le four a brûlé la tarte", "!Une brûlure à soigner tout de suite"],
  ["Accident mortel dans le restaurant", DECES],
  ["Combien d'accidents mortels ?", `!${DECES}`],
  ["Il y a une souris morte en cuisine", `!${DECES}`],
  // C06-355 et C06-356 : règles du quotidien.
  ["On peut bloquer la porte coupe-feu ouverte ?", "Une porte coupe-feu"],
  ["Le rideau est bloqué", "Un rideau ou une porte bloqués"],
  ["Un salarié refuse d'aller à l'hôpital", "Une personne blessée refuse les soins"],
  ["Un salarié refuse de travailler", "Un salarié refuse une tâche"],
  ["Quand refaire la formation secouriste ?", "Refaire la formation de secouriste"],
  ["Combien de secouristes faut-il ?", "Les secouristes"],
  ["Qui peut contrôler l'électricité ?", "Qui vérifie l'électricité"],
  ["Qui contrôle la facture d'électricité ?", "!Qui vérifie l'électricité"],
])("IA.LTAIR : %s", async (q, attendu) => {
  const vue = {
    view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
    isDemo: false,
    guides: async () => HELP_GUIDES,
  };
  const { titre } = (await repondre(A.ctx, q, vue)).blocs[0]!;
  if (attendu.startsWith("!")) expect(titre).not.toBe(attendu.slice(1));
  else expect(titre).toBe(attendu);
});
