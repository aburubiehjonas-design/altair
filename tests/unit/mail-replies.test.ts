import { describe, expect, it } from "vitest";
import { firstNameOf, renderReply, replyBlocker, templateMatches } from "@/lib/mail/replies";

const now = new Date("2026-12-01T12:00:00Z");
const msg = (o: Partial<Parameters<typeof replyBlocker>[0]> = {}) => ({
  fromEmail: "julie.martin@example.com",
  fromName: "Julie Martin",
  subject: "Demande de privatisation",
  bodyText: "Bonjour, groupe de 25 le 12.",
  category: "reservation",
  receivedAt: new Date("2026-11-30T10:00:00Z"),
  mailbox: "resto@example.com",
  ...o,
});

describe("MAIL-REPLY-001 : quand préparer une réponse", () => {
  it("jamais aux adresses automatiques, à la boîte elle-même, aux listes de diffusion ni aux e-mails anciens", () => {
    expect(replyBlocker(msg(), now)).toBeNull();
    expect(replyBlocker(msg({ fromEmail: "no-reply@thefork.com" }), now)).toMatch(/automatique/);
    expect(replyBlocker(msg({ fromEmail: "Notifications+abc@service.fr" }), now)).toMatch(/automatique/);
    expect(replyBlocker(msg({ fromEmail: "Resto@Example.com" }), now)).toMatch(/elle-même/);
    expect(replyBlocker(msg({ bodyText: "Promo… Se désabonner" }), now)).toMatch(/diffusion/);
    expect(replyBlocker(msg({ receivedAt: new Date("2026-11-20T10:00:00Z") }), now)).toMatch(/ancien/);
    expect(replyBlocker(msg({ fromEmail: null }), now)).toMatch(/illisible/);
  });

  it("modèle : même catégorie, actif, mot facultatif sans accents ni majuscules", () => {
    expect(templateMatches({ category: "reservation", keyword: null, active: true }, msg())).toBe(true);
    expect(templateMatches({ category: "reservation", keyword: "PRIVATISATION", active: true }, msg())).toBe(true);
    expect(templateMatches({ category: "reservation", keyword: "mariage", active: true }, msg())).toBe(false);
    expect(templateMatches({ category: "facture", keyword: null, active: true }, msg())).toBe(false);
    expect(templateMatches({ category: "reservation", keyword: null, active: false }, msg())).toBe(false);
  });
});

describe("MAIL-REPLY-002 : texte", () => {
  it("champs remplacés, « Re: » non doublé, prénom prudent, champ inconnu laissé visible", () => {
    const t = renderReply(
      "Re: {objet} | Bonjour {prenom} ({expediteur}) — {etablissement} — {signature} {inconnu}",
      msg({ subject: "RE: Re: Groupe" }),
      { establishment: "Le Bistrot", signature: "Jonas" },
    );
    expect(t).toBe("Re: Groupe | Bonjour Julie (Julie Martin) — Le Bistrot — Jonas {inconnu}");
    expect(firstNameOf("DUPONT Jean")).toBe("Madame, Monsieur");
    expect(firstNameOf(null)).toBe("Madame, Monsieur");
    expect(firstNameOf("Élodie")).toBe("Élodie");
    expect(firstNameOf("Primeur SARL")).toBe("Madame, Monsieur");
    expect(firstNameOf("Service client Metro")).toBe("Madame, Monsieur");
  });
});
