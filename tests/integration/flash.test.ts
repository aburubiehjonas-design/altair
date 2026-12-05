import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { importSalesFile } from "@/lib/services/sales";
import { saveBudget } from "@/lib/services/budget";
import { createEmployee } from "@/lib/services/team";
import { createShift } from "@/lib/services/planning";
import { createUser } from "@/lib/services/auth";
import {
  FlashError, addFlashPhoto, flashDay, flashDetail, flashHistory, markFlashShared, readFlashPhoto, removeFlashPhoto, reopenFlash, saveFlashDraft, saveFlashSettings, validateFlash,
} from "@/lib/services/flash";
import { makeTenant, resetTestDatabase } from "./helpers";
import { testPng } from "../fixtures/png";
const PNG_1x1 = testPng(4, 4);

// Données fictives uniquement (aucune valeur des captures du restaurant pilote).
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const D = "2026-11-25"; // mercredi, journée passée
const NOW = new Date("2026-11-25T15:30:00Z"); // 16 h 30 à Paris
const as = (role: AccessContext["role"], extra: Partial<AccessContext> = {}): AccessContext => ({ ...A.ctx, role, ...extra });
const field = (d: Awaited<ReturnType<typeof flashDetail>>, key: string) => d.fields.find((f) => f.key === key);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Flash");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Flash SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Comptoir" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "L'Annexe" })).id;

  // Ventes du jour au format v2 : matin, midi (dont un groupe et un pass touristique), soir.
  const v2 = ["type_ligne;date;heure;reference;ligne;service;canal;serveur;table;categorie;produit;quantite;montant_ttc;taux_tva;montant_ht;remise_ttc;offert_ttc;couverts;mode_paiement",
    `article;${D};09:10;T-1;1;;sur place;Julie;1;Boissons;Café;2;5,50;10;5,00;0;0;;CB`,
    `article;${D};11:40;T-2;1;;sur place;Julie;2;Cuisine;Plat;2;44,00;10;40,00;0;0;2;CB`,
    `article;${D};12:30;T-3;1;;sur place;Julie;Groupe Club;Cuisine;Menu groupe;12;330,00;10;300,00;0;0;12;CB`,
    `article;${D};13:00;T-4;1;;sur place;Julie;4;Pass;Go City Pass;3;0,00;10;0,00;0;0;3;Go City`,
    `article;${D};20:00;T-5;1;;sur place;Julie;5;Cuisine;Menu;3;66,00;10;60,00;0;0;3;Espèces`].join("\n");
  expect((await importSalesFile(A.ctx, { establishmentId: est, fileName: "v2.csv", content: v2, today: "2026-11-30" })).ok).toBe(true);
  // 28 jours avant : CA TTC/HT = 1,10 (taux de 10 %).
  expect((await importSalesFile(A.ctx, { establishmentId: est, fileName: "hist.csv", content: "date;reference;categorie;montant_ttc;taux_tva;couverts\n2026-11-10;H1;Cuisine;110,00;10;2", today: "2026-11-30" })).ok).toBe(true);
  await saveBudget(A.ctx, { establishmentId: est, month: "2026-11", revenueHt: "3000", covers: "150", laborCostPct: "30" });

  // Responsable au planning : salarié relié au compte du gérant (rôle propriétaire).
  const emp = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Lina", birthName: "Fictive", contract: { kind: "cdi", startDate: "2026-01-01", position: "Directrice", weeklyHours: "35", hourlyRateGross: "15.00" } })).id;
  await db.update(schema.employees).set({ userId: A.ctx.userId }).where(eq(schema.employees.id, emp));
  await createShift(A.ctx, { establishmentId: est, employeeId: emp, date: D, startTime: "07:30", endTime: "17:00" });

  // Réservation de groupe au midi (14 couverts) et une petite table (non comptée).
  for (const [time, covers, name] of [["12:30", 14, "Club"], ["12:00", 2, "Duo"]] as const) {
    await db.insert(schema.reservations).values({ organizationId: A.ctx.organizationId, establishmentId: est, day: D, time, startsAt: new Date(`${D}T${time}:00+01:00`), endsAt: new Date(`${D}T15:00:00+01:00`), covers, name, createdBy: A.ctx.userId });
  }
});
afterAll(async () => { await pool.end(); });

describe("Flash : données automatiques et provenance", () => {
  it("Let's Start : objectifs calculés, MS du jour proposée, météo signalée non disponible, jamais 0", async () => {
    const d = await flashDetail(A.ctx, est, D, "lets_start", NOW);
    expect(field(d, "revenue_target_ht")?.display).toBe("100 €"); // 3 000 € ÷ 30 jours
    expect(field(d, "revenue_target_ttc")?.display).toBe("110 €"); // × 110 / 100 sur les 28 jours précédents
    expect(field(d, "revenue_target_ttc")?.origin).toBe("calc");
    expect(field(d, "ms_month_target")?.display).toBe("30,0 %");
    const ms = field(d, "ms_day_target")!;
    expect(ms.display).toBeNull();
    expect(ms.proposal).not.toBeNull();
    expect(field(d, "weather")?.origin).toBe("unavailable");
    expect(field(d, "weather")?.display).toBeNull();
    expect(d.onDuty).toEqual(["Lina"]);
    expect(d.progress.missing).toEqual(expect.arrayContaining(["Objectif MS du jour", "Photo : Feuille de match", "Photo : Présentation extérieure"]));
    expect(d.message).toContain("🚀 LET'S START – LE COMPTOIR");
    expect(d.message).toContain("📆 Date : mercredi 25 novembre");
    expect(d.message).toContain("🌤️ Météo : Donnée manquante");
  });

  it("Avant midi : CA TTC sur la plage 7 h-12 h (café + plat), plat du jour facultatif", async () => {
    const d = await flashDetail(A.ctx, est, D, "avant_midi", NOW);
    expect(field(d, "morning_ttc")?.display).toBe("49,50 €");
    expect(field(d, "morning_ttc")?.origin).toBe("sync");
    expect(d.progress).toMatchObject({ done: 1, total: 2, missing: ["Photo : Ardoise des plats du jour"] });
  });

  it("Flash 16h : CA, couverts, TM, CM du midi ; groupes et Go City ; commentaire obligatoire", async () => {
    await saveFlashSettings(A.ctx, est, { groupKeyword: "groupe", goCityKeyword: "go city", goCityEnabled: true });
    const d = await flashDetail(A.ctx, est, D, "flash_16h", NOW);
    // Midi = 11:00-16:00 (aucune colonne service) : T-2, T-3, T-4.
    expect(field(d, "lunch_ttc")?.display).toBe("374 €");
    expect(field(d, "lunch_covers")?.display).toBe("17");
    expect(field(d, "lunch_avg_ticket")?.display).toBe("124,67 €"); // 374 ÷ 3 tickets
    expect(field(d, "lunch_avg_cover")?.display).toBe("22 €"); // 374 ÷ 17
    expect(field(d, "groups_ttc")?.display).toBe("330 €"); // sous-total, jamais ajouté au CA
    expect(field(d, "groups_pax")?.display).toBe("14");
    expect(field(d, "go_city")?.display).toBe("3");
    expect(field(d, "comment")?.required).toBe(true);
    expect(d.state).toBe("en_retard"); // 16 h 30 : plus de 30 min après l'heure prévue, commentaire absent
    expect(d.message).toContain("🚌 Groupes TTC : 330 € (14 pax)");
  });

  it("aucune vente : « Donnée manquante » avec motif, saisie de secours marquée « Saisie »", async () => {
    const d = await flashDetail(A.ctx, est2, D, "flash_16h", NOW);
    const ca = field(d, "lunch_ttc")!;
    expect(ca.display).toBeNull();
    expect(ca.hint).toMatch(/Aucune vente importée/);
    expect(ca.input).toBe("eur");
    await saveFlashDraft(A.ctx, { establishmentId: est2, day: D, kind: "flash_16h", manual: { lunch_ttc: "1 000,50", lunch_covers: "20", lunch_tickets: "10" } }, NOW);
    const e = await flashDetail(A.ctx, est2, D, "flash_16h", NOW);
    expect(field(e, "lunch_ttc")).toMatchObject({ display: "1 000,50 €", origin: "manual" });
    expect(field(e, "lunch_avg_cover")?.display).toBe("50,03 €");
    expect(field(e, "lunch_avg_ticket")?.display).toBe("100,05 €");
  });
});

describe("Flash : brouillon, validation, partage, réouverture", () => {
  it("refuse une clé inconnue, un nombre invalide et une date future", async () => {
    await expect(saveFlashDraft(A.ctx, { establishmentId: est, day: D, kind: "flash_16h", manual: { hack: "1" } }, NOW)).rejects.toThrow(FlashError);
    await expect(saveFlashDraft(A.ctx, { establishmentId: est, day: D, kind: "flash_16h", manual: { lunch_covers: "douze" } }, NOW)).rejects.toThrow(/nombre/);
    await expect(saveFlashDraft(A.ctx, { establishmentId: est, day: "2026-11-26", kind: "flash_16h", manual: { comment: "x" } }, NOW)).rejects.toThrow(/future/);
    await expect(saveFlashDraft(A.ctx, { establishmentId: est, day: D, kind: "fermeture", manual: {} }, NOW)).rejects.toThrow(/pas encore disponible/);
  });

  it("valide seulement quand tout est complet, fige l'instantané, puis partage manuel tracé", async () => {
    await expect(validateFlash(A.ctx, { establishmentId: est, day: D, kind: "flash_16h" }, NOW)).rejects.toThrow(/Il manque : Commentaire/);
    await saveFlashDraft(A.ctx, { establishmentId: est, day: D, kind: "flash_16h", manual: { comment: "Service fluide." } }, NOW);
    const v = await validateFlash(A.ctx, { establishmentId: est, day: D, kind: "flash_16h" }, NOW);
    expect(v.message).toContain("💬 Commentaire : Service fluide.");

    // Une vente importée après la validation ne change pas le Flash validé.
    expect((await importSalesFile(A.ctx, { establishmentId: est, fileName: "tard.csv", content: ["type_ligne;date;heure;reference;ligne;service;canal;serveur;table;categorie;produit;quantite;montant_ttc;taux_tva;montant_ht;remise_ttc;offert_ttc;couverts;mode_paiement",
      `article;${D};14:00;T-9;1;;sur place;Julie;9;Cuisine;Plat;1;22,00;10;20,00;0;0;1;CB`].join("\n"), today: "2026-11-30" })).ok).toBe(true);
    const d = await flashDetail(A.ctx, est, D, "flash_16h", NOW);
    expect(d.frozen).toBe(true);
    expect(field(d, "lunch_ttc")?.display).toBe("374 €");
    expect(d.state).toBe("valide");
    await expect(saveFlashDraft(A.ctx, { establishmentId: est, day: D, kind: "flash_16h", manual: { comment: "changé" } }, NOW)).rejects.toThrow(/rouvrez-le/);

    await markFlashShared(A.ctx, v.id, "whatsapp", NOW);
    expect((await flashDetail(A.ctx, est, D, "flash_16h", NOW)).state).toBe("envoye");
    const hist = await flashHistory(A.ctx, est, { from: D, to: D });
    expect(hist.map((h) => [h.kind, h.status])).toEqual([["flash_16h", "partage"]]);

    // Réouverture : motif obligatoire, version suivante, ancienne valeur au journal, chiffres recalculés.
    await expect(reopenFlash(A.ctx, v.id, "non")).rejects.toThrow(/motif/);
    await reopenFlash(A.ctx, v.id, "Ventes du midi importées en retard", NOW);
    const r = await flashDetail(A.ctx, est, D, "flash_16h", NOW);
    expect(r.frozen).toBe(false);
    expect(r.version).toBe(2);
    expect(field(r, "lunch_ttc")?.display).toBe("396 €");
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "flash.reopen")));
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0]!.before)).toContain("Service fluide.");
  });

  it("photos : obligatoires pour valider, remplacées tant que brouillon, lues avec les droits", async () => {
    const p1 = await addFlashPhoto(A.ctx, { establishmentId: est, day: D, kind: "lets_start", slot: "feuille_match" }, PNG_1x1, NOW);
    const p2 = await addFlashPhoto(A.ctx, { establishmentId: est, day: D, kind: "lets_start", slot: "feuille_match" }, PNG_1x1, NOW);
    await addFlashPhoto(A.ctx, { establishmentId: est, day: D, kind: "lets_start", slot: "exterieur" }, PNG_1x1, NOW);
    await expect(addFlashPhoto(A.ctx, { establishmentId: est, day: D, kind: "lets_start", slot: "ardoise" }, PNG_1x1, NOW)).rejects.toThrow(/Emplacement/);
    await expect(addFlashPhoto(A.ctx, { establishmentId: est, day: D, kind: "lets_start", slot: "autre" }, new Uint8Array([1, 2, 3]), NOW)).rejects.toThrow(/image/);
    const d = await flashDetail(A.ctx, est, D, "lets_start", NOW);
    expect(d.photos.find((p) => p.slot === "feuille_match")?.photoId).toBe(p2.id);
    expect((await readFlashPhoto(A.ctx, p1.id)).mime).toBe("image/png"); // l'ancienne reste dans l'historique
    await expect(readFlashPhoto(B.ctx, p2.id)).rejects.toThrow(FlashError);

    // Objectif MS du jour : un manager ne peut que reprendre la proposition ; la direction (budget) peut la changer.
    const manager = as("manager");
    await expect(saveFlashDraft(manager, { establishmentId: est, day: D, kind: "lets_start", manual: { ms_day_target: "12" } }, NOW)).rejects.toThrow(/direction/);
    const proposal = field(d, "ms_day_target")!.proposal!;
    await saveFlashDraft(manager, { establishmentId: est, day: D, kind: "lets_start", manual: { ms_day_target: proposal } }, NOW);
    await saveFlashDraft(A.ctx, { establishmentId: est, day: D, kind: "lets_start", manual: { ms_day_target: "28,5" } }, NOW);
    const v = await validateFlash(manager, { establishmentId: est, day: D, kind: "lets_start" }, NOW);
    expect(v.message).toContain("📌 Objectif MS du jour : 28,5 %");
    expect(v.message).toContain("📸 Feuille de match");
    await expect(removeFlashPhoto(A.ctx, p2.id, NOW)).rejects.toThrow(/historique/);
  });
});

describe("Flash : droits et cloisonnement", () => {
  it("sans flash.view : refusé ; salarié refusé ; autre organisation refusée", async () => {
    await expect(flashDay(as("staff"), est, D, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(flashDay(as("chef"), est, D, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(flashDay(B.ctx, est, D, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(saveFlashDraft(as("viewer"), { establishmentId: est, day: D, kind: "avant_midi", manual: { comment: "x" } }, NOW)).rejects.toThrow(PermissionDeniedError);
  });

  it("établissement hors périmètre refusé ; lecture sans finances : montants non disponibles, jamais 0", async () => {
    await expect(flashDay(as("manager", { establishmentIds: [est2] }), est, D, NOW)).rejects.toThrow(PermissionDeniedError);
    const noMoney = as("manager", { permissions: new Set(["flash.view", "flash.record", "team.view"] as const) });
    const d = await flashDetail(noMoney, est, D, "avant_midi", NOW);
    expect(field(d, "morning_ttc")).toMatchObject({ display: null, origin: "unavailable" });
  });

  it("les quatre Flash du jour, fermeture annoncée sans formulaire", async () => {
    const all = await flashDay(A.ctx, est, D, NOW);
    expect(all.map((f) => f.kind)).toEqual(["lets_start", "avant_midi", "flash_16h", "fermeture"]);
    expect(all[3]!.ready).toBe(false);
    void createUser;
  });
});
