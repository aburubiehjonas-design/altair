import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BURST_PHOTOS_MAX_AGE_MS, photoTakenAt, usableBurstPhotos, type BurstPhoto } from "@/lib/haccp/burst-photos";
import { MESSAGE_COUPURE, sansCoupure, signatureSaisie } from "@/lib/web/coupure-reseau";
import { photoFile } from "@/lib/web/shrink-photo";

const T = Date.UTC(2026, 11, 23, 12, 0);
const photo = (cle: string, at: number, establishmentId = "a", contenu = "x"): BurstPhoto => ({
  cle,
  at,
  establishmentId,
  blob: new Blob(contenu ? [contenu] : []),
});

describe("photos en rafale gardées sur l'appareil (appli HACCP, tour 8)", () => {
  it("rend les photos de l'établissement dans l'ordre de la prise", () => {
    const l = [photo("2", T - 1000), photo("1", T - 5000), photo("3", T - 10, "b")];
    expect(usableBurstPhotos(l, "a", T).map((p) => p.cle)).toEqual(["1", "2"]);
  });
  it("oublie une photo de plus de 3 heures, datée du futur ou vide", () => {
    const l = [
      photo("vieille", T - BURST_PHOTOS_MAX_AGE_MS - 1),
      photo("futur", T + 120_000),
      photo("vide", T, "a", ""),
    ];
    expect(usableBurstPhotos(l, "a", T)).toEqual([]);
  });
  it("C01-090 : l'étiquette porte l'heure de la photo, pas celle de l'envoi", () => {
    const now = new Date(T);
    expect(photoTakenAt(String(50 * 60_000), now)).toEqual(new Date(T - 50 * 60_000));
    // Envoi immédiat, âge absent, abîmé ou de plus de 12 h : l'heure du serveur.
    for (const age of ["5000", null, "", "-60000", "1e9", "abc", String(12 * 3_600_000 + 1)])
      expect(photoTakenAt(age, now)).toBeUndefined();
  });
  it("C01-091 : le moment choisi est gardé avec les photos", () => {
    const l = [{ ...photo("1", T - 1000), usage: "decongelation" }];
    expect(usableBurstPhotos(l, "a", T)[0]!.usage).toBe("decongelation");
    const src = readFileSync("src/app/(app)/haccp/tracabilite/rafale-photos.ts", "utf8");
    expect(src.match(/keepBurstPhoto\(\{[^}]*usage/g)).toHaveLength(3);
    expect(src).toContain("setUsage(moment)");
  });
  it("la déconnexion efface aussi les photos", () => {
    expect(readFileSync("src/lib/pwa/effacer-copies.ts", "utf8")).toContain("clearBurstPhotos();");
    expect(readFileSync("src/components/pwa/offline-planning.tsx", "utf8")).toContain("effacerCopies();");
  });
});

describe("renvoi après une coupure (appli HACCP, tour 8)", () => {
  const envoi = (prise: number) => {
    const f = new FormData();
    f.set("productLabel", "Crème");
    f.append("photo", photoFile(new Blob(["photo"]), "etiquette-1.jpg", prise));
    return signatureSaisie(f);
  };
  it("la même photo garde la même clé à chaque essai", async () => {
    const premier = envoi(1000);
    await new Promise((ok) => setTimeout(ok, 5));
    expect(envoi(1000)).toBe(premier);
  });
  it("une autre photo change la clé", () => expect(envoi(1000)).not.toBe(envoi(2000)));

  it("un envoi resté en suspens rend la main avec un message", async () => {
    const jamais = sansCoupure(() => new Promise<{ status: string; message: string | null }>(() => {}), {
      uneFois: true,
      attente: () => 10,
    });
    const r = await jamais({ status: "idle", message: null }, new FormData());
    expect(r).toEqual({ status: "error", message: MESSAGE_COUPURE });
  });
});

describe("nettoyages gardés sans réseau (appli HACCP, tour 8)", () => {
  it("chaque nettoyage gardé reçoit son propre identifiant", () => {
    const src = readFileSync("src/app/(app)/haccp/nettoyage/cleaning-form.tsx", "utf8");
    const horsLigne = src.slice(src.indexOf("if (isOffline())"), src.indexOf("startTransition(() => action(fd))"));
    expect(horsLigne).toContain("nextOne();");
    expect(src).toMatch(/function nextOne\(\) \{\s*setRef\(crypto\.randomUUID\(\)\);/);
  });
});
