/** Carte d'avis : place et taille du QR code, lignes du verso (tour 202). Les mesures attendues sont calculées à la main. */
import { describe, expect, it } from "vitest";
import {
  applyCardMessage,
  defaultCard,
  layoutCard,
  type CardOp,
  textOps,
  type CardFormat,
  type ReviewCard,
} from "@/lib/reputation/review-card";

const D = { name: "Le Bistrot d'Essai", adresse: "1 rue de l'Exemple, 75001 Paris", brand: null };
const carte = (format: CardFormat, qrMm: number): ReviewCard => ({ ...defaultCard(D), format, qrMm });
const cadre = (c: ReviewCard) => {
  const ops = layoutCard(c, "recto", { bleed: 3, qrUrl: null, hasLogo: false });
  const blanc = ops.filter((o) => o.k === "rect")[1];
  if (blanc?.k !== "rect") throw new Error("cadre du QR code absent");
  return { ops, x: blanc.x, y: blanc.y, w: blanc.w, h: blanc.h };
};

describe("Carte d'avis : QR code", () => {
  // Marge = 9 % du petit côté ; cadre blanc = QR code + 6 % de chaque côté.
  it("carte de visite : à droite, 45 % de la largeur au plus", () => {
    // 85 × 0,45 = 38,25 mm ; gauche = 85 − 4,95 − 38,25 − 2,295 ; haut = (55 − 38,25) ÷ 2 − 2,295.
    const c = cadre(carte("carte", 80));
    expect(c.w).toBeCloseTo(42.84, 3);
    expect(c.h).toBeCloseTo(42.84, 3);
    expect(c.x).toBeCloseTo(39.505, 3);
    expect(c.y).toBeCloseTo(6.08, 3);
    const attente = textOps(c.ops).find((t) => t.text === "QR code")!;
    expect(attente.size).toBeCloseTo(4.59, 3);
    expect(attente.x).toBeCloseTo(60.925, 3);
  });
  it("chevalet et autocollant : au milieu, 42 % de la hauteur au plus", () => {
    // 148 × 0,42 = 62,16 mm ; 100 × 0,42 = 42 mm.
    const chevalet = cadre(carte("chevalet", 80));
    expect(chevalet.w).toBeCloseTo(69.6192, 3);
    expect(chevalet.x).toBeCloseTo(17.6904, 3);
    const rond = cadre(carte("autocollant", 80));
    expect(rond.w).toBeCloseTo(47.04, 3);
    expect(rond.x).toBeCloseTo(26.48, 3);
  });
  it("taille demandée respectée quand elle tient, jamais sous 14 mm", () => {
    expect(cadre(carte("chevalet", 30)).w).toBeCloseTo(33.6, 3);
    expect(cadre(carte("carte", 5)).w).toBeCloseTo(15.68, 3);
  });
  it("la réponse dit la taille vraiment imprimée", () => {
    const dit = (f: CardFormat, m: string) => applyCardMessage(carte(f, 25), m, D).replies.join(" ");
    expect(dit("carte", "QR code 80 mm")).toBe("QR code à 38 mm (le plus grand possible sur ce format).");
    expect(dit("chevalet", "QR code 80 mm")).toBe("QR code à 62 mm (le plus grand possible sur ce format).");
    expect(dit("carte", "QR code 3 cm")).toBe("QR code à 30 mm.");
  });
});

describe("Carte d'avis : verso", () => {
  it("cinq informations longues : sous le nom, sans se chevaucher ni atteindre le filet du bas", () => {
    const c = {
      ...carte("carte", 25),
      verso: true,
      infos: {
        adresse: "128 boulevard du Général de l'Exemple, bâtiment B, 75018 Paris",
        telephone: "01 02 03 04 05",
        horaires: "du mardi au samedi de 12 h à 14 h 30 et de 19 h à 22 h 30, dimanche midi",
        site: "www.le-bistrot-de-l-exemple.fr",
        reseau: "@lebistrotdelexemple",
      },
    };
    const textes = textOps(layoutCard(c, "verso", { bleed: 0, qrUrl: null, hasLogo: false }));
    const [nom, ...lignes] = textes;
    const hauteurs = [...new Set(lignes.map((l) => l.y))].sort((a, b) => a - b);
    const taille = lignes[0]!.size;
    expect(lignes.length).toBeGreaterThan(10);
    expect(hauteurs[0]! - taille).toBeGreaterThan(nom!.y);
    for (let i = 1; i < hauteurs.length; i++) expect(hauteurs[i]! - hauteurs[i - 1]!).toBeCloseTo(taille * 1.45, 6);
    // Bas utile : 55 − 4,95 − 2 = 48,05 mm.
    expect(hauteurs.at(-1)!).toBeLessThanOrEqual(48.05);
  });
});

/**
 * Toute la carte écrite noir sur blanc, au centième de millimètre : une ligne qui bouge se voit. Changement voulu :
 * `npx vitest run tests/unit/carte-avis-mise-en-page.test.ts --update`, puis relire les différences.
 */
describe("Carte d'avis : dessin entier", () => {
  const mm = (n: number) => n.toFixed(2);
  const ligne = (o: CardOp) =>
    Object.entries(o)
      .map(
        ([k, v]) =>
          `${k}=${k === "d" ? `(${String(v).length} signes)` : typeof v === "number" ? mm(v) : JSON.stringify(v)}`,
      )
      .join(" ");
  const infos = {
    adresse: "1 rue de l'Exemple, 75001 Paris",
    telephone: "01 02 03 04 05",
    horaires: "mardi au samedi, 12 h à 14 h 30 et 19 h à 22 h 30",
    site: "www.exemple.fr",
    reseau: "@exemple",
  };
  it("recto et verso, quatre formats", async () => {
    const texte = (["carte", "chevalet", "autocollant", "libre"] as const).flatMap((format) => {
      const c: ReviewCard = {
        ...carte(format, 25),
        custom: { w: 210, h: 100 },
        verso: true,
        stars: true,
        logo: true,
        titre: "Le Grand Bistrot de l'Exemple et de ses Amis",
        infos,
      };
      return (["recto", "verso"] as const).flatMap((face) => [
        `== ${format}, ${face}`,
        ...layoutCard(c, face, { bleed: 3, qrUrl: "https://exemple.fr/avis", hasLogo: true }).map(ligne),
      ]);
    });
    await expect(texte.join("\n") + "\n").toMatchFileSnapshot("textes/carte-avis-dessin.txt");
  });
});
