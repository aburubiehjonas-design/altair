import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, updateEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listServices } from "@/lib/services/reservations/reservations-services";
import { quickSetupEstablishment, setStepSkipped, setupGuide } from "@/lib/services/account/setup-guide";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;
const step = (g: Awaited<ReturnType<typeof setupGuide>>, k: string) => g.steps.find((s) => s.key === k)!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Guide");
  B = await makeTenant("Autre");
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Autre SAS" })).id,
      name: "Ailleurs",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("configuration guidée", () => {
  it("organisation vide : société en premier, toutes les étapes du cahier présentes, rien d'inventé", async () => {
    const g = await setupGuide(A.ctx);
    expect(g.next?.key).toBe("societe");
    expect(g.done).toBe(0);
    expect(g.percent).toBe(0);
    // Les 20 étapes du cahier (§20) figurent toutes, une seule fois.
    const specs = g.steps
      .map((s) => s.spec)
      .filter((n): n is number => n !== null)
      .sort((a, b) => a - b);
    expect(specs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(g.phases.map((p) => p.key)).toEqual(["structure", "activite", "donnees", "logiciels", "pilotage"]);
    // Accès externes absents : jamais cochés, jamais comptés.
    for (const k of ["cashpad", "reseaux", "whatsapp"]) expect(step(g, k).status).toBe("awaiting_api");
    expect(step(g, "obligations").status).toBe("awaiting_validation");
  });

  it("informations manquantes établissement par établissement, puis étapes cochées sur les vraies données", async () => {
    const co = (await createCompany(A.ctx, { legalName: "Guide SAS" })).id;
    est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
    let g = await setupGuide(A.ctx);
    expect(step(g, "societe").status).toBe("done");
    expect(step(g, "siret").missing).toEqual(["Bistrot : SIRET manquant"]);
    expect(step(g, "horaires").missing).toEqual(["Bistrot : aucun horaire de service"]);
    expect(g.next?.key).toBe("etablissement");
    await updateEstablishment(A.ctx, est, {
      name: "Bistrot",
      addressLine: "1 rue Exemple",
      postalCode: "75001",
      city: "Paris",
      siret: "732 082 902 00006",
      apeCode: "56.10A",
      idcc: "1979",
    });
    g = await setupGuide(A.ctx);
    for (const k of ["etablissement", "siret", "activite", "convention"]) expect(step(g, k).status, k).toBe("done");
    expect(g.next?.key).toBe("employeur");
    await createSupplier(A.ctx, { name: "Primeur" } as never);
    expect(step(await setupGuide(A.ctx), "fournisseurs").status).toBe("done");
  });

  it("réglage express : type d'établissement et services du midi et du soir, tracés, jamais en double", async () => {
    const r = await quickSetupEstablishment(A.ctx, {
      establishmentId: est,
      kind: "brasserie",
      weekdays: [2, 3, 4, 5, 6],
      lunch: true,
      lunchFrom: "12:00",
      lunchTo: "14:00",
      dinner: true,
      dinnerFrom: "19:30",
      dinnerTo: "22:30",
    });
    expect(r).toEqual({ kindChanged: true, created: ["Midi", "Soir"] });
    const services = await listServices(A.ctx, est);
    expect(services.map((s) => [s.name, s.weekdays, s.firstTime, s.lastTime])).toEqual([
      ["Midi", [2, 3, 4, 5, 6], "12:00", "14:00"],
      ["Soir", [2, 3, 4, 5, 6], "19:30", "22:30"],
    ]);
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, est));
    expect(e!.kind).toBe("brasserie");
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.entityId, est),
          eq(schema.auditLog.action, "establishment.update"),
        ),
      );
    expect(audits.some((a) => (a.after as { kind?: string }).kind === "brasserie")).toBe(true);
    expect(step(await setupGuide(A.ctx), "horaires").status).toBe("done");
    // Horaires existants : jamais remplacés depuis le réglage express ; le type seul reste modifiable.
    await expect(
      quickSetupEstablishment(A.ctx, { establishmentId: est, kind: "bar", weekdays: [1], lunch: true }),
    ).rejects.toThrow(/déjà des horaires/);
    expect((await quickSetupEstablishment(A.ctx, { establishmentId: est, kind: "bar" })).created).toEqual([]);
    // Saisies incohérentes refusées.
    await expect(quickSetupEstablishment(A.ctx, { establishmentId: est, kind: "fusee" as never })).rejects.toThrow();
  });

  it("réglage express : isolation entre organisations et réservé à la direction", async () => {
    await expect(quickSetupEstablishment(A.ctx, { establishmentId: estB, kind: "bar" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(
      quickSetupEstablishment({ ...A.ctx, role: "manager" }, { establishmentId: est, kind: "bar" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(setupGuide({ ...A.ctx, role: "chef" })).rejects.toBeInstanceOf(PermissionDeniedError);
    const [b] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, estB));
    expect(b!.kind).toBe("restaurant");
  });

  it("« pas concerné » : seulement sur les étapes prévues, compté comme terminé, réversible et tracé", async () => {
    const before = await setupGuide(A.ctx);
    expect(step(before, "salaries").status).toBe("todo");
    await setStepSkipped(A.ctx, "salaries", true);
    const g = await setupGuide(A.ctx);
    expect(step(g, "salaries").status).toBe("skipped");
    expect(g.done).toBe(before.done + 1);
    await expect(setStepSkipped(A.ctx, "siret", true)).rejects.toThrow(/pas concerné/);
    await expect(setStepSkipped(A.ctx, "cashpad", true)).rejects.toThrow(/pas concerné/);
    // Une organisation voisine n'est pas affectée.
    expect(step(await setupGuide(B.ctx), "salaries").status).toBe("todo");
    await setStepSkipped(A.ctx, "salaries", false);
    expect(step(await setupGuide(A.ctx), "salaries").status).toBe("todo");
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.entityType, "organization")),
      );
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(["onboarding.step_skip", "onboarding.step_unskip"]),
    );
  });
});
