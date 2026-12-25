import { describe, expect, it } from "vitest";
import { ROLES, type AccessContext, type Role } from "@/lib/auth/permissions";
import { MODULES } from "@/lib/modules/registry";
import {
  CORE_MODULES,
  SECONDARY_MODULES,
  PACKS,
  PACK_CODES,
  SIDES,
  moduleVisible,
  normalizePacks,
  packOf,
  pathHidden,
  viewFor,
} from "@/lib/modules/packs";
import { landingFor, navigationFor } from "@/lib/shell/navigation";
import { signupSchema } from "@/lib/services/account/signup";

const ctxOf = (role: Role): AccessContext => ({ userId: "u", organizationId: "o", role, establishmentIds: null });
const hidden = { "finance-pilotage": false, "autres-modules": false, "outils-secondaires": false } as const;

describe("Packs de modules et côté Finance/Pilotage masqué (v0.194)", () => {
  it("chaque module des packs et du socle existe dans le registre, sans appartenir à deux packs", () => {
    const slugs = new Set(MODULES.map((m) => m.slug));
    const seen = new Set<string>();
    for (const p of PACKS)
      for (const m of p.modules) {
        expect(slugs.has(m), m).toBe(true);
        expect(seen.has(m), m).toBe(false);
        seen.add(m);
      }
    for (const m of CORE_MODULES) {
      expect(slugs.has(m), m).toBe(true);
      expect(seen.has(m), m).toBe(false);
    }
  });

  it("Réseaux sociaux ouverts avec le pack Marketing, même à longueur égale avec le module du registre (v0.541, MKT-02)", () => {
    const view = viewFor(["marketing"], hidden);
    for (const path of [
      "/reseaux-sociaux",
      "/reseaux-sociaux/nouveau",
      "/reseaux-sociaux/idees",
      "/reseaux-sociaux/reglages",
    ])
      expect(pathHidden(path, view), path).toBe(false);
    expect(pathHidden("/reseaux-sociaux/nouveau", viewFor(["haccp"], hidden))).toBe(true);
  });

  it("le côté Finance et Pilotage est masqué pour l'instant (interrupteur unique)", () => {
    expect(SIDES["finance-pilotage"]).toBe(false);
  });

  it("packs inconnus ignorés ; aucun pack = les trois (comptes d'avant)", () => {
    expect(normalizePacks(["achats", "x", "haccp"])).toEqual(["haccp", "achats"]);
    expect(normalizePacks([])).toEqual([...PACK_CODES]);
    expect(normalizePacks(null)).toEqual([...PACK_CODES]);
  });

  it("un compte HACCP seul ne voit que l'HACCP et le socle ; finance et pilotage masqués", () => {
    const view = viewFor(["haccp"], hidden);
    for (const m of MODULES) {
      // Depuis le 05/12/2026 : l'HACCP seul et l'Administration (maintenance, documents, conformité… masqués).
      const expected =
        (packOf(m.slug) === "haccp" && !SECONDARY_MODULES.includes(m.slug)) || CORE_MODULES.includes(m.slug);
      expect(moduleVisible(m.slug, view), m.slug).toBe(expected);
    }
  });

  it("réactiver Finance et Pilotage rend visibles leurs modules, rien d'autre", () => {
    const view = viewFor(["rh"], { "finance-pilotage": true, "autres-modules": false, "outils-secondaires": false });
    expect(moduleVisible("accueil", view)).toBe(true);
    // Depuis la v0.445, la Finance est un module à choisir : réactiver le pilotage ne l'ouvre pas.
    expect(moduleVisible("benefice", view)).toBe(false);
    expect(moduleVisible("haccp", view)).toBe(false);
  });

  it("module Finance (v0.445) : Pennylane, trésorerie, bénéfice et ventes, sans le pilotage", () => {
    const view = viewFor(["finance"], hidden);
    for (const slug of ["benefice", "finance", "ventes", "banque", "comptabilite", "clotures", "pre-bilan"])
      expect(moduleVisible(slug, view), slug).toBe(true);
    for (const slug of ["accueil", "haccp", "achats"]) expect(moduleVisible(slug, view), slug).toBe(false);
    expect(pathHidden("/finance", view)).toBe(false);
    expect(pathHidden("/finance/benefice", view)).toBe(false);
    expect(pathHidden("/banque/pennylane", view)).toBe(false);
    expect(pathHidden("/tableau-de-bord", view)).toBe(true);
    expect(PACKS.find((p) => p.code === "finance")?.dashboard).toBe("/finance");
  });

  it("chemins : sous-pages rattachées au bon pack, finance masquée, pages de compte toujours ouvertes", () => {
    const view = viewFor(["achats"], hidden);
    expect(pathHidden("/", view)).toBe(false);
    expect(pathHidden("/achats/commandes", view)).toBe(false);
    expect(pathHidden("/stocks/inventaires", view)).toBe(false);
    expect(pathHidden("/haccp/releves", view)).toBe(true);
    expect(pathHidden("/planning", view)).toBe(true);
    expect(pathHidden("/moi", view)).toBe(true);
    expect(pathHidden("/finance/benefice", view)).toBe(true);
    expect(pathHidden("/banque/pennylane", view)).toBe(true);
    expect(pathHidden("/ventes", view)).toBe(true);
    expect(pathHidden("/ventes/challenges", view)).toBe(true);
    expect(pathHidden("/groupe", view)).toBe(true);
    expect(pathHidden("/reservations", view)).toBe(true);
    for (const p of ["/profil", "/moi/profil", "/nouveautes", "/administration", "/plateforme"])
      expect(pathHidden(p, view), p).toBe(false);
    for (const p of ["/connect", "/documents", "/conformite", "/automatisations", "/maintenance"])
      expect(pathHidden(p, view), p).toBe(true);
    // v0.747 : un module retiré du code reste fermé même quand son côté est réaffiché ; ses adresses gardées suivent leur côté.
    const all = viewFor(["achats"], { "finance-pilotage": true, "autres-modules": true, "outils-secondaires": true });
    for (const p of ["/documents", "/reservations/1", "/studio", "/service", "/maintenance"])
      expect(pathHidden(p, all), p).toBe(true);
    expect(pathHidden("/connect", all)).toBe(false);
    expect(pathHidden("/service-du-jour", all)).toBe(false);
    const rh = viewFor(["rh"], hidden);
    expect(pathHidden("/moi", rh)).toBe(false);
    expect(pathHidden("/moi/pointer", rh)).toBe(false);
    // Audit 360° (chantier 06) : signaler et suivre une panne s'ouvre depuis Administratif, l'ancien module reste retiré.
    for (const p of ["/maintenance/panne", "/maintenance/pannes/1"]) expect(pathHidden(p, rh), p).toBe(false);
    for (const p of ["/maintenance", "/maintenance/couts"]) expect(pathHidden(p, rh), p).toBe(true);
    // Développement de l'équipe masqué (demande du porteur, 05/12/2026) ; la liste des salariés reste.
    expect(pathHidden("/equipe", rh)).toBe(false);
    for (const p of [
      "/equipe/recrutement",
      "/equipe/integration",
      "/equipe/formations",
      "/equipe/entretiens",
      "/equipe/competences",
    ])
      expect(pathHidden(p, rh), p).toBe(true);
    expect(pathHidden("/pointeuse/telephone", rh)).toBe(true);
    expect(pathHidden("/pointeuse", rh)).toBe(false);
    expect(pathHidden("/equipe/formations", viewFor(["rh"], { ...hidden, "outils-secondaires": true }))).toBe(true);
  });

  it("menu, onglets et espace personnel ne proposent aucun chemin masqué, pour tout rôle et toute combinaison", () => {
    const combos = [
      ["haccp"],
      ["rh"],
      ["achats"],
      ["haccp", "rh"],
      ["haccp", "achats"],
      ["rh", "achats"],
      ["haccp", "rh", "achats"],
    ];
    for (const packs of combos) {
      const view = viewFor(packs, hidden);
      for (const role of ROLES)
        for (const hasEmployee of [true, false]) {
          const ctx = ctxOf(role);
          const nav = navigationFor(ctx, { hasEmployee, view });
          for (const slug of nav.modules) expect(moduleVisible(slug, view), `${packs} ${role} ${slug}`).toBe(true);
          for (const h of [...nav.personal, ...nav.tabs])
            expect(pathHidden(h, view), `${packs} ${role} ${h}`).toBe(false);
          expect(pathHidden(landingFor(ctx, { hasEmployee, view }), view), `${packs} ${role} landing`).toBe(false);
        }
    }
  });

  it("inscription (v0.348) : plus de choix de modules ; fiche SIRET facultative et vérifiée", () => {
    const base = {
      companyName: "SAS Test",
      establishmentName: "Test",
      city: "Paris",
      firstName: "A",
      lastName: "B",
      email: "a@b.fr",
      password: "x",
      acceptTerms: true,
    };
    const v = signupSchema.parse(base);
    expect(v).not.toHaveProperty("modulePacks");
    expect(v).toMatchObject({ siret: null, apeCode: null, idcc: null, contactEmail: null, contactPhone: null });
    expect(signupSchema.parse({ ...base, apeCode: "5610a", idcc: "1979" })).toMatchObject({
      apeCode: "56.10A",
      idcc: "1979",
    });
    expect(signupSchema.safeParse({ ...base, idcc: "19" }).success).toBe(false);
    expect(signupSchema.safeParse({ ...base, contactPhone: "abc" }).success).toBe(false);
  });
});
