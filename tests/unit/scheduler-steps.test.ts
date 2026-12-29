import { describe, expect, it, vi } from "vitest";
import { runSchedulerSteps, schedulerSteps } from "@/lib/scheduler";

// TEC-002 / INT-005 : une étape qui échoue n'arrête plus les suivantes (file d'e-mails, rapports, sorties de salariés).
describe("planificateur : étapes isolées", () => {
  it("une étape qui lève est journalisée avec son nom, les suivantes s'exécutent", async () => {
    const ran: string[] = [];
    const log = { error: vi.fn(), warn: vi.fn() };
    const r = await runSchedulerSteps(
      [
        {
          name: "HACCP",
          run: async () => {
            ran.push("HACCP");
            throw new Error("donnée inattendue");
          },
        },
        {
          name: "file d'e-mails",
          run: async () => {
            ran.push("mail");
          },
        },
        {
          name: "rapports programmés",
          run: async () => {
            ran.push("rapports");
            throw "chaîne levée";
          },
        },
        {
          name: "sorties de salariés",
          run: async () => {
            ran.push("sorties");
          },
        },
      ],
      log,
    );
    expect(ran).toEqual(["HACCP", "mail", "rapports", "sorties"]);
    expect(r.failed).toEqual([
      { name: "HACCP", error: "donnée inattendue" },
      { name: "rapports programmés", error: "chaîne levée" },
    ]);
    expect(log.error).toHaveBeenCalledTimes(2);
    expect(String(log.error.mock.calls[0]![0])).toMatch(/« HACCP » en échec/);
  });

  it("une tâche du jour dit si elle a vraiment tourné, son échec est marqué (C12-028)", async () => {
    const r = await runSchedulerSteps(
      [
        { name: "faite", quotidienne: true, run: async () => true },
        { name: "pas encore l'heure", quotidienne: true, run: async () => false },
        {
          name: "ratée",
          quotidienne: true,
          run: async () => {
            throw new Error("panne fictive");
          },
        },
      ],
      { error: vi.fn(), warn: vi.fn() },
    );
    expect(r.dailyDone).toEqual(["faite"]);
    expect(r.failed).toEqual([{ name: "ratée", error: "panne fictive", quotidienne: true }]);
  });

  it("toutes les étapes de la passe ont un nom unique", async () => {
    const { schedulerSteps } = await import("@/lib/scheduler");
    const names = schedulerSteps(new Date()).map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(["HACCP", "file d'e-mails", "sorties de salariés"]));
  });
});

// TECH-006 (audit du 13/12/2026) : les tâches des modules masqués pour tout le monde sont suspendues, pas supprimées.
describe("planificateur : modules masqués", () => {
  it("les étapes des modules masqués sont suspendues, les autres tournent", async () => {
    const { schedulerSteps, activeSchedulerSteps } = await import("@/lib/scheduler");
    const { run, paused } = activeSchedulerSteps(schedulerSteps(new Date()));
    const names = run.map((s) => s.name);
    // v0.449 : Instagram et Facebook sont dans le menu Marketing, la publication tourne.
    // v0.747 : les tâches des modules retirés du code (réservations, challenges, ALTAIR Mail, rapports) n'existent plus.
    for (const gone of [
      "réservations des plateformes",
      "rappels de réservation",
      "challenges",
      "boîtes mail",
      "rapports programmés",
      "automatisations", // v0.760 : second nettoyage, module Automatisations retiré
      "brouillons expirés",
    ])
      expect([...names, ...paused]).not.toContain(gone);
    expect(names).toEqual(
      expect.arrayContaining([
        "HACCP",
        "HACCP en retard",
        "file d'e-mails",
        "sorties de salariés",
        "actualités Google",
        "réseaux sociaux",
        "vidéos Facebook",
        "données publiques",
      ]),
    );
    expect(names.some((n) => paused.includes(n))).toBe(false);
    // Jonas 15/12/2026 : plus de rappel du matin « fournisseurs à commander ».
    expect([...names, ...paused]).not.toContain("commandes du jour");
  });

  it("une étape reprend dès que son module est de nouveau proposé", async () => {
    const { activeSchedulerSteps } = await import("@/lib/scheduler");
    const steps = [
      { name: "a", module: "reservations", run: async () => {} },
      { name: "b", run: async () => {} },
    ];
    expect(activeSchedulerSteps(steps, () => false)).toMatchObject({ paused: ["a"], run: [{ name: "b" }] });
    expect(activeSchedulerSteps(steps, () => true).paused).toEqual([]);
  });

  it("chaque module cité par une étape existe dans le registre", async () => {
    const { schedulerSteps } = await import("@/lib/scheduler");
    const { findModule } = await import("@/lib/modules/registry");
    for (const s of schedulerSteps(new Date())) if (s.module) expect(findModule(s.module), s.module).toBeTruthy();
  });

  it("réactiver un côté rend ses modules à nouveau proposés", async () => {
    const { moduleOfferedAnywhere } = await import("@/lib/modules/packs");
    const all = { "finance-pilotage": true, "autres-modules": true, "outils-secondaires": true } as const;
    expect(moduleOfferedAnywhere("integrations")).toBe(false);
    expect(moduleOfferedAnywhere("integrations", all)).toBe(true);
    expect(moduleOfferedAnywhere("haccp")).toBe(true);
  });
});

describe("ordre des étapes", () => {
  it("les alertes réglées passent avant les e-mails et les push gardés pour le matin (C16-125)", () => {
    const names = schedulerSteps(new Date()).map((s) => s.name);
    const settled = names.indexOf("alertes réglées");
    expect(settled).toBeGreaterThan(-1);
    expect(settled).toBeLessThan(names.indexOf("file d'e-mails"));
    expect(settled).toBeLessThan(names.indexOf("notifications push"));
  });

  it("publications Instagram et Facebook : après la préparation, avant les statistiques, chacune à part (C04-406)", () => {
    const names = schedulerSteps(new Date()).map((s) => s.name);
    const envoi = names.indexOf("publications Instagram et Facebook");
    expect(names.indexOf("images des publications")).toBe(names.indexOf("réseaux sociaux") + 1);
    expect(envoi).toBe(names.indexOf("images des publications") + 1);
    expect(names.indexOf("statistiques Instagram et Facebook")).toBe(envoi + 1);
  });

  it("abonnements : un compte en échec fait échouer l'étape, pour que la supervision le dise (C14-157)", async () => {
    const billing = await import("@/lib/services/billing/billing-run");
    const run = vi.spyOn(billing, "runBilling").mockResolvedValue({ invoices: 2, mails: 0, failed: 1 });
    const step = schedulerSteps(new Date()).find((s) => s.name === "abonnements des membres")!;
    await expect(step.run()).rejects.toThrow(/1 traitement\(s\) en échec/);
    run.mockResolvedValue({ invoices: 2, mails: 0, failed: 0 });
    await expect(step.run()).resolves.toBeUndefined();
    run.mockRestore();
  });
});
