import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";
import { OFFLINE_ACTIONS_KEY, type OfflineAction } from "@/lib/haccp/offline-actions";
import { OFFLINE_KEY } from "@/lib/haccp/offline-queue";
import { limiteEnvoi, suiteDe } from "@/lib/haccp/offline-suite";
import { OFFLINE_MAX_HOURS, checkDeclaredTime } from "@/lib/haccp/offline-time";

const T = Date.UTC(2026, 11, 24, 20, 0);
const h = (n: number) => new Date(T + n * 3_600_000);
const action = (payload: OfflineAction["payload"], at = h(0)): OfflineAction => ({
  id: crypto.randomUUID(),
  establishmentId: "e",
  at: at.toISOString(),
  label: "x",
  payload,
});
const mesure = (coolingId: string, finish = false) =>
  action({ kind: "refroidissement", coolingId, temperature: "20", note: "", finish, correctiveAction: "" });

describe("longue journée sans réseau (appli HACCP, tour 18)", () => {
  it("prévient quatre heures avant la limite, sur la plus ancienne saisie", () => {
    const dates = [h(3).toISOString(), h(0).toISOString()];
    expect(limiteEnvoi(dates, h(7.9).getTime())).toBeNull();
    expect(limiteEnvoi(dates, h(8).getTime())).toBe(h(12).getTime());
    expect(limiteEnvoi([], T)).toBeNull();
    expect(limiteEnvoi(["abîmée"], T)).toBeNull();
  });

  it("l'heure annoncée est bien celle que le serveur applique", () => {
    const limite = new Date(limiteEnvoi([h(0).toISOString()], h(10).getTime())!);
    expect(checkDeclaredTime(h(0), limite)).toEqual(h(0));
    expect(() => checkDeclaredTime(h(0), new Date(limite.getTime() + 1))).toThrow(/trop ancienne/);
    expect(OFFLINE_MAX_HOURS).toBe(12);
  });

  it("les mesures d'un même refroidissement se suivent, le reste est libre", () => {
    expect(suiteDe(mesure("a"))).toBe(suiteDe(mesure("a", true)));
    expect(suiteDe(mesure("a"))).not.toBe(suiteDe(mesure("b")));
    expect(suiteDe(action({ kind: "nettoyage", taskIds: ["t"], comment: "" }))).toBeNull();
  });

  it("la déconnexion lit les deux files de l'appareil, sans rien charger du réseau", () => {
    const src = readFileSync("src/components/shell/device-logout.tsx", "utf8");
    expect(src).toContain(`"${OFFLINE_ACTIONS_KEY}"`);
    expect(src).toContain(`"${OFFLINE_KEY}"`);
    expect(src).not.toMatch(/\bimport\(/);
  });

  it("« Qui êtes-vous ? » envoie aussi, sans préparer d'écrans vides", () => {
    const page = lirePage("src/app/(app)/layout.tsx");
    expect(page).toContain("<EnvoiEnAttente />");
    // Mise en page commune : le code hors ligne ne doit pas peser sur les autres modules.
    expect(page).not.toContain("haccp/offline-sync");
    const src = readFileSync("src/app/(app)/haccp/offline-sync.tsx", "utf8");
    expect(src).toMatch(/if \(attente\) return;[\s\S]{0,200}prepareOfflinePages\(\)/);
  });
});
