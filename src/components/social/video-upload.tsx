"use client";
import { useState } from "react";
import { finishVideoAction, putVideoPartAction, startVideoAction } from "@/app/(app)/reseaux-sociaux/actions";

/**
 * Envoi d'une vidéo (v0.637) : le fichier est découpé en morceaux de 4 Mo (limite des envois du site) et envoyé morceau
 * par morceau, avec la progression ; le serveur la vérifie à la fin. L'identifiant de la vidéo prête remplit le champ
 * caché `videoId` du formulaire de programmation.
 */
export function VideoUpload({ establishmentId }: { establishmentId: string }) {
  const [state, setState] = useState<
    | { s: "idle" }
    | { s: "sending"; pct: number }
    | { s: "ready"; id: string; name: string; seconds: number | null }
    | { s: "error"; message: string }
  >({ s: "idle" });

  async function send(file: File) {
    setState({ s: "sending", pct: 0 });
    const mime = file.type || (file.name.toLowerCase().endsWith(".mov") ? "video/quicktime" : "video/mp4");
    const start = await startVideoAction(establishmentId, file.name, mime, file.size);
    if (!start.ok || !start.id || !start.parts || !start.partBytes)
      return setState({ s: "error", message: start.ok ? "Envoi refusé." : start.message });
    for (let i = 0; i < start.parts; i++) {
      const f = new FormData();
      f.set("id", start.id);
      f.set("idx", String(i));
      f.set("part", file.slice(i * start.partBytes, (i + 1) * start.partBytes));
      let r = await putVideoPartAction(f);
      if (!r.ok) r = await putVideoPartAction(f); // un nouvel essai si le réseau a coupé
      if (!r.ok) return setState({ s: "error", message: r.message });
      setState({ s: "sending", pct: Math.round(((i + 1) / start.parts) * 100) });
    }
    const done = await finishVideoAction(start.id);
    if (!done.ok) return setState({ s: "error", message: done.message });
    setState({ s: "ready", id: start.id, name: file.name, seconds: done.seconds ?? null });
  }

  return (
    <div data-video-upload={state.s}>
      <input type="hidden" name="videoId" value={state.s === "ready" ? state.id : ""} />
      <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-btn border border-dashed border-border-strong px-4 text-sm font-semibold hover:bg-surface-2">
        <input
          type="file"
          accept="video/mp4,video/quicktime,.mp4,.mov"
          className="sr-only"
          disabled={state.s === "sending"}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void send(f);
          }}
        />
        {state.s === "ready" ? "Choisir une autre vidéo" : "Choisir une vidéo (MP4 ou MOV, 100 Mo au plus)"}
      </label>
      <p className="mt-2 text-sm" role="status" aria-live="polite">
        {state.s === "sending" && `Envoi… ${state.pct} %`}
        {state.s === "ready" && `Vidéo prête : ${state.name}${state.seconds !== null ? ` (${state.seconds} s)` : ""}.`}
        {state.s === "error" && <span className="text-danger">{state.message}</span>}
      </p>
      <p className="mt-1 text-xs text-muted">
        Instagram : 3 secondes à 15 minutes, vertical 9:16 conseillé. La vidéo est effacée d&apos;ALTAIR deux jours
        après la publication.
      </p>
    </div>
  );
}
