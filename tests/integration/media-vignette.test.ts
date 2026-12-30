import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addMediaUnchecked, listMedia, readMedia, readMediaThumb, uploadMedia } from "@/lib/services/marketing/media";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { GET as mediaRoute } from "@/app/(app)/media/[id]/route";

const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  routeSession: async () => session,
}));

// Vignettes de la photothèque (appli MARKETING, audit du 23/12) : images dessinées ici, aucune photo réelle.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, photo: string;

async function jpeg(w: number, h: number) {
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `hsl(${(i * 47) % 360} 70% 50%)`;
    g.fillRect((i * 131) % w, (i * 89) % h, 160, 120);
  }
  return new Uint8Array(await c.encode("jpeg", 90));
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Vignettes");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Vignettes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Test" })).id;
  photo = (await uploadMedia(A.ctx, { bytes: await jpeg(2400, 1800), title: "Plat", establishmentId: est })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Vignette d'une photo", () => {
  it("rend une image WebP de 480 px, bien plus légère que la photo, même demandée deux fois ensemble", async () => {
    const full = await readMedia(A.ctx, photo);
    const [t, again] = await Promise.all([readMediaThumb(A.ctx, photo), readMediaThumb(A.ctx, photo)]);
    expect(t!.mime).toBe("image/webp");
    expect((await loadImage(Buffer.from(t!.data))).width).toBe(480);
    expect(t!.data.length).toBeLessThan(full.data.length / 4);
    expect(again!.data.equals(t!.data)).toBe(true);
  });

  it("garde les droits de la photo, aussi quand la vignette est déjà en mémoire", async () => {
    await readMediaThumb(A.ctx, photo);
    await expect(readMediaThumb(B.ctx, photo)).rejects.toThrow(/introuvable/);
    const elsewhere: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [] };
    await expect(readMediaThumb(elsewhere, photo)).rejects.toThrow();
  });

  it("la même photo rajoutée dans un autre restaurant devient commune : elle s'affiche aussi dans ses photos", async () => {
    const bytes = await jpeg(640, 480);
    const co = await createCompany(A.ctx, { legalName: "Vignettes Deux SAS" });
    const second = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Second" })).id;
    const first = await uploadMedia(A.ctx, { bytes, title: "Terrasse", establishmentId: est });
    const seen = async (id: string) =>
      (await listMedia(A.ctx, { establishmentIds: [id] })).items.some((m) => m.id === first.id);
    expect(await seen(second)).toBe(false);
    expect(await uploadMedia(A.ctx, { bytes, title: "Terrasse", establishmentId: est })).toEqual({
      id: first.id,
      created: false,
    });
    expect(await seen(second)).toBe(false);
    await uploadMedia(A.ctx, { bytes, title: "Terrasse", establishmentId: second });
    expect(await seen(second)).toBe(true);
    expect(await seen(est)).toBe(true);
  });

  it("rend null pour une image illisible : la route sert alors le fichier entier", async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3, 4, 5, 6]);
    // Rangée avant que l'envoi refuse une photo coupée (C04-472).
    const { id } = await addMediaUnchecked(db, A.ctx, {
      bytes,
      title: "Coupée",
      source: "upload",
      establishmentId: est,
    });
    expect(await readMediaThumb(A.ctx, id)).toBeNull();
  });

  it("photo coupée : la grille reçoit un refus et le dit, au lieu d'un cadre blanc ; le fichier s'ouvre toujours (C04-461)", async () => {
    session.ctx = A.ctx;
    const whole = await jpeg(900, 700);
    const ask = (route: typeof mediaRoute, id: string, q = "") =>
      route(new Request(`http://localhost/x${q}`), { params: Promise.resolve({ id }) });
    const up = (bytes: Uint8Array, title: string) =>
      addMediaUnchecked(db, A.ctx, { bytes, title, source: "upload", establishmentId: est }).then((m) => m.id);
    const cut = await up(whole.slice(0, 9000), "Coupée en route");
    expect((await ask(mediaRoute, cut, "?vignette=1")).status).toBe(404);
    expect((await ask(mediaRoute, cut)).status).toBe(200);
    // « Photo animée » d'Android : entière, suivie d'autres données. Elle reste visible.
    const animee = await up(new Uint8Array([...whole, 1, 2, 3, 4]), "Animée");
    expect((await ask(mediaRoute, animee, "?vignette=1")).status).toBe(200);
  });
});
