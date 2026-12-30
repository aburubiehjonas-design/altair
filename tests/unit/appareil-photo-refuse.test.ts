import { readFileSync } from "node:fs";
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
  // Tour 240 : le bouton enveloppé dans un <div> au refus était recréé, son champ n'était plus suivi et le message restait
  // après une photo réussie ; dans la vignette de 64 px, le message poussait la ligne de la Traçabilité hors de l'écran.
  it("le bouton garde sa place au refus, et la vignette parle en bas de l'écran", () => {
    const src = readFileSync("src/components/ui/appareil-photo.tsx", "utf8");
    expect(src).toMatch(/return \(\s*<>\s*\{bouton\}\s*\{refuse && !vignette && \(/);
    expect(src).not.toMatch(/refuse \?/);
    expect(src).toContain('if (vignette && non) showToast(PHOTO_REFUSEE, "erreur")');
  });
});
