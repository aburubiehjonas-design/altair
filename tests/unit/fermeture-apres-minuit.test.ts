/** C11-173 : perte ou inventaire noté à la fermeture, à 0 h 40 : la date proposée est celle du service qui finit. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { inPublishHours, OUT_OF_HOURS } from "@/lib/google/publishing";
import { serviceDay } from "@/lib/team/clock";

it("à 0 h 40, le stock du 31 décembre reste au 31, à 6 h c'est un autre jour", () => {
  expect(serviceDay(new Date("2027-01-01T00:40:00+01:00"))).toBe("2026-12-31");
  expect(serviceDay(new Date("2027-01-01T06:00:00+01:00"))).toBe("2027-01-01");
  // Nuits du changement d'heure.
  expect(serviceDay(new Date("2027-03-28T03:30:00+02:00"))).toBe("2027-03-27");
  expect(serviceDay(new Date("2027-10-31T02:30:00+01:00"))).toBe("2027-10-30");
});

it.each([
  ["pertes/page.tsx", "lossDate: serviceDay("],
  ["pertes/page.tsx", "today: serviceDay("],
  ["produits/[id]/page.tsx", "lossDate: serviceDay("],
  ["inventaires/page.tsx", "countDate: serviceDay("],
  ["inventaires/importer/page.tsx", "defaultDate={serviceDay("],
])("%s propose la date du service", (file, code) => {
  expect(readFileSync(`src/app/(app)/stocks/${file}`, "utf8")).toContain(code);
});

it("C11-174 : 22 h pile est refusé pour une actualité Google, et la phrase le dit", () => {
  expect(inPublishHours(new Date("2026-12-29T22:00:00+01:00"))).toBe(false);
  expect(inPublishHours(new Date("2026-12-29T21:59:00+01:00"))).toBe(true);
  expect(OUT_OF_HOURS).toContain("22 h non compris");
});
