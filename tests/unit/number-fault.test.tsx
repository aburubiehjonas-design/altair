import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NumberFault, numberFault } from "@/components/purchasing/number-fault";
import { isNum, normNum } from "@/lib/ui/quantity-input";

describe("saisie illisible dans une longue liste (appli Commande, tour 29)", () => {
  it("dit ce qui manque ou ce qui ne se lit pas", () => {
    expect(numberFault("", "prix")).toContain("ou 0");
    expect(numberFault("  ", "quantité")).toBe("indiquez une quantité.");
    expect(numberFault("2kg", "quantité")).toContain("«\u00a02kg\u00a0»");
    expect(numberFault("x".repeat(80), "prix").length).toBeLessThan(70);
  });
  it("nomme le produit et compte les autres", () => {
    const html = (others: number) =>
      renderToStaticMarkup(<NumberFault id="a" name="Filet de bœuf" why="indiquez une quantité." others={others} />);
    expect(html(0)).toContain("Filet de bœuf");
    expect(html(0)).not.toContain("autre");
    expect(html(1)).toContain("(et 1 autre)");
    expect(html(3)).toContain("(et 3 autres)");
  });
  it("nombre en cours de frappe : « 2, » et « ,5 » ne sont pas des erreurs", () => {
    expect(["2,", ",5", "2,5"].map(normNum)).toEqual(["2", "0.5", "2.5"]);
    expect(["2,", ",5"].every(isNum)).toBe(true);
    expect([",", "", "2kg", "-3"].some(isNum)).toBe(false);
  });
});
