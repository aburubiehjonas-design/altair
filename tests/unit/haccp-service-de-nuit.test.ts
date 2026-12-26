import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checklistDue } from "@/lib/haccp/rules";
import { dureeMinutes, serviceDay, serviceHHMM } from "@/lib/haccp/service-time";

const lire = (f: string) => readFileSync(`src/app/(app)/${f}`, "utf8");

/** Tour 21 de l'appli HACCP : le service du soir continue après minuit, jusqu'à 4 h. */
describe("service de nuit", () => {
  const minuitTrente = new Date("2026-12-24T23:35:00Z"); // 25/12, 0 h 35 à Paris

  it("à 0 h 35, une liste à remplir avant 23 h est en retard", () => {
    expect(serviceDay(minuitTrente)).toBe("2026-12-24");
    expect(checklistDue("23:00", false, serviceHHMM(minuitTrente))).toBe("en_retard");
    expect(checklistDue("23:00", false, serviceHHMM(new Date("2026-12-24T21:00:00Z")))).toBe("a_faire");
  });

  it("les écrans suivent la journée de service, pas la date du calendrier", () => {
    expect(lire("cadre-tablette.tsx")).toContain("haccpPeople(s.tablet, serviceDay(new Date()))");
    expect(lire("haccp/checklists/page.tsx")).toContain("haccpNow(s.ctx, est.id)");
    expect(readFileSync("src/lib/services/haccp/haccp-now.ts", "utf8")).toContain("nowHHMM = serviceHHMM(now)");
    expect(lire("haccp/etiquettes/page.tsx")).toContain("labelPreparers(s.ctx, est.id, service)");
  });

  it("une durée longue se lit en heures", () => {
    expect(dureeMinutes(45)).toBe("45 min");
    expect(dureeMinutes(60)).toBe("1 h 00");
    expect(dureeMinutes(1107)).toBe("18 h 27");
  });
});
