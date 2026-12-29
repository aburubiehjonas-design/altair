import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { HaccpError } from "@/lib/haccp/errors";
import { haccpDashboard, temperatureTotals } from "@/lib/services/haccp/haccp";
import { cancelReading, listReadings, recordTemperatures, todayRound } from "@/lib/services/haccp/haccp-temperatures";
import { cancelReceptionControl, createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import {
  getReceptionControl,
  readReceptionPhoto,
  listReceptionControls,
} from "@/lib/services/haccp/haccp-livraisons-lecture";
import {
  equipementHomonyme,
  listEquipment,
  saveEquipment,
  setEquipmentArchived,
  deleteEquipment,
} from "@/lib/services/haccp/haccp-materiel";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createUser } from "@/lib/services/core/auth";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, congel: string, sup: string;
let cook: AccessContext;
// Livraisons datées d'une heure avant le lancement : le tableau de bord compte les écarts des 7 derniers jours (date réelle).
const now = new Date(Date.now() - 3_600_000);
const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const period = { from: day(new Date(now.getTime() - 2 * 86_400_000)), to: day(new Date(now.getTime() + 86_400_000)) };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Haccp");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Haccp SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Test" })).id;
  sup = (await createSupplier(A.ctx, { name: "Marée du Port" })).id;
  cook = { ...A.ctx, role: "staff" };
});
afterAll(async () => {
  await pool.end();
});

describe("équipements", () => {
  it("crée un frigo et un congélateur avec leurs plages", async () => {
    frigo = (
      await saveEquipment(A.ctx, null, {
        establishmentId: est,
        name: "Frigo cuisine 1",
        kind: "refrigerateur",
        tempMin: "0",
        tempMax: "4",
      })
    ).id;
    congel = (
      await saveEquipment(A.ctx, null, {
        establishmentId: est,
        name: "Congélateur glaces",
        kind: "congelateur",
        tempMax: "−18",
        readingsPerDay: 1,
      })
    ).id;
    const list = await listEquipment(A.ctx, [est]);
    expect(list.map((e) => e.name)).toEqual(["Frigo cuisine 1", "Congélateur glaces"]);
    expect(list[1]!.tempMax).toBe("-18.0");
  });
  it("repère un équipement de même nom au même endroit, pas ailleurs (C07-178)", async () => {
    const homonyme = (name: string, location = "") =>
      equipementHomonyme(A.ctx, { establishmentId: est, name, location });
    expect(await homonyme("  FRIGO  cuisine 1 ")).toBe("Frigo cuisine 1");
    expect(await homonyme("Frigo cuisine 1", "Bar")).toBeNull();
    expect(await homonyme("Frigo cuisine 2")).toBeNull();
    expect(await homonyme("congelateur GLACES")).toBe("Congélateur glaces");
    // Le même nom sans emplacement, alors que le premier en a un : rien ne les distingue (C01-517).
    const bar = await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo essai emplacement",
      kind: "refrigerateur",
      location: "Bar",
      tempMin: "0",
      tempMax: "4",
    });
    expect(await homonyme("Frigo essai emplacement")).toBe("Frigo essai emplacement");
    expect(await homonyme("Frigo essai emplacement", "Cave")).toBeNull();
    await deleteEquipment(A.ctx, bar.id);
  });
  it("refuse une plage incohérente ou absente", async () => {
    await expect(
      saveEquipment(A.ctx, null, {
        establishmentId: est,
        name: "X",
        kind: "refrigerateur",
        tempMin: "5",
        tempMax: "2",
      }),
    ).rejects.toThrow(/inférieure/);
    await expect(
      saveEquipment(A.ctx, null, { establishmentId: est, name: "X", kind: "refrigerateur" }),
    ).rejects.toThrow(/au moins une limite/);
  });
  it("un employé ne configure pas les équipements", async () => {
    await expect(
      saveEquipment(cook, null, { establishmentId: est, name: "X", kind: "refrigerateur", tempMax: "4" }),
    ).rejects.toThrow(PermissionDeniedError);
  });
  it("isolation : une autre organisation ne voit pas l'établissement", async () => {
    await expect(listEquipment(B.ctx, [est])).rejects.toThrow(PermissionDeniedError);
  });
});

describe("relevés de température", () => {
  it("un cuisinier fait sa tournée ; la conformité est calculée", async () => {
    const r = await recordTemperatures(cook, {
      establishmentId: est,
      entries: [
        { equipmentId: frigo, temperature: "3,5" },
        { equipmentId: congel, temperature: "-20" },
      ],
    });
    expect(r).toEqual({ count: 2, nonConform: 0 });
  });
  it("hors plage : action corrective obligatoire", async () => {
    await expect(
      recordTemperatures(cook, { establishmentId: est, entries: [{ equipmentId: frigo, temperature: "7" }] }),
    ).rejects.toThrow(/action corrective/);
    const r = await recordTemperatures(cook, {
      establishmentId: est,
      entries: [
        { equipmentId: frigo, temperature: "7", correctiveAction: "Porte mal fermée, produits contrôlés" },
        { equipmentId: congel, temperature: "" },
      ],
    });
    // Le seul responsable est le compte qui saisit : personne d'autre n'est prévenu (C16-231).
    expect(r).toEqual({ count: 1, nonConform: 1, told: false });
  });
  it("refuse une saisie illisible ou vide", async () => {
    await expect(
      recordTemperatures(cook, { establishmentId: est, entries: [{ equipmentId: frigo, temperature: "abc" }] }),
    ).rejects.toThrow(/illisible/);
    await expect(
      recordTemperatures(cook, { establishmentId: est, entries: [{ equipmentId: frigo, temperature: " " }] }),
    ).rejects.toThrow(/au moins une/);
  });
  it("historique, tournée du jour et annulation tracée", async () => {
    const rows = await listReadings(A.ctx, [est], { from: "2026-01-01", to: "2099-12-31" });
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => !r.reading.conform)).toHaveLength(1);
    const round = await todayRound(A.ctx, est);
    expect(round.find((x) => x.equipment.id === frigo)!.todayCount).toBe(2);
    expect(round.find((x) => x.equipment.id === congel)!.last!.temperature).toBe("-20.0");
    await expect(cancelReading(cook, rows[0]!.reading.id, "erreur")).rejects.toThrow(PermissionDeniedError);
    await expect(cancelReading(A.ctx, rows[0]!.reading.id, "")).rejects.toThrow(/motif/);
    await cancelReading(A.ctx, rows[0]!.reading.id, "Saisie sur le mauvais frigo");
    await expect(cancelReading(A.ctx, rows[0]!.reading.id, "encore")).rejects.toThrow(/déjà annulé/);
  });
  it("la base interdit de modifier ou supprimer un relevé", async () => {
    const [r] = await db.select().from(schema.temperatureReadings).limit(1);
    await expect(
      db.update(schema.temperatureReadings).set({ temperature: "2.0" }).where(eq(schema.temperatureReadings.id, r!.id)),
    ).rejects.toThrow();
    await expect(
      db.delete(schema.temperatureReadings).where(eq(schema.temperatureReadings.id, r!.id)),
    ).rejects.toThrow();
  });
  it("un équipement archivé ne se relève plus", async () => {
    await setEquipmentArchived(A.ctx, congel, true);
    await expect(
      recordTemperatures(cook, { establishmentId: est, entries: [{ equipmentId: congel, temperature: "-19" }] }),
    ).rejects.toThrow(/« Congélateur glaces » n'est plus suivi/);
    await setEquipmentArchived(A.ctx, congel, false);
  });
});

describe("contrôles à réception", () => {
  it("livraison conforme", async () => {
    const c = await createReceptionControl(
      cook,
      {
        establishmentId: est,
        supplierId: sup,
        truckTemperature: "2",
        vehicleClean: true,
        decision: "accepte",
        lines: [
          {
            label: "Filet de bar",
            category: "poisson",
            temperature: "1,5",
            dlc: day(new Date(now.getTime() + 4 * 86_400_000)),
            lotNumber: "L123",
          },
          { label: "Farine", category: "ambiant" },
        ],
      },
      now,
    );
    expect(c.conform).toBe(true);
    expect(c.supplierName).toBe("Marée du Port");
  });
  it("température trop haute ou DLC dépassée : réserve et action obligatoires", async () => {
    const input = {
      establishmentId: est,
      supplierName: "Boucherie Dupont",
      decision: "accepte" as const,
      lines: [{ label: "Steak haché", category: "viande_hachee" as const, temperature: "5", dlc: "2026-11-27" }],
    };
    await expect(createReceptionControl(cook, input, now)).rejects.toThrow(/action corrective/);
    await expect(
      createReceptionControl(cook, { ...input, correctiveAction: "Repris par le livreur" }, now),
    ).rejects.toThrow(/réserves/);
    const c = await createReceptionControl(
      cook,
      { ...input, decision: "refuse", correctiveAction: "Repris par le livreur" },
      now,
    );
    expect(c.conform).toBe(false);
    const full = await getReceptionControl(A.ctx, c.id);
    expect(full.lines[0]!.tempMax).toBe("2.0");
    expect(full.lines[0]!.conform).toBe(false);
  });
  it("température obligatoire pour un produit frais", async () => {
    await expect(
      createReceptionControl(
        cook,
        {
          establishmentId: est,
          supplierName: "X",
          decision: "accepte",
          lines: [{ label: "Crème", category: "laitier" }],
        },
        now,
      ),
    ).rejects.toThrow(/obligatoire/);
  });
  it("liste, annulation et isolation", async () => {
    const list = await listReceptionControls(A.ctx, [est], period);
    expect(list).toHaveLength(2);
    expect(list.find((x) => !x.control.conform)!.nonConformLines).toBe(1);
    await expect(getReceptionControl(B.ctx, list[0]!.control.id)).rejects.toThrow(HaccpError);
    const ok = list.find((x) => x.control.conform)!.control.id;
    await cancelReceptionControl(A.ctx, ok, "Doublon");
    await expect(db.execute(sql`delete from reception_controls where id = ${ok}`)).rejects.toThrow();
  });
});

describe("tableau de bord", () => {
  it("fraîcheur, tournée du jour et non-conformités", async () => {
    const [s] = await haccpDashboard(A.ctx, [est]);
    const { rows } = await db.execute<{ last: string }>(
      sql`select max(read_at)::text as last from temperature_readings where establishment_id = ${est} and cancelled_at is null`,
    );
    expect(s!.temperatures.last).toEqual(new Date(rows[0]!.last));
    expect(s!.temperatures.freshness).toBe("ok");
    // Le Suivi affiche le nombre de relevés (la page tombait quand il manquait).
    const { rows: n } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from temperature_readings where establishment_id = ${est} and cancelled_at is null`,
    );
    expect(n[0]!.n).toBeGreaterThan(0);
    expect((await temperatureTotals(A.ctx, [est])).get(est)).toBe(n[0]!.n);
    await expect(temperatureTotals(B.ctx, [est])).rejects.toThrow();
    expect(s!.today.expected).toBe(3);
    expect(s!.today.equipment).toBe(2);
    expect(s!.receptions.total).toBe(1);
    // Le contrôle refusé est daté de l'horloge fixe du jeu d'essai (28/11) : la fenêtre « 7 derniers jours » se lit à cette date,
    // sinon le test dépend du jour où il tourne (il cassait à partir du 05/12/2026).
    expect((await haccpDashboard(A.ctx, [est], now))[0]!.nonConform7d).toBe(1);
    const later = await haccpDashboard(A.ctx, [est], new Date(Date.now() + 5 * 86_400_000));
    expect(later[0]!.temperatures.freshness).toBe("overdue");
    expect(later[0]!.today.missing).toEqual(["Frigo cuisine 1", "Congélateur glaces"]);
  });
});

describe("suivi des températures hors plage", () => {
  it("hors plage : une action corrective suivie est ouverte et les responsables HACCP sont prévenus", async () => {
    const cookUser = await createUser({
      email: "cuisinier.haccp@test.local",
      displayName: "Cuisinier",
      password: "MotDePasseTest-123",
    });
    await db.insert(schema.memberships).values({ userId: cookUser, organizationId: A.org.id, role: "staff" });
    const realCook: AccessContext = { ...A.ctx, userId: cookUser, role: "staff" };
    const before = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(eq(schema.haccpCorrectiveActions.source, "releve_hors_plage"));
    await recordTemperatures(realCook, {
      establishmentId: est,
      entries: [{ equipmentId: frigo, temperature: "9", correctiveAction: "Produits déplacés dans la chambre froide" }],
    });
    const open = (
      await db
        .select()
        .from(schema.haccpCorrectiveActions)
        .where(eq(schema.haccpCorrectiveActions.source, "releve_hors_plage"))
    ).filter((a) => !before.some((b) => b.id === a.id));
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ establishmentId: est, closedAt: null, createdBy: cookUser });
    // Tour 8 HACCP (v0.863) : nombres à la française et plage lisible (avant : « 9.0 °C hors plage (0.0 à 4.0 °C) »).
    expect(open[0]!.title).toMatch(/ : 9 °C hors plage \(\S+ à \S+ °C\)$/);
    expect(open[0]!.title).not.toMatch(/\d\.\d/);
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "temperature_hors_plage"));
    expect(notes.some((n) => n.userId === A.ctx.userId && n.title.includes("Frigo cuisine 1"))).toBe(true);
    expect(notes.some((n) => n.title.endsWith(" : 9 °C hors plage"))).toBe(true);
    expect(notes.some((n) => n.userId === cookUser)).toBe(false);
  });
});

describe("suppression d'un équipement", () => {
  it("sans historique : supprimé ; avec relevés : retiré, relevés conservés", async () => {
    const vide = (
      await saveEquipment(A.ctx, null, {
        establishmentId: est,
        name: "Vitrine neuve",
        kind: "refrigerateur",
        tempMax: "4",
      })
    ).id;
    await expect(deleteEquipment(cook, vide)).rejects.toThrow(PermissionDeniedError);
    expect(await deleteEquipment(A.ctx, vide)).toBe("deleted");
    expect(await db.select().from(schema.equipment).where(eq(schema.equipment.id, vide))).toHaveLength(0);
    const used = (
      await saveEquipment(A.ctx, null, {
        establishmentId: est,
        name: "Frigo à retirer",
        kind: "refrigerateur",
        tempMax: "4",
      })
    ).id;
    await recordTemperatures(cook, { establishmentId: est, entries: [{ equipmentId: used, temperature: "3" }] });
    expect(await deleteEquipment(A.ctx, used)).toBe("archived");
    const [row] = await db.select().from(schema.equipment).where(eq(schema.equipment.id, used));
    expect(row!.archivedAt).not.toBeNull();
    expect(
      await db.select().from(schema.temperatureReadings).where(eq(schema.temperatureReadings.equipmentId, used)),
    ).toHaveLength(1);
  });
});

describe("contrôle à réception avec photo", () => {
  it("photo facultative : gardée avec le contrôle, image seulement, jamais modifiable", async () => {
    const JPEG = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9,
    ]);
    const base = {
      establishmentId: est,
      supplierId: sup,
      decision: "accepte" as const,
      lines: [{ label: "Farine", category: "ambiant" as const }],
    };
    const sans = await createReceptionControl(cook, base, now);
    expect((await getReceptionControl(A.ctx, sans.id)).hasPhoto).toBe(false);
    await expect(
      createReceptionControl(cook, base, now, undefined, new TextEncoder().encode("pas une image")),
    ).rejects.toThrow(/image/);
    const avec = await createReceptionControl(cook, base, now, undefined, JPEG);
    expect((await getReceptionControl(A.ctx, avec.id)).hasPhoto).toBe(true);
    const p = await readReceptionPhoto(cook, avec.id);
    expect(p.mime).toBe("image/jpeg");
    expect(new Uint8Array(p.data)).toEqual(JPEG);
    await expect(readReceptionPhoto(B.ctx, avec.id)).rejects.toThrow();
    await expect(db.execute(sql`delete from reception_control_photos where control_id = ${avec.id}`)).rejects.toThrow();
  });
});
