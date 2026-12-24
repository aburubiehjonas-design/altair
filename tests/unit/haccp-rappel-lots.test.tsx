import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AllCodes } from "@/app/(app)/haccp/rappels/all-codes";

/** C01-104 : tous les lots d'un rappel se lisent, sinon on ne peut pas dire si le sien est concerné. */
describe("lots d'un rappel", () => {
  const lots = Array.from({ length: 40 }, (_, i) => `LOT${i + 1}`);
  it("affiche les 12 premiers et ouvre les suivants, aucun perdu", () => {
    const html = renderToStaticMarkup(<AllCodes codes={lots} max={12} />);
    for (const l of lots) expect(html).toMatch(new RegExp(`${l}\\b`));
    expect(html).toContain("Voir les 28 autres");
    expect(html).not.toContain("…");
  });
  it("une liste courte n'a rien à ouvrir", () => {
    expect(renderToStaticMarkup(<AllCodes codes={["A", "B"]} max={12} />)).toBe("A, B");
  });
});
