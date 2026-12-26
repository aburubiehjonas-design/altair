import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPONSE_FORMULAIRE, sansCoupure } from "@/lib/web/coupure-reseau";
import { SUITE_MS, garderReponse, lireReponse } from "@/lib/web/reponse-rechargee";
import { SAISIE_A_GARDER } from "@/lib/web/saisie-signaux";
import { joindreToast } from "@/components/ui/toast";

vi.mock("@/components/ui/toast", () => ({ joindreToast: vi.fn() }));

describe("Premier enregistrement après une mise en ligne (audit 360°, C11-083)", () => {
  let onglet: Map<string, string>;
  const ouvrir = (pathname: string) => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("location", { pathname });
    return garderReponse();
  };
  beforeEach(() => {
    onglet = new Map();
    vi.useFakeTimers();
    vi.mocked(joindreToast).mockClear();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => onglet.get(k) ?? null,
      setItem: (k: string, v: string) => void onglet.set(k, v),
      removeItem: (k: string) => void onglet.delete(k),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const enregistrer = (status = "success", message = "Réglages enregistrés.") =>
    sansCoupure(async () => ({ status, message }))({ status: "idle", message: "" }, new FormData());

  it("la réponse s'affiche dans la page rechargée, une seule fois, et le texte commencé est gardé", async () => {
    ouvrir("/reglages");
    const saisie = vi.fn();
    window.addEventListener(SAISIE_A_GARDER, saisie);
    await enregistrer();
    window.dispatchEvent(new Event("pagehide"));
    expect(saisie).toHaveBeenCalledOnce();
    ouvrir("/reglages");
    expect(joindreToast).toHaveBeenCalledExactlyOnceWith("Réglages enregistrés.", "ok", true);
    ouvrir("/reglages");
    expect(joindreToast).toHaveBeenCalledOnce();
  });

  it("un refus reste un refus", async () => {
    ouvrir("/reglages");
    await enregistrer("error", "Nom obligatoire");
    window.dispatchEvent(new Event("pagehide"));
    ouvrir("/reglages");
    expect(joindreToast).toHaveBeenCalledExactlyOnceWith("Nom obligatoire", "erreur", true);
  });

  it("rien après une lecture du message, sur une autre page, ou sans réponse", async () => {
    ouvrir("/reglages");
    window.dispatchEvent(new Event("pagehide"));
    await enregistrer();
    vi.advanceTimersByTime(SUITE_MS + 1);
    window.dispatchEvent(new Event("pagehide"));
    expect(onglet.size).toBe(0);
    await enregistrer();
    window.dispatchEvent(new Event("pagehide"));
    ouvrir("/planning");
    expect(joindreToast).not.toHaveBeenCalled();
    expect(onglet.size).toBe(0);
  });

  it("un contenu illisible ou trop ancien est ignoré", () => {
    const r = { page: "/a", message: "ok", erreur: false, at: 1_000 };
    expect(lireReponse(JSON.stringify(r), "/a", 2_000)).toEqual(r);
    expect(lireReponse(JSON.stringify(r), "/a", 60_000)).toBeNull();
    for (const x of ["{", "null", null, "3", "{}"]) expect(lireReponse(x, "/a", 2_000)).toBeNull();
    expect(REPONSE_FORMULAIRE).toMatch(/^altair:/);
  });
});
