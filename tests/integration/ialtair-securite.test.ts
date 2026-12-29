/** IA.LTAIR lit les contrôles de sécurité là où ils sont notés : le registre, et pas seulement les documents déposés. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addSafetyDevice } from "@/lib/services/administratif/administratif-registre-equipements";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-23T11:00:00Z"),
  T = "2026-12-23";
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const bloc = async (q: string, ctx = A.ctx) => (await repondre(ctx, q, vue, null, NOW)).blocs[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Registre");
  B = await makeTenant("Voisin");
  const creer = async (x: typeof A, name: string) =>
    (
      await createEstablishment(x.ctx, {
        companyId: (await createCompany(x.ctx, { legalName: `${name} SAS` })).id,
        name,
      })
    ).id;
  est = await creer(A, "Chez Nino");
  await creer(B, "Chez le Voisin");
  const noter = (topic: string, performedOn: string, nextDueOn: string, result: "conforme" | "non_conforme") =>
    addRegisterEntry(A.ctx, { establishmentId: est, kind: "controle", topic, performedOn, nextDueOn, result }, T);
  await noter("extincteurs", "2026-05-04", "2027-05-04", "conforme");
  await noter("hotte", "2025-11-02", "2026-11-02", "conforme");
  await noter("gaz", "2026-10-02", "2027-10-02", "non_conforme");
  await addSafetyDevice(A.ctx, { establishmentId: est, kind: "eclairage", location: "Escalier" });
});
afterAll(async () => {
  await pool.end();
});

describe("contrôles de sécurité (C06-127)", () => {
  it("la date vient du registre", async () => {
    for (const q of [
      "Quand est le prochain contrôle des extincteurs ?",
      "À quand remonte la dernière vérification des extincteurs ?",
      "Les extincteurs sont à jour ?",
    ])
      expect(await bloc(q), q).toMatchObject({
        titre: "Vérification des extincteurs",
        texte: "Dernière fois le 04/05/2026. Prochaine date : 04/05/2027.",
        certitude: "sure",
        liens: [{ href: "/administratif/securite" }],
      });
  });
  it("C06-430 : « conformes ? » donne le résultat noté, pas seulement les dates", async () => {
    for (const q of ["Les extincteurs sont-ils conformes ?", "Quel est le résultat du contrôle des extincteurs ?"])
      expect((await bloc(q)).texte, q).toBe(
        "Dernière fois le 04/05/2026. Prochaine date : 04/05/2027. Résultat noté : conforme.",
      );
    expect((await bloc("Le gaz est-il conforme ?")).texte).toMatch(/non conforme, à reprendre/);
  });
  it("C06-430 : un rapport rangé sans résultat le dit", async () => {
    const { id } = await addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "controle", topic: "alarme", performedOn: "2026-06-01", nextDueOn: "2027-06-01" },
      T,
    );
    const R = schema.registerEntries;
    const q = async () => (await bloc("Quand est le prochain contrôle de l'alarme ?")).texte;
    // Noté à la main sans résultat : la personne l'a écrit elle-même.
    expect(await q()).toBe("Dernière fois le 01/06/2026. Prochaine date : 01/06/2027.");
    await db.update(R).set({ source: "document" }).where(eq(R.id, id));
    expect(await q()).toBe(
      "Dernière fois le 01/06/2026. Prochaine date : 01/06/2027. Le résultat du rapport n'est pas noté.",
    );
    await db.update(R).set({ cancelledAt: NOW, cancelledBy: A.ctx.userId, cancelReason: "Essai" }).where(eq(R.id, id));
  });
  it("un retard et un défaut ouvert sont dits", async () => {
    expect((await bloc("Quand faire le dégraissage de la hotte ?")).texte).toBe(
      "Dernière fois le 02/11/2025. À refaire depuis le 02/11/2026.",
    );
    expect((await bloc("Prochain entretien de la hotte")).titre).toBe(
      (await bloc("Quand faire le dégraissage de la hotte ?")).titre,
    );
    // « Gaz » seul parle des charges : un contrôle du gaz, non.
    expect((await bloc("Prochain contrôle du gaz")).texte).toMatch(/02\/10\/2026, non conforme, à reprendre\./);
    const tous = await bloc("Quels contrôles de sécurité sont en retard ?");
    expect(tous.texte).toMatch(/à faire ou à reprendre sur/);
    expect(tous.tableau!.lignes).toEqual(
      expect.arrayContaining([
        ["Nettoyage de la hotte et des conduits", "02/11/2025", "02/11/2026", "En retard"],
        ["Éclairage de sécurité", "—", "—", "Jamais noté"],
      ]),
    );
  });
  it("rien au registre : aucune date inventée, et rien d'une autre organisation", async () => {
    expect(await bloc("Quand a eu lieu le dernier exercice d'évacuation ?")).toMatchObject({
      titre: "Exercice d'évacuation",
      certitude: "absente",
      texte: expect.stringMatching(/^Rien n'est noté dans le registre de sécurité pour ce contrôle/),
    });
    expect((await bloc("Prochain contrôle des extincteurs", B.ctx)).certitude).toBe("absente");
    const sans = await repondre(
      { ...A.ctx, role: "staff", permissions: undefined },
      "Prochain contrôle du gaz",
      vue,
      null,
      NOW,
    );
    expect(JSON.stringify(sans)).not.toContain("02/10/2026");
  });
  it("le prix, la panne et les charges gardent leur sujet", async () => {
    expect((await bloc("Combien coûte le contrôle des extincteurs ?")).liens?.[0]?.href).not.toBe(
      "/administratif/securite",
    );
    expect((await bloc("Combien j'ai payé de gaz ce mois-ci ?")).sujet).not.toBe("documents");
  });
});
