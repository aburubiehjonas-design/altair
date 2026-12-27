import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { deleteMyAccount } from "@/lib/services/account/my-account";
import {
  PHOTO_MAX_BYTES,
  PHOTO_SIDE,
  readProfilePhoto,
  removeProfilePhoto,
  saveProfilePhoto,
} from "@/lib/services/account/profile-photo";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° du 23/12/2026, chantier 18 : photo de profil, vue par son titulaire seulement.
const assistance = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/services/core/assistance-guard", async (original) => ({
  ...(await original<object>()),
  assertNotAssistance: (make: (m: string) => Error) => {
    if (assistance.on) throw make("assistance");
  },
}));

const meta = { ip: "203.0.113.9" };
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let a: Tenant;
let b: Tenant;
const image = (w: number, h: number, color = "#c00000") => {
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  return c.toBuffer("image/png");
};
const photoAt = async (id: string) =>
  (await db.select({ at: schema.users.photoAt }).from(schema.users).where(eq(schema.users.id, id)))[0]!.at;

beforeAll(async () => {
  await resetTestDatabase();
  a = await makeTenant("PhotoA");
  b = await makeTenant("PhotoB");
});
afterAll(() => pool.end());

describe("photo de profil", () => {
  it("est refaite en carré JPEG, remplacée par la suivante, puis retirée", async () => {
    await withTenant(a.org.id, () => saveProfilePhoto(a.userId, image(900, 400), meta));
    const first = (await withTenant(a.org.id, () => readProfilePhoto(a.userId)))!;
    expect([first[0], first[1]]).toEqual([0xff, 0xd8]);
    const img = await loadImage(first);
    expect([img.width, img.height]).toEqual([PHOTO_SIDE, PHOTO_SIDE]);
    expect(await photoAt(a.userId)).not.toBeNull();

    await saveProfilePhoto(a.userId, image(300, 300, "#0000c0"), meta);
    expect(first.equals((await readProfilePhoto(a.userId))!)).toBe(false);

    await withTenant(a.org.id, () => removeProfilePhoto(a.userId, meta));
    expect(await readProfilePhoto(a.userId)).toBeNull();
    expect(await photoAt(a.userId)).toBeNull();
    const actions = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.userId, a.userId));
    expect(actions.filter((x) => x.action === "account.photo_saved")).toHaveLength(2);
    expect(actions.filter((x) => x.action === "account.photo_removed")).toHaveLength(1);
  });

  it("n'est jamais celle d'un autre, et la table est fermée aux pages d'un restaurant", async () => {
    await saveProfilePhoto(a.userId, image(300, 300), meta);
    expect(await readProfilePhoto(b.userId)).toBeNull();
    // Même après la remise en place des droits faite à chaque déploiement (scripts/db-roles.ts).
    await pool.query("GRANT SELECT, INSERT, UPDATE, DELETE ON user_photos TO altair_tenant");
    await withTenant(a.org.id, async () => {
      const { rows } = await db.execute(sql`SELECT user_id FROM user_photos`);
      expect(rows).toEqual([]);
      await expect(db.insert(schema.userPhotos).values({ userId: b.userId, data: Buffer.from("x") })).rejects.toThrow();
    });
  });

  it("refuse un fichier vide, trop lourd ou qui n'est pas une image", async () => {
    await expect(saveProfilePhoto(b.userId, new Uint8Array(), meta)).rejects.toThrow(/Choisissez/);
    await expect(saveProfilePhoto(b.userId, new Uint8Array(PHOTO_MAX_BYTES + 1), meta)).rejects.toThrow(/5 Mo/);
    await expect(saveProfilePhoto(b.userId, Buffer.from("<svg onload=alert(1)>"), meta)).rejects.toThrow(/illisible/);
    await expect(saveProfilePhoto(b.userId, image(40, 40).subarray(0, 60), meta)).rejects.toThrow(/illisible/);
    expect(await photoAt(b.userId)).toBeNull();
  });

  it("refuse une photo arrivée incomplète et garde la précédente", async () => {
    await saveProfilePhoto(a.userId, image(300, 300), meta);
    const avant = (await readProfilePhoto(a.userId))!;
    const c = createCanvas(300, 300);
    const g = c.getContext("2d");
    for (let i = 0; i < 300; i += 3) {
      g.fillStyle = `rgb(${i % 255},${(i * 7) % 255},99)`;
      g.fillRect(i, 0, 3, 300);
    }
    const jpeg = c.toBuffer("image/jpeg", 90);
    await expect(saveProfilePhoto(a.userId, jpeg.subarray(0, jpeg.length - 400), meta)).rejects.toThrow(/incomplète/);
    // En-tête seul : le décodeur rendait une image vide, enregistrée avec « Photo enregistrée. ».
    const png = Buffer.concat([image(300, 300).subarray(0, 33), Buffer.alloc(27)]);
    await expect(saveProfilePhoto(a.userId, png, meta)).rejects.toThrow(/incomplète|illisible/);
    expect(avant.equals((await readProfilePhoto(a.userId))!)).toBe(true);
  });

  it("disparaît avec le compte", async () => {
    const m = (await makeTenant("PhotoPart", "manager")).userId;
    await saveProfilePhoto(m, image(300, 300), meta);
    await deleteMyAccount(m, { password: "MotDePasseTest-123", confirm: "SUPPRIMER" }, meta);
    expect(await readProfilePhoto(m)).toBeNull();
    expect(await photoAt(m)).toBeNull();
  });

  it("rien pendant une assistance ALTAIR", async () => {
    assistance.on = true;
    try {
      await expect(saveProfilePhoto(a.userId, image(300, 300), meta)).rejects.toThrow(/assistance/);
      await expect(removeProfilePhoto(a.userId, meta)).rejects.toThrow(/assistance/);
    } finally {
      assistance.on = false;
    }
  });
});
