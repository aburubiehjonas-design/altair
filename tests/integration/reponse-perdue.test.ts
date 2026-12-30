import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { CLE_ENVOI } from "@/lib/web/coupure-reseau";
import { testPng } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Réseau faible (C12-396) : l'enregistrement est passé, sa réponse s'est perdue, la personne renvoie. Une seule écriture, et la
 * réponse du premier envoi. Trouvé en rejouant chaque enregistrement d'ALTAIR à l'identique. Données fictives.
 */
const session = vi.hoisted(() => ({ s: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/server", async (o) => ({ ...(await o<typeof import("next/server")>()), after: () => {} }));
vi.mock("@/lib/auth/session", () => ({
  currentSession: async () => session.s,
  requirePage: async () => session.s,
  refusPrenom: async () => null,
  requestMeta: async () => ({ ip: null, userAgent: null }),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "altair.test" }),
  cookies: async () => ({ get: () => undefined }),
}));
import { grantAccessAction, uploadFileAction } from "@/app/(app)/equipe/space-actions";
import { createHaccpShareAction } from "@/app/(app)/haccp/controleur/actions";
import { addLabDocAction, saveLabContractAction } from "@/app/(app)/haccp/laboratoire/actions";
import { saveContractAction } from "@/app/(app)/haccp/nuisibles/actions";
import { addPassAction } from "@/app/(app)/rh/transports/actions";
import { createRhShareAction } from "@/app/(app)/rh/controle/actions";
import { todayParis } from "@/lib/web/scope";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, employe: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reponse");
  session.s = { ctx: A.ctx, org: A.org, user: { id: A.ctx.userId, displayName: "Direction", email: "d@exemple.test" } };
  const co = await createCompany(A.ctx, { legalName: "Réponse SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Salle" })).id;
  const e = {
    establishmentId: est,
    team: "salle",
    firstName: "Lou",
    birthName: "Martin",
    lastName: "Martin",
    email: "lou@exemple.test",
  };
  employe = (await createEmployee(A.ctx, e as never)).id;
});
afterAll(async () => {
  await pool.end();
});

const image = () => new File([new Uint8Array(testPng())], "photo.png", { type: "image/png" });
type Etat = { status: string; message: string | null };
/** Le même formulaire envoyé deux fois avec la même clé, comme le fait l'écran après une réponse perdue. */
async function deuxFois(action: (p: never, f: FormData) => Promise<Etat>, champs: Record<string, string | File>) {
  const cle = randomUUID();
  const envoyer = () => {
    const f = new FormData();
    for (const [k, v] of Object.entries(champs)) f.set(k, v);
    f.set(CLE_ENVOI, cle);
    return withTenant(A.org.id, () => action({ status: "idle", message: null } as never, f));
  };
  const premier = await envoyer();
  expect(premier.status, premier.message ?? "").toBe("success");
  expect(await envoyer()).toEqual(premier);
}
const lignes = async (
  t:
    | typeof schema.employeeFiles
    | typeof schema.accountInvites
    | typeof schema.inspectionShares
    | typeof schema.labDocuments
    | typeof schema.employeeTransportPasses
    | typeof schema.pestControlContracts,
) => (await db.select({ n: count() }).from(t))[0]!.n;

describe("Réponse perdue, même saisie renvoyée : un seul enregistrement", () => {
  it("document rangé dans le dossier d'un salarié", async () => {
    await deuxFois(uploadFileAction, { employeeId: employe, category: "autre", title: "Attestation", file: image() });
    expect(await lignes(schema.employeeFiles)).toBe(1);
  });

  it("titre de transport d'un salarié", async () => {
    const mois = todayParis().slice(0, 8);
    await deuxFois(addPassAction, {
      employeeId: employe,
      kind: "navigo_mois",
      amount: "90",
      coverStart: `${mois}01`,
      coverEnd: `${mois}28`,
    });
    expect(await lignes(schema.employeeTransportPasses)).toBe(1);
  });

  it("accès ouvert à un salarié : un seul lien d'invitation, le premier reste bon", async () => {
    await deuxFois(grantAccessAction, { employeeId: employe, parts: "planning", shown: "" });
    expect(await lignes(schema.accountInvites)).toBe(1);
  });

  it("liens de contrôle HACCP et RH", async () => {
    const jour = todayParis();
    const commun = { establishmentId: est, from: jour, to: jour, hours: "24", label: "" };
    await deuxFois(createHaccpShareAction, commun);
    expect(await lignes(schema.inspectionShares)).toBe(1);
    await deuxFois(createRhShareAction, {
      ...commun,
      from: jour.slice(0, 7),
      to: jour.slice(0, 7),
      inspector: "urssaf",
    });
    expect(await lignes(schema.inspectionShares)).toBe(2);
  });

  it("contrat et pièces du laboratoire, contrat des nuisibles", async () => {
    await deuxFois(saveLabContractAction, { establishmentId: est, id: "", providerName: "Labo fictif", doc: image() });
    expect(await lignes(schema.labDocuments)).toBe(1);
    const [c] = await db.select().from(schema.labContracts).where(eq(schema.labContracts.establishmentId, est));
    await deuxFois(addLabDocAction, { kind: "contrat", targetId: c!.id, doc: image() });
    expect(await lignes(schema.labDocuments)).toBe(2);
    await deuxFois(saveContractAction, { establishmentId: est, id: "", providerName: "Nuisibles fictifs" });
    expect(await lignes(schema.pestControlContracts)).toBe(1);
  });
});
