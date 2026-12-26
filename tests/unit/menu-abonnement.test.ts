import { beforeEach, describe, expect, it, vi } from "vitest";
import type { requirePage } from "@/lib/auth/session";
import type { Role } from "@/lib/auth/permissions";

const state = vi.hoisted(() => ({ ua: "", billing: async (): Promise<unknown> => null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ currentBilling: () => state.billing() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": state.ua }) }));

const hrefs = async (role: Role) => {
  const { menuCategories } = await import("@/app/(app)/menu-categories");
  const s = {
    user: { platformAdmin: false, email: "x@exemple.invalid" },
    org: { id: "o", name: "Démo", modulePacks: null, isTest: false },
    ctx: { role, userId: "u", organizationId: "o", establishmentIds: null },
  } as unknown as Awaited<ReturnType<typeof requirePage>>;
  return (await menuCategories(s)).flatMap((c) => c.entries.map((e) => e.href));
};
const PAGE = "/administration/abonnement";

/** La recherche, Ctrl K et IA.LTAIR proposent la page Abonnement aux mêmes personnes que le menu (C08-178). */
describe("page Abonnement dans la recherche", () => {
  beforeEach(() => {
    state.ua = "";
    state.billing = async () => ({ kind: "abonne" });
  });

  it("proposée au propriétaire d'un compte concerné", async () => {
    expect(await hrefs("owner")).toContain(PAGE);
  });
  it("absente d'un compte non concerné, et sans le droit", async () => {
    expect(await hrefs("chef")).not.toContain(PAGE);
    state.billing = async () => null;
    expect(await hrefs("owner")).not.toContain(PAGE);
  });
  it("jamais dans une application des stores", async () => {
    state.ua = "Mozilla/5.0 AltairApp/haccp/1.0";
    expect(await hrefs("owner")).not.toContain(PAGE);
  });
  it("lecture en panne : le reste du menu s'affiche", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.billing = async () => {
      throw new Error("table illisible");
    };
    const found = await hrefs("owner");
    expect(found).not.toContain(PAGE);
    expect(found).toContain("/administration");
  });
});
