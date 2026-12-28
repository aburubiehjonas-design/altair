import { expect, it } from "vitest";
import { onlyLinesGone } from "@/lib/pdf-engine/text-remove";

// Chantier 20, tour 99 : « 22NDJC025Z）» mêle deux polices ; sans la première, le cadre du reste est moins haut.
it("reste d'un mot mêlant deux polices : reconnu à sa ligne, pas à son bord du haut", () => {
  const word = { text: "réf(a)", x0: 0, y0: 0, x1: 30, y1: 18 };
  const rest = (y0: number) => [{ text: "(a)", x0: 15, y0, x1: 30, y1: y0 + 10 }];
  const half = () => ({ share: 0.5, from: "debut" as const });
  expect(onlyLinesGone([word], rest(4), half)).toBe(true);
  expect(onlyLinesGone([word], rest(12), half)).toBe(false);
});
