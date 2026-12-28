import { expect, it } from "vitest";
import { avisConservationLongue } from "@/lib/haccp/kitchen-labels";
import { tonReponse } from "@/lib/haccp/ton-reponse";

it("« 30 » tapé pour « 3 » se voit, la durée déjà décidée reste muette (tour 158)", () => {
  const avis = avisConservationLongue(30, null)!;
  expect(avis).toContain("30 jours");
  expect(tonReponse("success", `Enregistré. ${avis}`)).toBe("warning");
  expect(avisConservationLongue(30, 3)).not.toBeNull();
  expect(avisConservationLongue(7, 7)).toBeNull();
  for (const n of [null, 1, 3, 3.5, 95]) expect(avisConservationLongue(n, null)).toBeNull();
});
