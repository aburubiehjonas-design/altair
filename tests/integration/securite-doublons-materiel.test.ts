/** Audit 360°, chantier 06, tours 85 et 86 : doublons dits à la saisie, équipements et secours lus par IA.LTAIR. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  addAccident,
  cancelAccident,
  sameAccident,
} from "@/lib/services/administratif/administratif-registre-accidents";
import { addSafetyDevices, alreadyPlaced } from "@/lib/services/administratif/administratif-registre-equipements";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { materielDemande } from "@/lib/services/steering/ialtair-materiel";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const ago = (days: number) => todayParis(new Date(Date.now() - days * 86_400_000));
const fr = (d: string) => d.split("-").reverse().join("/");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, zoe: string, four: string, hotte: string;
const bloc = async (q: string, ctx = A.ctx) => (await repondre(ctx, q, vue)).blocs[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Doublons");
  B = await makeTenant("DoublonsVoisin");
  const co = await createCompany(A.ctx, { legalName: "Doublons SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  zoe = (await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Zoé", birthName: "Fictif" }))
    .id;
  await addStarterEquipment(A.ctx, est, [
    { name: "Four mixte", kind: "four", location: "" },
    { name: "Hotte", kind: "hotte", location: "" },
  ]);
  const rows = await listEquipment(A.ctx, [est]);
  four = rows.find((x) => x.name === "Four mixte")!.id;
  hotte = rows.find((x) => x.name === "Hotte")!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("doublons dits à la saisie (C06-221, C06-222)", () => {
  it("un même accident noté par deux personnes", async () => {
    const note = (o: object) =>
      addAccident(
        A.ctx,
        {
          establishmentId: est,
          occurredOn: ago(2),
          occurredTime: "10:00",
          place: "Cuisine",
          circumstances: "Coupure",
          injury: "Doigt",
          ...o,
        },
        T,
      );
    const first = await note({ employeeId: zoe });
    expect(await sameAccident(A.ctx, first)).toBeNull();
    // Même personne, nom écrit à la main et dans l'autre sens.
    const second = await note({ personName: "FICTIF zoe", occurredTime: "10:30" });
    expect(await sameAccident(A.ctx, second)).toBe(first.recordNo);
    expect(await sameAccident(A.ctx, await note({ personName: "Autre Personne" }))).toBeNull();
    expect(await sameAccident(A.ctx, await note({ employeeId: zoe, occurredOn: ago(5) }))).toBeNull();
    // Deux noms sans lettre latine donnaient la même clé, vide (C06-274).
    const li = await note({ personName: "李雷" });
    expect(await sameAccident(A.ctx, await note({ personName: "王芳" }))).toBeNull();
    expect(await sameAccident(A.ctx, await note({ personName: "李雷", occurredTime: "11:00" }))).toBe(li.recordNo);
    await cancelAccident(A.ctx, first.id, "Doublon");
    expect(await sameAccident(A.ctx, second)).toBeNull();
    await expect(sameAccident({ ...A.ctx, role: "viewer" }, second)).rejects.toThrow();
    await expect(sameAccident(B.ctx, second)).rejects.toThrow();
  });
  it("la même liste d'extincteurs collée deux fois", async () => {
    const add = (kind: "extincteur" | "alarme", where: string[]) =>
      addSafetyDevices(A.ctx, { establishmentId: est, kind }, where);
    expect(await alreadyPlaced(A.ctx, await add("extincteur", ["Cuisine", "Salle"]))).toEqual([]);
    expect(await alreadyPlaced(A.ctx, await add("extincteur", ["salle ", "Bar"]))).toEqual(["salle"]);
    expect(await alreadyPlaced(A.ctx, await add("alarme", ["Bar"]))).toEqual([]);
    expect(await alreadyPlaced(A.ctx, [])).toEqual([]);
    await add("alarme", ["厨房"]);
    expect(await alreadyPlaced(A.ctx, await add("alarme", ["仓库"]))).toEqual([]);
  });
});

describe("IA.LTAIR : suivi du matériel et moyens de secours (C06-223 à C06-226)", () => {
  it("reconnaît la demande, et laisse les autres", () => {
    const quoi = (t: string) => materielDemande(t)?.quoi ?? null;
    expect(quoi("quel equipement tombe le plus souvent en panne")).toBe("historique");
    expect(quoi("qui appeler pour la hotte")).toBe("appeler");
    expect(quoi("ou sont les extincteurs")).toBe("secours");
    expect(quoi("quels accidents sont a declarer")).toBe("declarer");
    expect(quoi("quels salaries doivent rendre leur tenue")).toBe("rendre");
    for (const t of [
      "combien de pannes en cours",
      "combien d extincteurs il me faut",
      "ou est la trousse de secours il saigne",
      "combien de jours pour declarer un accident",
      "dois je changer l huile de la friteuse",
      "quels equipements livre le fournisseur",
      "combien de couverts hier",
    ])
      expect(quoi(t), t).toBeNull();
  });
  it("pannes passées, panne en cours, dépanneur, frais", async () => {
    for (const title of ["Porte cassée", "Ne chauffe plus"]) {
      const { id } = await reportIssue(A.ctx, { equipmentId: four, title, severity: "genant" }, null);
      await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Réparé" });
    }
    await reportIssue(A.ctx, { equipmentId: four, title: "Fuite de vapeur", severity: "bloquant" }, null);
    await reportIssue(A.ctx, { equipmentId: hotte, title: "Bruit", severity: "mineur" }, null);
    const souvent = await bloc("Quel équipement tombe le plus souvent en panne ?");
    expect(souvent.texte).toContain("Le plus souvent : « Four mixte », 3 fois.");
    expect((await bloc("Combien de pannes ce mois-ci ?")).texte).toMatch(/^4 pannes signalées/);
    expect((await bloc("Quelles pannes sont réparées cette semaine ?")).texte).toMatch(/^2 pannes réparées/);
    expect((await bloc("Le frigo tombe souvent en panne ?")).texte).toMatch(/^Aucune panne signalée .* « frigo »/);
    expect((await bloc("Depuis quand le four est en panne ?")).texte).toMatch(
      new RegExp(`^« Four mixte » est en panne depuis le ${fr(T)} : Fuite de vapeur, bloquant`),
    );
    const qui = await bloc("Qui a signalé la panne du four ?");
    expect(qui.aSavoir!.join()).toContain("Le nom de la personne est sur la fiche");

    expect((await bloc("Qui appeler pour la hotte ?")).texte).toBe("Aucun dépanneur n'est noté pour « Hotte ».");
    await recordIntervention(A.ctx, {
      equipmentId: hotte,
      performedOn: ago(40),
      kind: "preventive",
      provider: "Hotte Fictive",
      description: "Nettoyage complet",
      costHt: "120",
      registerTopic: "hotte",
    });
    expect((await bloc("Quel est le dépanneur de la hotte ?")).texte).toMatch(/Hotte Fictive, numéro non noté/);
    expect((await bloc("La hotte a été nettoyée quand ?")).texte).toContain(fr(ago(40)));
    expect((await bloc("Combien a coûté l'entretien de la hotte ?")).texte).toMatch(/120,00\s€ HT de frais/);
    expect((await bloc("Faut-il remplacer la hotte ?")).texte).toMatch(/son prix d'achat n'est pas noté/);
    await db.update(schema.equipment).set({ purchasePriceHt: "200" }).where(eq(schema.equipment.id, hotte));
    expect((await bloc("Faut-il remplacer la hotte ?")).texte).toMatch(/60 % du prix d'achat, pensez au remplacement/);
    // L'équipe suit les pannes sans voir les montants ; une autre organisation ne voit rien.
    expect(
      JSON.stringify(await bloc("Combien a coûté l'entretien de la hotte ?", { ...A.ctx, role: "staff" })),
    ).not.toContain("120");
    expect(JSON.stringify(await bloc("Qui appeler pour la hotte ?", B.ctx))).not.toContain("Hotte Fictive");
  });
  it("secours, protections et accidents, sans aucun nom", async () => {
    const ou = await bloc("Où sont les extincteurs ?");
    expect(ou.tableau!.lignes.map((x) => x[0]!.toLowerCase())).toEqual(["bar", "cuisine", "salle", "salle"]);
    // Aucun défibrillateur noté : la règle générale répond.
    expect((await bloc("Où est le défibrillateur ?")).sujet).not.toBe("documents");
    await addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "epi", employeeId: zoe, topic: "chaussures", performedOn: ago(9) },
      T,
    );
    const remis = await bloc("Qui a reçu des chaussures de sécurité ?");
    expect(remis.texte).toBe("1 salarié en a reçu, d'après le registre.");
    expect(JSON.stringify(remis)).not.toContain("Zoé");
    expect((await bloc("Quels équipements dois-je récupérer ?")).texte).toMatch(/^Aucun équipement à récupérer/);
    expect((await bloc("Quels accidents sont à déclarer ?")).texte).toMatch(/^Aucun accident avec arrêt/);
    expect((await bloc("Qui doit repasser la formation incendie ?")).titre).toBe("Formations à la sécurité");
    expect(JSON.stringify(await bloc("Qui a reçu des chaussures ?", { ...A.ctx, role: "staff" }))).not.toContain(
      "d'après le registre",
    );
  });
});
