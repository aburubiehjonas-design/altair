/**
 * Règles de droits lues par toute l'application (C12-319). Une erreur glissée exprès dans la lecture de la paie, du résultat
 * ou de la double authentification passait inaperçue des essais directs : chaque condition est vérifiée ici une par une.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MFA_REQUIRED_ROLES,
  PERMISSIONS,
  PermissionDeniedError,
  assertEstablishment,
  assertPayrollRead,
  assertPermission,
  canAccessEstablishment,
  canReadPayroll,
  canReadResult,
  canSeePayByPerson,
  effectivePermissions,
  memberSubject,
  mfaAvailableFor,
  mfaSetupRequired,
  type AccessContext,
  type Permission,
} from "@/lib/auth/permissions";
import { moduleAccessOf, sansModuleAffiche } from "@/lib/auth/module-roles";

/** Membre qui a exactement ces droits. */
const avec = (...droits: Permission[]): AccessContext => ({
  userId: "u",
  organizationId: "o",
  role: "staff",
  permissions: new Set(droits),
  establishmentIds: ["e1"],
});
const refus = (f: () => void) => {
  try {
    f();
  } catch (e) {
    return e instanceof PermissionDeniedError ? e.permission : e;
  }
  return null;
};

describe("lecture de la paie et du résultat", () => {
  it("paie : gérer la pointeuse suffit, sinon la voir ET lire les données sensibles", () => {
    expect(canReadPayroll(avec("clock.manage"))).toBe(true);
    expect(canReadPayroll(avec("clock.view", "team.sensitive"))).toBe(true);
    expect(canReadPayroll(avec("clock.view"))).toBe(false);
    expect(canReadPayroll(avec("team.sensitive"))).toBe(false);
    expect(refus(() => assertPayrollRead(avec("clock.view")))).toBe("clock.manage");
    expect(refus(() => assertPayrollRead(avec("clock.manage")))).toBeNull();
  });
  it("paie d'une personne : voir l'équipe ET lire la paie", () => {
    expect(canSeePayByPerson(avec("team.view", "clock.manage"))).toBe(true);
    expect(canSeePayByPerson(avec("team.view"))).toBe(false);
    expect(canSeePayByPerson(avec("clock.manage"))).toBe(false);
  });
  it("résultat : un seul droit manquant le ferme", () => {
    const tous: Permission[] = ["finance.view", "sales.view", "expenses.view"];
    expect(canReadResult(avec(...tous))).toBe(true);
    for (const p of tous) expect(canReadResult(avec(...tous.filter((x) => x !== p)))).toBe(false);
  });
});

describe("droits d'un membre", () => {
  it("droit absent : refusé, avec le nom du droit", () => {
    expect(refus(() => assertPermission(avec("bank.view"), "bank.view"))).toBeNull();
    expect(refus(() => assertPermission(avec("bank.view"), "bank.manage"))).toBe("bank.manage");
  });
  it("le propriétaire garde tout, même avec une liste vide ou un retrait", () => {
    const patron = { ...avec(), role: "owner" as const };
    for (const p of PERMISSIONS) expect(refus(() => assertPermission(patron, p))).toBeNull();
    expect([...effectivePermissions("owner", [], [...PERMISSIONS])].sort()).toEqual([...PERMISSIONS].sort());
  });
  it("ajouts connus seulement, retraits appliqués en dernier", () => {
    expect([...effectivePermissions("module", ["haccp.view", "droit.inconnu"])]).toEqual(["haccp.view"]);
    expect([...effectivePermissions("module", ["haccp.view", "haccp.record"], ["haccp.view"])]).toEqual([
      "haccp.record",
    ]);
  });
  it("ancien rôle Finance : la lecture des charges suit, pour ce rôle seulement", () => {
    expect(effectivePermissions("module", ["finance.view"]).has("expenses.view")).toBe(true);
    expect(effectivePermissions("module", ["haccp.view"]).has("expenses.view")).toBe(false);
    expect(effectivePermissions("module", ["finance.view"], ["expenses.view"]).has("expenses.view")).toBe(false);
    expect(effectivePermissions("staff", ["finance.view"]).has("expenses.view")).toBe(false);
  });
  it("un seul ajout ou un seul retrait suffit à personnaliser l'accès", () => {
    expect(memberSubject({ role: "staff" }).permissions).toBeNull();
    expect(memberSubject({ role: "staff", permissionsAdded: ["bank.view"] }).permissions!.has("bank.view")).toBe(true);
    expect(memberSubject({ role: "staff", permissionsRemoved: ["cash.count"] }).permissions!.has("cash.count")).toBe(
      false,
    );
  });
  it("restaurant : seulement les siens ; « tous » n'est jamais la liste vide", () => {
    const ctx = avec();
    expect(canAccessEstablishment(ctx, "e1")).toBe(true);
    expect(refus(() => assertEstablishment(ctx, "e1"))).toBeNull();
    expect(refus(() => assertEstablishment(ctx, "e2"))).toBe("establishment");
    expect(refus(() => assertEstablishment({ ...ctx, establishmentIds: [] }, "e1"))).toBe("establishment");
    expect(refus(() => assertEstablishment({ ...ctx, establishmentIds: null }, "e2"))).toBeNull();
  });
});

describe("double authentification", () => {
  afterEach(() => void vi.unstubAllEnvs());
  const reelle = { requireMfa: false, isDemo: false };

  it("coupée : demandée au seul administrateur de la plateforme, tant qu'il ne l'a pas activée", () => {
    vi.stubEnv("ALTAIR_MFA", "");
    expect(mfaAvailableFor(true)).toBe(true);
    expect(mfaAvailableFor(false)).toBe(false);
    expect(mfaSetupRequired(reelle, "owner", false)).toBe(false);
    expect(mfaSetupRequired(null, "staff", false, true)).toBe(true);
    expect(mfaSetupRequired(null, "staff", true, true)).toBe(false);
  });
  it("rétablie : rôles de direction d'une vraie organisation, jamais la démonstration", () => {
    vi.stubEnv("ALTAIR_MFA", "on");
    expect(mfaAvailableFor(false)).toBe(true);
    for (const role of MFA_REQUIRED_ROLES) expect(mfaSetupRequired(reelle, role, false)).toBe(true);
    expect(mfaSetupRequired(reelle, "owner", true)).toBe(false);
    expect(mfaSetupRequired(reelle, "staff", false)).toBe(false);
    expect(mfaSetupRequired({ ...reelle, isDemo: true }, "owner", false)).toBe(false);
    expect(mfaSetupRequired(null, "owner", false)).toBe(false);
  });
});

describe("modules ouverts par un accès", () => {
  it("« Mon espace » et Administratif suffisent à voir quelque chose, chacun à sa condition", () => {
    const packs = ["haccp", "rh"] as const;
    expect(sansModuleAffiche(new Set(), packs)).toBe(true);
    expect(sansModuleAffiche(new Set(["haccp.view"]), packs)).toBe(false);
    expect(sansModuleAffiche(new Set(["compliance.view"]), packs)).toBe(false);
    expect(sansModuleAffiche(new Set(["self.view"]), packs)).toBe(false);
    expect(sansModuleAffiche(new Set(["self.view"]), ["haccp"])).toBe(true);
  });
  it("un module en lecture seule n'annonce aucune modification", () => {
    const [haccp] = moduleAccessOf(new Set(["haccp.view"]), ["haccp"]);
    expect(haccp!.level).toBe("lecture");
    const niveau = (...p: string[]) => moduleAccessOf(new Set(p), ["haccp"])[0]!.level;
    expect(niveau("haccp.view", "haccp.record")).toBe("modification_partielle");
    expect(niveau("haccp.view", "haccp.record", "haccp.manage")).toBe("modification");
    expect(niveau("haccp.record")).toBe("en_partie");
    expect(niveau("bank.view")).toBe("aucun");
    // « purchases.view » sert aux Achats et à la Finance : seul, il n'annonce aucun des deux.
    expect(moduleAccessOf(new Set(["purchases.view"]), ["achats", "finance"]).map((m) => m.level)).toEqual([
      "aucun",
      "aucun",
    ]);
  });
});
