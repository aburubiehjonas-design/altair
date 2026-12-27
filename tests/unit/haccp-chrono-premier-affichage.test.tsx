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

/** C01-368 et 370 : jugé à la seconde, comme le serveur. */
describe("refroidissement : la limite dépassée de quelques secondes se voit", () => {
  afterEach(() => vi.useRealTimers());
  const chrono = (exitAt: string | null, depart: string) => {
    vi.useFakeTimers();
    const html = rendu(
      depart,
      <MeasureForm
        id="a"
        establishmentId="e"
        productLabel="Sauce"
        startAt={DEBUT}
        lastAt={DEBUT}
        exitAt={exitAt}
        targetTemp="10"
        maxMinutes={120}
        checkEveryMinutes={null}
        steps={[]}
        depart={Date.parse(depart)}
      />,
    );
    return /<span class="([^"]*)" data-chrono="[^"]*">([^<]*)</.exec(html)!.slice(1);
  };
  it("à 2 h pile rien n'est dépassé, 20 secondes après le délai l'est", () => {
    expect(chrono(null, "2027-01-01T11:00:00Z")[1]).not.toContain("délai dépassé");
    expect(chrono(null, "2027-01-01T11:00:20Z")[1]).toContain("délai dépassé");
  });
  it("une sortie trop tardive n'est ni verte ni annoncée « en 2 h »", () => {
    const [bonne, texte] = chrono("2027-01-01T10:30:00Z", "2027-01-01T10:40:00Z");
    expect(bonne).toContain("text-success");
    expect(texte).toMatch(/en 1\sh\s30/);
    const [rouge, tard] = chrono("2027-01-01T11:00:20Z", "2027-01-01T11:05:00Z");
    expect(rouge).toContain("text-danger");
    expect(tard).toMatch(/après plus de 2\sh/);
  });
});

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
