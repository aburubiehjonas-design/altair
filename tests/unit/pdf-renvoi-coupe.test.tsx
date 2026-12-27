import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const { renderPage } = vi.hoisted(() => ({ renderPage: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/altair-pdf/actions", () => ({
  renderPdfPageAction: renderPage,
  checkTextEditAction: vi.fn(),
  previewTextEditsAction: vi.fn(),
}));

import { useApercus } from "@/app/(app)/altair-pdf/outil-apercus";

const EXPIRE = { ok: false, message: "Envoi expiré : redéposez le fichier." };
beforeEach(() => renderPage.mockReset());

/** Ouvre la page 1 alors que l'envoi a expiré ; `renvoi` : ce que donne le nouvel envoi. Rend la réponse et l'étape finale. */
async function ouvrir(renvoi: string[] | null) {
  let etape: string | null = null;
  let charger: ((page: number) => Promise<unknown>) | undefined;
  function Essai() {
    charger = useApercus({
      firstUpload: "u1",
      password: undefined,
      images: [],
      resend: async () => {
        etape = "Envoi : réseau coupé, nouvel essai…";
        return renvoi;
      },
      setStep: (s) => {
        etape = s;
      },
    }).loadPage;
    return null;
  }
  renderToStaticMarkup(<Essai />);
  const reponse = await charger!(1);
  return { reponse, etape };
}

it("renvoi coupé ou annulé : l'outil redevient utilisable (C12-152)", async () => {
  renderPage.mockResolvedValue(EXPIRE);
  expect(await ouvrir(null)).toEqual({ reponse: EXPIRE.message, etape: null });
  expect(renderPage).toHaveBeenCalledTimes(1);
});

it("renvoi réussi : la page est relue avec le nouvel envoi", async () => {
  renderPage.mockResolvedValueOnce(EXPIRE).mockResolvedValueOnce({ ok: true, render: "page" });
  expect(await ouvrir(["u2"])).toEqual({ reponse: "page", etape: null });
  expect(renderPage).toHaveBeenLastCalledWith({ uploadId: "u2", page: 1, password: undefined });
});
