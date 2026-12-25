import { describe, expect, it, vi } from "vitest";
import { ecouterVideo, etatVideo, noterVideo, quitterVideo } from "@/lib/web/envoi-video";
import { failedPostsAlert } from "@/lib/services/marketing/social-suivi";

describe("Envoi d'une vidéo (appli MARKETING, tour 17)", () => {
  it("continue hors de l'écran, chaque restaurant a le sien", () => {
    const f = vi.fn();
    const stop = ecouterVideo(f);
    noterVideo("a", { s: "sending", pct: 40 });
    quitterVideo("a", null);
    expect(etatVideo("a")).toEqual({ s: "sending", pct: 40 });
    expect(etatVideo("b")).toEqual({ s: "idle" });
    noterVideo("a", { s: "ready", id: "v1", name: "plat.mp4", seconds: 8 });
    quitterVideo("a", null);
    expect(etatVideo("a").s).toBe("ready");
    expect(f).toHaveBeenCalledTimes(2);
    stop();
  });
  it("une vidéo programmée ou une erreur ne revient pas", () => {
    quitterVideo("a", "v1");
    expect(etatVideo("a").s).toBe("idle");
    noterVideo("a", { s: "error", message: "Pas de connexion" });
    quitterVideo("a", null);
    expect(etatVideo("a").s).toBe("idle");
  });
  it("un envoi coupé en route reste à reprendre (tour 47)", () => {
    const reprise = { file: new File(["x"], "plat.mp4"), id: "v2", parts: 25, partBytes: 4, from: 10 };
    noterVideo("a", { s: "error", message: "Pas de connexion", reprise });
    quitterVideo("a", null);
    expect(etatVideo("a")).toMatchObject({ s: "error", reprise: { id: "v2", from: 10 } });
    noterVideo("a", { s: "idle" });
  });
});

describe("Publications en échec sur « Aujourd'hui »", () => {
  it("une seule s'ouvre directement, plusieurs ouvrent la page du réseau", () => {
    expect(failedPostsAlert([], "e")).toBeNull();
    expect(failedPostsAlert([{ id: "p", networks: ["facebook"] }], "e")).toMatchObject({
      href: "/reseaux-sociaux/p",
      text: "1 publication en échec : corriger ou relancer.",
    });
    const deux = [
      { id: "p", networks: ["facebook"] },
      { id: "q", networks: ["facebook"] },
    ];
    expect(failedPostsAlert(deux, "e")!.href).toBe("/facebook?e=e#en-echec");
    expect(failedPostsAlert([...deux, { id: "r", networks: ["instagram"] }], "e")!.href).toBe(
      "/instagram?e=e#en-echec",
    );
  });
});
