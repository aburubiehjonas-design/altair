import { describe, expect, it } from "vitest";
import { addLoss, changeLoss, isDoubtful, lossForm, parseLosses, type KeptLoss } from "@/lib/purchasing/loss-queue";
import { CLE_ENVOI } from "@/lib/web/coupure-reseau";
import { ENVOI_GARDE_MS } from "@/lib/web/envoi-garde";

const loss = (key: string): KeptLoss => ({ key, label: `Beurre ${key}`, fields: [["quantity", "2"]] });

describe("pertes gardées sans réseau", () => {
  it("garde plusieurs pertes dans l'ordre, sans doubler la même clé", () => {
    const raw = addLoss(addLoss(addLoss(null, loss("a")), loss("b")), loss("a"));
    expect(parseLosses(raw).map((x) => x.key)).toEqual(["b", "a"]);
  });
  it("modifie ou retire une perte ; plus rien : la clé est effacée", () => {
    const raw = addLoss(addLoss(null, loss("a")), loss("b"));
    expect(parseLosses(changeLoss(raw, "a", { refused: "non" }))[0]).toMatchObject({ key: "a", refused: "non" });
    expect(changeLoss(changeLoss(raw, "a", null), "b", null)).toBeNull();
  });
  it("ignore un contenu abîmé et refuse une file pleine", () => {
    expect(parseLosses("{")).toEqual([]);
    expect(parseLosses('[{"key":1},null]')).toEqual([]);
    const full = JSON.stringify(Array.from({ length: 100 }, (_, i) => loss(String(i))));
    expect(addLoss(full, loss("de trop"))).toBeNull();
  });
  it("envoie la clé d'origine, et ne renvoie plus seule une perte dont le serveur a pu oublier la clé", () => {
    expect(lossForm(loss("a")).get(CLE_ENVOI)).toBe("a");
    const now = 10 * ENVOI_GARDE_MS;
    expect(isDoubtful(loss("a"), now)).toBe(false);
    expect(isDoubtful({ ...loss("a"), triedAt: now - 60_000 }, now)).toBe(false);
    expect(isDoubtful({ ...loss("a"), triedAt: now - ENVOI_GARDE_MS }, now)).toBe(true);
  });
});
