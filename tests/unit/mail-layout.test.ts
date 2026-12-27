import { describe, expect, it } from "vitest";
import { brandedHtml, textToHtml, LOGO_PATH } from "@/lib/mail/layout";
import { mailAppUrl } from "@/lib/services/core/mail";
import { existsSync } from "node:fs";

describe("mise en page des e-mails (v0.346)", () => {
  it("échappe le texte saisi et rend les liens cliquables", () => {
    const h = textToHtml("Bonjour <b>Léa</b> & co,\n\nVoir https://altair.paris/moi?date=2026-12-14).");
    expect(h).toContain("&lt;b&gt;Léa&lt;/b&gt; &amp; co");
    expect(h).not.toContain("<b>");
    expect(h).toContain('<a href="https://altair.paris/moi?date=2026-12-14"');
    expect(h).toContain("</a>).");
  });

  it("un lien seul sur sa ligne devient un bouton, l'adresse reste visible", () => {
    const h = textToHtml("Votre lien :\nhttps://altair.paris/bienvenue#jeton=abc");
    expect(h).toContain(">Créer mon accès</a>");
    expect(h).toContain("https://altair.paris/bienvenue#jeton=abc</div>");
  });

  it("un lien en fin de phrase devient un bouton, un code à six chiffres est écrit en grand (v0.882)", () => {
    const h = textToHtml("Le planning est dans votre espace : https://altair.paris/s/abc\nVotre code : 482913");
    expect(h).toContain("dans votre espace\u00a0:</p>");
    expect(h).toContain(">Ouvrir le lien</a>");
    expect(h).toMatch(/<strong[^>]*>482913<\/strong>/);
    expect(textToHtml("Voir https://a.fr et : https://b.fr")).not.toContain("Ouvrir le lien");
    // Pied de message : le lien reste cliquable, sans le gros bouton de l'alerte.
    const f = textToHtml("Alerte\n\nhttps://a.fr/x\n\n—\nChoisir les e-mails que je reçois : https://a.fr/p");
    expect(f.match(/Ouvrir le lien/g)).toHaveLength(1);
    expect(f).toContain('href="https://a.fr/p"');
    expect(f).not.toContain("—");
  });

  it("e-mail de la plateforme : logo, mode clair, pied de page altair.paris et © 2021", () => {
    const h = brandedHtml("Bonjour", {
      subject: "Test <x>",
      sender: "ALTAIR",
      platform: true,
      site: "https://altair.paris",
    });
    expect(h).toContain(`src="https://altair.paris${LOGO_PATH}"`);
    expect(h).toContain('content="light only"');
    expect(h).toContain(">altair.paris</a>");
    expect(h).toContain("© 2021 ALTAIR");
    expect(h).not.toMatch(/2026|Soleil/);
    expect(h).toContain("<title>Test &lt;x&gt;</title>");
    expect(existsSync(`public${LOGO_PATH}`)).toBe(true);
  });

  it("e-mail d'un restaurant : son nom en en-tête, sans logo ALTAIR", () => {
    const h = brandedHtml("Bonjour", {
      subject: "s",
      sender: "Chez <Paul>",
      platform: false,
      site: "https://altair.paris",
    });
    expect(h).toContain("Chez &lt;Paul&gt;");
    expect(h).not.toContain(LOGO_PATH);
  });

  it("les liens ne pointent plus vers l'ancienne adresse", () => {
    expect(mailAppUrl("https://altair.klencio.fr", "https://altair.paris")).toBe("https://altair.paris");
    expect(mailAppUrl("https://altair.paris/", "https://altair.paris")).toBe("https://altair.paris");
    expect(mailAppUrl("http://localhost:3000", "https://altair.paris")).toBe("http://localhost:3000");
    expect(mailAppUrl("", "https://altair.paris")).toBe("https://altair.paris");
  });

  it("pages du compte : le bouton dit le geste (C18-037)", () => {
    expect(textToHtml("Ici :\nhttps://altair.paris/reinitialiser#jeton=abc")).toContain(
      ">Choisir mon mot de passe</a>",
    );
    expect(textToHtml("Ici :\nhttps://altair.paris/profil?avis=1")).toContain(">Ouvrir Mon compte</a>");
    expect(textToHtml("Ici :\nhttps://altair.paris/profil/appareils")).toContain(">Ouvrir le lien</a>");
  });
});
