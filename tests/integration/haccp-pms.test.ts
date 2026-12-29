import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createCleaningPreset } from "@/lib/services/haccp/haccp-nettoyage-plan";
import {
  haccpPms,
  haccpPmsPdf,
  pmsBlocks,
  savePmsCcpAnswers,
  savePmsFamilies,
  savePmsSettings,
  validatePms,
} from "@/lib/services/haccp/haccp-pms";
import { PRODUCTION_FAMILIES, answerKey } from "@/lib/haccp/ccp";
import { createHaccpShare, publicHaccpSharePms } from "@/lib/services/haccp/haccp-inspector-share";
import { makeTenant, resetTestDatabase } from "./helpers";

// HX-05 (v0.612) : validation refusée tant qu'une section manque. Pour tester la suite (empreinte, « à revalider »),
// le plan peut être rendu complet le temps d'un test (sections manquantes passées « à valider »).
const pmsState = vi.hoisted(() => ({ complete: false }));
vi.mock("@/lib/haccp/pms", async (orig) => {
  const m = await orig<typeof import("@/lib/haccp/pms")>();
  return {
    ...m,
    buildPms: (input: Parameters<typeof m.buildPms>[0]) => {
      const r = m.buildPms(input);
      if (!pmsState.complete) return r;
      const sections = r.sections.map((s) => ({
        ...s,
        status: s.status === "manquant" ? ("a_valider" as const) : s.status,
        blocks: s.blocks.filter((b) => b.kind !== "missing"),
      }));
      return {
        sections,
        todo: [],
        counts: { ...r.counts, a_valider: r.counts.a_valider + r.counts.manquant, manquant: 0 },
      };
    },
  };
});

const T = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: AccessContext;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("PlanSanitaire");
  B = await makeTenant("PlanVoisin");
  const co = await createCompany(A.ctx, { legalName: "Plan SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie du Plan" })).id;
  cook = { ...A.ctx, role: "staff" };
});
afterAll(async () => {
  await pool.end();
});

describe("plan de maîtrise sanitaire (v0.390)", () => {
  it("se rédige depuis les réglages, avec les manques signalés", async () => {
    let p = await haccpPms(A.ctx, est);
    expect(p.todo.some((t) => t.href === "/haccp/equipements")).toBe(true);
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo cuisine",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
    });
    await createCleaningPreset(A.ctx, est);
    p = await haccpPms(A.ctx, est);
    expect(JSON.stringify(p.sections)).toContain("Frigo cuisine");
    expect(p.todo.some((t) => t.href === "/haccp/equipements")).toBe(false);
    expect(p.validation).toBeNull();
  });

  it("réglages : responsable, activité, eau, déchets ; tracés au journal ; réservés à la direction", async () => {
    await savePmsSettings(A.ctx, {
      establishmentId: est,
      responsibleName: "Chef de cuisine",
      onSite: "oui",
      takeaway: "non",
      delivery: "",
      waterSource: "reseau_public",
      waterNote: "",
      wasteNote: "Collecte chaque soir.",
    });
    const p = await haccpPms(A.ctx, est);
    expect(p.settings).toMatchObject({
      responsibleName: "Chef de cuisine",
      onSite: true,
      takeaway: false,
      delivery: null,
      waterSource: "reseau_public",
      wasteNote: "Collecte chaque soir.",
    });
    expect(p.todo.some((t) => t.href === "/haccp/pms#reglages")).toBe(false);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "haccp.pms_settings")),
      );
    expect(audit.length).toBe(1);
    await expect(savePmsSettings(cook, { establishmentId: est, responsibleName: "x" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(savePmsSettings(A.ctx, { establishmentId: est, waterSource: "citerne" as never })).rejects.toThrow();
    // Le cuisinier lit le plan.
    expect((await haccpPms(cook, est)).establishmentName).toBe("Brasserie du Plan");
  });

  it("validation : à jour tant que les réglages ne changent pas, « à revalider » ensuite", async () => {
    await expect(validatePms(A.ctx, est, "Jonas Test")).rejects.toThrow(/Plan incomplet/);
    pmsState.complete = true;
    await validatePms(A.ctx, est, "Jonas Test");
    let p = await haccpPms(A.ctx, est);
    expect(p.validation).toMatchObject({ by: "Jonas Test", upToDate: true });
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Congélateur",
      kind: "congelateur",
      tempMax: "-18",
    });
    p = await haccpPms(A.ctx, est);
    expect(p.validation?.upToDate).toBe(false);
    await expect(validatePms(cook, est, "x")).rejects.toBeInstanceOf(PermissionDeniedError);
    pmsState.complete = false;
  });

  it("C01-337 : validé et inchangé, le plan n'écrit plus « À valider » ; un réglage changé le remet", async () => {
    const p = await haccpPms(A.ctx, est);
    const texte = (adopted: boolean) => JSON.stringify(pmsBlocks(p, "", null, adopted));
    expect(texte(false)).toContain("À VALIDER : ");
    expect(texte(false)).toContain("· À valider");
    expect(texte(true)).not.toMatch(/À VALIDER|À valider/);
    expect(texte(true)).toContain("· Validé");
    // Ce qui manque reste dit, validé ou non.
    expect(texte(true)).toContain("DONNÉE MANQUANTE");
  });

  it("PDF et isolement : un autre restaurant ne lit ni ne règle ce plan", async () => {
    const pdf = await haccpPmsPdf(A.ctx, est);
    expect(Buffer.from(pdf.bytes).subarray(0, 5).toString()).toBe("%PDF-");
    await expect(haccpPms(B.ctx, est)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(savePmsSettings(B.ctx, { establishmentId: est, responsibleName: "Intrus" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    const rows = await db
      .select()
      .from(schema.haccpPmsProfiles)
      .where(eq(schema.haccpPmsProfiles.establishmentId, est));
    expect(rows[0]!.responsibleName).toBe("Chef de cuisine");
  });

  it("accès contrôleur : le plan se télécharge avec le lien, et la consultation est tracée", async () => {
    const share = await createHaccpShare(
      A.ctx,
      { establishmentId: est, from: T, to: T, hours: 4, authorName: "Direction" },
      T,
    );
    const d = await publicHaccpSharePms(share.token, "https://altair.test", "203.0.113.9");
    expect(d.establishmentName).toBe("Brasserie du Plan");
    // C01-120 : scellé comme le dossier, le contrôleur peut vérifier le fichier reçu.
    const seals = await db
      .select()
      .from(schema.haccpSealedExports)
      .where(and(eq(schema.haccpSealedExports.establishmentId, est), eq(schema.haccpSealedExports.kind, "pms")));
    expect(seals.map((x) => x.sha256)).toContain(createHash("sha256").update(d.bytes).digest("hex"));
    for (const from of ["2026-02-31", "2026-02-30"])
      await expect(
        createHaccpShare(A.ctx, { establishmentId: est, from, to: from, hours: 4, authorName: "Direction" }, T),
      ).rejects.toThrow(/Période invalide/);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "haccp.share_access")),
      );
    expect(audit.some((a) => (a.after as { kind?: string }).kind === "pms")).toBe(true);
    await expect(publicHaccpSharePms("x".repeat(43), "https://altair.test", null)).rejects.toThrow();
  });
});

describe("validation sans responsable (v0.390)", () => {
  it("celui qui valide devient le responsable, et le plan reste « validé »", async () => {
    const co = await createCompany(A.ctx, { legalName: "Plan Deux SAS" });
    const e2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Café du Plan" })).id;
    // Plan incomplet : refusé, et rien n'est écrit (pas même le responsable).
    await expect(validatePms(A.ctx, e2, "Gérante Test")).rejects.toThrow(/Plan incomplet/);
    expect((await haccpPms(A.ctx, e2)).settings.responsibleName).toBeNull();
    pmsState.complete = true;
    try {
      await validatePms(A.ctx, e2, "Gérante Test");
      const p = await haccpPms(A.ctx, e2);
      expect(p.settings.responsibleName).toBe("Gérante Test");
      expect(p.validation?.upToDate).toBe(true);
    } finally {
      pmsState.complete = false;
    }
  });
});

describe("plan sanitaire avec l'offre HACCP seule (C01-179)", () => {
  it("un fournisseur noté à la main sur une réception entre dans le plan, une seule fois", async () => {
    for (const supplierName of ["Primeur du Plan", "primeur du plan "])
      await createReceptionControl(A.ctx, {
        establishmentId: est,
        supplierName,
        decision: "accepte",
        lines: [{ label: "Salades", category: "frais_global", temperature: "3" }],
      } as never);
    const p = await haccpPms(A.ctx, est);
    const sec = p.sections.find((s) => s.id === "approvisionnement")!;
    expect(sec.status).not.toBe("manquant");
    expect(JSON.stringify(sec.blocks).match(/primeur du plan/gi)).toHaveLength(1);
  });
});

describe("deux personnes sur le plan (tour 48)", () => {
  let e3: string;
  beforeAll(async () => {
    const co = await createCompany(A.ctx, { legalName: "Plan Trois SAS" });
    e3 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot du Plan" })).id;
  });

  it("C01-289 : un plan changé depuis l'affichage n'est pas validé sans avoir été relu", async () => {
    pmsState.complete = true;
    try {
      const vu = (await haccpPms(A.ctx, e3)).fingerprint;
      await saveEquipment(A.ctx, null, {
        establishmentId: e3,
        name: "Frigo ajouté",
        kind: "refrigerateur",
        tempMax: "4",
      });
      await expect(validatePms(A.ctx, e3, "Gérante Test", { vu })).rejects.toThrow(/a changé depuis l'ouverture/);
      expect((await haccpPms(A.ctx, e3)).validation).toBeNull();
      // Relu : la validation passe, même si elle pose aussi le responsable (qui change l'empreinte).
      const relu = (await haccpPms(A.ctx, e3)).fingerprint;
      expect((await validatePms(A.ctx, e3, "Gérante Test", { vu: relu })).version).toBe(1);
      expect((await haccpPms(A.ctx, e3)).validation?.upToDate).toBe(true);
    } finally {
      pmsState.complete = false;
    }
  });

  it("C12-370 : deux fiches du même nom ne font pas passer un plan signé « à revalider »", async () => {
    pmsState.complete = true;
    try {
      const M = schema.coolingMethods,
        I = schema.purchaseItems,
        commun = { organizationId: A.org.id, name: "Jumeau du plan", createdBy: A.userId };
      for (const [method, unit] of [
        ["cellule", "kg"],
        ["bain_glace", "pièce"],
      ] as const) {
        await db.insert(M).values({ ...commun, establishmentId: e3, method });
        await db.insert(I).values({ ...commun, unit, category: "food", openedShelfLifeDays: unit === "kg" ? 2 : 5 });
      }
      await validatePms(A.ctx, e3, "Gérante Test");
      // La base choisit elle-même entre lire la table ou l'index : les deux chemins sont essayés.
      const aJour = () =>
        db.transaction(async (tx) => {
          const plan = async () => (await haccpPms(A.ctx, e3, undefined, tx as unknown as typeof db)).validation;
          const index = await plan();
          await tx.execute(sql`SET LOCAL enable_indexscan = off`);
          await tx.execute(sql`SET LOCAL enable_bitmapscan = off`);
          return index?.upToDate && (await plan())?.upToDate;
        });
      expect(await aJour()).toBe(true);
      // Une fiche réenregistrée sans rien changer va se ranger derrière sa jumelle dans la base.
      await db.update(M).set({ name: commun.name }).where(eq(M.method, "cellule"));
      expect(await aJour()).toBe(true);
      await db.update(I).set({ name: commun.name }).where(eq(I.unit, "kg"));
      expect(await aJour()).toBe(true);
    } finally {
      pmsState.complete = false;
    }
  });

  it("C01-290 : familles, chacun ne change que les cases qu'il a touchées", async () => {
    const [a, b, c] = PRODUCTION_FAMILIES.map((f) => f.code) as [string, string, string];
    const familles = async () => (await haccpPms(A.ctx, e3)).method.families;
    await savePmsFamilies(A.ctx, { establishmentId: e3, families: [a] });
    // Les deux pages montrent [a] : la première ajoute b, la seconde ajoute c.
    await savePmsFamilies(A.ctx, { establishmentId: e3, families: [a, b] }, undefined, [b]);
    await savePmsFamilies(A.ctx, { establishmentId: e3, families: [a, c] }, undefined, [c]);
    expect([...(await familles())].sort()).toEqual([a, b, c].sort());
    await savePmsFamilies(A.ctx, { establishmentId: e3, families: [b, c] }, undefined, [a]);
    expect([...(await familles())].sort()).toEqual([b, c].sort());
  });

  it("C01-290 : arbre de décision, la réponse d'un collègue sur une autre case reste", async () => {
    const f = PRODUCTION_FAMILIES[0]!;
    const step = f.steps[0]!.step;
    const rep = (q: boolean[]) =>
      Object.fromEntries(
        f.steps.map((s) => [answerKey(f.code, s.step), s.step === step ? q : [true, false, false, false]]),
      );
    const enregistrer = (q: boolean[], touchee?: number) =>
      savePmsCcpAnswers(
        A.ctx,
        { establishmentId: e3, family: f.code, answers: rep(q) },
        undefined,
        touchee === undefined
          ? undefined
          : new Set(
              f.steps
                .flatMap((s) => [0, 1, 2, 3].map((i) => `${s.step}.${i}`))
                .filter((k) => k !== `${step}.${touchee}`),
            ),
      );
    await enregistrer([true, false, false, false]);
    await enregistrer([true, true, false, false], 1);
    await enregistrer([true, false, true, false], 2);
    const [row] = await db
      .select({ a: schema.haccpPmsProfiles.ccpAnswers })
      .from(schema.haccpPmsProfiles)
      .where(eq(schema.haccpPmsProfiles.establishmentId, e3));
    expect(row!.a![answerKey(f.code, step)]).toEqual([true, true, true, false]);
  });
});
