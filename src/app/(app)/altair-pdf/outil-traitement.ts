/** AltaïrPDF : lancement d'un outil et suivi du traitement. */
import { type ToolDef } from "@/lib/pdf-engine/catalog";
import type { PdfToolResult } from "@/lib/pdf-engine/run";
import { runPdfToolAction } from "./actions";
import { packImages, type EditorImage } from "./editor-items";
import { sendFile } from "./sending";
import type { Edit } from "@/lib/pdf-engine/annotate";
import { expired, followJob } from "./outil-commun";
import type { Envoi } from "./outil-envoi";

interface Demande {
  tool: ToolDef;
  opts: Record<string, string>;
  order: number[] | null;
  edits: Edit[];
  images: EditorImage[];
  envoi: Envoi;
  setStep: (s: string | null) => void;
  setSeconds: (n: number) => void;
  setJobId: (id: string | null) => void;
  setError: (m: string | null) => void;
  setNeedPassword: (v: boolean) => void;
  /** Une image renvoyée au serveur porte un nouveau numéro. */
  renommer: (url: string, uploadId: string) => void;
  done: (r: PdfToolResult) => void;
}

export async function lancerTraitement({
  tool,
  opts,
  order,
  edits,
  images,
  envoi,
  setStep,
  setSeconds,
  setJobId,
  setError,
  setNeedPassword,
  renommer,
  done,
}: Demande): Promise<void> {
  const { upload, resend } = envoi;
  try {
    const ids = await upload();
    if (!ids) return;
    setStep("Traitement en cours…");
    const options = { ...opts };
    if (tool.pageOrder && order) options.ordre = order.join(",");
    const packed = packImages(edits, images);
    if (tool.editor) options.modifs = JSON.stringify(packed.edits);
    const send = (uploadIds: string[]) => runPdfToolAction({ tool: tool.id, uploadIds, options });
    let r = await send([...ids, ...packed.images.map((m) => m.uploadId)]);
    if (expired(r)) {
      const again = await resend();
      if (!again) return;
      for (const m of packed.images) {
        const got = await sendFile(m.file);
        if ("error" in got) return setError(`${m.file.name} : ${got.error}`);
        again.push(got.uploadId);
        renommer(m.url, got.uploadId);
      }
      setStep("Traitement en cours…");
      r = await send(again);
    }
    if (!r.ok) {
      if (r.reason === "mot_de_passe") setNeedPassword(true);
      setError(r.message);
      return;
    }
    if ("result" in r) return done(r.result);
    setJobId(r.jobId);
    const end = await followJob(r.jobId, (s, n) => {
      setStep(s);
      setSeconds(n);
    });
    if (end.ok) return done(end.result);
    if (end.reason === "mot_de_passe") setNeedPassword(true);
    setError(end.message);
  } catch {
    setError("Le traitement a été interrompu : vérifiez votre connexion et réessayez.");
  } finally {
    setStep(null);
    setJobId(null);
    setSeconds(0);
  }
}
