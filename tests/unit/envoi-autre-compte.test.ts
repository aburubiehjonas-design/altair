import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { etatFichiers, noterFichiers } from "@/lib/web/envoi-fichiers";
import { autreCompteOuvert, cleEnvoi, exigerMemeCompte } from "@/lib/web/envoi-par-compte";
import { etatVideo, noterVideo } from "@/lib/web/envoi-video";

/** Compte écrit dans la page affichée. */
const ouvrir = (compte: string | null) =>
  vi.stubGlobal("document", { querySelector: () => (compte ? { content: compte } : null) });
afterEach(() => vi.unstubAllGlobals());

// Cybersécurité, tour 49 (C13-133) : Lou se déconnecte sans fermer l'appli, Sam se connecte sur le même téléphone.
describe("Envoi gardé hors de l'écran, puis un autre compte sur le même appareil", () => {
  it("les fichiers restants et la vidéo prête ne se montrent qu'à la personne qui les a choisis", () => {
    ouvrir("lou:societe");
    noterFichiers(cleEnvoi("bistrot"), { left: [new File(["x"], "fiche-de-lou.pdf")] });
    noterVideo(cleEnvoi("bistrot"), { s: "ready", id: "v1", name: "lou.mp4", seconds: 8 });
    ouvrir("sam:societe");
    expect(etatFichiers(cleEnvoi("bistrot")).left).toEqual([]);
    expect(etatVideo(cleEnvoi("bistrot")).s).toBe("idle");
    ouvrir("lou:societe");
    expect(etatFichiers(cleEnvoi("bistrot")).left).toHaveLength(1);
  });

  it("un envoi commencé par Lou s'arrête quand Sam est connecté, pas pendant un simple changement d'écran", () => {
    ouvrir("lou:societe");
    expect(() => exigerMemeCompte("lou:societe")).not.toThrow();
    ouvrir(null);
    expect(autreCompteOuvert("lou:societe")).toBe(false);
    ouvrir("sam:societe");
    expect(() => exigerMemeCompte("lou:societe")).toThrow("un autre compte est ouvert");
  });

  it("les deux écrans d'envoi rangent par compte et vérifient avant chaque morceau", () => {
    for (const [fichier, appels] of [
      ["src/app/(app)/mes-fichiers/upload-form.tsx", 3],
      ["src/components/social/video-upload.tsx", 2],
    ] as const) {
      const code = readFileSync(fichier, "utf8");
      expect(code.match(/exigerMemeCompte\(compte\);/g)).toHaveLength(appels);
      expect(code).not.toMatch(/(?:etat|noter|quitter)(?:Fichiers|Video)\(establishmentId/);
    }
  });

  it("les photos aussi (tour 50 de l'appli Marketing) : gardées après une coupure, jamais renvoyées par la personne suivante", () => {
    const code = readFileSync("src/app/(app)/reputation/photos/upload.tsx", "utf8");
    expect(code).toMatch(
      /if \(autreCompteOuvert\(compte\)\) \{[\s\S]{0,200}break;[\s\S]{0,80}uploadGooglePhotoAction\(f\)/,
    );
    expect(code).not.toMatch(/(?:etat|noter|quitter)Fichiers\((?:lieu|establishmentId|`)/);
  });
});
