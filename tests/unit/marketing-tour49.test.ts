import { afterEach, describe, expect, it, vi } from "vitest";
import { STORE_APPS, storeAppRedirect } from "@/lib/pwa/store-apps";
import { loadImageOrGone } from "@/lib/react/use-loaded-image";

const photo = {} as HTMLImageElement;
const rate = () => Promise.reject(new Event("error"));
const reponse = (status: number) => vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status, ok: status < 400 }));

describe("photo d'une publication dessinée dans le navigateur (tour 49 de l'appli Marketing)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("réseau coupé ou ALTAIR qui redémarre : rien n'est dessiné sans la photo", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Load failed")));
    await expect(loadImageOrGone("/studio/photo/1", rate)).rejects.toThrow("Load failed");
    reponse(502);
    await expect(loadImageOrGone("/studio/photo/1", rate)).rejects.toThrow(TypeError);
  });
  it("photo effacée : l'image se fait sans elle, comme avant", async () => {
    reponse(404);
    expect(await loadImageOrGone("/studio/photo/1", rate)).toBeNull();
  });
  it("réseau revenu entre-temps : la photo est reprise", async () => {
    reponse(200);
    const charger = vi.fn().mockImplementationOnce(rate).mockResolvedValue(photo);
    expect(await loadImageOrGone("/studio/photo/1", charger)).toBe(photo);
  });
  it("la photo et le logo ne sont pas remplacés par la page « À faire sur ordinateur » dans l'appli", () => {
    const app = (code: string) => STORE_APPS.find((a) => a.code === code)!;
    const id = "25707128-efdd-47c5-a149-90691faab90a";
    expect(storeAppRedirect(app("marketing"), `/studio/photo/${id}?v=1`)).toBeNull();
    expect(storeAppRedirect(app("marketing"), `/studio/logo/${id}`)).toBeNull();
    expect(storeAppRedirect(app("marketing"), "/studio")).toMatch(/^\/sur-ordinateur/);
    expect(storeAppRedirect(app("haccp"), `/studio/photo/${id}`)).toBe("/hors-application");
  });
});
