import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { socialAutoStopped } from "@/lib/services/marketing/a-reprendre";
import { generateAutoPosts, getSocialAuto, saveSocialAuto } from "@/lib/services/marketing/social-auto";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { marketingToday } from "@/lib/services/marketing/today";
import {
  linkXhsAccount,
  listXhsPosts,
  prepareXhsPosts,
  saveXhsSettings,
  xhsOutOfPhotos,
} from "@/lib/services/marketing/xiaohongshu";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-10-06T08:00:00Z"); // mardi, 10 h à Paris
const M = schema.mediaAssets,
  U = schema.users,
  S = schema.socialSettings;
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;

const photo = async (title: string) => {
  const canvas = createCanvas(640, 480);
  canvas.getContext("2d").fillRect(title.length, 0, 50, 50);
  const data = Buffer.from(await canvas.encode("jpeg"));
  await db.insert(M).values({
    organizationId: A.org.id,
    establishmentId: est,
    title,
    source: "upload",
    mime: "image/jpeg",
    data,
    size: data.length,
    sha256: createHash("sha256").update(title).digest("hex"),
  });
};
const auto = (o: { requireApproval?: boolean; networks?: string[] } = {}) =>
  saveSocialAuto(
    A.ctx,
    est,
    {
      enabled: true,
      networks: ["instagram", "facebook"],
      mode: "weekdays",
      weekdays: [3],
      perWeek: 1,
      time: "12:00",
      srcPhotos: true,
      srcClosures: true,
      srcBestSellers: false,
      srcSeasonal: false,
      srcReviews: false,
      requireApproval: false,
      ...o,
    },
    NOW,
  );
const alerts = async (word: string) =>
  (await marketingToday(A.ctx, est, "2026-10-06", NOW)).alerts.filter((a) => a.text.includes(word));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Automatique", "owner", ["marketing"]);
  const c = await createCompany(A.ctx, { legalName: "Fictif SAS" });
  est = (await createEstablishment(A.ctx, { companyId: c.id, name: "Le Fictif" })).id;
  // Aucun appel réel : Facebook répond toujours la même page fictive.
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (u: string | URL | Request, init?: RequestInit) =>
    !String(u).includes("graph.facebook.com")
      ? real(u, init)
      : Response.json(
          String(u).includes("debug_token")
            ? { data: { is_valid: true } }
            : {
                id: "123456789",
                name: "Page fictive",
                instagram_business_account: { id: "777", username: "fictif" },
              },
        ),
  );
});

describe("publications automatiques qui ne partent plus (C04-357 à C04-359)", () => {
  it("rien d'automatique : rien à dire ; aucune photo : dit, avec le lien pour en ajouter", async () => {
    expect(await socialAutoStopped(A.ctx, est, NOW)).toBeNull();
    await auto({ networks: ["facebook"] });
    expect(await socialAutoStopped(A.ctx, est, NOW)).toEqual({
      approval: false,
      photos: true,
      href: `/facebook/photos?e=${est}`,
    });
    expect(await alerts("aucune photo")).toHaveLength(1);
    await photo("Tarte aux pommes");
    expect(await socialAutoStopped(A.ctx, est, NOW)).toBeNull();
  });

  it("auteur des réglages parti : dit partout, jusqu'à ce que quelqu'un enregistre de nouveau", async () => {
    await auto();
    expect(await alerts("ne partent plus seules")).toEqual([]);
    await db.update(U).set({ disabledAt: NOW }).where(eq(U.id, A.ctx.userId));
    // Compte pas encore relié : c'est cela qu'il faut régler d'abord, déjà dit ailleurs.
    expect(await socialAutoStopped(A.ctx, est, NOW)).toBeNull();
    expect(await saveMetaConnection(A.ctx, est, "EAAB".padEnd(60, "x"), "123456789")).toMatchObject({ ok: true });
    expect(await getSocialAuto(A.ctx, est, NOW)).toMatchObject({ requireApproval: false, approvalForced: true });
    expect(await alerts("ne partent plus seules")).toMatchObject([{ href: `/instagram/automatique?e=${est}` }]);
    // Validation demandée : chaque publication attendait déjà un accord, rien n'a changé.
    await db.update(S).set({ requireApproval: true }).where(eq(S.establishmentId, est));
    expect(await socialAutoStopped(A.ctx, est, NOW)).toBeNull();
    await db.update(U).set({ disabledAt: null }).where(eq(U.id, A.ctx.userId));
    await auto();
    expect(await socialAutoStopped(A.ctx, est, NOW)).toBeNull();
  });

  it("compte de l'auteur supprimé : la publication est quand même préparée, à valider", async () => {
    await db.update(S).set({ updatedBy: null }).where(eq(S.establishmentId, est));
    expect(await socialAutoStopped(A.ctx, est, NOW)).toMatchObject({ approval: true });
    expect(await generateAutoPosts(NOW)).toBe(1);
    const [p] = await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.establishmentId, est));
    expect(p!.status).toBe("a_valider");
  });

  it("Xiaohongshu : toutes les photos ont servi, c'est dit ; une nouvelle photo suffit", async () => {
    expect(await xhsOutOfPhotos(A.ctx, est)).toBe(false);
    await linkXhsAccount(A.ctx, {
      establishmentId: est,
      name: "Compte fictif",
      profile: "https://www.xiaohongshu.com/user/profile/5f00abce",
    });
    await saveXhsSettings(A.ctx, est, { autoPhotos: true }, NOW, db, { weekdays: [3], time: "12:00" });
    expect(await xhsOutOfPhotos(A.ctx, est)).toBe(false);
    expect(await prepareXhsPosts(NOW)).toBe(1);
    expect((await listXhsPosts(A.ctx, est, NOW)).waiting).toHaveLength(1);
    expect(await xhsOutOfPhotos(A.ctx, est)).toBe(true);
    expect(await alerts("toutes vos photos ont servi")).toMatchObject([{ href: `/instagram/photos?e=${est}` }]);
    await photo("Soupe à l'oignon");
    expect(await xhsOutOfPhotos(A.ctx, est)).toBe(false);
    expect(await alerts("toutes vos photos ont servi")).toEqual([]);
  });
});
