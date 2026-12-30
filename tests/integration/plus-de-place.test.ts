import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { pool } from "@/lib/db/pool";
import { creerGarde } from "@/lib/db/garde-fichiers";
import { surFichierEcrit } from "@/lib/db/schema/colonnes";
import { FichiersEnTropError } from "@/lib/errors";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import type { FormState } from "@/components/ui/action-form";
import { testPngDataUrl } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Serveur presque plein (C12-394) : les fichiers sont refusés avec une phrase claire, mais chaque écran ne reconnaissait que
 * ses propres refus et affichait « Erreur technique, réessayez dans un instant ». Données fictives.
 */
const session = vi.hoisted(() => ({ ctx: null as unknown, plein: false }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  currentSession: async () => ({ ctx: session.ctx }),
  requirePage: async () => ({ ctx: session.ctx }),
  requestMeta: async () => ({ ip: null, userAgent: null }),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/services/haccp/haccp-nettoyage-releves", async (origine) => {
  const vrai = await origine<typeof import("@/lib/services/haccp/haccp-nettoyage-releves")>();
  const recordCleaning: typeof vrai.recordCleaning = async (...a) => {
    if (session.plein) throw new FichiersEnTropError("Le serveur manque de place.");
    return vrai.recordCleaning(...a);
  };
  return { ...vrai, recordCleaning };
});
import { submitFeedbackAction } from "@/app/(app)/idees/actions";
import { saveEmployerSignatureAction } from "@/app/(app)/equipe/employeur/actions";
import { syncOfflineHaccpAction } from "@/app/(app)/haccp/actions";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const VIDE: FormState = { status: "idle", message: null };
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  const A = await makeTenant("Plein");
  session.ctx = A.ctx;
  const co = await createCompany(A.ctx, { legalName: "Plein SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Salle" })).id;
  const signataire = { representativeName: "Jean DUPONT", representativeTitle: "Président", legalName: "Plein SAS" };
  await updateEmployer(A.ctx, est, signataire);
  const garde = creerGarde({ maintenant: Date.now, libre: () => 0 });
  surFichierEcrit((n) => garde(A.org.id, n));
});
afterAll(async () => {
  surFichierEcrit(undefined);
  await pool.end();
});

const formulaire = (champs: Record<string, string | File>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(champs)) f.set(k, v);
  return f;
};

describe("plus de place sur le serveur", () => {
  it("une capture envoyée : l'écran dit pourquoi elle est refusée", async () => {
    const image = new File([Buffer.from(PNG, "base64")], "capture.png", { type: "image/png" });
    const r = await submitFeedbackAction(VIDE, formulaire({ kind: "probleme", title: "Bouton", screenshot: image }));
    expect(r).toMatchObject({ status: "error", message: expect.stringContaining("manque de place") });
  });
  it("une signature d'employeur : même phrase", async () => {
    const drawing = testPngDataUrl();
    const r = await saveEmployerSignatureAction(VIDE, formulaire({ establishmentId: est, drawing }));
    expect(r).toMatchObject({ status: "error", message: expect.stringContaining("manque de place") });
  });
  it("une saisie HACCP faite sans réseau reste sur l'appareil : ce refus passera", async () => {
    const saisie = {
      id: randomUUID(),
      establishmentId: est,
      at: new Date().toISOString(),
      label: "Nettoyage",
      payload: { kind: "nettoyage" as const, taskIds: [randomUUID()], comment: "" },
    };
    expect(await syncOfflineHaccpAction(saisie)).toMatchObject({ ok: false, retry: false });
    session.plein = true;
    expect(await syncOfflineHaccpAction(saisie)).toMatchObject({ ok: false, retry: true });
  });
});
