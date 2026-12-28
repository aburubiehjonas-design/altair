/** Audit 360°, chantier 06, tours 156 à 158 : date déjà passée dite partout, questions sur le registre. Données fictives. */
import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FormState } from "@/components/ui/action-form";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { constatDit } from "@/lib/ialtair/constats";
import { regleSecurite } from "@/lib/ialtair/securite-regles";
import { normaliser } from "@/lib/ialtair/texte";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { materielDemande } from "@/lib/services/steering/ialtair-materiel";
import { preventionDemandee } from "@/lib/services/steering/ialtair-prevention";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let ctx: AccessContext;
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => ({ ctx, org: { id: ctx.organizationId, visibleModules: null, packs: [] } }),
}));
const actions = await import("@/app/(app)/administratif/securite/actions");

const T = todayParis();
let establishmentId: string, employeeId: string;
const envoyer = async (action: (p: FormState, f: FormData) => Promise<FormState>, champs: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(champs)) f.set(k, v);
  const r = await action({ status: "idle" } as FormState, f);
  expect(r.status, r.message ?? "").toBe("success");
  return r.message;
};

beforeAll(async () => {
  await resetTestDatabase();
  ctx = (await makeTenant("Tours156")).ctx;
  const co = await createCompany(ctx, { legalName: "Tours SAS" });
  establishmentId = (await createEstablishment(ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  employeeId = (
    await createEmployee(ctx, {
      establishmentId,
      team: "Salle",
      firstName: "Noa",
      birthName: "Fictif",
      lastName: "Fictif",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("C06-362 : une année mal tapée se dit aussi pour un équipement, une attestation et une formation corrigée", () => {
  const PASSEE = /prochaine date est déjà passée .* vérifiez l'année/;

  it("équipement remis puis corrigé", async () => {
    const remis = { establishmentId, employeeId, topic: "tablier" };
    const vieux = { performedOn: "2016-12-20", nextDueOn: "2017-12-20" };
    expect(await envoyer(actions.addGearAction, { ...remis, performedOn: T })).toBe("Équipement noté.");
    expect(await envoyer(actions.addGearAction, { ...remis, topic: "lunettes", ...vieux })).toMatch(PASSEE);
    const R = schema.registerEntries;
    const [row] = await db.select().from(R).where(eq(R.topic, "lunettes"));
    const suite = { ...remis, id: row!.id, topic: "lunettes", performedOn: T };
    expect(await envoyer(actions.correctGearAction, { ...suite, nextDueOn: addDays(T, 300) })).toBe(
      "Équipement corrigé. L'ancienne ligne reste au registre, annulée.",
    );
  });

  it("attestation de vigilance", async () => {
    const { id: supplierId } = await createSupplier(ctx, { name: "Ménage Fictif" });
    const noter = (performedOn: string) =>
      envoyer(actions.addVigilanceAction, { establishmentId, supplierId, performedOn });
    expect(await noter("2016-12-20")).toMatch(PASSEE);
    expect(await noter(T)).toBe("Attestation notée.");
  });

  it("formation corrigée", async () => {
    const f = { establishmentId, employeeId, category: "sst", doneOn: T };
    await envoyer(actions.addTrainingAction, f);
    const [t] = await db.select().from(schema.employeeTrainings).orderBy(desc(schema.employeeTrainings.createdAt));
    const id = t!.id;
    expect(await envoyer(actions.correctTrainingAction, { ...f, id, doneOn: "2016-12-20" })).toMatch(PASSEE);
    expect(await envoyer(actions.correctTrainingAction, { ...f, id, doneOn: addDays(T, -3) })).toBe(
      "Formation corrigée.",
    );
  });
});

describe("C06-363 : les questions sur le registre ont leur réponse, et non les ventes ou la conservation des aliments", () => {
  const titre = (q: string) => regleSecurite(normaliser(q))?.titre ?? null;
  it.each([
    ["Le rapport de l'électricien dit non conforme", "Un rapport non conforme"],
    ["La commission a mis des réserves", "Un rapport non conforme"],
    ["J'ai mis la mauvaise date sur un contrôle", "Corriger un contrôle ou un exercice"],
    ["Combien de temps on garde les accidents ?", "Garder les accidents notés"],
    ["Combien de temps garder le registre des accidents ?", "Garder les accidents notés"],
    ["On n'a pas de gaz, comment l'enlever ?", "Pas de gaz ou pas de hotte ici"],
    ["Les issues de secours doivent faire quelle largeur ?", "La largeur des sorties"],
    // Un relevé d'hygiène a sa propre réponse depuis le tour 159 (C06-367).
    ["J'ai mis la mauvaise date sur le contrôle de température", "Corriger un relevé de température"],
    // Ces phrases gardent leur réponse d'avant.
    ["Combien de temps garder un poulet cuit ?", null],
    ["Combien de sorties d'argent ce mois ?", null],
    ["Le technicien a une réservation", null],
    ["Combien de temps garder le registre de sécurité ?", "Combien de temps garder le registre de sécurité"],
  ])("%s", (question, attendu) => {
    expect(titre(question)).toBe(attendu);
  });

  it("une vraie coupure de gaz garde ses consignes", () => {
    expect(constatDit(normaliser("On n'a plus de gaz ce soir"))?.titre).toBe("Plus de gaz en cuisine");
    expect(constatDit(normaliser("On n'a pas de gaz, comment l'enlever ?"))).toBeNull();
  });

  it("équipements portés et formations de secouriste : ce qui est noté", () => {
    const quoi = (q: string) => materielDemande(normaliser(q))?.quoi ?? null;
    expect(quoi("Qui a des chaussures de sécurité ?")).toBe("remis");
    expect(quoi("Est-ce que tout le monde a ses gants anti-coupure ?")).toBe("remis");
    expect(quoi("Il manque des gants")).toBeNull();
    for (const q of ["La formation SST de qui expire bientôt ?", "Qui doit repasser son SST ?"]) {
      expect(titre(q)).toBeNull();
      expect(preventionDemandee(normaliser(q))).toBe("formations");
    }
    expect(preventionDemandee(normaliser("Qui est secouriste ?"))).toBe("secouristes");
  });
});
