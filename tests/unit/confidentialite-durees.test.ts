import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PrivacyPage from "@/app/confidentialite/page";
import { durationLabel, ruleOf, type RetentionRuleKey } from "@/lib/privacy/retention";

// Le gabarit lit la requête (application des stores, session) : seul le texte compte ici.
vi.mock("@/components/legal/legal-page", () => ({
  LegalPage: ({ children }: { children: ReactNode }) => children,
  Value: ({ v }: { v: string | null }) => v,
}));

/** Audit 360°, chantier 09, tour 34 : la page disait « tant que le compte existe » pour des données effacées plus tôt. */
describe("politique de confidentialité : durées appliquées", () => {
  const text = renderToStaticMarkup(PrivacyPage())
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
  const said: [RetentionRuleKey, string][] = [
    ["emails", "Copies des e-mails envoyés par ALTAIR : "],
    ["pointages", "Pointages : "],
    ["signatures", "Signatures de planning : "],
    ["salarie_identite", "son identité et ses documents sont retirés "],
    ["salarie_banque", "numéro de sécurité sociale "],
    ["candidats", "Candidat non retenu : "],
    ["clients", "nom, coordonnées et notes sont retirés "],
    ["photos_haccp", "Photos de réception et de nettoyage : "],
  ];
  it.each(said)("%s", (key, before) => {
    expect(text).toContain(before + durationLabel(ruleOf(key)!.months));
  });
  it("ne promet plus de garder pointages et clients tant que le compte existe", () => {
    expect(text).not.toMatch(/dont registres, plannings/);
    expect(text).not.toContain("tant que le restaurant garde la fiche");
  });
});
