/** AltaïrPDF : envoi des fichiers d'un outil, gardés pour relancer, renvoyés s'ils ont expiré. */
import { useCallback, useRef } from "react";
import { PDF_MAX_TOTAL_BYTES, frBytes } from "@/lib/pdf-engine/limits";
import { STOPPED, sendFile } from "./sending";
import { type Picked, UPLOAD_CUT } from "./outil-commun";

export function useEnvoi({
  files,
  setFiles,
  setStep,
  setError,
}: {
  files: Picked[];
  setFiles: (l: Picked[]) => void;
  setStep: (s: string | null) => void;
  setError: (m: string | null) => void;
}) {
  const stop = useRef(false);
  /** Envoie chaque fichier en morceaux (une seule fois : il est gardé pour relancer). Progression réelle. */
  const upload = useCallback(
    async (again = false): Promise<string[] | null> => {
      const ids: string[] = [];
      const todo = files.filter((f) => again || !f.uploadId);
      const total = todo.reduce((s, f) => s + f.file.size, 0) || 1;
      let sent = 0;
      const next = [...files];
      stop.current = false;
      const failed = (message: string) => {
        // Les fichiers déjà arrivés ne sont pas renvoyés au prochain essai.
        setFiles(next);
        setError(message);
        return null;
      };
      // Dit tout de suite, pas après avoir tout envoyé (C12-348) : le serveur refuserait de toute façon.
      const poids = files.reduce((s, f) => s + f.file.size, 0);
      if (poids > PDF_MAX_TOTAL_BYTES)
        return failed(`${frBytes(poids)} au total, ${frBytes(PDF_MAX_TOTAL_BYTES)} au plus : retirez des fichiers.`);
      for (const [n, p] of next.entries()) {
        if (p.uploadId && !again) {
          ids.push(p.uploadId);
          continue;
        }
        const got = await sendFile(
          p.file,
          (bytes) => {
            sent += bytes;
            setStep(`Envoi ${Math.round((sent / total) * 100)} %`);
          },
          { stopped: () => stop.current, onWait: () => setStep("Envoi : réseau coupé, nouvel essai…") },
        ).catch(() => ({ error: stop.current ? STOPPED : UPLOAD_CUT }));
        if ("error" in got) return failed(got.error === STOPPED ? STOPPED : `${p.file.name} : ${got.error}`);
        next[n] = { ...p, uploadId: got.uploadId };
        ids.push(got.uploadId);
      }
      setFiles(next);
      return ids;
    },
    [files, setFiles, setStep, setError],
  );

  // Un envoi est effacé du serveur après une heure : le navigateur a encore le fichier, il le renvoie sans rien demander
  // (sinon les ajouts en cours seraient perdus). Un seul renvoi à la fois.
  const resending = useRef<Promise<string[] | null> | null>(null);
  const resend = useCallback(
    () => (resending.current ??= upload(true).finally(() => (resending.current = null))),
    [upload],
  );
  const arreterEnvoi = () => {
    stop.current = true;
    setStep("Annulation");
  };
  return { upload, resend, arreterEnvoi };
}
export type Envoi = ReturnType<typeof useEnvoi>;
