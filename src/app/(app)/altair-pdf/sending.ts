/** AltairPDF : envoi d'un fichier en morceaux. Une coupure courte (ascenseur, cave) reprend au morceau perdu, pas au début. */
import { estCoupureReseau } from "@/lib/web/coupure-reseau";
import { putPdfChunkAction, startPdfUploadAction } from "./actions";

/** Attente avant chaque nouvel essai d'un même morceau : une quinzaine de secondes en tout. */
const WAITS = [1000, 2000, 4000, 8000];

export const STOPPED = "Envoi annulé.";

/** Refait `send` tant que le réseau manque ; une vraie erreur du serveur passe tout de suite. */
export async function persist<T>(
  send: () => Promise<T>,
  { stopped = () => false, onWait = () => {}, waits = WAITS }: Persist = {},
): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await send();
    } catch (e) {
      const wait = waits[n];
      if (wait === undefined || stopped() || !estCoupureReseau(e)) throw e;
      onWait();
      await new Promise((r) => setTimeout(r, wait));
      if (stopped()) throw e;
    }
  }
}
type Persist = { stopped?: () => boolean; onWait?: () => void; waits?: number[] };

/** Envoie un fichier en morceaux ; `onSent` reçoit la taille de chaque morceau arrivé. */
export async function sendFile(
  file: File,
  onSent: (bytes: number) => void = () => {},
  opts: Persist = {},
): Promise<{ uploadId: string } | { error: string }> {
  const start = await persist(() => startPdfUploadAction({ size: file.size, fileName: file.name }), opts);
  if (!start.ok) return { error: start.message };
  for (let i = 0; i < start.chunks; i++) {
    if (opts.stopped?.()) return { error: STOPPED };
    const a = i * start.chunkBytes;
    const b = Math.min(file.size, (i + 1) * start.chunkBytes);
    const r = await persist(() => {
      const part = new FormData();
      part.set("uploadId", start.uploadId);
      part.set("index", String(i));
      part.set("chunk", file.slice(a, b), "part");
      return putPdfChunkAction(part);
    }, opts);
    if (!r.ok) return { error: r.message };
    onSent(b - a);
  }
  return { uploadId: start.uploadId };
}
