"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { compteOuvert } from "@/lib/web/compte-ouvert";
import { cleEnvoi, exigerMemeCompte } from "@/lib/web/envoi-par-compte";
import { avecReprises, estCoupureReseau, selonPanne } from "@/lib/web/coupure-reseau";
import {
  ecouterVideo,
  etatVideo,
  etatVideoServeur,
  noterVideo,
  quitterVideo,
  type EtatVideo,
  type RepriseVideo,
} from "@/lib/web/envoi-video";
import { finishVideoAction, putVideoPartAction, startVideoAction } from "@/app/(app)/reseaux-sociaux/actions";

const pctOf = (r: Pick<RepriseVideo, "from" | "parts">) => Math.round((r.from / r.parts) * 100);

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

  async function send(file: File, reprise: RepriseVideo | null = null) {
    const compte = compteOuvert();
    const cle = cleEnvoi(establishmentId, compte);
    if (etatVideo(cle).s === "sending") return;
    const setState = (e: EtatVideo) => noterVideo(cle, e);
    const suivi: { reprise: RepriseVideo | null } = { reprise };
    setState({ s: "sending", pct: reprise ? pctOf(reprise) : 0 });
    try {
      await sendParts(file, compte, setState, suivi);
    } catch (e) {
      if (estCoupureReseau(e) && suivi.reprise)
        return setState({
          s: "error",
          message: selonPanne(
            e,
            `Pas de connexion : l'envoi s'est arrêté à ${pctOf(suivi.reprise)} %. Vérifiez le réseau, puis reprenez.`,
          ),
          reprise: suivi.reprise,
        });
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

  /** `suivi.reprise` avance avec les morceaux arrivés : après une coupure, on repart de là. */
  async function sendParts(
    file: File,
    compte: string | null,
    setState: (e: EtatVideo) => void,
    suivi: { reprise: RepriseVideo | null },
  ) {
    const r0 = suivi.reprise ?? (await begin(file, setState));
    if (!r0) return;
    for (let i = r0.from; i < r0.parts; i++) {
      suivi.reprise = { ...r0, from: i };
      const f = new FormData();
      f.set("id", r0.id);
      f.set("idx", String(i));
      f.set("part", file.slice(i * r0.partBytes, (i + 1) * r0.partBytes));
      const r = await avecReprises(
        async () => {
          exigerMemeCompte(compte);
          return putVideoPartAction(f);
        },
        (x) => !x.ok,
      );
      if (!r.ok) return setState({ s: "error", message: r.message });
      setState({ s: "sending", pct: pctOf({ ...r0, from: i + 1 }) });
    }
    suivi.reprise = { ...r0, from: r0.parts };
    exigerMemeCompte(compte);
    const done = await finishVideoAction(r0.id);
    if (!done.ok) return setState({ s: "error", message: done.message });
    setState({ s: "ready", id: r0.id, name: file.name, seconds: done.seconds ?? null, advice: done.advice ?? null });
  }

  async function begin(file: File, setState: (e: EtatVideo) => void): Promise<RepriseVideo | null> {
    const mime = file.type || (file.name.toLowerCase().endsWith(".mov") ? "video/quicktime" : "video/mp4");
    const start = await startVideoAction(establishmentId, file.name, mime, file.size);
    if (!start.ok || !start.id || !start.parts || !start.partBytes) {
      setState({ s: "error", message: start.ok ? "Envoi refusé." : start.message });
      return null;
    }
    return { file, id: start.id, parts: start.parts, partBytes: start.partBytes, from: 0 };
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
      {state.s === "ready" && state.advice && (
        <p className="mt-2 rounded-btn bg-warning/10 px-3 py-2 text-sm" role="status" data-video-advice>
          {state.advice}
        </p>
      )}
      {state.s === "error" && state.reprise && (
        <button
          type="button"
          onClick={() => void send(state.reprise!.file, state.reprise)}
          className="mt-2 inline-flex h-11 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong lg:h-10"
          data-video-resume
        >
          Reprendre l&apos;envoi
        </button>
      )}
      <p className="mt-1 text-xs text-muted">
        Instagram : 3 secondes à 15 minutes, vertical 9:16 en 1080p conseillé. La vidéo est effacée d&apos;ALTAIR deux
        jours après la publication.
      </p>
    </div>
  );
}
