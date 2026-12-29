import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  createCompany,
  createEstablishment,
  updateCompany,
  updateEstablishment,
} from "@/lib/services/account/structure";
import { getEmployer, updateEmployer } from "@/lib/services/team/hr-documents";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { listMembers, updateMember } from "@/lib/services/account/members";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° du 23/12/2026, chantier 07 (Réglages), C07-017 et 018 : deux personnes sur la même fiche, accès inchangé.
let A: Awaited<ReturnType<typeof makeTenant>>;
let company: string, paris: string;
const sauf = (all: object, ...touched: string[]) => new Set(Object.keys(all).filter((k) => !touched.includes(k)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("DeuxPersonnes");
  company = (await createCompany(A.ctx, { legalName: "Une SAS" })).id;
  paris = (await createEstablishment(A.ctx, { companyId: company, name: "Paris" })).id;
});
afterAll(() => pool.end());

describe("C07-017 : la seconde personne ne défait plus la première", () => {
  it("fiche du restaurant : téléphone de l'une et e-mail de l'autre, enregistrés ensemble", async () => {
    const ouverte = { name: "Paris", contactPhone: "", contactEmail: "", city: "" };
    await Promise.all([
      updateEstablishment(
        A.ctx,
        paris,
        { ...ouverte, contactPhone: "0102030405" },
        undefined,
        sauf(ouverte, "contactPhone"),
      ),
      updateEstablishment(
        A.ctx,
        paris,
        { ...ouverte, contactEmail: "a@b.fr" },
        undefined,
        sauf(ouverte, "contactEmail"),
      ),
    ]);
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, paris));
    expect([e!.contactPhone, e!.contactEmail]).toEqual([expect.stringContaining("1"), "a@b.fr"]);
  });

  it("code postal impossible refusé, l'ancien laissé tel quel ne bloque pas (C07-253)", async () => {
    for (const postalCode of ["-5", "abc", "12,345"]) {
      await expect(updateEstablishment(A.ctx, paris, { name: "Paris", postalCode })).rejects.toThrow(/Code postal/);
      await expect(createEstablishment(A.ctx, { companyId: company, name: "Lyon", postalCode })).rejects.toThrow(
        /Code postal/,
      );
      await expect(updateEmployer(A.ctx, paris, { postalCode })).rejects.toThrow(/Code postal/);
    }
    await db.update(schema.establishments).set({ postalCode: "abc" }).where(eq(schema.establishments.id, paris));
    await updateEstablishment(A.ctx, paris, { name: "Paris", postalCode: "abc" });
    expect((await updateEstablishment(A.ctx, paris, { name: "Paris", postalCode: "75 011" })).postalCode).toBe("75011");
    // Un restaurant à l'étranger garde son code.
    expect((await updateEstablishment(A.ctx, paris, { name: "Paris", postalCode: "SW1A 1AA" })).postalCode).toBe(
      "SW1A 1AA",
    );
    await updateEstablishment(A.ctx, paris, { name: "Paris", postalCode: "" });
  });

  it("un champ vidé exprès est bien vidé", async () => {
    const lue = { name: "Paris", contactEmail: "" };
    await updateEstablishment(A.ctx, paris, lue, undefined, new Set(["name"]));
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, paris));
    expect(e!.contactEmail).toBeNull();
  });

  it("société et mentions employeur : mêmes données, deux formulaires, rien ne se perd", async () => {
    const societe = { legalName: "Une SAS", legalForm: "", representativeName: "", representativeTitle: "" };
    const mentions = { representativeName: "", representativeTitle: "", pensionFund: "", urssaf: "" };
    await Promise.all([
      updateCompany(A.ctx, company, { ...societe, legalForm: "SAS" }, undefined, sauf(societe, "legalForm")),
      updateCompany(
        A.ctx,
        company,
        { ...societe, representativeTitle: "Gérant" },
        undefined,
        sauf(societe, "representativeTitle"),
      ),
      updateEmployer(A.ctx, paris, { ...mentions, representativeName: "TEST Fictif" }, undefined, {
        keepEstablishment: true,
        untouched: sauf(mentions, "representativeName"),
      }),
      updateEmployer(A.ctx, paris, { ...mentions, pensionFund: "Caisse fictive" }, undefined, {
        keepEstablishment: true,
        untouched: sauf(mentions, "pensionFund"),
      }),
    ]);
    const { employer } = await getEmployer(A.ctx, paris);
    expect(employer).toMatchObject({
      legalForm: "SAS",
      representativeTitle: "Gérant",
      representativeName: "TEST Fictif",
      pensionFund: "Caisse fictive",
    });
  });
});

describe("C07-018 : enregistrer un accès sans rien changer", () => {
  it("ne ferme pas les sessions de la personne et n'écrit rien au journal", async () => {
    await inviteMember(A.ctx, {
      name: "Lea Fictive",
      email: "lea@test.fr",
      role: "chef",
      allEstablishments: false,
      establishmentIds: [paris],
    });
    const m = (await listMembers(A.ctx)).find((x) => x.email === "lea@test.fr")!;
    const updates = () =>
      db
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entityId, m.id), eq(schema.auditLog.action, "member.update")));
    const same = { role: "chef" as const, allEstablishments: false, establishmentIds: [paris] };
    expect(await updateMember(A.ctx, m.id, same)).toBe(false);
    expect(await updates()).toHaveLength(0);
    expect(await updateMember(A.ctx, m.id, { ...same, role: "manager" })).toBe(true);
    expect(await updates()).toHaveLength(1);
  });
});
