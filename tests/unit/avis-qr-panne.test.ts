import { beforeEach, describe, expect, it, vi } from "vitest";

const resolve = vi.hoisted(() => vi.fn());
vi.mock("@/lib/services/marketing/review-platforms", () => ({ resolveReviewQr: resolve }));
vi.mock("@/lib/web/request-ip", () => ({ requestIp: () => null }));
import { GET } from "@/app/avis/[jeton]/route";

const scan = async () => {
  const r = await GET({} as never, { params: Promise.resolve({ jeton: "abc" }) });
  return { status: r.status, body: await r.text(), to: r.headers.get("location") };
};

describe("QR code d'avis, vu par le client (C04-286)", () => {
  beforeEach(() => {
    resolve.mockReset();
  });

  it("panne chez nous : on propose de réessayer, le lien n'est pas dit inactif", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    resolve.mockRejectedValue(new Error("base arrêtée"));
    const r = await scan();
    expect(r.status).toBe(503);
    expect(r.body).toContain("Réessayer");
    expect(r.body).not.toContain("plus actif");
  });

  it("lien inconnu : 404 ; lien connu : la plateforme choisie", async () => {
    resolve.mockResolvedValue(null);
    expect(await scan()).toMatchObject({ status: 404, body: expect.stringContaining("plus actif") });
    resolve.mockResolvedValue({ url: "https://g.page/r/exemple/review", platform: "google" });
    expect(await scan()).toMatchObject({ status: 302, to: "https://g.page/r/exemple/review" });
  });
});
