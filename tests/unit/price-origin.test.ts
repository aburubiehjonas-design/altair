import { expect, it } from "vitest";
import { priceOrigin } from "@/lib/purchasing/price-origin";

it("un prix dit s'il vient d'une réception, d'une facture ou du catalogue (CMD-352)", () => {
  const p = { supplier: "Halles", date: "2026-12-12" };
  expect(priceOrigin({ ...p, source: "reception" })).toBe("Halles, réception du 12/12/2026");
  expect(priceOrigin({ ...p, source: "pennylane" })).toBe("Halles, facture Pennylane du 12/12/2026");
  expect(priceOrigin({ ...p, source: "catalogue" })).toBe("Prix catalogue du 12/12/2026");
  expect(priceOrigin({ ...p, source: "catalogue", date: "" })).toBe("Prix catalogue");
});
