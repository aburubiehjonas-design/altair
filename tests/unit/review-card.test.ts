import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  CARD_FORMATS,
  applyCardMessage,
  cardSheet,
  cardSize,
  defaultCard,
  hasVerso,
  layoutCard,
  qrPath,
  reporterChangements,
  textOps,
  type CardOp,
} from "@/lib/reputation/review-card";
import { parseCard, reviewCardSchema } from "@/lib/reputation/review-card-schema";
import { textWidth } from "@/lib/typo/rules";
import { reviewCardPdf } from "@/lib/reputation/review-card-pdf";

const D = { name: "Le Bistrot d'Essai", adresse: "1 rue de l'Exemple, 75001 Paris", brand: null };
const URL_AVIS = "https://g.page/r/EXEMPLE/review";
const say = (msg: string, card = defaultCard(D)) => applyCardMessage(card, msg, D);

describe("carte d'avis : réglages", () => {
  it("part du nom et de l'adresse de l'établissement, phrase et étoiles par défaut", () => {
    const c = defaultCard(D);
    expect(c.titre).toBe(D.name);
    expect(c.infos.adresse).toBe(D.adresse);
    expect(c.stars).toBe(true);
    expect(reviewCardSchema.safeParse(c).success).toBe(true);
  });
  it("relit des réglages abîmés sans planter", () => {
    expect(parseCard({ colors: { fond: "rouge" } }, D).colors.fond).toBe("#0c3974");
    expect(parseCard({ titre: "Chez Nous", infos: { telephone: "01 02" } }, D)).toMatchObject({
      titre: "Chez Nous",
      infos: { telephone: "01 02", adresse: D.adresse },
    });
  });
  it("planche A4 : 10 cartes de visite, rien pour un chevalet", () => {
    expect(cardSheet(cardSize({ format: "carte", custom: null }))).toEqual({ cols: 2, rows: 5 });
    expect(cardSheet(cardSize({ format: "chevalet", custom: null }))).toBeNull();
  });
});

describe("carte d'avis : chat", () => {
  it("fond bleu marine et étoiles dorées, en une phrase", () => {
    const r = say("fond noir et étoiles dorées");
    expect(r.card.colors.fond).toBe("#111111");
    expect(r.card.colors.accent).toBe("#e8b931");
    expect(r.replies).toHaveLength(2);
  });
  it("garde le texte lisible quand le fond devient clair", () => {
    const r = say("fond crème");
    expect(r.card.colors.fond).toBe("#f6efe3");
    expect(r.card.colors.texte).toBe("#1f2633");
  });
  it("« écris : » prend toute la phrase, virgules et « et » compris", () => {
    const r = say("Écris : Merci, et à très vite chez nous !");
    expect(r.card.phrase).toBe("Merci, et à très vite chez nous !");
  });
  it("une consigne de texte après « et »", () => {
    const r = say("fond noir et téléphone : 01 23 45 67 89");
    expect(r.card.colors.fond).toBe("#111111");
    expect(r.card.infos.telephone).toBe("01 23 45 67 89");
    expect(r.replies.join(" ")).toBe("Fond : noir. Téléphone : 01 23 45 67 89.");
  });
  it("infos du verso : ajout avec valeur, retrait", () => {
    const a = say("Téléphone : 01 23 45 67 89");
    expect(a.card.infos.telephone).toBe("01 23 45 67 89");
    const b = say("ajoute instagram @bistrotdessai", a.card);
    expect(b.card.infos.reseau).toBe("@bistrotdessai");
    const c = say("enlève l'adresse", b.card);
    expect(c.card.infos.adresse).toBe("");
  });
  it("retirer les étoiles, le logo, le verso", () => {
    expect(say("enlève les étoiles").card.stars).toBe(false);
    expect(say("sans logo").card.logo).toBe(false);
    expect(say("pas de verso").card.verso).toBe(false);
  });
  it("QR code plus grand, puis à une taille donnée, plafonné au format", () => {
    const a = say("QR plus grand");
    expect(a.card.qrMm).toBe(30);
    const b = say("QR code 18 mm");
    expect(b.card.qrMm).toBe(18);
    expect(b.replies[0]).toMatch(/Attention/);
  });
  it("formats et police", () => {
    expect(say("format chevalet").card.format).toBe("chevalet");
    expect(say("autocollant").card.format).toBe("autocollant");
    const libre = say("90 x 60 mm");
    expect(libre.card).toMatchObject({ format: "libre", custom: { w: 90, h: 60 } });
    expect(say("police plus moderne").card.font).toBe("moderne");
  });
  it("message inconnu : rien ne change, exemples proposés", () => {
    const r = say("fais-moi un café");
    expect(r.understood).toBe(false);
    expect(r.card).toEqual(defaultCard(D));
    expect(r.replies[0]).toMatch(/pas compris/);
  });
});

describe("carte d'avis : mise en page", () => {
  const inside = (ops: CardOp[], w: number, h: number) =>
    textOps(ops).every((t) => {
      const tw = textWidth(t.text, t.size, t.face);
      const x0 = t.align === "center" ? t.x - tw / 2 : t.align === "right" ? t.x - tw : t.x;
      return x0 >= -0.01 && x0 + tw <= w + 0.01 && t.y <= h && t.y - t.size >= -0.01;
    });
  for (const f of ["carte", "chevalet", "autocollant"] as const) {
    it(`${CARD_FORMATS[f].label} : textes dans la carte, QR code dessiné`, () => {
      const c = {
        ...defaultCard(D),
        format: f,
        infos: { ...defaultCard(D).infos, telephone: "01 23 45 67 89", horaires: "Tous les jours, 7 h – 23 h 30" },
      };
      const { w, h } = cardSize(c);
      const recto = layoutCard(c, "recto", { bleed: 0, qrUrl: URL_AVIS, hasLogo: true });
      expect(inside(recto, w, h)).toBe(true);
      expect(recto.some((o) => o.k === "path" && o.d.length > 200)).toBe(true);
      expect(recto.some((o) => o.k === "logo")).toBe(true);
      expect(inside(layoutCard(c, "verso", { bleed: 0, qrUrl: URL_AVIS, hasLogo: true }), w, h)).toBe(true);
    });
  }
  it("sans lien d'avis : un cadre « QR code » à la place", () => {
    const ops = layoutCard(defaultCard(D), "recto", { bleed: 0, qrUrl: null, hasLogo: false });
    expect(textOps(ops).some((t) => t.text === "QR code")).toBe(true);
    expect(ops.some((o) => o.k === "logo")).toBe(false);
  });
  it("QR code : chemin carré de la taille du code", () => {
    const q = qrPath(URL_AVIS);
    expect(q.size).toBeGreaterThanOrEqual(21);
    expect(q.d.startsWith("M0 0h7")).toBe(true);
  });
  it("verso imprimé seulement s'il a des infos", () => {
    const c = defaultCard({ ...D, adresse: "" });
    expect(hasVerso(c)).toBe(false);
    expect(hasVerso(say("téléphone : 01 02 03 04 05", c).card)).toBe(true);
  });
});

describe("carte d'avis : PDF", () => {
  it("imprimeur : recto et verso, fond perdu et traits de coupe", async () => {
    const c = defaultCard(D);
    const doc = await PDFDocument.load(
      await reviewCardPdf(c, null, { bleed: 3, marks: true, sheet: false, qrUrl: URL_AVIS, title: "t" }),
    );
    expect(doc.getPageCount()).toBe(2);
    const { width } = doc.getPage(0).getSize();
    expect(Math.round((width * 25.4) / 72)).toBe(85 + 2 * (3 + 10));
  });
  it("planche A4 recto verso", async () => {
    const doc = await PDFDocument.load(
      await reviewCardPdf(defaultCard(D), null, { bleed: 0, marks: false, sheet: true, qrUrl: URL_AVIS, title: "t" }),
    );
    expect(doc.getPageCount()).toBe(2);
    expect(Math.round((doc.getPage(0).getSize().width * 25.4) / 72)).toBe(210);
  });
});

describe("carte d'avis : annuler un message", () => {
  it("n'annule que ce message : le changement fait ensuite reste", () => {
    const depart = defaultCard(D);
    const noir = say("fond noir", depart).card;
    const sansEtoiles = say("enlève les étoiles", noir).card;
    expect(reporterChangements(sansEtoiles, noir, depart)).toEqual({ ...depart, stars: false });
  });
  it("taille libre annulée : le format d'avant revient entier", () => {
    const depart = defaultCard(D);
    const libre = say("90 x 60 mm", depart).card;
    expect(reporterChangements(libre, libre, depart)).toEqual(depart);
  });
});
