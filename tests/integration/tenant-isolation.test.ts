import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { loadAccessContext } from "@/lib/services/core/access";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { acceptInvite, inviteInfo } from "@/lib/services/team/employee-invitations";
import { employeeAccess, grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { listMembers } from "@/lib/services/account/members";
import { requestPasswordReset } from "@/lib/services/account/password-reset";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { getSalesMetrics } from "@/lib/services/steering/reporting-ventes";
import { doubleCountFlags } from "@/lib/services/finance/expenses";
import {
  deletePayrollParameterVersion,
  getPayrollParameters,
  payrollCostInputs,
  payrollOverlapFlags,
  savePayrollParameters,
} from "@/lib/services/team/payroll-cost";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { getPurchaseControl, savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { archiveOffer, saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { listOffers } from "@/lib/services/purchasing/supplier-offers-lecture";
import { offerComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { cancelTransfer, createTransfer, getTransfer, listTransfers } from "@/lib/services/purchasing/stock-transfers";
import { addDocument, updateDocumentDetailed } from "@/lib/services/finance/business-docs";
import { getDocument, readDocumentFile } from "@/lib/services/finance/business-docs-lecture";
import { planVaultExport } from "@/lib/services/finance/business-docs-export";
import { PrivacyError } from "@/lib/services/compliance/privacy-commun";
import { createPrivacyRequest, listPrivacyRequests, updatePrivacyRequest } from "@/lib/services/compliance/privacy";
import { exportCustomerData } from "@/lib/services/compliance/privacy-export-client";
import { exportEmployeeData } from "@/lib/services/compliance/privacy-export-salarie";
import { createCustomer } from "@/lib/services/reservations/customers";
import {
  complianceOverview,
  getRegulatoryProfile,
  hrComplianceAlerts,
  hrComplianceRows,
  saveRegulatoryProfile,
  setComplianceItem,
} from "@/lib/services/compliance/compliance";
import { recordDpae } from "@/lib/services/team/team-contrats";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. A : organisation malveillante ; B : vrai restaurant.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estB: string;
const META = { ip: "203.0.113.77", userAgent: "vitest" };
const PW = "UnTresBonMotDePasse-42";

const userByEmail = async (email: string) =>
  (await db.select().from(schema.users).where(eq(schema.users.email, email)))[0]!;
const membershipIn = async (userId: string, organizationId: string) =>
  (
    await db
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.organizationId, organizationId)))
  )[0] ?? null;
const employee = (ctx: typeof A.ctx, establishmentId: string, firstName: string, email: string) =>
  createEmployee(ctx, { establishmentId, team: "Cuisine", firstName, birthName: "Exemple", email }).then((r) => r.id);
const connectMail = (organizationId: string) =>
  db.insert(schema.integrationConnections).values({
    organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: {
      address: `boite-${organizationId.slice(0, 6)}@example.com`,
      senderName: "Boîte",
      appUrl: "https://altair.example",
    },
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Pirate");
  B = await makeTenant("Restaurant");
  estA = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Pirate SAS" })).id,
      name: "Pirate",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Restaurant SAS" })).id,
      name: "Restaurant",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("isolement des comptes entre organisations", () => {
  it("accès salarié : un compte créé (et pris en main) par A n'est jamais rattaché à B", async () => {
    // A crée la fiche avec l'adresse du chef de B, ouvre l'accès et choisit lui-même le mot de passe.
    const g = await grantEmployeeAccess(A.ctx, await employee(A.ctx, estA, "Faux", "chef@restaurant-b.test"));
    await acceptInvite(g.token!, PW, META);
    // B ouvre ensuite l'accès de son vrai chef avec la même adresse : refus, aucun accès à B pour ce compte.
    const chefB = await employee(B.ctx, estB, "Chef", "chef@restaurant-b.test");
    await expect(grantEmployeeAccess(B.ctx, chefB)).rejects.toThrow(/autre organisation/);
    const u = await userByEmail("chef@restaurant-b.test");
    expect(await membershipIn(u.id, B.org.id)).toBeNull();
    expect(await loadAccessContext(u.id, B.org.id)).toBeNull();
    expect((await db.select().from(schema.employees).where(eq(schema.employees.id, chefB)))[0]!.userId).toBeNull();
  });

  it("membres : un compte créé par A via son lien d'invitation n'entre pas dans B", async () => {
    const r = await inviteMember(A.ctx, {
      name: "Gérant",
      email: "gerant@restaurant-b.test",
      role: "viewer",
      allEstablishments: true,
    });
    await acceptInvite(r.token!, PW, META);
    await expect(
      inviteMember(B.ctx, {
        name: "Gérant",
        email: "gerant@restaurant-b.test",
        role: "admin",
        allEstablishments: true,
      }),
    ).rejects.toThrow(/autre organisation/);
    const u = await userByEmail("gerant@restaurant-b.test");
    expect(await membershipIn(u.id, B.org.id)).toBeNull();
    expect(await loadAccessContext(u.id, B.org.id)).toBeNull();
  });

  it("A ne rattache pas le compte du propriétaire de B (ni comme membre, ni comme salarié)", async () => {
    const owner = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, B.userId))
      .then((r) => r[0]!);
    await db
      .update(schema.users)
      .set({ lastLoginAt: new Date(), totpEnabledAt: new Date() })
      .where(eq(schema.users.id, owner.id));
    await expect(
      inviteMember(A.ctx, { name: "Victime", email: owner.email, role: "viewer", allEstablishments: true }),
    ).rejects.toThrow(/autre organisation/);
    const fake = await employee(A.ctx, estA, "Victime", owner.email);
    await expect(grantEmployeeAccess(A.ctx, fake)).rejects.toThrow(/autre organisation/);
    expect(await membershipIn(owner.id, A.org.id)).toBeNull();
    // Rien n'est révélé à A : la fiche n'est reliée à aucun compte.
    expect(await employeeAccess(A.ctx, fake)).toMatchObject({ linked: false });
  });

  it("l'invitation en attente de B reste valable après une tentative de A", async () => {
    const r = await inviteMember(B.ctx, {
      name: "Nouveau",
      email: "nouveau@restaurant-b.test",
      role: "manager",
      allEstablishments: true,
    });
    await expect(
      inviteMember(A.ctx, {
        name: "Nouveau",
        email: "nouveau@restaurant-b.test",
        role: "viewer",
        allEstablishments: true,
      }),
    ).rejects.toThrow(/autre organisation/);
    const fake = await employee(A.ctx, estA, "Nouveau", "nouveau@restaurant-b.test");
    await expect(grantEmployeeAccess(A.ctx, fake)).rejects.toThrow(/autre organisation/);
    expect(await inviteInfo(r.token!)).toMatchObject({ email: "nouveau@restaurant-b.test" });
    expect((await acceptInvite(r.token!, PW, META)).ok).toBe(true);
  });

  it("mot de passe oublié : jamais envoyé par la boîte d'une autre organisation que la sienne", async () => {
    await connectMail(A.org.id);
    // Compte partagé d'avant la règle (donnée existante) : membre de B (sans boîte) et ajouté dans A (boîte connectée).
    const victim = await userByEmail("nouveau@restaurant-b.test");
    await db.insert(schema.memberships).values({ userId: victim.id, organizationId: A.org.id, role: "viewer" });
    expect(await requestPasswordReset(victim.email, META)).toEqual({ ok: true, sent: false });
    // Propriétaire de B ajouté dans A : sa boîte serait celle de B (non configurée), jamais celle de A.
    const owner = (await db.select().from(schema.users).where(eq(schema.users.id, B.userId)))[0]!;
    await db.insert(schema.memberships).values({ userId: owner.id, organizationId: A.org.id, role: "viewer" });
    expect(await requestPasswordReset(owner.email, META)).toEqual({ ok: true, sent: false });
    const outboxA = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, A.org.id));
    expect(outboxA.filter((m) => m.toEmail === victim.email || m.toEmail === owner.email)).toHaveLength(0);
    const resets = await db
      .select()
      .from(schema.accountInvites)
      .where(and(eq(schema.accountInvites.organizationId, A.org.id), eq(schema.accountInvites.purpose, "reset")));
    expect(resets).toHaveLength(0);
    // Une fois la boîte de B connectée, le lien du propriétaire part par celle de B.
    await connectMail(B.org.id);
    expect(await requestPasswordReset(owner.email, META)).toMatchObject({ sent: true, organizationId: B.org.id });
  });

  it("A ne voit ni la dernière connexion ni la double authentification d'un compte partagé créé par B", async () => {
    const owner = (await db.select().from(schema.users).where(eq(schema.users.id, B.userId)))[0]!;
    const seenByA = (await listMembers(A.ctx)).find((m) => m.userId === owner.id)!;
    expect(seenByA).toMatchObject({
      hidden: true,
      lastLoginAt: null,
      mfa: false,
      mfaAt: null,
      disabledAt: null,
      shared: true,
    });
    // B, qui a créé le compte, les voit toujours.
    const seenByB = (await listMembers(B.ctx)).find((m) => m.userId === owner.id)!;
    expect(seenByB.lastLoginAt).not.toBeNull();
    expect(seenByB.mfa).toBe(true);
    // Fiche salarié de A reliée à ce compte (donnée existante) : rien sur sa connexion.
    const fake = await employee(A.ctx, estA, "Patron", `relie-${owner.email}`);
    await db.update(schema.employees).set({ userId: owner.id }).where(eq(schema.employees.id, fake));
    expect(await employeeAccess(A.ctx, fake)).toMatchObject({ linked: true, shared: true, lastLoginAt: null });
  });
});

describe("isolement des indicateurs financiers (v0.81)", () => {
  it("A ne lit ni le résultat estimé, ni les indicateurs de ventes, ni les doubles comptages de B", async () => {
    const nov = { from: "2026-11-01", to: "2026-11-30" };
    await expect(getOperatingResult(A.ctx, [estB], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getSalesMetrics(A.ctx, [estB], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(doubleCountFlags(A.ctx, [estA, estB], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect((await getOperatingResult(A.ctx, [estA], nov)).revenueHt.value).toBeNull();
  });
});

describe("isolement de la masse salariale estimée (v0.82)", () => {
  it("A ne lit ni ne modifie les paramètres de masse salariale de B, ni ses recoupements de charges de personnel", async () => {
    const nov = { from: "2026-11-01", to: "2026-11-30" };
    await savePayrollParameters(B.ctx, {
      establishmentId: estB,
      effectiveFrom: "2026-01-01",
      employerChargePct: "40",
      sourceNote: "Taux fictif de B",
    });
    await expect(getPayrollParameters(A.ctx, estB)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      savePayrollParameters(A.ctx, { establishmentId: estB, effectiveFrom: "2026-01-01", employerChargePct: "0" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    const [v] = await getPayrollParameters(B.ctx, estB);
    await expect(deletePayrollParameterVersion(A.ctx, { id: v!.id, reason: "attaque" })).rejects.toThrow(/introuvable/);
    await expect(payrollOverlapFlags(A.ctx, [estB], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    // Les entrées internes filtrent l'organisation : même appelées avec l'id de B, elles ne renvoient rien à A.
    expect(await payrollCostInputs(A.ctx, [estB], nov)).toMatchObject({ days: [], versions: [] });
    expect((await getPayrollParameters(B.ctx, estB))[0]!.employerChargePct).toBe("40.00");
  });
});

describe("achats rentables (v0.85) : seuils, offres et transferts d'une autre organisation", () => {
  it("A ne lit ni ne modifie les réglages, offres et transferts de B", async () => {
    const estB2 = (
      await createEstablishment(B.ctx, {
        companyId: (await createCompany(B.ctx, { legalName: "Restaurant Deux SAS" })).id,
        name: "Restaurant 2",
      })
    ).id;
    const supB = (await createSupplier(B.ctx, { name: "Fournisseur B" })).id;
    const itemB = (await createProduct(B.ctx, { name: "Huile B", unit: "L", category: "food", catalogPriceHt: "4,00" }))
      .id;
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceDate: "2026-10-01" })
      .where(eq(schema.purchaseItems.id, itemB));
    await savePurchaseControl(B.ctx, { establishmentId: estB, riseThresholdPct: "12" });
    const offerB = (
      await saveOffer(B.ctx, { itemId: itemB, supplierId: supB, priceHt: "20", contentQuantity: "5", contentUnit: "L" })
    ).id;
    const trB = (
      await createTransfer(B.ctx, {
        fromEstablishmentId: estB,
        toEstablishmentId: estB2,
        transferDate: "2026-11-15",
        allowBeyondStock: true,
        lines: [{ itemId: itemB, quantity: "2", unit: "L" }],
      })
    ).id;

    const supA = (await createSupplier(A.ctx, { name: "Fournisseur A" })).id;
    const itemA = (await createProduct(A.ctx, { name: "Huile A", unit: "L", category: "food" })).id;
    await expect(getPurchaseControl(A.ctx, estB)).rejects.toThrow();
    await expect(savePurchaseControl(A.ctx, { establishmentId: estB, riseThresholdPct: "99" })).rejects.toThrow();
    expect((await getPurchaseControl(A.ctx, null)).effective.origin.riseThresholdPct).toBe("cahier_des_charges");
    expect(await listOffers(A.ctx, { itemId: itemB })).toEqual([]);
    expect(await listOffers(A.ctx, { supplierId: supB })).toEqual([]);
    expect(await offerComparison(A.ctx, itemB)).toBeNull();
    await expect(
      saveOffer(A.ctx, {
        id: offerB,
        itemId: itemA,
        supplierId: supA,
        priceHt: "1",
        contentQuantity: "1",
        contentUnit: "L",
      }),
    ).rejects.toThrow(/introuvable/);
    await expect(
      saveOffer(A.ctx, { itemId: itemB, supplierId: supA, priceHt: "1", contentQuantity: "1", contentUnit: "L" }),
    ).rejects.toThrow(/Produit introuvable/);
    await expect(archiveOffer(A.ctx, offerB)).rejects.toThrow(/introuvable/);
    expect(await getTransfer(A.ctx, trB)).toBeNull();
    expect(await listTransfers(A.ctx, [estB, estB2])).toEqual([]);
    await expect(cancelTransfer(A.ctx, trB, "sabotage")).rejects.toThrow(/introuvable/);
    await expect(
      createTransfer(A.ctx, {
        fromEstablishmentId: estA,
        toEstablishmentId: estB,
        transferDate: "2026-11-15",
        allowBeyondStock: true,
        lines: [{ itemId: itemA, quantity: "1", unit: "L" }],
      }),
    ).rejects.toThrow();
    await expect(
      createTransfer(A.ctx, {
        fromEstablishmentId: estB,
        toEstablishmentId: estB2,
        transferDate: "2026-11-15",
        allowBeyondStock: true,
        lines: [{ itemId: itemB, quantity: "1", unit: "L" }],
      }),
    ).rejects.toThrow();

    // Rien n'a bougé chez B.
    expect((await getPurchaseControl(B.ctx, estB)).effective.riseThresholdPct).toBe("12");
    expect((await listOffers(B.ctx, { itemId: itemB })).map((o) => o.offer.archivedAt)).toEqual([null]);
    expect((await getTransfer(B.ctx, trB))!.transfer.cancelledAt).toBeNull();
    for (const t of [
      schema.purchaseControlSettings,
      schema.supplierOffers,
      schema.stockTransfers,
      schema.stockTransferLines,
    ]) {
      expect(await db.select().from(t).where(eq(t.organizationId, A.org.id))).toHaveLength(0);
    }
  });
});

describe("conformité (v0.86)", () => {
  it("A ne lit ni ne modifie le profil, le suivi des obligations, les données RH ni la DPAE de B", async () => {
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    await saveRegulatoryProfile(B.ctx, estB, { terrace: "oui", headcountDeclared: "6" });
    const docB = await addDocument(
      B.ctx,
      { establishmentId: estB, category: "controle", title: "Rapport B (fictif)" },
      null,
    );
    await setComplianceItem(B.ctx, {
      establishmentId: estB,
      obligationCode: "SEC-VERIFICATIONS",
      status: "verifie",
      documentId: docB,
    });
    const empB = (
      await createEmployee(B.ctx, {
        establishmentId: estB,
        team: "Salle",
        firstName: "Zoé",
        birthName: "Fictive",
        workPermitType: "Titre (fictif)",
        workPermitExpiry: "2026-01-01",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveuse",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    const contractB = (
      await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, empB))
    )[0]!.id;

    await expect(getRegulatoryProfile(A.ctx, estB)).rejects.toThrow(PermissionDeniedError);
    await expect(saveRegulatoryProfile(A.ctx, estB, { terrace: "non" })).rejects.toThrow(PermissionDeniedError);
    await expect(complianceOverview(A.ctx, [estB], today)).rejects.toThrow(PermissionDeniedError);
    await expect(
      setComplianceItem(A.ctx, {
        establishmentId: estB,
        obligationCode: "SEC-VERIFICATIONS",
        status: "non_verifiable",
      }),
    ).rejects.toThrow(PermissionDeniedError);
    // Justificatif de B rattaché à un établissement de A : refusé.
    await expect(
      setComplianceItem(A.ctx, {
        establishmentId: estA,
        obligationCode: "SEC-VERIFICATIONS",
        status: "verifie",
        documentId: docB,
      }),
    ).rejects.toThrow(/introuvable/);
    await expect(hrComplianceRows(A.ctx, [estB], today)).rejects.toThrow(PermissionDeniedError);
    await expect(hrComplianceAlerts(A.ctx, [estB], today)).rejects.toThrow(PermissionDeniedError);
    expect((await hrComplianceRows(A.ctx, [estA], today)).rows.map((r) => r.employee.id)).not.toContain(empB);
    await expect(recordDpae(A.ctx, contractB, { status: "enregistree", declaredOn: "2026-01-05" })).rejects.toThrow(
      /introuvable/,
    );

    // Rien n'a bougé chez B.
    expect((await getRegulatoryProfile(B.ctx, estB)).profile).toMatchObject({ terrace: true, headcountDeclared: 6 });
    const [o] = await complianceOverview(B.ctx, [estB], today);
    expect(o!.pending.find((r) => r.obligation.code === "SEC-VERIFICATIONS")!.state).toBe("verifie");
    expect(
      (await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.id, contractB)))[0]!
        .dpaeStatus,
    ).toBeNull();
    for (const t of [schema.establishmentRegulatoryProfiles, schema.complianceItems])
      expect(await db.select().from(t).where(eq(t.organizationId, A.org.id))).toHaveLength(0);
  });
});

describe("coffre documentaire et RGPD (v0.87)", () => {
  it("A ne lit ni les fichiers remplacés, ni le journal des téléchargements, ni le registre RGPD de B ; aucun export croisé", async () => {
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    const pdf = (t: string) => new TextEncoder().encode(`%PDF-1.4\n% ${t}\n`);
    const docB = await addDocument(
      B.ctx,
      { establishmentId: estB, category: "bail", title: "Bail B (fictif)" },
      { fileName: "bail-b.pdf", bytes: pdf("b1") },
    );
    const v = await updateDocumentDetailed(
      B.ctx,
      docB,
      { establishmentId: estB, category: "bail", title: "Bail B (fictif)" },
      { fileName: "bail-b2.pdf", bytes: pdf("b2") },
    );
    await readDocumentFile(B.ctx, docB, { versionId: v.versionId });
    const docA = await addDocument(
      A.ctx,
      { establishmentId: estA, category: "bail", title: "Bail A" },
      { fileName: "a.pdf", bytes: pdf("a") },
    );
    await expect(readDocumentFile(A.ctx, docB, { versionId: v.versionId })).rejects.toThrow(/introuvable/);
    await expect(readDocumentFile(A.ctx, docA, { versionId: v.versionId })).rejects.toThrow(/introuvable/);
    await expect(getDocument(A.ctx, docB, today)).rejects.toThrow(/introuvable/);
    expect((await getDocument(A.ctx, docA, today)).downloads).toEqual([]);
    expect(
      (await planVaultExport(A.ctx, { selection: "all", includeArchived: true, includeVersions: true })).entries.every(
        (e) => e.docId === docA,
      ),
    ).toBe(true);
    // Même contenu que B : pas de doublon signalé chez A.
    expect(
      (
        await getDocument(
          A.ctx,
          await addDocument(
            A.ctx,
            { establishmentId: estA, category: "bail", title: "Copie" },
            { fileName: "c.pdf", bytes: pdf("b2") },
          ),
          today,
        )
      ).duplicateOf,
    ).toBeNull();

    const empB = (
      await createEmployee(B.ctx, { establishmentId: estB, team: "Salle", firstName: "Rgpd", birthName: "Fictif" })
    ).id;
    const custB = (await createCustomer(B.ctx, { lastName: "Client B" })).id;
    const reqB = await createPrivacyRequest(B.ctx, {
      subjectKind: "salarie",
      employeeId: empB,
      requestType: "acces",
      channel: "email",
      receivedOn: "2026-11-02",
    });
    expect((await listPrivacyRequests(A.ctx)).map((r) => r.id)).not.toContain(reqB);
    await expect(updatePrivacyRequest(A.ctx, reqB, { status: "sans_suite" })).rejects.toThrow(PrivacyError);
    await expect(
      createPrivacyRequest(A.ctx, {
        subjectKind: "salarie",
        employeeId: empB,
        requestType: "acces",
        channel: "email",
        receivedOn: "2026-11-02",
      }),
    ).rejects.toThrow(PrivacyError);
    await expect(
      createPrivacyRequest(A.ctx, {
        subjectKind: "client",
        customerId: custB,
        requestType: "acces",
        channel: "email",
        receivedOn: "2026-11-02",
      }),
    ).rejects.toThrow(PrivacyError);
    await expect(exportEmployeeData(A.ctx, empB)).rejects.toThrow(PrivacyError);
    await expect(exportCustomerData(A.ctx, custB)).rejects.toThrow(PrivacyError);
    for (const t of [schema.businessDocumentVersions, schema.fileDownloads, schema.privacyRequests]) {
      expect((await db.select().from(t).where(eq(t.organizationId, B.org.id))).length).toBeGreaterThan(0);
    }
    expect(
      await db.select().from(schema.privacyRequests).where(eq(schema.privacyRequests.organizationId, A.org.id)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.businessDocumentVersions)
        .where(eq(schema.businessDocumentVersions.organizationId, A.org.id)),
    ).toHaveLength(0);
  });
});
