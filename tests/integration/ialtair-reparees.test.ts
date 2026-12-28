/** Audit 360°, chantier 06, tour 109 (C06-277) et C06-278 : appareil réparé, revenu en panne, dépanneur à appeler. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const fr = (d: string) => d.split("-").reverse().join("/");
const avant = (days: number) => new Date(Date.now() - days * 86_400_000);
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let panneFour: string;
const bloc = async (q: string, ctx = A.ctx) => (await repondre(ctx, q, vue)).blocs[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reparees");
  B = await makeTenant("RepareesVoisin");
  const co = await createCompany(A.ctx, { legalName: "Reparees SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  await addStarterEquipment(A.ctx, est, [
    { name: "Four mixte", kind: "four", location: "" },
    { name: "Hotte", kind: "hotte", location: "" },
    { name: "Frigo bar", kind: "refrigerateur", location: "" },
    { name: "Friteuse", kind: "friteuse", location: "" },
  ]);
  const rows = await listEquipment(A.ctx, [est]);
  const id = (name: string) => rows.find((x) => x.name === name)!.id;
  await saveEquipmentDetails(A.ctx, id("Frigo bar"), { servicePartner: "Froid Fictif", servicePhone: "0199004530" });
  const panne = async (name: string, reparee: number | null) => {
    const p = await reportIssue(A.ctx, { equipmentId: id(name), title: "Ne marche plus", severity: "bloquant" }, null);
    if (reparee !== null) {
      await setIssueStatus(A.ctx, { id: p.id, status: "resolu", resolution: "Pièce changée" });
      await db
        .update(schema.maintenanceIssues)
        .set({ resolvedAt: avant(reparee) })
        .where(eq(schema.maintenanceIssues.id, p.id));
    }
    return p.id;
  };
  panneFour = await panne("Four mixte", 5);
  await panne("Friteuse", 60);
  await panne("Frigo bar", null);
}, 60_000);
afterAll(async () => {
  await pool.end();
});

describe("appareil réparé ou revenu en panne", () => {
  it("donne le jour de la réparation au lieu de « aucune panne en cours »", async () => {
    for (const q of ["Quand le four a-t-il été réparé ?", "Le four est-il réparé ?"]) {
      const b = await bloc(q);
      expect(b.texte, q).toContain(`« Ne marche plus » a été réparée le ${fr(todayParis(avant(5)))}`);
    }
    expect((await bloc("Le frigo est-il réparé ?")).texte).toContain("est encore noté en panne");
    expect((await bloc("La hotte est-elle réparée ?")).texte).toContain("rien à clôturer");
  });

  it("propose de rouvrir la panne réparée depuis peu", async () => {
    for (const q of [
      "Le four est toujours en panne",
      "La panne du four est revenue",
      "Le four ne chauffe toujours pas",
      "La réparation n'a pas tenu",
      "Le réparateur est passé mais ça ne marche pas",
    ]) {
      const b = await bloc(q);
      expect(b.texte, q).toMatch(/Four mixte.+vous pourrez la rouvrir.+laissez l'appareil à l'arrêt/);
      expect(b.liens![0]!.href, q).toBe(`/maintenance/pannes/${panneFour}`);
    }
  });

  it("ne prend pas une liste, un prix, un autre objet ou un client pour une panne revenue", async () => {
    for (const q of [
      "Quels appareils sont encore en panne ?",
      "Combien de fois le four est encore tombé en panne ?",
      "Le wifi est toujours en panne",
      "Le client est revenu avec un problème",
      "Quelles pannes reviennent souvent ?",
      "Le réparateur n'est pas venu",
    ])
      expect((await bloc(q)).titre, q).not.toBe("Panne revenue");
  });

  it("après trente jours, c'est une nouvelle panne", async () => {
    const b = await bloc("La friteuse est de nouveau en panne");
    expect(b.texte).toContain("signalez une nouvelle panne");
    expect(b.liens![0]!.href).toBe("/maintenance/panne");
  });

  it("garde les précautions d'un appareil froid", async () => {
    expect((await bloc("Le frigo est toujours en panne")).texte).toMatch(
      /ajouter ce que vous voyez.+mesurez les produits/,
    );
  });

  it("laisse le conseil général sans panne notée, et les dangers à leur réponse", async () => {
    expect((await bloc("La hotte est toujours en panne")).titre).not.toBe("Panne revenue");
    expect((await bloc("Le four est encore en panne et fait de la fumée")).titre).not.toBe("Panne revenue");
    expect((await bloc("Le four est toujours en panne", B.ctx)).texte).not.toContain("Four mixte");
  });

  it("dit qui appeler pour l'appareil nommé", async () => {
    const b = await bloc("Qui appeler pour le frigo ?");
    expect(b.texte.replace(/[\u00a0\u202f]/g, " ")).toContain("Froid Fictif, 01 99 00 45 30");
    expect((await bloc("Qui appeler pour la hotte ?")).certitude).toBe("absente");
    // Un danger passe avant le numéro du dépanneur.
    expect((await bloc("Qui appeler, le frigo est en feu ?")).texte).toMatch(/18|112/);
  });
});
