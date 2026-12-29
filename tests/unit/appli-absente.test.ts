import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { siRienNeSOuvre } from "@/lib/web/appli-absente";

/** Appli HACCP, tour 212 : l'écran annonçait une étiquette imprimée alors que Smooth Print n'était pas installée. */
describe("autre appli ouverte par un lien", () => {
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const montrer = (etat: string) => {
    page.visibilityState = etat;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  beforeEach(() => {
    page.visibilityState = "visible";
    vi.useFakeTimers();
    vi.stubGlobal("document", page);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("prévient quand la page est restée devant", () => {
    const rien = vi.fn();
    siRienNeSOuvre(rien);
    vi.advanceTimersByTime(3900);
    expect(rien).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(rien).toHaveBeenCalledTimes(1);
  });

  it("ne dit rien quand l'autre appli s'est ouverte, même si l'on revient vite", () => {
    const rien = vi.fn();
    siRienNeSOuvre(rien);
    vi.advanceTimersByTime(800);
    montrer("hidden");
    vi.advanceTimersByTime(700);
    montrer("visible");
    vi.advanceTimersByTime(10_000);
    expect(rien).not.toHaveBeenCalled();
  });
});
