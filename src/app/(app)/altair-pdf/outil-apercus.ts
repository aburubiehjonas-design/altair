/** AltaïrPDF : pages, police et aperçu demandés au serveur pour le fichier ouvert. */
import { useCallback } from "react";
import { renderPdfPageAction, checkTextEditAction, previewTextEditsAction } from "./actions";
import { packImages, type EditorImage } from "./editor-items";
import type { Edit } from "@/lib/pdf-engine/annotate";
import { expired } from "./outil-commun";
import type { Envoi } from "./outil-envoi";

export function useApercus({
  firstUpload,
  password,
  images,
  resend,
  setStep,
}: {
  firstUpload: string | null;
  password: string | undefined;
  images: EditorImage[];
  resend: Envoi["resend"];
  setStep: (s: string | null) => void;
}) {
  const askPage = useCallback(
    async (page: number, reading: boolean) => {
      if (!firstUpload) return "Rechargez le fichier.";
      const ask = (uploadId: string) =>
        renderPdfPageAction({ uploadId, page, password, ...(reading ? { reading } : {}) });
      try {
        let r = await ask(firstUpload);
        if (expired(r)) {
          const ids = await resend();
          // Renvoi coupé ou annulé : « Envoi… » restait affiché et plus rien ne répondait, ajouts perdus (C12-152).
          setStep(null);
          if (ids) r = await ask(ids[0]!);
        }
        return r.ok ? r.render : r.message;
      } catch {
        return "La page n'a pas pu être chargée : vérifiez votre connexion.";
      }
    },
    [firstUpload, password, resend, setStep],
  );
  const loadPage = useCallback((page: number) => askPage(page, false), [askPage]);
  const readPage = useCallback((page: number) => askPage(page, true), [askPage]);
  const checkFont = useCallback(
    async (line: { font: string; text: string }, text: string) => {
      if (!firstUpload) return "Rechargez le fichier.";
      try {
        const r = await checkTextEditAction({
          uploadId: firstUpload,
          password,
          font: line.font,
          original: line.text,
          text,
        });
        return r.ok ? r.verdict : r.message;
      } catch {
        return "Police non vérifiée : vérifiez votre connexion.";
      }
    },
    [firstUpload, password],
  );
  const previewEdits = useCallback(
    async (page: number, list: Edit[]) => {
      if (!firstUpload) return { error: "Rechargez le fichier." };
      const packed = packImages(list, images);
      try {
        const r = await previewTextEditsAction({
          uploadId: firstUpload,
          password,
          page,
          modifs: JSON.stringify(packed.edits),
          imageIds: packed.images.map((m) => m.uploadId),
        });
        return r.ok ? { image: r.image } : { error: r.message };
      } catch {
        return { error: "Aperçu interrompu : vérifiez votre connexion." };
      }
    },
    [firstUpload, password, images],
  );
  return { loadPage, readPage, checkFont, previewEdits };
}
