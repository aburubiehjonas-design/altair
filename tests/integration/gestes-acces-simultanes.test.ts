import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { inviteMember, memberResetLink, resendInvite } from "@/lib/services/account/members-invitations";
import { listMembers, removeMember } from "@/lib/services/account/members";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveMailSettings } from "@/lib/services/core/mail";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import { createCustomer, setConsent, updateCustomer } from "@/lib/services/reservations/customers";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess, revokeEmployeeAccess } from "@/lib/services/team/employee-acces";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { requestSignature } from "@/lib/services/team/signatures";
import { addContract, correctContract, deleteContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { setEmployeeArchived } from "@/lib/services/team/team-depart";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Tour 49 de la cybersécurité (C13-130 à C13-132) : deux personnes font deux gestes contraires sur la même fiche, au même
// instant. Le second voit le résultat du premier. Données fictives, aucun envoi.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** `premier` écrit et reste en cours ; `second` part pendant ce temps, puis le premier est validé. */
async function pendant(premier: (tx: Tx) => Promise<unknown>, second: () => Promise<unknown>) {
  let suite: Promise<PromiseSettledResult<unknown>[]> | null = null;
  await db.transaction(async (tx) => {
    await premier(tx);
    suite = Promise.allSettled([second()]);
    await new Promise((r) => setTimeout(r, 400));
  });
  return (await suite!)[0]!;
}
const refus = (r: PromiseSettledResult<unknown>) => (r.status === "rejected" ? (r.reason as Error).message : "accepté");

const contrat = {
  kind: "cdi",
  startDate: "2026-01-05",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "12,5",
};
const salarie = async (prenom: string, extra: object = {}) =>
  (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: prenom,
      birthName: "Fictif",
      lastName: "Fictif",
      email: `${prenom.toLowerCase().replace("é", "e")}@test.local`,
      ...extra,
    } as Parameters<typeof createEmployee>[1])
  ).id;
const contratDe = async (id: string) =>
  (await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, id)))[0];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Gestes contraires");
  const co = await createCompany(A.ctx, { legalName: "Gestes contraires SAS", legalForm: "SAS", siren: "123456782" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
  await updateEmployer(A.ctx, est, {
    representativeName: "Alex Exemple",
    representativeTitle: "Gérant",
    siret: "123 456 789 00007",
    addressLine: "1 rue Exemple",
    postalCode: "75000",
    city: "Paris",
  });
  await saveMailSettings(
    A.ctx,
    { address: "resto@gmail.com", senderName: "Fictif", appPassword: "abcdabcdabcdabcd" },
    "https://altair.test",
  );
});
afterAll(async () => {
  await pool.end();
});

describe("accès (C13-130)", () => {
  it("accès donné puis retiré au même instant : la personne n'entre plus", async () => {
    const id = await salarie("Noa");
    await grantEmployeeAccess(A.ctx, id);
    await revokeEmployeeAccess(A.ctx, id);
    const r = await pendant(
      (tx) => grantEmployeeAccess(A.ctx, id, tx as unknown as DB),
      () => revokeEmployeeAccess(A.ctx, id),
    );
    expect(r.status).toBe("fulfilled");
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
    const M = schema.memberships;
    expect(await db.select().from(M).where(eq(M.userId, e!.userId!))).toEqual([]);
  });

  it("salarié sorti des effectifs pendant qu'on lui donne un accès : refusé", async () => {
    const id = await salarie("Sacha");
    const r = await pendant(
      (tx) => setEmployeeArchived(A.ctx, id, true, tx as unknown as DB),
      () => grantEmployeeAccess(A.ctx, id),
    );
    expect(refus(r)).toContain("a quitté l'entreprise");
  });

  it("membre retiré pendant qu'un collègue lui renvoie un lien : aucun lien ne reste ouvert", async () => {
    const invite = async (nom: string, connecte: boolean) => {
      const email = `${nom.toLowerCase()}@test.local`;
      const r = await inviteMember(A.ctx, { name: nom, email, role: "manager", allEstablishments: true });
      if (connecte) await acceptInvite(r.token!, "UnTresBonMotDePasse-42", { ip: "203.0.113.9", userAgent: "vitest" });
      return (await listMembers(A.ctx)).find((m) => m.email === email)!.id;
    };
    const jamais = await invite("Jamais", false),
      ancien = await invite("Ancien", true);
    for (const [id, lien] of [
      [jamais, resendInvite],
      [ancien, memberResetLink],
    ] as const) {
      const [m] = await db.select().from(schema.memberships).where(eq(schema.memberships.id, id));
      const r = await pendant(
        (tx) => removeMember(A.ctx, id, tx as unknown as DB),
        () => lien(A.ctx, id),
      );
      expect(refus(r)).toContain("Membre introuvable");
      const I = schema.accountInvites;
      expect(
        await db
          .select()
          .from(I)
          .where(and(eq(I.userId, m!.userId), isNull(I.usedAt))),
      ).toEqual([]);
    }
  });
});

describe("client effacé (C13-131)", () => {
  it("un collègue enregistre la fiche au même instant : rien ne revient", async () => {
    for (const geste of [
      (id: string) => updateCustomer(A.ctx, id, { firstName: "Camille", lastName: "Fictive", phone: "06 00 00 00 21" }),
      (id: string) => setConsent(A.ctx, id, { email: false, sms: true, source: "oral" }),
    ]) {
      const c = await createCustomer(A.ctx, { firstName: "Camille", lastName: "Fictive", phone: "06 00 00 00 21" });
      const r = await pendant(
        (tx) => anonymizeCustomer(A.ctx, c.id, new Date(), tx as unknown as DB),
        () => geste(c.id),
      );
      expect(refus(r)).toContain("fusionnée ou effacée");
      const [row] = await db.select().from(schema.customers).where(eq(schema.customers.id, c.id));
      expect([row!.phone, row!.lastName === "Fictive", row!.consentSms]).toEqual([null, false, false]);
    }
  });
});

describe("contrat (C13-132)", () => {
  it("signé pendant qu'un responsable le supprime ou le corrige : il reste tel quel", async () => {
    for (const [nom, geste] of [
      ["Lina", (id: string) => deleteContract(A.ctx, id, "saisi en double")],
      ["Milo", (id: string) => correctContract(A.ctx, id, { ...contrat, position: "Chef", reason: "erreur" } as never)],
    ] as const) {
      const id = await salarie(nom, {
        birthDate: "1995-03-01",
        addressLine: "2 rue Fictive",
        postalCode: "75000",
        city: "Paris",
        contract: contrat,
      });
      const c = (await contratDe(id))!;
      const s = await requestSignature(A.ctx, id, "contrat", c.id);
      const S = schema.signatureRequests;
      const r = await pendant(
        (tx) => tx.update(S).set({ status: "signe", signedAt: new Date() }).where(eq(S.id, s.id)),
        () => geste(c.id),
      );
      expect(refus(r)).toContain("signé");
      expect((await contratDe(id))?.position).toBe("Serveur");
    }
  });

  it("contrat ajouté pendant une sortie des effectifs : la sortie est refusée", async () => {
    const id = await salarie("Zoé");
    const r = await pendant(
      (tx) => addContract(A.ctx, id, contrat as Parameters<typeof addContract>[2], tx as unknown as DB),
      () => setEmployeeArchived(A.ctx, id, true),
    );
    expect(refus(r)).toContain("Un contrat est encore en cours");
    const autre = await salarie("Eden");
    const r2 = await pendant(
      (tx) => setEmployeeArchived(A.ctx, autre, true, tx as unknown as DB),
      () => addContract(A.ctx, autre, contrat as Parameters<typeof addContract>[2]),
    );
    expect(refus(r2)).toContain("sorti des effectifs");
  });
});
