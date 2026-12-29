import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { permissionsForModuleRoles } from "@/lib/auth/module-roles";
import { horsHeureDeParis } from "@/lib/structure/company-facts";
import { FICHES, lienDeNotification, lienOuvrable, PAGES_RESERVEES } from "@/lib/auth/lien-ouvrable";
import { sansPageRefusee } from "@/lib/services/steering/ialtair-echange";

describe("liens vers une page réservée", () => {
  it.each(PAGES_RESERVEES.filter((r) => !r.ou).map((r) => [r.page, r.droit] as const))(
    "%s exige bien %s",
    (page, droit) => {
      const f = join(process.cwd(), "src/app/(app)", page, "page.tsx");
      expect(existsSync(f)).toBe(true);
      expect(readFileSync(f, "utf8")).toContain(`requirePage("${droit}")`);
    },
  );
  it("une page qui accepte deux droits les nomme tous les deux, et son lien suit (C06-333)", () => {
    for (const r of PAGES_RESERVEES.filter((x) => x.ou)) {
      const code = readFileSync(join(process.cwd(), "src/app/(app)", r.page, "page.tsx"), "utf8");
      for (const droit of [r.droit, r.ou!]) expect(code, r.page).toContain(`hasPermission(s.ctx, "${droit}")`);
    }
    for (const role of ["owner", "rh", "chef", "viewer"] as const)
      expect(lienOuvrable(role, "/administratif/affichage"), role).toBe("/administratif/affichage");
    for (const role of ["staff", "cuisine", "purchasing"] as const)
      expect(lienOuvrable(role, "/administratif/affichage"), role).toBeNull();
  });
  it("garde l'adresse quand le compte ouvre la page", () => {
    expect(lienOuvrable("owner", "/pointeuse/emargement?e=1&d=2026-12-24")).toBe(
      "/pointeuse/emargement?e=1&d=2026-12-24",
    );
    expect(lienOuvrable("viewer", "/achats/commandes?e=1")).toBe("/achats/commandes?e=1");
  });
  it("passe à la page de lecture, avec le même établissement", () => {
    expect(lienOuvrable("accountant", "/pointeuse/emargement?e=1")).toBe("/rh/presence?e=1");
    expect(lienOuvrable("viewer", "/haccp/releves?e=1")).toBe("/haccp/temperatures?e=1");
  });
  it("ne propose rien quand aucune page ne s'ouvre", () => {
    expect(lienOuvrable({ role: "viewer", permissions: new Set() }, "/pointeuse/emargement?e=1")).toBeNull();
    expect(lienOuvrable("accountant", "/pointeuse/borne?e=1")).toBeNull();
  });
  it("une personne de la salle n'a aucun lien vers le registre, les documents ou l'équipe (C06-323)", () => {
    for (const page of ["/administratif/securite#accidents", "/administratif/documents?e=1", "/rh/duerp", "/equipe"])
      expect(lienOuvrable("staff", page), page).toBeNull();
    expect(lienOuvrable("staff", "/administratif/pannes")).toBe("/administratif/pannes");
    expect(lienOuvrable("staff", "https://www.inrs.fr/")).toBe("https://www.inrs.fr/");
  });
  it("toute page citée par une réponse d'IA.LTAIR est connue, avec le droit qu'elle exige (C11-182)", () => {
    const oubliees = new Set<string>();
    let vues = 0;
    for (const dossier of ["src/lib/services/steering", "src/lib/ialtair"])
      for (const f of readdirSync(join(process.cwd(), dossier), { recursive: true, encoding: "utf8" })) {
        if (!f.endsWith(".ts")) continue;
        const code = readFileSync(join(process.cwd(), dossier, f), "utf8");
        for (const [, page] of code.matchAll(/["`](\/[a-z][a-z0-9/-]*)/g)) {
          const fichier = join(process.cwd(), "src/app/(app)", page!, "page.tsx");
          if (!existsSync(fichier) || !/requirePage\("/.test(readFileSync(fichier, "utf8"))) continue;
          vues++;
          // Une fiche (« /menus/ » suivi de son identifiant) dépend du sujet, déjà filtré par droit.
          if (!page!.endsWith("/") && !PAGES_RESERVEES.some((r) => r.page === page)) oubliees.add(`${page} (${f})`);
        }
      }
    expect(vues).toBeGreaterThan(100);
    expect([...oubliees]).toEqual([]);
  });
  it("le chef n'a aucun bouton vers les factures, la banque ou les commissions (C11-182)", () => {
    for (const page of [
      "/achats/factures?e=1",
      "/banque/mouvements?voir=toutes",
      "/finance/commissions",
      "/reseaux-sociaux",
    ])
      expect(lienOuvrable("chef", page), page).toBeNull();
    expect(lienOuvrable("chef", "/rh/fin-de-mois")).toBeNull();
    expect(lienOuvrable("chef", "/pointeuse/emargement?e=1")).toBe("/rh/presence?e=1");
    expect(lienOuvrable("accountant", "/rh/fin-de-mois?e=1")).toBe("/rh/fin-de-mois?e=1");
    expect(lienOuvrable("owner", "/achats/factures?e=1")).toBe("/achats/factures?e=1");
    expect(lienOuvrable("cuisine", "/mon-planning")).toBeNull();
    expect(lienOuvrable("staff", "/mon-planning")).toBe("/mon-planning");
  });
  it("dans une réponse, le lien refusé d'un constat s'en va et le constat reste (C11-182)", () => {
    const bloc = {
      sujet: "alertes",
      titre: "À faire",
      portee: null,
      texte: "Deux points.",
      certitude: "sure",
      constats: [
        { ton: "alerte", titre: "Factures", texte: "2 en retard", lien: { href: "/achats/factures", label: "Voir" } },
        { ton: "info", titre: "Stock", texte: "Inventaire", lien: { href: "/stocks/inventaires", label: "Voir" } },
      ],
    } as unknown as Parameters<typeof sansPageRefusee>[0];
    const c = sansPageRefusee(bloc, "chef" as never).constats!;
    expect(c.map((x) => [x.titre, x.lien?.href])).toEqual([
      ["Factures", undefined],
      ["Stock", "/stocks/inventaires"],
    ]);
  });
  it("comptes limités à un seul module : aucun lien vers les avis, l'équipe ou le stock (C08-081)", () => {
    const seul = (code: "marketing" | "finance") => ({
      role: "module" as const,
      permissions: new Set(permissionsForModuleRoles({ [code]: "modification" })),
    });
    for (const page of ["/reputation", "/reputation/photos", "/reputation/actualites?e=1", "/facebook/avis"])
      expect(lienOuvrable(seul("marketing"), page), page).toBeNull();
    for (const page of ["/planning", "/stocks/ratio-matiere"])
      expect(lienOuvrable(seul("finance"), page), page).toBeNull();
    expect(lienOuvrable(seul("finance"), "/finance/benefice")).toBe("/finance/benefice");
  });
  it("notification : la fiche ou la page refusée perd son lien, les autres le gardent (C07-228)", () => {
    for (const { page, droit } of FICHES)
      expect(readFileSync(join(process.cwd(), "src/app/(app)", page, "page.tsx"), "utf8"), page).toContain(
        `requirePage("${droit}")`,
      );
    const sans = {
      role: "module" as const,
      permissions: new Set(permissionsForModuleRoles({ finance: "modification" })),
    };
    for (const href of [
      "/equipe/abc?onglet=documents",
      "/maintenance/pannes/abc",
      "/achats/etablissements?p=semaine",
      "/haccp/actions-correctives?e=1",
      "/mon-planning/heures",
    ]) {
      expect(lienDeNotification(sans, href), href).toBeNull();
      expect(lienDeNotification("owner", href), href).toBe(href);
    }
    expect(lienDeNotification(sans, "/achats/commandes/abc")).toBe("/achats/commandes/abc");
    expect(lienDeNotification(sans, "/profil")).toBe("/profil");
  });
  it("outre-mer : la fiche du restaurant dit que tout est à l'heure de Paris (C07-230)", () => {
    for (const cp of ["97400", "97110", "98800", "98714"]) expect(horsHeureDeParis(cp), cp).toBe(true);
    for (const cp of ["75001", "20000", "98000", "9740", "", null])
      expect(horsHeureDeParis(cp), String(cp)).toBe(false);
  });
});
