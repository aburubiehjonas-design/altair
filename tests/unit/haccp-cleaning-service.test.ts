import { describe, expect, it } from "vitest";
import { cleaningDueNow } from "@/lib/haccp/rules";

// HACCP-03 : « Après chaque service » = un passage midi, un passage soir quand il y a un service du soir.
describe("nettoyage après chaque service (HACCP-03)", () => {
  const today = "2026-12-14";
  it("jamais fait ou fait la veille : à faire", () => {
    expect(cleaningDueNow("service", null, today, "10:00", true)).toBe(true);
    expect(cleaningDueNow("service", "2026-12-13 23:10", today, "10:00", true)).toBe(true);
  });
  it("fait le midi : rien avant 17 h, à refaire le soir s'il y a un service du soir", () => {
    expect(cleaningDueNow("service", "2026-12-14 15:05", today, "16:30", true)).toBe(false);
    expect(cleaningDueNow("service", "2026-12-14 15:05", today, "17:30", true)).toBe(true);
    expect(cleaningDueNow("service", "2026-12-14 15:05", today, "17:30", false)).toBe(false);
  });
  it("fait le soir : rien jusqu'au lendemain ; « chaque jour » reste une fois par jour", () => {
    expect(cleaningDueNow("service", "2026-12-14 22:40", today, "23:00", true)).toBe(false);
    expect(cleaningDueNow("jour", "2026-12-14 09:00", today, "20:00", true)).toBe(false);
  });
});
