import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { urgencesDeNuit } from "@/lib/notify/priority";
import { fermeturesHint } from "@/lib/haccp/fermetures-hint";
import { attendentVotreBoite, envoisDe, envoisDeSecours, gmailHint } from "@/lib/mail/envois";
import { contractsOffered, pathHidden, viewFor } from "@/lib/modules/packs";

/** C07-179 à C07-181 : un restaurant sans RH & Planning ne se voit pas réclamer ce qui ne sert qu'aux contrats. */
describe("Réglages d'un compte sans RH & Planning", () => {
  const vue = (...packs: string[]) => viewFor(packs);

  it("ne réclame les mentions des contrats qu'avec RH & Planning", () => {
    expect(contractsOffered(vue("haccp", "achats", "marketing", "finance"))).toBe(false);
    expect(contractsOffered(vue("haccp", "rh"))).toBe(true);
  });

  it("annonce les e-mails des seuls modules pris", () => {
    const titres = (...p: string[]) => envoisDe(vue(...p)).map((e) => e.titre);
    expect(titres("haccp")).toEqual(["Invitation"]);
    expect(titres("achats")).toEqual(["Invitation", "Fournisseurs"]);
    expect(titres("rh")).toEqual(["Invitation", "Planning", "Absences", "Signature électronique"]);
    expect(gmailHint(vue("haccp"))).toBe("Invitations, depuis votre adresse");
    expect(gmailHint(vue("achats"))).toBe("Invitations et commandes, depuis votre adresse");
    expect(gmailHint(vue("rh", "achats"))).toBe("Invitations, plannings et commandes, depuis votre adresse");
  });

  it("dit ce qui attend la boîte du restaurant : la boîte ALTAIR n'écrit jamais aux clients (C07-256)", () => {
    expect(envoisDeSecours(vue("haccp"))).toBe("invitations");
    expect(envoisDeSecours(vue("rh", "achats"))).toBe(
      "invitations, plannings, documents et périodes à signer et bons de commande",
    );
    expect(attendentVotreBoite(vue("haccp", "rh"))).toBeNull();
    expect(attendentVotreBoite(vue("marketing"))).toContain("confirmations de réservation");
    expect(envoisDe(vue("marketing")).map((e) => e.titre)).toEqual(["Invitation", "Clients"]);
    expect(gmailHint(vue("marketing"))).toBe("Invitations et newsletter, depuis votre adresse");
  });

  it("une fermeture notée dans HACCP dit où elle compte aussi, selon les modules (C07-257)", () => {
    expect(fermeturesHint(vue("haccp"))).toMatch(/ces jours-là\.$/);
    expect(fermeturesHint(vue("haccp", "rh"))).toContain("comptent aussi pour le budget du planning.");
    expect(fermeturesHint(vue("haccp", "marketing"))).toContain("annonces de fermeture sur Google");
  });

  it("les exemples de la nuit suivent les modules (C07-190)", () => {
    expect(urgencesDeNuit(["achats"])).toEqual(["panne", "alerte de sécurité"]);
    expect(urgencesDeNuit(["rh"])).toContain("pointage oublié");
    expect(urgencesDeNuit(["haccp"])).toContain("température hors plage");
  });

  it("n'envoie pas l'onglet Signature vers une page fermée", () => {
    expect(pathHidden("/equipe/employeur", vue("haccp"))).toBe(true);
    const fiche = readFileSync("src/app/(app)/administration/etablissements/[id]/page.tsx", "utf8");
    expect(fiche).toContain('mentionsHref={href("employeur")}');
  });
});
