import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openDays } from "@/lib/reservations/rules";

const day = (d: string, n: number) => ({ day: d, rows: Array.from({ length: n }) });

describe("réservations à venir : jours montrés en entier (C04-198)", () => {
  const week = [day("2026-12-25", 15), day("2026-12-26", 20), day("2026-12-27", 10), day("2026-12-28", 1)];
  it("les premiers jours tant que la liste reste courte, puis le jour demandé", () => {
    expect([...openDays(week, null)]).toEqual(["2026-12-25", "2026-12-26"]);
    expect([...openDays(week, "2026-12-28")]).toEqual(["2026-12-25", "2026-12-26", "2026-12-28"]);
    expect([...openDays(week, "2027-01-05")]).toEqual(["2026-12-25", "2026-12-26"]);
  });
  it("peu de réservations : tout reste ouvert, et le premier jour l'est toujours", () => {
    expect(openDays(week.slice(2), null).size).toBe(2);
    expect([...openDays([day("2026-12-31", 300), day("2027-01-01", 1)], null)]).toEqual(["2026-12-31"]);
    expect(openDays([], "2026-12-31").size).toBe(0);
  });
});

it("habitués à faire revenir : le nom garde une largeur lisible au téléphone (C04-199)", () => {
  const src = readFileSync("src/app/(app)/clients/analyse/page.tsx", "utf8");
  expect(src).toMatch(/data-at-risk[\s\S]*min-w-0 flex-1 basis-40/);
});
