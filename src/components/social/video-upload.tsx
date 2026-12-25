"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { compteOuvert } from "@/lib/web/compte-ouvert";
import { cleEnvoi, exigerMemeCompte } from "@/lib/web/envoi-par-compte";
import { estCoupureReseau, selonPanne } from "@/lib/web/coupure-reseau";
import {
  ecouterVideo,
  etatVideo,
  etatVideoServeur,
  noterVideo,
  quitterVideo,
  type EtatVideo,
} from "@/lib/web/envoi-video";
import { finishVideoAction, putVideoPartAction, startVideoAction } from "@/app/(app)/reseaux-sociaux/actions";

/**
 * Envoi d'une vidéo (v0.637) : le fichier est découpé en morceaux de 4 Mo (limite des envois du site) et envoyé morceau
 * par morceau, avec la progression ; le serveur la vérifie à la fin. L'identifiant de la vidéo prête remplit le champ
 * caché `videoId` du formulaire de programmation. L'envoi continue si l'on change d'écran (`envoi-video.ts`).
 */
export function VideoUpload({ establishmentId }: { establishmentId: string }) {
  const state = useSyncExternalStore(ecouterVideo, () => etatVideo(cleEnvoi(establishmentId)), etatVideoServeur);
  const zone = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const form = zone.current?.closest("form");
    const cle = cleEnvoi(establishmentId);
    let programmee: string | null = null;
    const envoi = () => {
      const e = etatVideo(cle);
      programmee = e.s === "ready" ? e.id : null;
    };
    form?.addEventListener("submit", envoi);
    return () => {
      form?.removeEventListener("submit", envoi);
      quitterVideo(cle, programmee);
    };
  }, [establishmentId]);

  /** Trois essais espacés : une coupure de 4G de quelques secondes ne fait pas recommencer 100 Mo. */
  async function putPart(f: FormData, compte: string | null) {
    for (let n = 1; ; n++) {
      exigerMemeCompte(compte);
      try {
        const r = await putVideoPartAction(f);
        if (r.ok || n >= 3) return r;
      } catch (e) {
        if (!estCoupureReseau(e) || n >= 3) throw e;
      }
      await new Promise((ok) => setTimeout(ok, n * 2000));
    }
  }

  async function send(file: File) {
    const compte = compteOuvert();
    const setState = (e: EtatVideo) => noterVideo(cleEnvoi(establishmentId, compte), e);
    setState({ s: "sending", pct: 0 });
    try {
      await sendParts(file, compte, setState);
    } catch (e) {
      // Sans ce message, l'écran restait bloqué sur « Envoi… 40 % », bouton éteint (audit de l'appli MARKETING, 23/12).
      setState({
        s: "error",
        message: estCoupureReseau(e)
          ? selonPanne(
              e,
              "Pas de connexion : la vidéo n'est pas partie. Vérifiez le réseau, puis choisissez-la de nouveau.",
            )
          : "L'envoi a été interrompu : choisissez de nouveau la vidéo.",
      });
    }
  }

  async function sendParts(file: File, compte: string | null, setState: (e: EtatVideo) => void) {
    const mime = file.type || (file.name.toLowerCase().endsWith(".mov") ? "video/quicktime" : "video/mp4");
    const start = await startVideoAction(establishmentId, file.name, mime, file.size);
    if (!start.ok || !start.id || !start.parts || !start.partBytes)
      return setState({ s: "error", message: start.ok ? "Envoi refusé." : start.message });
    for (let i = 0; i < start.parts; i++) {
      const f = new FormData();
      f.set("id", start.id);
      f.set("idx", String(i));
      f.set("part", file.slice(i * start.partBytes, (i + 1) * start.partBytes));
      const r = await putPart(f, compte);
      if (!r.ok) return setState({ s: "error", message: r.message });
      setState({ s: "sending", pct: Math.round(((i + 1) / start.parts) * 100) });
    }
    exigerMemeCompte(compte);
    const done = await finishVideoAction(start.id);
    if (!done.ok) return setState({ s: "error", message: done.message });
    setState({ s: "ready", id: start.id, name: file.name, seconds: done.seconds ?? null });
  }

  return (
    <div ref={zone} data-video-upload={state.s}>
      <input type="hidden" name="videoId" value={state.s === "ready" ? state.id : ""} />
      <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-btn border border-dashed border-border-strong px-4 py-2 text-center text-sm font-semibold hover:bg-surface-2">
        <input
          type="file"
          accept="video/mp4,video/quicktime,.mp4,.mov"
          className="sr-only"
          disabled={state.s === "sending"}
          onChange={(e) => {
            const f = e.target.files?.[0];
            // Remis à zéro : la même vidéo peut être choisie de nouveau après une coupure.
            e.target.value = "";
            if (f) void send(f);
          }}
        />
        {state.s === "ready" ? "Choisir une autre vidéo" : "Choisir une vidéo"}
      </label>
      <p className="mt-2 text-xs text-muted">MP4 ou MOV, 100 Mo au plus.</p>
      <p className="mt-2 text-sm" role="status" aria-live="polite">
        {state.s === "sending" && `Envoi… ${state.pct} %. Vous pouvez changer d'écran, sans fermer l'appli.`}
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
