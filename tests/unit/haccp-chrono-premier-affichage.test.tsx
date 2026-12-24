import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/haccp/temperatures-produit/actions", () => ({}));
vi.mock("@/app/(app)/haccp/refroidissement/actions", () => ({}));
vi.mock("server-only", () => ({}));
import { FinishForm } from "@/app/(app)/haccp/temperatures-produit/product-temp-forms";
import { MeasureForm } from "@/app/(app)/haccp/refroidissement/cooling-forms";

const DEBUT = "2027-01-01T09:00:00.000Z";
const SERVEUR = Date.parse("2027-01-01T09:35:00Z");
const rendu = (appareil: string, ui: React.ReactElement) => {
  vi.setSystemTime(new Date(appareil));
  return renderToString(ui).replace(/<!-- -->/g, "");
};

/** Tablette mal réglée ou page ouverte au changement de minute : le premier affichage doit être celui préparé par le serveur. */
describe("appli HACCP, tour 38 : premier affichage du chronomètre", () => {
  afterEach(() => vi.useRealTimers());
  it.each([
    [
      "refroidissement",
      <MeasureForm
        key="r"
        id="a"
        establishmentId="e"
        productLabel="Sauce"
        startAt={DEBUT}
        lastAt={DEBUT}
        exitAt={null}
        targetTemp="10"
        maxMinutes={120}
        checkEveryMinutes={30}
        steps={[]}
        depart={SERVEUR}
      />,
    ],
    [
      "température produit",
      <FinishForm key="p" id="a" kind="remise_en_temperature" startAt={DEBUT} establishmentId="e" depart={SERVEUR} />,
    ],
  ])("%s : même texte quelle que soit l'horloge de l'appareil", (_n, ui) => {
    vi.useFakeTimers();
    const serveur = rendu("2027-01-01T09:35:00Z", ui);
    expect(serveur).toMatch(/35 min\S* écoulées/);
    expect(rendu("2027-01-01T14:35:00Z", ui)).toBe(serveur);
    expect(rendu("2027-01-01T09:36:01Z", ui)).toBe(serveur);
  });
});
