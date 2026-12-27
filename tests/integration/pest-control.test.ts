import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { providersToFollow } from "@/lib/services/haccp/haccp-attente";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  addPestDocuments,
  cancelVisit,
  pestOverview,
  readPestDocument,
  removePestDocument,
  publicVisitForSigning,
  readVisitSignature,
  recordVisit,
  renewSignLink,
  runPestReminders,
  saveContract,
  setTrapPlan,
  signVisit,
  nextVisitDue,
} from "@/lib/services/haccp/pest-control";
import { testPngDataUrl } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, contractId: string;
const now = new Date("2026-12-01T09:00:00Z");

/** En-tête PNG minimal 200 × 80 (seul l'en-tête est vérifié). */
const pngDataUrl = () => testPngDataUrl(200, 80);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Nuisibles");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Nuisibles SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("nuisibles", () => {
  it("enregistre le contrat (n° Certibiocide, fréquence) et archive le précédent", async () => {
    const first = await saveContract(A.ctx, null, {
      establishmentId: est,
      providerName: "Ancien prestataire",
      visitsPerYear: "4",
      startsOn: "2025-01-01",
    });
    const c = await saveContract(A.ctx, null, {
      establishmentId: est,
      providerName: "Hygiène Plus",
      certibiocideNumber: "CERT-123",
      visitsPerYear: "6",
      startsOn: "2026-01-01",
      endsOn: "2027-12-31",
    });
    contractId = c.id;
    const [old] = await db
      .select()
      .from(schema.pestControlContracts)
      .where(eq(schema.pestControlContracts.id, first.id));
    expect(old!.archivedAt).not.toBeNull();
    await expect(
      saveContract(A.ctx, null, { establishmentId: est, providerName: "X", visitsPerYear: "100" }),
    ).rejects.toThrow();
    await expect(saveContract(B.ctx, null, { establishmentId: est, providerName: "Intrus" })).rejects.toThrow();
    await setTrapPlan(A.ctx, contractId, { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]), mime: "application/pdf" });
    await expect(setTrapPlan(A.ctx, contractId, { bytes: new Uint8Array(10), mime: "text/html" })).rejects.toThrow();
  });

  it("le technicien complète et signe par lien, une seule fois ; une activité ouvre une action corrective", async () => {
    const { visit, token } = await recordVisit(
      A.ctx,
      { establishmentId: est, visitOn: "2026-11-30", kind: "contrat" },
      { withSignLink: true, now },
    );
    expect(token).toBeTruthy();
    const pub = await publicVisitForSigning(token!, now);
    expect(pub).toMatchObject({
      establishmentName: "La Brasserie",
      providerName: "Hygiène Plus",
      certibiocideNumber: "CERT-123",
    });
    await expect(
      signVisit(
        token!,
        { technicianName: "Paul Tech", activity: "faible", pests: [], signature: pngDataUrl() },
        {},
        now,
      ),
    ).rejects.toThrow();
    await expect(
      signVisit(
        token!,
        { technicianName: "Paul Tech", activity: "faible", pests: ["rongeurs"], signature: "" },
        {},
        now,
      ),
    ).rejects.toThrow(/Tracez/);
    await signVisit(
      token!,
      {
        technicianName: "Paul Tech",
        activity: "faible",
        pests: ["rongeurs"],
        findings: "Traces dans la réserve",
        signature: pngDataUrl(),
      },
      { ip: "1.2.3.4" },
      now,
    );
    await expect(
      signVisit(token!, { technicianName: "Paul Tek", activity: "aucune", signature: pngDataUrl() }, {}, now),
    ).rejects.toThrow(/plus valable/);
    expect(await publicVisitForSigning(token!, now)).toBeNull();
    // Réponse perdue après l'écriture : la même signature renvoyée est confirmée, sans rien réécrire ; plus après 15 minutes.
    const meme = {
      technicianName: "Paul Tech",
      activity: "faible" as const,
      pests: ["rongeurs" as const],
      findings: "Traces dans la réserve",
      signature: pngDataUrl(),
    };
    expect((await signVisit(token!, meme, {}, now)).establishmentName).toBeTruthy();
    await expect(signVisit(token!, { ...meme, technicianName: "Autre Tech" }, {}, now)).rejects.toThrow(/plus valable/);
    await expect(signVisit(token!, meme, {}, new Date(now.getTime() + 16 * 60_000))).rejects.toThrow(/plus valable/);
    const signatures = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "pest_visit.sign"), eq(schema.auditLog.entityId, visit.id)));
    expect(signatures).toHaveLength(1);
    const [v] = await db.select().from(schema.pestControlVisits).where(eq(schema.pestControlVisits.id, visit.id));
    expect(v!.signedAt).not.toBeNull();
    expect(v!.signTokenExpiresAt).toBeNull();
    expect(v!.correctiveActionId).not.toBeNull();
    const acts = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(
        and(
          eq(schema.haccpCorrectiveActions.source, "nuisibles"),
          eq(schema.haccpCorrectiveActions.organizationId, A.ctx.organizationId),
        ),
      );
    expect(acts).toHaveLength(1);
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "nuisibles_activite"));
    expect(notes.length).toBeGreaterThan(0);
    expect(await readVisitSignature(A.ctx, visit.id)).not.toBeNull();
    expect(await readVisitSignature(B.ctx, visit.id)).toBeNull();
  });

  it("C01-366 : nuisibles cochés, lien de signature expiré sans être signé : l'accueil le demande", async () => {
    const asked = async (at: Date) =>
      (await providersToFollow(A.ctx, [est], at)).find((r) => r.kind === "nuisibles")!.awaited;
    const { visit } = await recordVisit(
      A.ctx,
      { establishmentId: est, visitOn: "2026-11-28", kind: "curatif", pests: ["rongeurs"] },
      { withSignLink: true, now },
    );
    const later = new Date(now.getTime() + 8 * 86_400_000);
    expect(await asked(now)).toEqual([]);
    expect(await asked(later)).toEqual([{ id: visit.id, on: "2026-11-28" }]);
    const token = await renewSignLink(A.ctx, visit.id, later);
    expect(await asked(later)).toEqual([]);
    await signVisit(
      token,
      { technicianName: "Paul Tech", activity: "forte", pests: ["rongeurs"], signature: pngDataUrl() },
      {},
      later,
    );
    expect(await asked(new Date(later.getTime() + 30 * 86_400_000))).toEqual([]);
    await cancelVisit(A.ctx, visit.id, "essai du test");
  });

  it("C01-084 : activité faible notée par l'équipe, forte constatée par le technicien : écart et alerte de plus", async () => {
    const CA = schema.haccpCorrectiveActions,
      N = schema.notifications;
    const forEst = () => db.select().from(N).where(eq(N.kind, "nuisibles_activite"));
    const known = (await forEst()).length;
    const { visit, token } = await recordVisit(
      A.ctx,
      { establishmentId: est, visitOn: "2026-11-29", kind: "curatif", activity: "faible", pests: ["rongeurs"] },
      { withSignLink: true, now },
    );
    const before = (await forEst()).length;
    // C16-202 : la personne qui note le passage n'est pas prévenue de ce qu'elle vient d'écrire.
    expect(before).toBe(known);
    await signVisit(
      token!,
      { technicianName: "Paul Tech", activity: "forte", pests: ["rongeurs"], signature: pngDataUrl() },
      {},
      now,
    );
    const acts = await db.select().from(CA).where(eq(CA.sourceId, visit.id));
    expect(acts.map((a) => a.title).sort()).toEqual([
      "Nuisibles : activité faible constatée le 29/11/2026",
      "Nuisibles : activité forte constatée le 29/11/2026",
    ]);
    const notes = await forEst();
    expect(notes.length).toBeGreaterThan(before);
    expect(notes.some((n) => /activité forte confirmée/.test(n.title))).toBe(true);
    // Passage annulé : ses deux écarts se ferment, et les tests suivants repartent sans lui.
    await cancelVisit(A.ctx, visit.id, "Passage de test");
    expect((await db.select().from(CA).where(eq(CA.sourceId, visit.id))).every((a) => a.closedAt)).toBe(true);
  });

  it("lien expiré, renouvelé, puis annulation du passage", async () => {
    const { visit, token } = await recordVisit(
      A.ctx,
      { establishmentId: est, visitOn: "2026-11-01" },
      { withSignLink: true, now: new Date("2026-11-01T09:00:00Z") },
    );
    expect(await publicVisitForSigning(token!, now)).toBeNull();
    const fresh = await renewSignLink(A.ctx, visit.id, now);
    expect(await publicVisitForSigning(fresh, now)).not.toBeNull();
    await expect(renewSignLink(B.ctx, visit.id, now)).rejects.toThrow();
    await expect(cancelVisit(A.ctx, visit.id, "x")).rejects.toThrow();
    await cancelVisit(A.ctx, visit.id, "Saisi en double");
    expect(await publicVisitForSigning(fresh, now)).toBeNull();
    await expect(recordVisit(A.ctx, { establishmentId: est, visitOn: "2027-01-01" }, { now })).rejects.toThrow(/futur/);
    await expect(recordVisit(A.ctx, { establishmentId: est, visitOn: "2016-11-29" }, { now })).rejects.toThrow(/année/);
  });

  it("vue d'ensemble : prochain passage, statistiques ; isolée par organisation", async () => {
    const o = await pestOverview(A.ctx, est, now);
    expect(o.contract?.providerName).toBe("Hygiène Plus");
    expect(o.contract?.hasPlan).toBe(true);
    expect(o.nextDue).toBe(nextVisitDue("2026-11-30", null, 6));
    expect(o.late).toBe(false);
    expect(o.last12).toBe(1);
    expect(o.withActivity).toBe(1);
    expect(o.visits.find((v) => v.cancelledAt)).toBeTruthy();
    await expect(pestOverview(B.ctx, est, now)).rejects.toThrow();
    expect((await pestOverview(B.ctx, estB, now)).contract).toBeNull();
  });

  it("rappel du planificateur : passage en retard et contrat échu, une fois par mois", async () => {
    await saveContract(B.ctx, null, {
      establishmentId: estB,
      providerName: "Vieux contrat",
      visitsPerYear: "12",
      startsOn: "2025-01-01",
      endsOn: "2026-06-30",
    });
    // C01-055 : prévenu dans les 30 jours avant la fin du contrat, ni avant ni une fois échu.
    const at = async (d: string) => {
      const o = await pestOverview(B.ctx, estB, new Date(`${d}T10:00:00Z`));
      return [o.contractEndsSoon, o.contractExpired];
    };
    expect(await at("2026-05-30")).toEqual([false, false]);
    expect(await at("2026-05-31")).toEqual([true, false]);
    expect(await at("2026-06-30")).toEqual([true, false]);
    expect(await at("2026-07-01")).toEqual([false, true]);
    // C01-310 : société suspendue, aucun écart ne s'ouvre à sa charge ; à sa réouverture, si.
    const O = schema.organizations;
    const suspendre = (suspendedAt: Date | null) =>
      db.update(O).set({ suspendedAt }).where(eq(O.id, B.ctx.organizationId));
    await suspendre(now);
    expect((await runPestReminders(now)).opened).toBe(0);
    await suspendre(null);
    const r = await runPestReminders(now);
    expect(r.opened).toBe(2);
    expect((await runPestReminders(new Date(now.getTime() + 86_400_000))).opened).toBe(0);
    const acts = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(
        and(
          eq(schema.haccpCorrectiveActions.source, "nuisibles"),
          eq(schema.haccpCorrectiveActions.organizationId, B.ctx.organizationId),
        ),
      );
    expect(acts).toHaveLength(2);
  });
});

describe("tour 17 : changement de prestataire, constat, relances", () => {
  const at = new Date("2026-12-10T09:00:00Z");
  const site = async (name: string) => {
    const co = await createCompany(A.ctx, { legalName: `${name} SAS` });
    return (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  };

  it("C01-158 : l'ancien passage garde son prestataire, l'ancien contrat reste consultable et ne se modifie plus", async () => {
    const e = await site("Change");
    const old = await saveContract(A.ctx, null, { establishmentId: e, providerName: "Premier", visitsPerYear: "4" });
    await addPestDocuments(A.ctx, "contrat", old.id, [
      { bytes: new TextEncoder().encode("%PDF-1.4 a"), name: "a.pdf" },
    ]);
    const { visit } = await recordVisit(A.ctx, { establishmentId: e, visitOn: "2026-10-01" }, { now: at });
    await saveContract(A.ctx, null, { establishmentId: e, providerName: "Second", visitsPerYear: "4" });
    const [row] = await db
      .select({ name: schema.pestControlContracts.providerName })
      .from(schema.pestControlVisits)
      .innerJoin(schema.pestControlContracts, eq(schema.pestControlContracts.id, schema.pestControlVisits.contractId))
      .where(eq(schema.pestControlVisits.id, visit.id));
    expect(row!.name).toBe("Premier");
    const o = await pestOverview(A.ctx, e, at);
    expect(o.contract?.providerName).toBe("Second");
    expect(o.formerContracts.map((x) => [x.providerName, x.documents.length, x.hasPlan])).toEqual([
      ["Premier", 1, false],
    ]);
    await expect(
      saveContract(A.ctx, old.id, { establishmentId: e, providerName: "Écran resté ouvert" }),
    ).rejects.toThrow(/remplacé/);
  });

  it("C01-160 : un retard encore ouvert n'en ouvre pas un deuxième le mois suivant ; clos sans passage, il revient", async () => {
    const e = await site("Relances");
    await saveContract(A.ctx, null, {
      establishmentId: e,
      providerName: "Lent",
      visitsPerYear: "12",
      startsOn: "2026-01-01",
    });
    const CA = schema.haccpCorrectiveActions;
    const gaps = () => db.select().from(CA).where(eq(CA.establishmentId, e));
    await runPestReminders(at);
    expect(await gaps()).toHaveLength(1);
    await runPestReminders(new Date("2027-01-05T09:00:00Z"));
    expect(await gaps()).toHaveLength(1);
    await db
      .update(CA)
      .set({ closedAt: at, closedBy: A.ctx.userId, actionTaken: "Prestataire appelé" })
      .where(eq(CA.establishmentId, e));
    await runPestReminders(new Date("2027-01-06T09:00:00Z"));
    expect(await gaps()).toHaveLength(2);
    // Clos le 31 janvier : il ne revient pas dès le lendemain, mais après quinze jours (C16-295).
    await db
      .update(CA)
      .set({ closedAt: new Date("2027-01-31T15:00:00Z"), closedBy: A.ctx.userId, actionTaken: "Rendez-vous demandé" })
      .where(and(eq(CA.establishmentId, e), isNull(CA.closedAt)));
    await runPestReminders(new Date("2027-02-01T09:00:00Z"));
    expect(await gaps()).toHaveLength(2);
    await runPestReminders(new Date("2027-02-16T09:00:00Z"));
    expect(await gaps()).toHaveLength(3);
  });

  it("C01-161 : des nuisibles cochés demandent une activité, sauf si le technicien la remplit sur son lien", async () => {
    const e = await site("Constat");
    const v = { establishmentId: e, visitOn: "2026-12-01", pests: ["rongeurs"] };
    await expect(recordVisit(A.ctx, v, { now: at })).rejects.toThrow(/faible ou forte/);
    await expect(recordVisit(A.ctx, { ...v, activity: "aucune" }, { now: at })).rejects.toThrow(/corrigez/);
    expect((await recordVisit(A.ctx, v, { now: at, withSignLink: true })).token).toBeTruthy();
    expect((await recordVisit(A.ctx, { ...v, activity: "faible" }, { now: at })).visit.id).toBeTruthy();
  });

  it("C01-162 : un nouveau contrat qui n'a pas commencé n'est pas en retard ; C01-163 : passages du contrat à part", async () => {
    expect(nextVisitDue("2026-01-10", "2026-12-01", 4)).toBe("2027-03-02");
    // C01-025 : le passage fait sous l'ancien contrat compte encore quand l'échéance tombe après le renouvellement.
    expect(nextVisitDue("2026-11-01", "2026-12-01", 4)).toBe("2027-01-31");
    expect(nextVisitDue(null, null, 4)).toBeNull();
    const e = await site("Compte");
    await recordVisit(A.ctx, { establishmentId: e, visitOn: "2026-12-01", kind: "curatif" }, { now: at });
    await recordVisit(A.ctx, { establishmentId: e, visitOn: "2026-12-02", kind: "contrat" }, { now: at });
    const o = await pestOverview(A.ctx, e, at);
    expect([o.last12, o.last12Contract]).toEqual([2, 1]);
  });
});

describe("documents nuisibles (v0.249)", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
  const pdf = new TextEncoder().encode("%PDF-1.4 contrat");
  it("contrat et bons de passage : plusieurs fichiers, retrait masqué et gardé, droits et cloisonnement", async () => {
    const { visit } = await recordVisit(
      A.ctx,
      { establishmentId: est, visitOn: "2026-11-29", kind: "curatif" },
      { now },
    );
    const staff = { ...A.ctx, role: "staff" as const };
    await addPestDocuments(staff, "bon_passage", visit.id, [
      { bytes: jpeg, name: "bon.jpg" },
      { bytes: pdf, name: "bon.pdf" },
    ]);
    await expect(addPestDocuments(staff, "contrat", contractId, [{ bytes: pdf }])).rejects.toThrow();
    await addPestDocuments(A.ctx, "contrat", contractId, [{ bytes: pdf, name: "contrat.pdf" }]);
    await expect(
      addPestDocuments(A.ctx, "bon_passage", visit.id, [{ bytes: new TextEncoder().encode("hello") }]),
    ).rejects.toThrow(/PDF/);
    await expect(addPestDocuments(B.ctx, "bon_passage", visit.id, [{ bytes: jpeg }])).rejects.toThrow();
    let o = await pestOverview(A.ctx, est, now);
    const v = o.visits.find((x) => x.id === visit.id)!;
    expect(v.documents.map((d) => d.mime).sort()).toEqual(["application/pdf", "image/jpeg"]);
    expect(o.contract!.documents.map((d) => d.name)).toEqual(["contrat.pdf"]);
    const pdfDoc = v.documents.find((d) => d.mime === "application/pdf")!;
    expect((await readPestDocument(A.ctx, pdfDoc.id))!.mime).toBe("application/pdf");
    expect(await readPestDocument(B.ctx, pdfDoc.id).catch(() => null)).toBeNull();
    const jpegDoc = v.documents.find((d) => d.mime === "image/jpeg")!;
    await removePestDocument(staff, jpegDoc.id);
    o = await pestOverview(A.ctx, est, now);
    expect(o.visits.find((x) => x.id === visit.id)!.documents).toHaveLength(1);
    await expect(db.execute(sql`delete from pest_control_documents where id = ${jpegDoc.id}`)).rejects.toThrow();
    await expect(
      db.execute(sql`update pest_control_documents set removed_at = null, removed_by = null where id = ${jpegDoc.id}`),
    ).rejects.toThrow();
    await cancelVisit(A.ctx, visit.id, "Erreur de saisie");
    await expect(addPestDocuments(A.ctx, "bon_passage", visit.id, [{ bytes: jpeg }])).rejects.toThrow(/annulé/);
  });

  it("C01-221 : passage signé ou annulé pendant qu'un autre écran agit, le refus est clair et rien n'est écrasé", async () => {
    const V = schema.pestControlVisits;
    const nouveau = () =>
      recordVisit(A.ctx, { establishmentId: est, visitOn: "2026-11-30", kind: "curatif" }, { withSignLink: true, now });
    /** Garde la ligne prise par un autre écran pendant que `action` démarre, puis valide. */
    const pendant = async (id: string, set: Partial<typeof V.$inferInsert>, action: () => Promise<unknown>) => {
      let result: Promise<unknown>;
      await db.transaction(async (tx) => {
        await tx.update(V).set(set).where(eq(V.id, id));
        result = action().then(
          () => "accepté",
          (e: Error) => e.message,
        );
        await new Promise((r) => setTimeout(r, 300));
      });
      return result!;
    };
    const a = await nouveau();
    const signe = { signedAt: now, signerName: "Paul Tek", signature: Buffer.from("x"), activity: "aucune" };
    expect(await pendant(a.visit.id, signe, () => renewSignLink(A.ctx, a.visit.id, now))).toMatch(/signé ou annulé/);
    const b = await nouveau();
    const annule = { cancelledAt: now, cancelledBy: A.ctx.userId, cancelReason: "Erreur de saisie" };
    const signer = () =>
      signVisit(b.token!, { technicianName: "Paul Tek", activity: "aucune", signature: pngDataUrl() }, {}, now);
    expect(await pendant(b.visit.id, annule, signer)).toMatch(/signé ou annulé/);
  });
});
