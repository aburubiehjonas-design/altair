import { describe, expect, it } from "vitest";
import { cleBientotFinie } from "@/lib/pennylane/fin-de-cle";
import { addDays } from "@/lib/reservations/rules";
import { linePlaces, lineState, metaPlace } from "@/lib/modules/etat-connexion";

const linked = { linked: true, error: false };
const none = { linked: false, error: false };
const refused = { linked: false, error: true };

describe("Réglages › Connexions : état d'une ligne (C08-179)", () => {
  it("un compte refusé est « En erreur », jamais « À relier » ni « 1 sur 2 »", () => {
    expect(lineState([refused]).label).toBe("En erreur");
    expect(lineState([none, refused]).label).toBe("En erreur");
    expect(lineState([linked, refused]).label).toBe("En erreur");
  });

  it("sinon le nombre d'établissements reliés", () => {
    expect(lineState([]).label).toBe("À relier");
    expect(lineState([none, none]).label).toBe("À relier");
    expect(lineState([linked, none]).label).toBe("1 sur 2");
    expect(lineState([linked, linked]).label).toBe("Connecté");
  });
});

describe("Facebook et Instagram : accès à renouveler (C07-217)", () => {
  const page = (renewal: { expired: boolean } | null, state = "connected") => ({ state, renewal });
  const metaLineState = (l: ReturnType<typeof page>[]) => lineState(l.map(metaPlace));
  it("la liste dit la même chose que le détail", () => {
    expect(metaLineState([page(null)]).label).toBe("Connecté");
    expect(metaLineState([page({ expired: false }), page(null)]).label).toBe("À renouveler");
    expect(metaLineState([page({ expired: true }), page(null)]).label).toBe("En erreur");
    expect(metaLineState([page(null, "awaiting")]).label).toBe("À relier");
  });
});

describe("restaurants que l'état désigne (C07-303)", () => {
  const r = (name: string, x: { linked: boolean; error: boolean; renew?: boolean }) => ({
    id: `id-${name}`,
    name,
    ...x,
  });
  it("la panne d'abord, puis l'accès à renouveler, puis ce qui reste à relier", () => {
    const list = [r("A", none), r("B", linked), r("C", { ...linked, renew: true }), r("D", refused)];
    expect(linePlaces(list)).toEqual({ id: "id-D", text: "À réparer : D" });
    expect(linePlaces(list.slice(0, 3))).toEqual({ id: "id-C", text: "À renouveler : C" });
    expect(linePlaces(list.slice(0, 2))).toEqual({ id: "id-A", text: "Reste à relier : A" });
    expect(lineState(list.slice(0, 3)).label).toBe("À renouveler");
  });
  it("rien à dire : un seul restaurant, tout relié ou rien de relié", () => {
    expect(linePlaces([r("A", refused)])).toBeNull();
    expect(linePlaces([r("A", linked), r("B", linked)])).toBeNull();
    expect(linePlaces([r("A", none), r("B", none)])).toBeNull();
  });
  it("les noms restent courts", () => {
    const n = (...l: string[]) => linePlaces([...l.map((x) => r(x, refused)), r("Z", linked)])!.text;
    expect(n("A", "B")).toBe("À réparer : A et B");
    expect(n("A", "B", "C")).toBe("À réparer : A, B et C");
    expect(n("A", "B", "C", "D")).toBe("À réparer : A, B et 2 autres");
  });
});

describe("clé Pennylane bientôt finie (C07-305)", () => {
  it("rappel du 336e au 380e jour, plus jamais ensuite", () => {
    const le = (days: number) => cleBientotFinie("2026-01-01", addDays("2026-01-01", days));
    expect([335, 336, 380, 381].map(le)).toEqual([false, true, true, false]);
    expect(cleBientotFinie(null, "2026-12-30")).toBe(false);
  });
});
