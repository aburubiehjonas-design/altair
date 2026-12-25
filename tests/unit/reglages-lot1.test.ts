import { describe, expect, it } from "vitest";
import { hasPermission, type Role } from "@/lib/auth/permissions";
import { PERMISSION_GROUPS, visiblePermissionGroups } from "@/lib/auth/permission-catalog";
import { CATEGORIES as TOPICS, topicShown } from "@/lib/notify/catalog";
import { MODULES } from "@/lib/modules/registry";
import { moduleVisible, viewFor, SIDES } from "@/lib/modules/packs";
import { categoryOfPath, type NavCategory } from "@/lib/shell/categories";
import { reglagesTabs } from "@/components/shell/tab-bar";

// Audit Réglages, lot 1 (16/12/2026) : règles pures.
const slugs = new Set(MODULES.map((m) => m.slug));
const cat = (code: NavCategory["code"], href: string): NavCategory => ({
  code,
  label: code,
  icon: "Settings",
  href,
  entries: [{ href, label: code, icon: "Settings", also: [] }],
});

describe("RG-06 : droits et sujets des seuls modules ouverts", () => {
  it("chaque module cité par un droit ou un sujet existe dans le registre", () => {
    for (const i of PERMISSION_GROUPS.flatMap((g) => g.items))
      for (const m of i.modules ?? []) expect(slugs.has(m), `${i.code} → ${m}`).toBe(true);
    for (const t of TOPICS) for (const m of t.modules ?? []) expect(slugs.has(m), `${t.code} → ${m}`).toBe(true);
  });

  it("compte HACCP seul : ni boîte à idées, ni plan de salle, ni finances ; les droits du compte restent", () => {
    const view = viewFor(["haccp"], SIDES);
    const { groups, hidden } = visiblePermissionGroups((s) => moduleVisible(s, view));
    const shown = groups.flatMap((g) => g.items.map((i) => i.code));
    expect(shown).toContain("haccp.record");
    expect(shown).toContain("members.manage");
    for (const p of [
      "feedback.use",
      "floor.view",
      "quotes.view",
      "cash.count",
      "logbook.use",
      "purchases.view",
    ] as const)
      expect(shown).not.toContain(p);
    expect(hidden).toContain("feedback.use");
    expect(shown.length + hidden.length).toBe(PERMISSION_GROUPS.flatMap((g) => g.items).length);
  });

  it("boîte à idées jamais proposée, même tout ouvert ; plus de « codes PIN »", () => {
    const { groups } = visiblePermissionGroups(() => true);
    expect(groups.flatMap((g) => g.items.map((i) => i.code))).not.toContain("feedback.manage");
    expect(PERMISSION_GROUPS.flatMap((g) => g.items).some((i) => /PIN/.test(i.label))).toBe(false);
  });

  it("notifications : sujets des modules masqués cachés, sécurité toujours là", () => {
    const view = viewFor(["haccp"], SIDES);
    const shown = TOPICS.filter((t) => topicShown(t, (s) => moduleVisible(s, view))).map((t) => t.code);
    expect(shown).toEqual(expect.arrayContaining(["hygiene", "idees", "resume_haccp", "securite", "systeme"]));
    for (const c of ["entraide", "commandes", "challenges"]) expect(shown).not.toContain(c);
    expect(TOPICS.filter((t) => topicShown(t, () => true)).map((t) => t.code)).not.toContain("entraide");
    // Les pannes arrivent avec toutes les offres : elles doivent pouvoir se couper.
    expect(shown).toContain("maintenance");
  });
  it("notifications : seulement ce que le rôle peut recevoir", () => {
    const of = (role: Role) =>
      TOPICS.filter((t) =>
        topicShown(
          t,
          () => true,
          (p) => hasPermission(role, p),
        ),
      ).map((t) => t.code);
    const staff = of("staff");
    expect(staff).toEqual(expect.arrayContaining(["planning", "absences", "hygiene", "maintenance", "securite"]));
    for (const c of ["achats", "commandes", "avis", "papiers", "publications", "echeances_rh"])
      expect(staff).not.toContain(c);
    expect(of("owner")).toEqual(expect.arrayContaining(["achats", "avis", "papiers", "publications", "reservations"]));
  });
});

describe("RG-04 et RG-05 : Mon compte et notifications rangés dans Réglages", () => {
  const cats = [cat("haccp", "/haccp"), cat("reglages", "/administration")];
  it("la colonne de gauche montre Réglages sur Mon compte, pas la première catégorie", () => {
    expect(categoryOfPath("/profil", cats)).toBe("reglages");
    expect(categoryOfPath("/notifications/preferences", cats)).toBe("reglages");
    expect(categoryOfPath("/haccp/releves", cats)).toBe("haccp");
    expect(categoryOfPath("/recherche", cats)).toBeNull();
    expect(categoryOfPath("/profil", [cat("haccp", "/haccp")])).toBeNull();
  });
  it("barre du bas Réglages selon les droits", () => {
    expect(reglagesTabs("/administration", { admin: true, journal: true })).toEqual([
      "/administration",
      "/administration/journal",
      "/profil",
      "/notifications/preferences",
    ]);
    expect(reglagesTabs("/profil", { admin: false, journal: false })).toEqual([
      "/profil",
      "/notifications/preferences",
    ]);
    expect(reglagesTabs("/haccp", { admin: true, journal: true })).toBeNull();
  });
});
