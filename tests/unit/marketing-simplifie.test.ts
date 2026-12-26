import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { insertTouch, personalTouch, reviewFeel } from "@/lib/reputation/personal-touch";
import { buildReplyDraft, checkTemplate } from "@/lib/reputation/rules";
import { activeEntry, categoriesFor, reglagesEntries } from "@/lib/shell/categories";
import { moduleSettingsFor } from "@/lib/shell/module-settings";
import { metaBack } from "@/lib/services/marketing/social-connexion";
import { lirePage } from "../lire-page";

// v0.569 (demande du porteur du 18/12/2026) : Marketing, avis et réglages simplifiés.
describe("réponses aux avis personnalisées selon l'avis", () => {
  it("repère ce que le client a aimé et regretté, passage par passage", () => {
    expect(reviewFeel("Plats délicieux mais le service était très lent.", 4)).toEqual({
      praised: ["cuisine"],
      regretted: ["service", "attente"],
    });
    expect(reviewFeel("Accueil souriant, ambiance chaleureuse !", 5).praised).toEqual(["service", "ambiance"]);
    expect(reviewFeel("Pas cher et copieux", 5)).toEqual({ praised: ["prix", "quantite"], regretted: [] });
    expect(reviewFeel(null, 5)).toEqual({ praised: [], regretted: [] });
    expect(reviewFeel("Super soirée", 5)).toEqual({ praised: [], regretted: [] });
  });

  it("écrit une phrase qui répond à l'avis, sans rien inventer quand l'avis n'a pas de texte", () => {
    const t = personalTouch({ rating: 5, text: "Le service était parfait et les plats excellents" });
    expect(t).toMatch(/le service et les plats/);
    expect(personalTouch({ rating: 5, text: null })).toBe("");
    const mixed = personalTouch({ rating: 3, text: "Cuisine très bonne. Attente beaucoup trop longue." });
    expect(mixed).toMatch(/les plats/);
    expect(mixed).toMatch(/l'attente/);
    // Même avis : même phrase (pas de hasard au moment de publier).
    expect(personalTouch({ rating: 5, text: "Service top" })).toBe(personalTouch({ rating: 5, text: "Service top" }));
    expect(personalTouch({ rating: 5, text: "Great food" }, "en")).toMatch(/the food/);
  });

  it("glisse la phrase dans la réponse type du porteur, sans toucher à son texte", () => {
    expect(insertTouch("Merci beaucoup ! À très vite.", "Ravis.")).toBe("Merci beaucoup ! Ravis. À très vite.");
    expect(insertTouch("Bonjour,\n\nMerci.\n\nL'équipe", "Ravis.")).toBe("Bonjour,\n\nRavis.\n\nMerci.\n\nL'équipe");
    expect(insertTouch("Merci {perso} À bientôt", "Ravis.")).toBe("Merci Ravis. À bientôt");
    expect(insertTouch("Merci", "")).toBe("Merci");
    expect(checkTemplate("Merci {prenom} ! {perso}", 5)).toBe("Merci {prenom} ! {perso}");
    const opts = {
      establishment: "Le Bistrot",
      signature: "L'équipe",
      action: "remercier" as const,
      template: "Merci {prenom} pour ces 5 étoiles ! Toute l'équipe de {etablissement} a hâte de vous revoir.",
      tone: "chaleureux" as const,
      language: "fr" as const,
      forbiddenWords: [],
    };
    const d = buildReplyDraft({ rating: 5, author: "Julie Martin", text: "Les desserts sont délicieux" }, opts);
    expect(d.text).toMatch(/^Merci Julie pour ces 5 étoiles ! .*les plats.* Toute l'équipe du Bistrot a hâte/);
    const plainReview = buildReplyDraft({ rating: 5, author: "Julie", text: null }, opts);
    expect(plainReview.text).toBe("Merci Julie pour ces 5 étoiles ! Toute l'équipe du Bistrot a hâte de vous revoir.");
  });
});

describe("Réglages : connexions et réglages des modules au même endroit", () => {
  it("Connexions dans le menu Réglages, les notifications rangées dans Mon compte", () => {
    const e = reglagesEntries({ members: false, journal: false });
    expect(e.map((x) => x.label)).toEqual(["Mon compte", "Mes restaurants", "Connexions", "Modules"]);
    const cats = categoriesFor([], ["reputation", "administration"], () => true, {
      reglages: { members: false, journal: false },
    });
    expect(activeEntry("/notifications/preferences", cats)?.href).toBe("/profil");
    expect(activeEntry("/administration/connexions", cats)?.href).toBe("/administration/connexions");
    // v0.634.8 : les réponses aux avis restent sous le menu Marketing (Google), pas sous Réglages.
    expect(activeEntry("/reputation/reponses", cats)?.href).toBe("/reputation");
    expect(existsSync("src/app/(app)/administration/connexions/page.tsx")).toBe(true);
  });

  it("réponses aux avis : lien depuis Réglages › Modules (carte Marketing) vers la page sous Marketing", () => {
    const cards = moduleSettingsFor(
      (s) => s === "reputation",
      () => true,
    );
    expect(cards.map((c) => c.label)).toEqual(["Marketing"]);
    expect(cards[0]!.links[0]!.href).toBe("/reputation/reponses");
  });

  it("le retour de la connexion Facebook revient dans Réglages, jamais ailleurs", () => {
    expect(metaBack("/administration/connexions")).toBe("/administration/connexions");
    expect(metaBack("https://evil.test")).toBe("/administration/connexions");
  });

  it("sous-menus : plus d'onglet Connexion, Mes notes partout, Visible partout, Historique ni Modèles", () => {
    const google = readFileSync("src/components/google/google-sub-nav.tsx", "utf8").replace(/\/\*\*[\s\S]*?\*\//, "");
    for (const gone of ["Mes notes partout", "Visible partout", "Connexion Google", "Règles de réponses", '"Analyse"'])
      expect(google).not.toContain(gone);
    for (const f of ["src/app/(app)/instagram/layout.tsx", "src/app/(app)/facebook/layout.tsx"])
      expect(readFileSync(f, "utf8")).not.toContain("/connexion");
    const notif = readFileSync("src/app/(app)/notifications/layout.tsx", "utf8");
    expect(notif).not.toContain('label: "Historique des envois"');
    expect(readFileSync("src/app/(app)/clients/layout.tsx", "utf8")).not.toContain("Nouveau client");
    const ref = lirePage("src/app/(app)/referencement/page.tsx");
    expect(ref).not.toContain("data-jsonld");
    expect(ref).not.toContain("Fiche à copier");
  });
});

describe("Réponses automatiques aux avis faciles à retrouver (v0.608)", () => {
  it("onglet du sous-menu Google et bouton de la page Avis vers la page des réponses", () => {
    // Groupe « Avis » du sous-menu Google depuis l'audit Marketing MKA-05 (21/12/2026).
    const google = readFileSync("src/components/google/google-pages.ts", "utf8");
    expect(google).toContain('{ href: "/reputation/reponses", label: "Réponses automatiques" }');
    const avis = readFileSync("src/app/(app)/reputation/page.tsx", "utf8");
    expect(avis).toContain("data-reply-rules-link");
    expect(existsSync("src/app/(app)/reputation/reponses/page.tsx")).toBe(true);
    // Ancienne adresse de Réglages : renvoie vers la page sous Marketing (v0.634.8).
    expect(readFileSync("src/app/(app)/administration/modules/reponses-avis/page.tsx", "utf8")).toContain(
      'redirectKeepingQuery("/reputation/reponses"',
    );
  });
});
