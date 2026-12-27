import { describe, expect, it } from "vitest";
import { lotsEnStock } from "@/lib/haccp/lots-en-stock";

const open = { closedReason: null };
const closed = { closedReason: "ecoule" };

describe("rappel : seuls les lots ouverts sont « en stock » (C12-145)", () => {
  it.each([
    [[], "0 lot en stock"],
    [[open], "1 lot en stock"],
    [[open, open], "2 lots en stock"],
    [[open, closed, closed], "1 lot en stock, 2 lots clos"],
    [[closed], "1 lot clos"],
  ])("%j : %s", (lots, texte) => {
    expect(lotsEnStock(lots)).toBe(texte);
  });
});
