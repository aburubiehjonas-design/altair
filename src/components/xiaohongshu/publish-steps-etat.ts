"use client";
/** État de la publication Xiaohongshu : photos chargées d'avance, copies, partage et « c'est fait ». */
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { showToast } from "@/components/ui/toast";
import { envoiSansCoupure } from "@/lib/web/coupure-reseau";
import { xhsDoneAction } from "@/app/(app)/xiaohongshu/actions";

export interface PublicationXhs {
  id: string;
  /** Retour à la liste du même établissement une fois publié. */
  establishmentId: string;
  title: string;
  text: string;
  /** Adresses des photos déjà recadrées. */
  photos: string[];
  canSchedule: boolean;
  /** Déjà programmée sur le site officiel : il ne reste qu'à confirmer. */
  confirmOnly: boolean;
}

const COARSE = "(pointer: coarse)";
const watchPointer = (fn: () => void) => {
  const m = window.matchMedia(COARSE);
  m.addEventListener("change", fn);
  return () => m.removeEventListener("change", fn);
};

export function usePublicationXhs({ id, establishmentId, text, photos, confirmOnly }: PublicationXhs) {
  const router = useRouter();
  const phone = useSyncExternalStore(
    watchPointer,
    () => window.matchMedia(COARSE).matches,
    () => false,
  );
  const [did, setDid] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const files = useRef<File[]>([]);
  const [share, setShare] = useState(false);
  const [showText, setShowText] = useState(false);

  // Les photos sont chargées d'avance : le téléphone n'accepte d'ouvrir le partage que juste après le toucher.
  const list = photos.join("|");
  useEffect(() => {
    if (!phone || confirmOnly || typeof navigator.canShare !== "function") return;
    const stop = new AbortController();
    const load = () =>
      Promise.all(
        list.split("|").map(async (u, i) => {
          const r = await fetch(u, { signal: stop.signal });
          if (!r.ok) throw new Error(`photo ${i + 1} : ${r.status}`);
          return new File([await r.blob()], `xiaohongshu-${i + 1}.jpg`, { type: "image/jpeg" });
        }),
      )
        .then((f) => {
          files.current = f;
          setShare(navigator.canShare({ files: f }));
        })
        .catch((e: unknown) => {
          if (stop.signal.aborted) return;
          console.warn("[xiaohongshu] photos à partager", e);
          // Coupure pendant le chargement : sans nouvel essai, « Partager les photos » n'apparaissait plus de la visite.
          window.addEventListener("online", () => void load(), { once: true, signal: stop.signal });
        });
    void load();
    return () => stop.abort();
  }, [phone, confirmOnly, list]);

  const mark = (k: string) => setDid((d) => ({ ...d, [k]: true }));
  const copy = async (t: string, k: string, done: string) => {
    try {
      await navigator.clipboard.writeText(t);
      mark(k);
      setMsg({ ok: true, text: done });
    } catch {
      setShowText(true);
      setMsg({
        ok: false,
        text: "Copie bloquée par le téléphone : restez appuyé sur le texte affiché pour le copier.",
      });
    }
  };
  const sharePhotos = async () => {
    const copied = navigator.clipboard?.writeText(text).then(
      () => true,
      () => false,
    );
    try {
      await navigator.share({ files: files.current });
      mark("photos");
      setMsg({ ok: true, text: (await copied) ? "Texte copié, prêt à coller." : "Photos partagées." });
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        setMsg({ ok: false, text: "Le partage n'a pas marché : enregistrez les photos ci-dessous." });
    }
  };
  const finish = (what: "publiee" | "programmee" | "plus_tard" | "pas_parue") =>
    start(async () => {
      const r = await envoiSansCoupure(xhsDoneAction(id, what), {
        status: "error" as const,
        message: "Pas de connexion : rien n'a été noté. Vérifiez le réseau, puis touchez de nouveau.",
      });
      if (r.status === "error") {
        setMsg({ ok: false, text: r.message ?? "Erreur technique." });
        return;
      }
      if (r.message) showToast(r.message);
      router.push(`/xiaohongshu?e=${establishmentId}`);
      router.refresh();
    });

  return { phone, did, msg, busy, share, showText, mark, copy, sharePhotos, finish };
}
export type EtatXhs = ReturnType<typeof usePublicationXhs>;
