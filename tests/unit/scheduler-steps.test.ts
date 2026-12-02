import { describe, expect, it, vi } from "vitest";
import { runSchedulerSteps } from "@/lib/scheduler";

// TEC-002 / INT-005 : une étape qui échoue n'arrête plus les suivantes (file d'e-mails, rapports, sorties de salariés).
describe("planificateur : étapes isolées", () => {
  it("une étape qui lève est journalisée avec son nom, les suivantes s'exécutent", async () => {
    const ran: string[] = [];
    const log = { error: vi.fn(), warn: vi.fn() };
    const r = await runSchedulerSteps([
      { name: "HACCP", run: async () => { ran.push("HACCP"); throw new Error("donnée inattendue"); } },
      { name: "file d'e-mails", run: async () => { ran.push("mail"); } },
      { name: "rapports programmés", run: async () => { ran.push("rapports"); throw "chaîne levée"; } },
      { name: "sorties de salariés", run: async () => { ran.push("sorties"); } },
    ], log);
    expect(ran).toEqual(["HACCP", "mail", "rapports", "sorties"]);
    expect(r.failed).toEqual([{ name: "HACCP", error: "donnée inattendue" }, { name: "rapports programmés", error: "chaîne levée" }]);
    expect(log.error).toHaveBeenCalledTimes(2);
    expect(String(log.error.mock.calls[0]![0])).toMatch(/« HACCP » en échec/);
  });

  it("toutes les étapes de la passe ont un nom unique", async () => {
    const { schedulerSteps } = await import("@/lib/scheduler");
    const names = schedulerSteps(new Date()).map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(["HACCP", "file d'e-mails", "rapports programmés", "sorties de salariés"]));
  });
});
