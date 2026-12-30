import { describe, expect, it } from "vitest";
import { suivreAppareilPhoto } from "@/lib/web/appareil-photo-refuse";

function essai() {
  const champ = new EventTarget();
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const dit: boolean[] = [];
  const arreter = suivreAppareilPhoto(champ, (x) => dit.push(x), page as unknown as Document);
  const vue = (etat: string) => {
    page.visibilityState = etat;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  return { champ, vue, dit, arreter };
}

describe("appareil photo refusé dans l'appli Android (tour 229)", () => {
  it("annulé sans que l'appareil photo soit passé devant : refus dit", () => {
    const { champ, dit } = essai();
    champ.dispatchEvent(new Event("click"));
    champ.dispatchEvent(new Event("cancel"));
    expect(dit).toEqual([true]);
  });
  it("appareil photo ouvert puis fermé sans photo : rien à dire", () => {
    const { champ, vue, dit } = essai();
    champ.dispatchEvent(new Event("click"));
    vue("hidden");
    vue("visible");
    champ.dispatchEvent(new Event("cancel"));
    expect(dit).toEqual([false]);
  });
  it("autorisé ensuite : le message part avec la photo, et l'écoute s'arrête", () => {
    const { champ, dit, arreter } = essai();
    champ.dispatchEvent(new Event("cancel"));
    champ.dispatchEvent(new Event("change"));
    expect(dit).toEqual([true, false]);
    arreter();
    champ.dispatchEvent(new Event("cancel"));
    expect(dit).toHaveLength(2);
  });
});
