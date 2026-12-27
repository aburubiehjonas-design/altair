import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError, PlatformActionError } from "@/lib/services/platform/platform";
import {
  publicSocials,
  readPromotion,
  resetPublicSocialsCache,
  saveSocials,
  setActionDone,
} from "@/lib/services/platform/promotion";
import { GOOGLE_ACTIONS } from "@/lib/platform/promotion-kit";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TEST");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  R = await makeTenant("Restaurant");
});
afterAll(async () => {
  await pool.end();
});

describe("Faire connaître ALTAIR (administration)", () => {
  it("un membre qui n'est pas administrateur ALTAIR ne peut rien enregistrer", async () => {
    await expect(saveSocials(R.userId, { instagram: "instagram.com/x" })).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(setActionDone(R.userId, "partenaires", true)).rejects.toBeInstanceOf(PlatformAccessError);
    expect(await readPromotion()).toEqual({ socials: {}, done: {} });
  });

  it("enregistre les comptes, les montre au site et journalise", async () => {
    await saveSocials(A.userId, { instagram: "instagram.com/altair.paris", tiktok: "" }, { ip: "203.0.113.9" });
    expect((await readPromotion()).socials).toEqual({ instagram: "https://instagram.com/altair.paris" });
    resetPublicSocialsCache();
    expect(await publicSocials()).toEqual([
      { key: "instagram", label: "Instagram", url: "https://instagram.com/altair.paris" },
    ]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "platform.promotion_socials"), eq(schema.auditLog.userId, A.userId)));
    expect(audit).toHaveLength(1);
  });

  it("une adresse refusée n'écrit rien, pas même les autres", async () => {
    await expect(
      saveSocials(A.userId, { instagram: "instagram.com/autre", facebook: "https://evil.example/x" }),
    ).rejects.toBeInstanceOf(PlatformActionError);
    expect((await readPromotion()).socials.instagram).toBe("https://instagram.com/altair.paris");
  });

  it("coche et décoche une action, sans toucher aux comptes ; refuse une action inconnue ou déjà faite", async () => {
    await setActionDone(A.userId, "partenaires", true, { ip: null }, db, "2026-12-21");
    expect((await readPromotion()).done).toEqual({ partenaires: "2026-12-21" });
    // Recochée d'une page restée ouverte : la date reste, rien au journal (C14-093).
    const lines = async () =>
      (await db.select().from(schema.auditLog).where(eq(schema.auditLog.userId, A.userId))).length;
    const before = await lines();
    await setActionDone(A.userId, "partenaires", true, { ip: null }, db, "2026-12-24");
    await saveSocials(A.userId, { instagram: "https://instagram.com/altair.paris" });
    expect((await readPromotion()).done).toEqual({ partenaires: "2026-12-21" });
    expect(await lines()).toBe(before);
    await setActionDone(A.userId, "partenaires", false);
    const p = await readPromotion();
    expect(p.done).toEqual({});
    expect(p.socials.instagram).toBe("https://instagram.com/altair.paris");
    await expect(setActionDone(A.userId, "inconnue", true)).rejects.toBeInstanceOf(PlatformActionError);
    await expect(setActionDone(A.userId, "search-console", true)).rejects.toBeInstanceOf(PlatformActionError);
    await expect(setActionDone(A.userId, "reseaux-relies", true)).rejects.toBeInstanceOf(PlatformActionError);
  });

  it("coche une publication du calendrier et garde sa date ; refuse une publication inconnue (C14-214)", async () => {
    await setActionDone(A.userId, "post-1-lundi", true, { ip: null }, db, "2026-12-27");
    expect((await readPromotion()).done).toEqual({ "post-1-lundi": "2026-12-27" });
    await expect(setActionDone(A.userId, "post-9-lundi", true)).rejects.toBeInstanceOf(PlatformActionError);
    await setActionDone(A.userId, "ads-compte", true);
    expect((await readPromotion()).done["ads-compte"]).toBeTruthy();
    await setActionDone(A.userId, "ads-compte", false);
    await setActionDone(A.userId, "post-1-lundi", false);
    expect((await readPromotion()).done).toEqual({});
  });

  it("actions cochées au même moment : aucune n'est perdue", async () => {
    const ids = GOOGLE_ACTIONS.filter((a) => !a.doneOn && !a.auto).map((a) => a.id);
    expect(ids.length).toBeGreaterThan(2);
    await Promise.all(ids.map((id) => setActionDone(A.userId, id, true)));
    expect(Object.keys((await readPromotion()).done).sort()).toEqual([...ids].sort());
  });
});
