import { afterEach, describe, expect, it, vi } from "vitest";

/** React réduit à l'essentiel : les effets sont gardés pour être lancés, puis nettoyés, au moment voulu. */
const { effets } = vi.hoisted(() => ({ effets: [] as (() => void | (() => void))[] }));
vi.mock("react", () => ({
  useState: (v: unknown) => [v, () => {}],
  useRef: (v: unknown) => ({ current: v }),
  useEffect: (f: () => void) => effets.push(f),
  useSyncExternalStore: (_: unknown, lire: () => unknown) => lire(),
}));
import { cameraRefusee, useLecteur as lecteur } from "@/components/stock/use-lecteur";

afterEach(() => {
  effets.length = 0;
  vi.unstubAllGlobals();
});

/** Ouvre le lecteur sur une image dont la lecture finit quand on appelle `finir`. */
async function ouvrir(onCode: (c: string) => void) {
  let finir = (_: { rawValue: string; format: string }[]) => {};
  const lecture = vi.fn(() => new Promise<{ rawValue: string; format: string }[]>((r) => (finir = r)));
  const piste = { stop: vi.fn() };
  vi.stubGlobal("window", {
    BarcodeDetector: class {
      detect = lecture;
    },
  });
  vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [piste], getVideoTracks: () => [piste] }) },
  });
  const { video } = lecteur({ open: true, input: { current: null }, carton: () => false, onCode });
  video.current = { play: async () => {} } as unknown as HTMLVideoElement;
  const nettoyages = effets.map((f) => f());
  await vi.waitFor(() => expect(lecture).toHaveBeenCalled());
  return {
    finir: (c: { rawValue: string; format: string }[]) => finir(c),
    fermer: () => nettoyages.forEach((n) => n?.()),
  };
}
const EAN = [{ rawValue: "3017620422003", format: "ean_13" }];
const tour = () => new Promise((r) => setTimeout(r, 0));

describe("lecteur de codes-barres", () => {
  it("transmet le code lu pendant que le cadre est ouvert", async () => {
    const onCode = vi.fn();
    const { finir } = await ouvrir(onCode);
    finir(EAN);
    await tour();
    expect(onCode).toHaveBeenCalledExactlyOnceWith("3017620422003");
  });

  it("ne transmet rien si la personne a fermé, ou déjà tapé le code, pendant la lecture de l'image", async () => {
    const onCode = vi.fn();
    const { finir, fermer } = await ouvrir(onCode);
    fermer();
    finir(EAN);
    await tour();
    expect(onCode).not.toHaveBeenCalled();
  });

  it("distingue une caméra absente d'une caméra refusée ou prise par une autre appli", () => {
    const e = (nom: string) => cameraRefusee(new DOMException("x", nom));
    expect(e("NotFoundError")).toBe("unsupported");
    expect(e("OverconstrainedError")).toBe("unsupported");
    expect(e("NotAllowedError")).toBe("denied");
    expect(e("NotReadableError")).toBe("busy");
    expect(cameraRefusee(new Error("x"))).toBe("busy");
  });
});
