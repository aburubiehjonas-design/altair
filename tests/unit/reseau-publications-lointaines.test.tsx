/** Accueil Instagram et Facebook : publication programmée loin, et retour du mois à la semaine (C12-305, C12-306). */
import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({ posts: [] as { day: string; status: string }[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  usePathname: () => "/instagram",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/web/scope", async (o) => ({ ...((await o()) as object), todayParis: () => "2026-12-27" }));
vi.mock("@/lib/request-now", () => ({ requestNow: () => new Date("2026-12-27T10:00:00Z") }));
vi.mock("@/lib/auth/permissions", async (o) => ({ ...((await o()) as object), hasPermission: () => false }));
vi.mock("@/app/(app)/scope-data", () => ({
  loadScope: async () => ({ establishments: [{ id: "e1", name: "Resto" }], selection: "e1" }),
}));
vi.mock("@/lib/services/marketing/social", () => ({
  listPosts: async (_: unknown, __: unknown, from: string, to: string) =>
    h.posts
      .filter((p) => p.day >= from && p.day <= to)
      .map((p) => ({
        ...p,
        id: p.day,
        networks: ["instagram"],
        scheduledAt: new Date(`${p.day}T11:00:00Z`),
        time: "12:00",
        caption: "Essai",
        external: {},
        warnings: [],
        mediaIds: [],
      })),
  socialStats: async () => ({ figures: [] }),
}));
vi.mock("@/lib/services/marketing/social-connexion", () => ({ getMetaStatus: async () => ({ state: "none" }) }));
vi.mock("@/lib/services/marketing/social-images", () => ({
  postsNeedingImage: async () => [],
  socialPhotoLibrary: async () => ({ photos: [], unused: 0 }),
}));
vi.mock("@/lib/services/marketing/social-suivi", async (o) => ({
  ...((await o()) as object),
  failedPosts: async () => [],
}));
import { NetworkHome } from "@/components/social/network-views";

const page = async (sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await NetworkHome({ s: { ctx: {} } as never, network: "instagram", sp }));
const suivante = (html: string) => /Prochaine publication<\/p><p[^>]*>([^<]*)</.exec(html)?.[1];
beforeEach(() => {
  h.posts = [];
});

it("une publication programmée dans plusieurs mois est annoncée, avec l'année si elle est loin", async () => {
  expect(suivante(await page())).toBe("Aucune");
  h.posts = [{ day: "2027-04-05", status: "planifie" }];
  expect(suivante(await page())).toBe("lundi 5 avril 12:00");
  h.posts = [{ day: "2027-12-06", status: "planifie" }];
  expect(suivante(await page())).toBe("lundi 6 décembre 2027 12:00");
});

it("une publication à valider dans plusieurs mois est montrée", async () => {
  h.posts = [{ day: "2027-04-05", status: "a_valider" }];
  expect(await page()).toContain("À valider (1)");
});

it("« Semaine » depuis le mois en cours ouvre la semaine en cours ; depuis un autre mois, sa première semaine", async () => {
  expect(await page({ vue: "mois" })).toContain('href="/instagram?w=2026-12-27"');
  expect(await page({ vue: "mois", m: "2027-02" })).toContain('href="/instagram?w=2027-02-01"');
});
