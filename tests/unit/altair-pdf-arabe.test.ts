import { expect, it } from "vitest";
import { isRtl, readablePlaces, readingOrder } from "@/lib/pdf-engine/right-to-left";
import { checkFinancialText } from "@/lib/pdf-engine/finance-check";

const back = (s: string) => [...s].reverse().join("");
/** Mots posés de gauche à droite, 40 points chacun, avec 4 points d'espace. */
const line = (texts: string[], y = 100, step = 44) =>
  texts.map((text, i) => ({ x0: i * step, y0: y, x1: i * step + 40, y1: y + 12, text }));

it("arabe et hébreu : lettres et mots remis dans l'ordre de lecture, chacun avec sa place", () => {
  const seen = line(["45,00", back("بالعالم"), back("مرحبا"), "Total"]);
  const read = readingOrder(seen);
  expect(read.map((w) => w.text)).toEqual(["45,00", "مرحبا", "بالعالم", "Total"]);
  expect(read[1]!.x0).toBe(seen[2]!.x0);
  const placed = readablePlaces(seen);
  expect(placed.map((w) => w.x0)).toEqual(seen.map((w) => w.x0));
  expect(placed.map((w) => w.text)).toEqual(["45,00", "مرحبا", "بالعالم", "Total"]);
  expect(readingOrder(line([back("שלום")]))[0]!.text).toBe("שלום");
});

it("colonnes, lignes et chiffres : jamais mélangés", () => {
  const two = [back("مرحبا"), back("بالعالم")];
  expect(readingOrder(line(two, 100, 200)).map((w) => w.text)).toEqual(["مرحبا", "بالعالم"]);
  const rows = [...line([two[0]!]), ...line([two[1]!], 130)];
  expect(readingOrder(rows).map((w) => w.text)).toEqual(["مرحبا", "بالعالم"]);
  expect(readingOrder(line([`(120,50${back("رقم")}`]))[0]!.text).toContain("120,50");
});

it("texte français inchangé, lettres liées écrites comme au clavier", () => {
  const texts = ["Crème", "fraîche", "12,50", "€"];
  expect(readingOrder(line(texts)).map((w) => w.text)).toEqual(texts);
  expect(readablePlaces(line(["ﬁnancement"]))[0]!.text).toBe("financement");
  expect([isRtl("Total"), isRtl("12"), isRtl("مرحبا")]).toEqual([false, false, true]);
});

it("facture : téléphone, SIRET et capital ne sont pas des articles", () => {
  const r = checkFinancialText(
    "Paul Durand, 06 12 34 56 78, livraison\nSIRET 123 456 789 00012\nSAS au capital de 10 000,00 € RCS Paris 12\nHuile 4 25,00 100,00\nTotal HT 100,00\nTVA 20 % 20,00\nTotal TTC 120,00",
  );
  expect(r.verdict).toBe("ok");
});
