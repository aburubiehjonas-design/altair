import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  createRoom,
  duplicateRoom,
  establishmentTables,
  getRoom,
  listRooms,
  saveLayout,
  setRoomArchived,
  deleteRoom,
} from "@/lib/services/reservations/floor-plan";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { createReservation } from "@/lib/services/reservations/reservations";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const table = (label: string, x: number, y: number, shape: "round" | "square" | "rect" = "round", seats = 4) => ({
  kind: "table" as const,
  shape,
  label,
  seats,
  x,
  y,
  w: 90,
  h: shape === "rect" ? 60 : 90,
  rotation: 0,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Salle");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Salle SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Café" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("plan de salle", () => {
  it("créer une salle, y placer des tables des trois formes et de la structure", async () => {
    const room = await createRoom(A.ctx, { establishmentId: est, name: "Salle", widthCm: 1200, heightCm: 800 });
    const r = await saveLayout(A.ctx, room.id, {
      version: room.version,
      name: "Salle principale",
      widthCm: 1200,
      heightCm: 800,
      items: [
        table("1", 100, 100),
        table("2", 300, 100, "square", 2),
        { ...table("T3", 500, 100, "rect", 6), w: 160 },
        { kind: "wall", x: 600, y: 5, w: 1200, h: 10, rotation: 0 },
        { kind: "bar", label: "Comptoir", x: 1000, y: 600, w: 300, h: 70, rotation: 90 },
        { kind: "zone", label: "Terrasse", color: "#10b981", x: 300, y: 600, w: 500, h: 300, rotation: 0 },
      ],
    });
    expect(r).toMatchObject({ tables: 3, seats: 12 });
    const g = await getRoom(A.ctx, room.id);
    expect(g.room.name).toBe("Salle principale");
    expect(g.room.version).toBe(2);
    const sq = g.items.find((i) => i.label === "2")!;
    expect(sq.w).toBe(sq.h); // une table carrée garde des côtés égaux
    expect(g.items.find((i) => i.kind === "bar")!.rotation).toBe(90);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, room.id), eq(schema.auditLog.action, "floor_room.save_layout")));
    expect(audit).toBeTruthy();
  });

  it("modifier : déplacer, renuméroter (échange 1 ⇄ 2), retirer une table (archivée, jamais supprimée)", async () => {
    const [{ room, items }] = (await listRooms(A.ctx, est)) as [Awaited<ReturnType<typeof listRooms>>[number]];
    const one = items.find((i) => i.label === "1")!,
      two = items.find((i) => i.label === "2")!,
      t3 = items.find((i) => i.label === "T3")!;
    const keep = items
      .filter((i) => i.id !== t3.id)
      .map((i) => ({ ...i, kind: i.kind as "table", shape: i.shape as "round" }));
    const next = keep.map((i) =>
      i.id === one.id ? { ...i, label: "2", x: 150 } : i.id === two.id ? { ...i, label: "1" } : i,
    );
    await saveLayout(A.ctx, room.id, {
      version: room.version,
      name: room.name,
      widthCm: room.widthCm,
      heightCm: room.heightCm,
      items: next,
    });
    const g = await getRoom(A.ctx, room.id);
    expect(g.items.find((i) => i.id === one.id)).toMatchObject({ label: "2", x: 150 });
    expect(g.items.find((i) => i.id === two.id)!.label).toBe("1");
    expect(g.items.some((i) => i.id === t3.id)).toBe(false);
    const [archived] = await db.select().from(schema.floorItems).where(eq(schema.floorItems.id, t3.id));
    expect(archived!.archivedAt).not.toBeNull();
  });

  it("refuse un plan enregistré entre-temps ailleurs (version périmée)", async () => {
    const [{ room, items }] = (await listRooms(A.ctx, est)) as [Awaited<ReturnType<typeof listRooms>>[number]];
    const payload = {
      version: room.version - 1,
      name: room.name,
      widthCm: room.widthCm,
      heightCm: room.heightCm,
      items: items.map((i) => ({ ...i, kind: i.kind as "table", shape: i.shape as "round" })),
    };
    await expect(saveLayout(A.ctx, room.id, payload)).rejects.toThrow(/modifié entre-temps/);
  });

  it("numéros en double refusés, dans la salle comme entre deux salles du même établissement", async () => {
    const [{ room }] = (await listRooms(A.ctx, est)) as [Awaited<ReturnType<typeof listRooms>>[number]];
    await expect(
      saveLayout(A.ctx, room.id, {
        version: room.version,
        name: room.name,
        widthCm: 1200,
        heightCm: 800,
        items: [table("7", 100, 100), table(" 7 ", 300, 300)],
      }),
    ).rejects.toThrow(/double : 7/);
    const terrace = await createRoom(A.ctx, { establishmentId: est, name: "Terrasse", widthCm: 800, heightCm: 500 });
    await expect(
      saveLayout(A.ctx, terrace.id, {
        version: terrace.version,
        name: "Terrasse",
        widthCm: 800,
        heightCm: 500,
        items: [table("1", 100, 100)],
      }),
    ).rejects.toThrow(/existe déjà dans « Salle principale »/);
    // Un autre établissement peut réutiliser le numéro 1.
    const cafe = await createRoom(A.ctx, { establishmentId: est2, name: "Café", widthCm: 600, heightCm: 400 });
    await expect(
      saveLayout(A.ctx, cafe.id, {
        version: cafe.version,
        name: "Café",
        widthCm: 600,
        heightCm: 400,
        items: [table("1", 100, 100)],
      }),
    ).resolves.toMatchObject({ tables: 1 });
  });

  it("contrôles : table sans numéro, élément hors de la salle, salle trop petite", async () => {
    const room = await createRoom(A.ctx, { establishmentId: est, name: "Étage" });
    const base = { version: room.version, name: "Étage", widthCm: 1200, heightCm: 800 };
    await expect(saveLayout(A.ctx, room.id, { ...base, items: [{ ...table("", 100, 100) }] })).rejects.toThrow(
      /numéro/,
    );
    await expect(saveLayout(A.ctx, room.id, { ...base, items: [table("20", 1300, 100)] })).rejects.toThrow(
      /hors de la salle/,
    );
    await expect(
      saveLayout(A.ctx, room.id, { ...base, items: [{ ...table("20", 100, 100), seats: 99 }] }),
    ).rejects.toThrow(/au plus 40 couverts/);
    await expect(
      createRoom(A.ctx, { establishmentId: est, name: "Placard", widthCm: 100, heightCm: 100 }),
    ).rejects.toThrow(/au moins 2 m/);
  });

  it("dupliquer une salle : nouvelle salle, nouveaux numéros libres", async () => {
    const [{ room }] = (await listRooms(A.ctx, est)) as [Awaited<ReturnType<typeof listRooms>>[number]];
    const copy = await duplicateRoom(A.ctx, room.id);
    const g = await getRoom(A.ctx, copy.room.id);
    expect(g.room.name).toBe("Salle principale (copie)");
    expect(
      g.items
        .filter((i) => i.kind === "table")
        .map((i) => i.label)
        .sort(),
    ).toEqual(["3", "4"]);
    expect(g.items.filter((i) => i.kind !== "table")).toHaveLength(3);
  });

  it("archiver une salle retire ses tables ; la liste des tables de l'établissement les ignore", async () => {
    const before = await establishmentTables(A.ctx, est);
    const copy = (await listRooms(A.ctx, est)).find((r) => r.room.name.endsWith("(copie)"))!;
    await setRoomArchived(A.ctx, copy.room.id, true);
    const after = await establishmentTables(A.ctx, est);
    expect(after.length).toBe(before.length - 2);
    expect((await listRooms(A.ctx, est)).some((r) => r.room.id === copy.room.id)).toBe(false);
    await expect(
      saveLayout(A.ctx, copy.room.id, { version: 99, name: "x", widthCm: 1200, heightCm: 800, items: [] }),
    ).rejects.toThrow(/archivée/);
  });

  it("droits et isolation : lecture seule ne modifie pas, autre organisation et autre établissement refusés", async () => {
    const [{ room }] = (await listRooms(A.ctx, est)) as [Awaited<ReturnType<typeof listRooms>>[number]];
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(getRoom(viewer, room.id)).resolves.toBeTruthy();
    await expect(
      saveLayout(viewer, room.id, { version: room.version, name: "x", widthCm: 1200, heightCm: 800, items: [] }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(getRoom({ ...A.ctx, role: "cuisine" }, room.id)).rejects.toThrow(PermissionDeniedError);
    await expect(getRoom(B.ctx, room.id)).rejects.toThrow(/introuvable/);
    await expect(listRooms(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
    const cafeOnly: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    await expect(getRoom(cafeOnly, room.id)).rejects.toThrow(PermissionDeniedError);
  });
  it("supprimer un plan de salle : salle et éléments effacés, audit gardé ; refusé si une réservation a utilisé ses tables", async () => {
    const room = await createRoom(A.ctx, {
      establishmentId: est2,
      name: "Terrasse à supprimer",
      widthCm: 800,
      heightCm: 600,
    });
    await saveLayout(A.ctx, room.id, {
      version: room.version,
      name: room.name,
      widthCm: 800,
      heightCm: 600,
      items: [table("S1", 100, 100), { kind: "wall", x: 400, y: 5, w: 800, h: 10, rotation: 0 }],
    });
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(deleteRoom(viewer, room.id)).rejects.toThrow(PermissionDeniedError);
    await expect(deleteRoom(B.ctx, room.id)).rejects.toThrow(/introuvable/);
    await expect(deleteRoom({ ...A.ctx, role: "manager", establishmentIds: [est] }, room.id)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(deleteRoom(A.ctx, room.id)).resolves.toEqual({ items: 2 });
    expect(await db.select().from(schema.floorRooms).where(eq(schema.floorRooms.id, room.id))).toHaveLength(0);
    expect(await db.select().from(schema.floorItems).where(eq(schema.floorItems.roomId, room.id))).toHaveLength(0);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, room.id), eq(schema.auditLog.action, "floor_room.delete")));
    expect(audit).toBeTruthy();

    const used = await createRoom(A.ctx, {
      establishmentId: est2,
      name: "Salle réservée",
      widthCm: 800,
      heightCm: 600,
    });
    await saveLayout(A.ctx, used.id, {
      version: used.version,
      name: used.name,
      widthCm: 800,
      heightCm: 600,
      items: [table("R1", 100, 100)],
    });
    const t = (await getRoom(A.ctx, used.id)).items.find((i) => i.label === "R1")!;
    await createReservation(A.ctx, {
      establishmentId: est2,
      day: "2030-06-01",
      time: "20:00",
      covers: 2,
      name: "Martin",
      phone: "06 12 34 56 78",
      tableIds: [t.id],
    });
    await expect(deleteRoom(A.ctx, used.id)).rejects.toThrow(/Archivez-la/);
    expect(await db.select().from(schema.floorRooms).where(eq(schema.floorRooms.id, used.id))).toHaveLength(1);
  });
});
