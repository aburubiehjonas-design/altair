import { describe, expect, it, vi } from "vitest";
import { MESSAGE_COUPURE, MESSAGE_MUET } from "@/lib/web/coupure-reseau";
import { lirePage } from "../lire-page";

vi.mock("@/app/(app)/haccp/etiquettes/actions", () => ({ printLabelAction: vi.fn() }));
vi.mock("@/app/(app)/haccp/offline-sync", () => ({ haccpWait: vi.fn(), useEnvoiGarde: vi.fn() }));
import { etiquetteManquee } from "@/app/(app)/haccp/etiquettes/label-form-etat";

describe("réponse d'impression arrivée en retard (C12-293)", () => {
  it("le message nomme l'étiquette, et une coupure ne dit pas que la saisie est gardée", () => {
    for (const m of [MESSAGE_COUPURE, MESSAGE_MUET]) {
      expect(etiquetteManquee("Riz", m)).toContain("l'étiquette « Riz » n'est pas imprimée");
      expect(etiquetteManquee("Riz", m)).not.toContain("gardée");
    }
    expect(etiquetteManquee("Riz", "DLC passée.")).toBe("L'étiquette « Riz » n'est pas imprimée : DLC passée.");
  });
  // Vu dans l'application le 27/12/2026 : la fiche suivante se fermait sans être imprimée.
  it("la fiche à l'écran ne reçoit que sa propre réponse", () => {
    const code = lirePage("src/app/(app)/haccp/etiquettes/label-form.tsx");
    expect(code).toContain("if (memeFiche) dialog.current?.close();");
    expect(code).toContain("state={etat.etatFiche}");
  });
});
