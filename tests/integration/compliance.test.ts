import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { withTenant } from "@/lib/db/tenant";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract, recordDpae } from "@/lib/services/team/team-contrats";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { getEmployee, listEmployees, personnelRegister } from "@/lib/services/team/team-lecture";
import { TeamError } from "@/lib/services/team/team-commun";
import { createShift } from "@/lib/services/team/planning";
import { addDocument, renewDocument, setDocumentArchived } from "@/lib/services/finance/business-docs";
import {
  ComplianceError,
  complianceOverview,
  getRegulatoryProfile,
  hrComplianceAlerts,
  hrComplianceRows,
  listObligations,
  revokeValidation,
  saveRegulatoryProfile,
  setComplianceItem,
  setObligationActive,
  validateObligation,
} from "@/lib/services/compliance/compliance";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { listAlerts } from "@/lib/services/core/alerts";
import { ITEM_STATE_LABEL, itemState } from "@/lib/compliance/rules";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const plus = (n: number) => new Date(Date.parse(`${T}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string, estB: string, docParis: string, docLyon: string, docB: string;
let adminUser: string;

const EXPECTED_CODES = [
  "HYG-TEMP-CONSERVATION",
  "HYG-TEMP-PRODUITS",
  "HYG-TRACABILITE",
  "HYG-HUILES-FRITURE",
  "CONSO-ALLERGENES",
  "SOC-CERTIFICAT-TRAVAIL",
  "SOC-DUREE-MAX-HCR",
  "SOC-REGISTRE-PERSONNEL",
  "SOC-DPAE",
  "SOC-AUTORISATION-TRAVAIL",
  "SOC-VISITE-INFO-PREVENTION",
  "SOC-DUERP",
  "SOC-MINEURS",
  "HYG-PMS",
  "HYG-FORMATION",
  "HYG-DECLARATION-DENREES-ANIMALES",
  "CONSO-ORIGINE-VIANDES",
  "CONSO-PRIX",
  "CONSO-EAU",
  "LIC-DEBIT-BOISSONS",
  "LIC-TERRASSE",
  "LIC-MUSIQUE",
  "SEC-REGISTRE-ERP",
  "SEC-VERIFICATIONS",
  "SEC-ACCESSIBILITE",
  "AFF-LICENCE",
  "AFF-INTERDICTION-FUMER",
  "AFF-SALARIES",
  "FIS-JUSTIFICATIFS-CAISSE",
  "FIS-CFE",
  "RGPD-VIDEOSURVEILLANCE",
  "ENV-BIODECHETS",
];
const audits = (action: string) =>
  db.select().from(schema.auditLog).where(eq(schema.auditLog.action, action)).orderBy(schema.auditLog.createdAt);
const doc = (ctx: typeof A.ctx, establishmentId: string, title: string, expiresOn: string | null) =>
  addDocument(ctx, { establishmentId, category: "controle", title, expiresOn, reminderDays: "30" }, null);
const VALID = {
  validatorName: "Me Exemple (fictif)",
  validatorQuality: "avocate (test)",
  validatedOn: T,
  sourceUrl: "https://exemple.invalid/texte",
  verifiedAt: T,
  legalDelayText: "délai fictif de test",
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Conformite");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Conformité SAS" });
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Lyon" })).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Voisin",
    })
  ).id;
  docParis = await doc(A.ctx, paris, "Contrôle extincteurs (fictif)", plus(200));
  docLyon = await doc(A.ctx, lyon, "Contrôle Lyon (fictif)", plus(200));
  docB = await doc(B.ctx, estB, "Document voisin (fictif)", null);
  adminUser = (await makeTenant("Plateforme")).userId;
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, adminUser));
});
afterAll(async () => {
  await pool.end();
});

describe("référentiel après migration", () => {
  it("32 lignes, toutes non validées et inactives, sans URL ni date de vérification", async () => {
    const rows = await listObligations(A.ctx);
    expect(rows.map((r) => r.code).sort()).toEqual([...EXPECTED_CODES].sort());
    for (const r of rows) {
      expect(r.validationStatus, r.code).toBe("non_validee");
      expect(r.active, r.code).toBe(false);
      expect(r.sourceUrl, r.code).toBeNull();
      expect(r.verifiedAt, r.code).toBeNull();
      expect(r.legalDelayText, r.code).toBeNull();
      expect(r.referenceOrigin.length, r.code).toBeGreaterThan(5);
      if (r.sourceStatus === "documentee") expect(r.sourceReference, r.code).toBeTruthy();
      else expect(r.sourceReference, r.code).toBeNull();
      expect(`${r.title} ${r.description}`.toLowerCase(), r.code).not.toMatch(/amende|sanction|€|\bjours?\b/);
    }
    expect(rows.filter((r) => r.sourceStatus === "documentee")).toHaveLength(8);
    expect(
      rows
        .filter((r) => r.hrCheck)
        .map((r) => `${r.code}:${r.hrCheck}`)
        .sort(),
    ).toEqual(["SOC-AUTORISATION-TRAVAIL:work_permit", "SOC-DPAE:dpae", "SOC-VISITE-INFO-PREVENTION:medical_visit"]);
    for (const r of rows) expect(r.applicability?.minHeadcount, r.code).toBeUndefined();
  });

  it("contraintes en base : activer sans validation, valider sans validateur, activer une source à documenter", async () => {
    const O = schema.regulatoryObligations;
    await expect(db.update(O).set({ active: true }).where(eq(O.code, "HYG-TRACABILITE"))).rejects.toThrow();
    await expect(
      db.update(O).set({ validationStatus: "validee_par_professionnel" }).where(eq(O.code, "HYG-TRACABILITE")),
    ).rejects.toThrow();
    await expect(
      db
        .update(O)
        .set({
          validationStatus: "validee_par_professionnel",
          validatorName: "X",
          validatorQuality: "Y",
          validatedOn: T,
          sourceUrl: "https://exemple.invalid",
          verifiedAt: T,
          active: true,
        })
        .where(eq(O.code, "SOC-DUERP")),
    ).rejects.toThrow();
    await expect(db.update(O).set({ sourceStatus: "documentee" }).where(eq(O.code, "SOC-DUERP"))).rejects.toThrow();
    expect(await db.select().from(O).where(eq(O.active, true))).toHaveLength(0);
  });

  it("lecture refusée au chef, à l'employé et au compte cuisine", async () => {
    for (const role of ["chef", "staff", "cuisine"] as const)
      await expect(listObligations({ ...A.ctx, role })).rejects.toThrow(PermissionDeniedError);
  });
});

describe("état par établissement", () => {
  it("par défaut : tout est « non vérifiable », aucune obligation activée", async () => {
    const [o] = await complianceOverview(A.ctx, [paris], T);
    expect(o!.activated).toHaveLength(0);
    expect(o!.pending).toHaveLength(EXPECTED_CODES.length);
    expect(
      o!.pending.every(
        (r) =>
          r.state === "non_verifiable" &&
          r.display.badge === "À valider par un professionnel" &&
          !r.display.requirement,
      ),
    ).toBe(true);
    expect(o!.counts.activated).toBe(0);
    expect(Object.values(ITEM_STATE_LABEL).join(" ").toLowerCase()).not.toContain("conforme");
  });

  it("« vérifié » exige un justificatif du même établissement, non archivé", async () => {
    await expect(
      setComplianceItem(A.ctx, { establishmentId: paris, obligationCode: "SEC-VERIFICATIONS", status: "verifie" }),
    ).rejects.toThrow(ComplianceError);
    await expect(
      setComplianceItem(A.ctx, {
        establishmentId: paris,
        obligationCode: "SEC-VERIFICATIONS",
        status: "verifie",
        documentId: docLyon,
      }),
    ).rejects.toThrow(/introuvable pour cet établissement/);
    await expect(
      setComplianceItem(A.ctx, {
        establishmentId: paris,
        obligationCode: "SEC-VERIFICATIONS",
        status: "verifie",
        documentId: docB,
      }),
    ).rejects.toThrow(/introuvable/);
    const archived = await doc(A.ctx, paris, "Ancien contrôle (fictif)", null);
    await setDocumentArchived(A.ctx, archived, true);
    await expect(
      setComplianceItem(A.ctx, {
        establishmentId: paris,
        obligationCode: "SEC-VERIFICATIONS",
        status: "verifie",
        documentId: archived,
      }),
    ).rejects.toThrow(/archivé/);
    await expect(
      setComplianceItem(A.ctx, {
        establishmentId: paris,
        obligationCode: "CODE-INCONNU",
        status: "verifie",
        documentId: docParis,
      }),
    ).rejects.toThrow(/introuvable/);
  });

  it("vérifié, renouvellement suivi, non applicable avec motif, retour à non vérifiable — chaque écriture auditée", async () => {
    const before = (await audits("compliance_item.set")).length;
    await setComplianceItem(A.ctx, {
      establishmentId: paris,
      obligationCode: "SEC-VERIFICATIONS",
      status: "verifie",
      documentId: docParis,
      note: "Rapport annuel",
    });
    let row = (await complianceOverview(A.ctx, [paris], T))[0]!.pending.find(
      (r) => r.obligation.code === "SEC-VERIFICATIONS",
    )!;
    expect(row.state).toBe("verifie");
    expect(row.document?.id).toBe(docParis);
    // L'échéance approche, puis le document est renouvelé : l'élément suit la nouvelle version.
    expect(itemStateAt(row, plus(185))).toBe("echeance_proche");
    expect(itemStateAt(row, plus(201))).toBe("echu");
    const renewed = await renewDocument(A.ctx, docParis, { expiresOn: plus(500) }, null);
    row = (await complianceOverview(A.ctx, [paris], T))[0]!.pending.find(
      (r) => r.obligation.code === "SEC-VERIFICATIONS",
    )!;
    expect(row.document?.id).toBe(renewed);
    expect(row.document?.expiresOn).toBe(plus(500));
    expect(row.state).toBe("verifie");
    // Archivé sans remplaçant : retour à « justificatif archivé ».
    await setDocumentArchived(A.ctx, renewed, true);
    row = (await complianceOverview(A.ctx, [paris], T))[0]!.pending.find(
      (r) => r.obligation.code === "SEC-VERIFICATIONS",
    )!;
    expect(row.state).toBe("justificatif_archive");
    await setDocumentArchived(A.ctx, renewed, false);

    await expect(
      setComplianceItem(A.ctx, {
        establishmentId: paris,
        obligationCode: "LIC-TERRASSE",
        status: "non_applicable_declare",
      }),
    ).rejects.toThrow(/motif/);
    await setComplianceItem(A.ctx, {
      establishmentId: paris,
      obligationCode: "LIC-TERRASSE",
      status: "non_applicable_declare",
      reason: "Pas de terrasse",
    });
    row = (await complianceOverview(A.ctx, [paris], T))[0]!.pending.find((r) => r.obligation.code === "LIC-TERRASSE")!;
    expect(row.state).toBe("non_applicable_declare");
    await setComplianceItem(A.ctx, {
      establishmentId: paris,
      obligationCode: "LIC-TERRASSE",
      status: "non_verifiable",
    });
    expect(
      await db
        .select()
        .from(schema.complianceItems)
        .where(
          and(
            eq(schema.complianceItems.establishmentId, paris),
            eq(schema.complianceItems.status, "non_applicable_declare"),
          ),
        ),
    ).toHaveLength(0);
    expect((await audits("compliance_item.set")).length).toBe(before + 3);
  });

  it("droits : chef sans accès, lecture seule sans écriture, gérant limité à son établissement", async () => {
    await expect(complianceOverview({ ...A.ctx, role: "chef" }, [paris], T)).rejects.toThrow(PermissionDeniedError);
    await expect(
      setComplianceItem(
        { ...A.ctx, role: "viewer" },
        { establishmentId: paris, obligationCode: "HYG-PMS", status: "non_applicable_declare", reason: "x" },
      ),
    ).rejects.toThrow(PermissionDeniedError);
    expect(await complianceOverview({ ...A.ctx, role: "viewer" }, [paris], T)).toHaveLength(1);
    const limited = { ...A.ctx, role: "manager" as const, establishmentIds: [lyon] };
    await expect(complianceOverview(limited, [paris], T)).rejects.toThrow(PermissionDeniedError);
    await expect(
      setComplianceItem(limited, {
        establishmentId: paris,
        obligationCode: "HYG-PMS",
        status: "non_applicable_declare",
        reason: "x",
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(saveRegulatoryProfile(limited, paris, { terrace: "oui" })).rejects.toThrow(PermissionDeniedError);
    await setComplianceItem(limited, {
      establishmentId: lyon,
      obligationCode: "SEC-VERIFICATIONS",
      status: "verifie",
      documentId: docLyon,
    });
  });
});

/** Recalcul pur à une autre date (sans requête). */
const itemStateAt = (
  row: {
    item: { status: string } | null;
    document: { expiresOn: string | null; reminderDays: number; archivedAt: Date | null } | null;
  },
  today: string,
) => itemState(row.item, row.document, today);

describe("profil réglementaire", () => {
  it("upsert, valeurs vides en null, audit, applicabilité recalculée", async () => {
    expect((await getRegulatoryProfile(A.ctx, paris, T)).profile).toBeNull();
    await saveRegulatoryProfile(A.ctx, paris, {
      terrace: "oui",
      seatingCapacity: "48",
      erpCategory: "",
      alcoholLicence: "licence_4",
      fryer: "non",
      notes: "",
    });
    let p = await getRegulatoryProfile(A.ctx, paris, T);
    expect(p.profile).toMatchObject({
      terrace: true,
      seatingCapacity: 48,
      erpCategory: null,
      alcoholLicence: "licence_4",
      fryer: false,
      notes: null,
      music: null,
    });
    expect(p.activeContracts).toMatchObject({
      unit: "count",
      value: "0",
      validation: "not_applicable",
      sources: ["employees", "employee_contracts"],
    });
    await saveRegulatoryProfile(A.ctx, paris, {
      terrace: "",
      erpCategory: "5",
      alcoholLicence: "licence_4",
      fryer: "non",
    });
    p = await getRegulatoryProfile(A.ctx, paris, T);
    expect(p.profile).toMatchObject({ terrace: null, erpCategory: "5", seatingCapacity: null });
    const a = await audits("regulatory_profile.save");
    expect(a).toHaveLength(2);
    expect(a[1]!.before).toMatchObject({ terrace: true });
    const [o] = await complianceOverview(A.ctx, [paris], T);
    const app = (code: string) => o!.pending.find((r) => r.obligation.code === code)!.applicability;
    expect(app("HYG-HUILES-FRITURE")).toBe("non_concerne");
    expect(app("LIC-DEBIT-BOISSONS")).toBe("probable");
    expect(app("LIC-TERRASSE")).toBe("a_confirmer");
    expect(app("SEC-REGISTRE-ERP")).toBe("probable");
    expect(app("HYG-PMS")).toBe("a_confirmer");
  });

  it("valeurs hors liste refusées", async () => {
    await expect(saveRegulatoryProfile(A.ctx, paris, { erpCategory: "6" as never })).rejects.toThrow();
    await expect(saveRegulatoryProfile(A.ctx, paris, { alcoholLicence: "licence_5" as never })).rejects.toThrow();
    await expect(saveRegulatoryProfile(A.ctx, paris, { seatingCapacity: "-3" })).rejects.toThrow();
  });
});

describe("validation du référentiel (plateforme)", () => {
  it("refusée à un utilisateur qui n'est pas super-administrateur", async () => {
    await expect(validateObligation(A.userId, "HYG-TRACABILITE", VALID)).rejects.toThrow(PlatformAccessError);
    await expect(setObligationActive(A.userId, "HYG-TRACABILITE", true)).rejects.toThrow(PlatformAccessError);
  });

  it("activation refusée avant validation ; validation contrôlée ; activation ; retrait", async () => {
    await expect(setObligationActive(adminUser, "HYG-TRACABILITE", true)).rejects.toThrow(
      /validée par un professionnel/,
    );
    await expect(
      validateObligation(adminUser, "HYG-TRACABILITE", { ...VALID, sourceUrl: "http://exemple.invalid" }),
    ).rejects.toThrow(/https/);
    await expect(validateObligation(adminUser, "HYG-TRACABILITE", { ...VALID, verifiedAt: plus(3) })).rejects.toThrow(
      /futur/,
    );
    await expect(validateObligation(adminUser, "HYG-TRACABILITE", { ...VALID, validatorName: "" })).rejects.toThrow(
      /Nom/,
    );
    await expect(validateObligation(adminUser, "SOC-DUERP", VALID)).rejects.toThrow(/Source à documenter/);

    // Comme depuis une page : la requête est liée à un restaurant, qui ne peut que lire le référentiel.
    await withTenant(A.org.id, () => validateObligation(adminUser, "HYG-TRACABILITE", VALID));
    let [o] = await complianceOverview(A.ctx, [paris], T);
    expect(o!.activated).toHaveLength(0);
    expect(o!.pending.find((r) => r.obligation.code === "HYG-TRACABILITE")!.display.badge).toMatch(
      /^Validée par Me Exemple/,
    );
    await withTenant(A.org.id, () => setObligationActive(adminUser, "HYG-TRACABILITE", true));
    [o] = await complianceOverview(A.ctx, [paris], T);
    expect(o!.activated.map((r) => r.obligation.code)).toEqual(["HYG-TRACABILITE"]);
    expect(o!.activated[0]!.state).toBe("non_verifiable");
    expect(o!.counts).toMatchObject({ activated: 1, non_verifiable: 1 });

    for (const action of ["regulatory_obligation.validate", "regulatory_obligation.activate"]) {
      const [a] = await audits(action);
      expect(a!.organizationId).toBeNull();
      expect(a!.userId).toBe(adminUser);
    }
    await expect(revokeValidation(adminUser, "HYG-TRACABILITE", "")).rejects.toThrow(/motif/);
    await withTenant(A.org.id, () => revokeValidation(adminUser, "HYG-TRACABILITE", "Test terminé"));
    const [r] = await db
      .select()
      .from(schema.regulatoryObligations)
      .where(eq(schema.regulatoryObligations.code, "HYG-TRACABILITE"));
    expect(r).toMatchObject({
      validationStatus: "non_validee",
      active: false,
      validatorName: null,
      legalDelayText: null,
    });
    expect(await audits("regulatory_obligation.revoke")).toHaveLength(1);
  });
});

describe("suivi RH (titre de travail, visite médicale, DPAE)", () => {
  let ana: string, ben: string, chloe: string, anaContract: string;
  beforeAll(async () => {
    ana = (
      await createEmployee(A.ctx, {
        establishmentId: lyon,
        team: "Salle",
        firstName: "Ana",
        birthName: "Fictive",
        workPermitType: "Titre de séjour (fictif)",
        workPermitNumber: "X-000",
        workPermitExpiry: plus(-2),
        contract: { kind: "cdi", startDate: plus(-40), position: "Serveuse", weeklyHours: "35", hourlyRateGross: "13" },
      })
    ).id;
    ben = (
      await createEmployee(A.ctx, {
        establishmentId: lyon,
        team: "Cuisine",
        firstName: "Ben",
        birthName: "Fictif",
        contract: { kind: "cdi", startDate: plus(-10), position: "Commis", weeklyHours: "35", hourlyRateGross: "13" },
      })
    ).id;
    chloe = (
      await createEmployee(A.ctx, {
        establishmentId: lyon,
        team: "Cuisine",
        firstName: "Chloé",
        birthName: "Fictive",
        contract: {
          kind: "cdd",
          cddReason: "accroissement",
          startDate: plus(5),
          endDate: plus(60),
          position: "Plongeuse",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    anaContract = (
      await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, ana))
    )[0]!.id;
    await createShift(A.ctx, {
      establishmentId: lyon,
      employeeId: ben,
      date: plus(-1),
      startTime: "09:00",
      endTime: "15:00",
      breakMinutes: "30",
    });
  });

  it("réservé à team.sensitive : refusé au gérant, accepté pour le propriétaire et le comptable", async () => {
    await expect(hrComplianceRows({ ...A.ctx, role: "manager" }, [lyon], T)).rejects.toThrow(PermissionDeniedError);
    await expect(hrComplianceRows({ ...A.ctx, role: "chef" }, [lyon], T)).rejects.toThrow(PermissionDeniedError);
    const r = await hrComplianceRows({ ...A.ctx, role: "accountant" }, [lyon], T);
    expect(r.rows.map((x) => x.employee.name).sort()).toEqual(["Ana Fictive", "Ben Fictif", "Chloé Fictive"]);
    const anaRow = r.rows.find((x) => x.employee.id === ana)!;
    expect(anaRow.workPermit).toMatchObject({ type: "Titre de séjour (fictif)", expiry: plus(-2), state: "depassee" });
    expect(JSON.stringify(anaRow)).not.toContain("X-000");
    expect(r.rows.find((x) => x.employee.id === ben)!.workPermit).toBeNull();
    expect(r.rows.find((x) => x.employee.id === chloe)!.dpae[0]!.state).toBe("non_enregistree_a_venir");
    expect(r.rows.find((x) => x.employee.id === ben)!.dpae[0]!.onPlanning).toBe(true);
  });

  it("alertes : titre échu (urgent), puis à J+10 (à surveiller), DPAE regroupée par établissement, textes neutres", async () => {
    let alerts = await hrComplianceAlerts(A.ctx, [lyon], T);
    const permit = alerts.filter((a) => a.title.includes("Titre de travail"));
    expect(permit).toHaveLength(1);
    expect(permit[0]).toMatchObject({
      kind: "conformite_rh",
      severity: "danger",
      title: "Ana Fictive · Titre de travail : date de fin de validité saisie dépassée depuis 2 jours",
    });
    const dpae = alerts.filter((a) => a.title.includes("DPAE"));
    expect(dpae).toHaveLength(1);
    expect(dpae[0]!.title).toBe("Bistrot Lyon : 2 contrats commencés sans DPAE enregistrée");
    expect(dpae[0]!.detail).toContain("Un salarié est présent sur le planning mais aucune DPAE n'est enregistrée.");
    expect(dpae[0]!.detail).not.toContain("Chloé");
    for (const a of alerts)
      expect(`${a.title} ${a.detail}`).not.toMatch(/délai légal (est|de)|obligatoire|sanction|amende/i);

    await updateEmployee(A.ctx, ana, {
      establishmentId: lyon,
      team: "Salle",
      firstName: "Ana",
      birthName: "Fictive",
      workPermitType: "Titre de séjour (fictif)",
      workPermitExpiry: plus(10),
    });
    alerts = await hrComplianceAlerts(A.ctx, [lyon], T);
    expect(alerts.find((a) => a.title.includes("Titre de travail"))).toMatchObject({
      severity: "warning",
      title: "Ana Fictive · Titre de travail : date de fin de validité saisie dans 10 jours",
    });

    await recordDpae(A.ctx, anaContract, { status: "enregistree", declaredOn: plus(-40), reference: "ACC-FICTIF" });
    const benContract = (
      await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, ben))
    )[0]!.id;
    await recordDpae(A.ctx, benContract, { status: "non_concernee_declaree", note: "Déclaration fictive de test" });
    alerts = await hrComplianceAlerts(A.ctx, [lyon], T);
    expect(alerts.filter((a) => a.title.includes("DPAE"))).toHaveLength(0);
  });

  it("visite médicale : date saisie réservée à team.sensitive, conservée si la clé n'est pas transmise", async () => {
    const base = { establishmentId: lyon, team: "Cuisine", firstName: "Ben", birthName: "Fictif" };
    await expect(
      updateEmployee({ ...A.ctx, role: "manager" }, ben, { ...base, medicalVisitNextDue: plus(5) }),
    ).rejects.toThrow(/prochaine visite/);
    await updateEmployee(A.ctx, ben, { ...base, medicalVisitNextDue: plus(-3) });
    await updateEmployee({ ...A.ctx, role: "manager" }, ben, { ...base, phone: "0600000000" });
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, ben));
    expect(row!.medicalVisitNextDue).toBe(plus(-3));
    expect((await getEmployee({ ...A.ctx, role: "manager" }, ben))!.employee.medicalVisitNextDue).toBeNull();
    expect(
      (await listEmployees({ ...A.ctx, role: "manager" }, [lyon])).every(
        (r) => r.employee.medicalVisitNextDue === null,
      ),
    ).toBe(true);
    expect((await getEmployee(A.ctx, ben))!.employee.medicalVisitNextDue).toBe(plus(-3));
    const alerts = await hrComplianceAlerts(A.ctx, [lyon], T);
    expect(alerts.find((a) => a.title.includes("Visite médicale"))).toMatchObject({
      severity: "danger",
      title: "Ben Fictif · Visite médicale : date de prochaine visite saisie dépassée depuis 3 jours",
    });
    await expect(
      createEmployee({ ...A.ctx, role: "manager" }, { ...base, firstName: "Dan", medicalVisitNextDue: plus(10) }),
    ).rejects.toThrow(TeamError);
  });

  it("DPAE : avenant refusé, date future refusée, « non concerné » sans motif refusé, chaque saisie auditée", async () => {
    const amend = await addContract(A.ctx, ana, {
      kind: "cdi",
      startDate: plus(-5),
      position: "Cheffe de rang",
      weeklyHours: "35",
      hourlyRateGross: "14",
      amendsId: anaContract,
      retroReason: "Avenant saisi après coup (test)",
    });
    await expect(recordDpae(A.ctx, amend.id, { status: "enregistree", declaredOn: plus(-5) })).rejects.toThrow(
      /contrat initial/,
    );
    await expect(recordDpae(A.ctx, anaContract, { status: "enregistree", declaredOn: plus(1) })).rejects.toThrow(
      /futur/,
    );
    await expect(recordDpae(A.ctx, anaContract, { status: "enregistree" })).rejects.toThrow(/date/);
    await expect(recordDpae(A.ctx, anaContract, { status: "non_concernee_declaree", note: " " })).rejects.toThrow(
      /motif/,
    );
    await expect(recordDpae({ ...A.ctx, role: "chef" }, anaContract, { status: null })).rejects.toThrow(
      PermissionDeniedError,
    );
    const a = await audits("contract.dpae");
    expect(a.length).toBeGreaterThanOrEqual(2);
    expect(a.find((x) => x.entityId === anaContract)!.after).toMatchObject({
      dpaeStatus: "enregistree",
      dpaeReference: "ACC-FICTIF",
    });
    // Le contrat initial (clos par l'avenant) reste rattaché à l'embauche en cours : la DPAE enregistrée tient toujours.
    const rows = await hrComplianceRows(A.ctx, [lyon], T);
    expect(rows.rows.find((x) => x.employee.id === ana)!.dpae).toMatchObject([
      { contractId: anaContract, state: "enregistree" },
    ]);
    await expect(
      db
        .update(schema.employeeContracts)
        .set({ dpaeStatus: "enregistree", dpaeDeclaredOn: null })
        .where(eq(schema.employeeContracts.id, anaContract)),
    ).rejects.toThrow();
  });

  it("titre de séjour et dernière visite : masqués sans team.sensitive, conservés quand le gérant enregistre la fiche", async () => {
    const base = { establishmentId: lyon, team: "Cuisine", firstName: "Ben", birthName: "Fictif" };
    await updateEmployee(A.ctx, ben, {
      ...base,
      workPermitType: "Titre (fictif)",
      workPermitNumber: "Y-111",
      workPermitExpiry: plus(90),
      medicalVisitDate: plus(-100),
    });
    const manager = { ...A.ctx, role: "manager" as const },
      chef = { ...A.ctx, role: "chef" as const };
    for (const ctx of [manager, chef]) {
      const e = (await getEmployee(ctx, ben))!.employee;
      expect(e).toMatchObject({
        workPermitType: null,
        workPermitNumber: null,
        workPermitExpiry: null,
        medicalVisitDate: null,
        medicalVisitNextDue: null,
      });
      expect(JSON.stringify(await listEmployees(ctx, [lyon]))).not.toContain("Y-111");
      expect(JSON.stringify(await personnelRegister(ctx, [lyon]))).not.toContain("Y-111");
    }
    // Le gérant enregistre la fiche sans ces champs (ou avec des valeurs) : rien n'est effacé ni modifié.
    await updateEmployee(manager, ben, { ...base, phone: "0600000001" });
    await updateEmployee(manager, ben, { ...base, phone: "0600000002", workPermitNumber: "", medicalVisitDate: "" });
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, ben));
    expect(row).toMatchObject({
      phone: "+33600000002",
      workPermitType: "Titre (fictif)",
      workPermitNumber: "Y-111",
      workPermitExpiry: plus(90),
      medicalVisitDate: plus(-100),
    });
    expect((await getEmployee({ ...A.ctx, role: "accountant" }, ben))!.employee).toMatchObject({
      workPermitNumber: "Y-111",
      medicalVisitDate: plus(-100),
    });
    await expect(
      createEmployee(manager, { ...base, firstName: "Eva", workPermitType: "Titre (fictif)" }),
    ).rejects.toThrow(TeamError);
    await expect(createEmployee(manager, { ...base, firstName: "Eva", medicalVisitDate: plus(-1) })).rejects.toThrow(
      TeamError,
    );
  });

  it("réembauche : « présent sur le planning » suit les services du contrat en cours, pas le premier service de l'ancien", async () => {
    const co = await createCompany(A.ctx, { legalName: "Réembauche SAS (fictive)" });
    const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Réembauche" })).id;
    const dora = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Dora",
        birthName: "Fictive",
        contract: {
          kind: "cdd",
          cddReason: "accroissement",
          startDate: plus(-300),
          endDate: plus(-240),
          position: "Serveuse",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: dora,
      date: plus(-280),
      startTime: "09:00",
      endTime: "15:00",
      breakMinutes: "30",
    });
    await addContract(A.ctx, dora, {
      kind: "cdi",
      startDate: plus(-20),
      position: "Serveuse",
      weeklyHours: "35",
      hourlyRateGross: "13",
    });
    let row = (await hrComplianceRows(A.ctx, [est], T)).rows.find((x) => x.employee.id === dora)!;
    expect(row.dpae).toMatchObject([
      { startDate: plus(-20), state: "non_enregistree_contrat_commence", onPlanning: false },
    ]);
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: dora,
      date: plus(-2),
      startTime: "09:00",
      endTime: "15:00",
      breakMinutes: "30",
    });
    row = (await hrComplianceRows(A.ctx, [est], T)).rows.find((x) => x.employee.id === dora)!;
    expect(row.dpae).toMatchObject([{ startDate: plus(-20), onPlanning: true }]);
    const alert = (await hrComplianceAlerts(A.ctx, [est], T)).find((a) => a.title.includes("DPAE"))!;
    expect(alert.detail).toContain("Un salarié est présent sur le planning mais aucune DPAE n'est enregistrée.");
  });

  it("centre d'alertes : le gérant ne voit aucune alerte RH de conformité, le propriétaire oui", async () => {
    expect(
      (await listAlerts({ ...A.ctx, role: "manager" }, [lyon], T)).filter((a) => a.kind === "conformite_rh"),
    ).toHaveLength(0);
    const owner = (await listAlerts(A.ctx, [lyon], T)).filter((a) => a.kind === "conformite_rh");
    expect(owner.length).toBeGreaterThan(0);
  });
});

describe("isolement", () => {
  it("le comptage ALTAIR des contrats ne déborde pas sur un autre établissement", async () => {
    expect((await getRegulatoryProfile(A.ctx, lyon, T)).activeContracts.value).toBe("2");
    expect((await getRegulatoryProfile(A.ctx, paris, T)).activeContracts.value).toBe("0");
    const n = await db.execute(
      sql`SELECT count(*)::int AS n FROM compliance_items WHERE organization_id = ${B.ctx.organizationId}`,
    );
    expect((n.rows[0] as { n: number }).n).toBe(0);
  });
});

describe("justificatif à accès restreint (v0.87)", () => {
  it("refusé au gérant comme justificatif ; intitulé masqué dans l'état de conformité", async () => {
    const cfe = await addDocument(
      A.ctx,
      { establishmentId: paris, category: "fiscal", title: "Avis de CFE 2026 (fictif)" },
      null,
    );
    const manager = { ...A.ctx, role: "manager" as const };
    await expect(
      setComplianceItem(manager, {
        establishmentId: paris,
        obligationCode: "FIS-CFE",
        status: "verifie",
        documentId: cfe,
      }),
    ).rejects.toThrow(/Justificatif introuvable/);
    await setComplianceItem(A.ctx, {
      establishmentId: paris,
      obligationCode: "FIS-CFE",
      status: "verifie",
      documentId: cfe,
    });
    const row = (o: Awaited<ReturnType<typeof complianceOverview>>[number]) =>
      [...o.activated, ...o.pending].find((r) => r.obligation.code === "FIS-CFE")!;
    const [seenByManager] = await complianceOverview(manager, [paris], T);
    expect(row(seenByManager!).state).toBe("verifie");
    expect(row(seenByManager!).document!.title).toBe("Justificatif à accès restreint");
    const [seenByOwner] = await complianceOverview(A.ctx, [paris], T);
    expect(row(seenByOwner!).document!.title).toBe("Avis de CFE 2026 (fictif)");
  });
});
