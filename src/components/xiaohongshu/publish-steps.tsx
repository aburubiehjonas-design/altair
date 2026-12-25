"use client";
import { useEffect, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { showToast } from "@/components/ui/toast";
import { CREATOR_SITE, FIRST_COMMENT, FIRST_COMMENT_FR } from "@/lib/xiaohongshu/rules";
import { envoiSansCoupure } from "@/lib/web/coupure-reseau";
import { xhsDoneAction } from "@/app/(app)/xiaohongshu/actions";

const COARSE = "(pointer: coarse)";
const watchPointer = (fn: () => void) => {
  const m = window.matchMedia(COARSE);
  m.addEventListener("change", fn);
  return () => m.removeEventListener("change", fn);
};

/**
 * Publier (v0.791) : trois gestes au téléphone (partager les photos, coller le texte, coller le titre), avec le site
 * officiel à l'ordinateur. ALTAIR n'envoie rien à Xiaohongshu : tout passe par la personne, son partage et son presse-papiers.
 */
export function XhsPublishSteps({
  id,
  establishmentId,
  title,
  text,
  photos,
  canSchedule,
  confirmOnly,
}: {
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
}) {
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

  const saveLinks = (
    <span className="flex flex-wrap gap-2">
      {photos.map((u, i) => (
        <a
          key={u}
          href={u}
          download={`xiaohongshu-${i + 1}.jpg`}
          onClick={() => mark("photos")}
          className={cn(buttonClass("secondary"), "pointer-coarse:h-11")}
        >
          {photos.length > 1 ? `Photo ${i + 1}` : "Enregistrer la photo"}
        </a>
      ))}
    </span>
  );
  const steps: { k: string; title: string; hint: ReactNode; action: ReactNode }[] = [
    {
      k: "photos",
      title: share ? "Partager les photos" : "Enregistrer les photos",
      hint: share
        ? "Le texte est copié en même temps. Choisissez Xiaohongshu dans la liste. S'il n'y est pas, enregistrez les photos."
        : "Déjà recadrées en 1080 × 1440.",
      action: share ? (
        <span className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void sharePhotos()}>
            {photos.length > 1 ? `Partager ${photos.length} photos` : "Partager la photo"}
          </Button>
          {saveLinks}
        </span>
      ) : (
        saveLinks
      ),
    },
    ...(phone
      ? []
      : [
          {
            k: "site",
            title: "Ouvrir la page de publication officielle",
            hint: "creator.xiaohongshu.com. Vérifiez que vous êtes sur le bon compte.",
            action: (
              <a
                href={CREATOR_SITE}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => mark("site")}
                className={buttonClass("secondary")}
              >
                Ouvrir
              </a>
            ),
          },
        ]),
    {
      k: "texte",
      title: "Coller le texte et les hashtags",
      hint: (
        <>
          Touchez ensuite chaque hashtag dans la liste proposée, pour qu&apos;il compte.
          {showText && (
            <span
              lang="zh"
              data-xhs-text
              className="mt-2 block rounded-lg bg-surface-2 p-3 whitespace-pre-line text-fg select-text"
            >
              {text}
            </span>
          )}
        </>
      ),
      action: (
        <Button type="button" variant="secondary" onClick={() => void copy(text, "texte", "Texte copié.")}>
          Copier le texte
        </Button>
      ),
    },
    {
      k: "titre",
      title: "Coller le titre, puis Publier",
      hint: <span lang="zh">{title}</span>,
      action: (
        <Button type="button" variant="secondary" onClick={() => void copy(title, "titre", "Titre copié.")}>
          Copier le titre
        </Button>
      ),
    },
    {
      k: "commentaire",
      title: "Ajouter le premier commentaire, si vous voulez",
      hint: (
        <>
          <span lang="zh">{FIRST_COMMENT}</span> ({FIRST_COMMENT_FR})
        </>
      ),
      action: (
        <Button
          type="button"
          variant="secondary"
          onClick={() => void copy(FIRST_COMMENT, "commentaire", "Commentaire copié.")}
        >
          Copier
        </Button>
      ),
    },
  ];
  return (
    <div data-xhs-publish>
      {!confirmOnly && (
        <ol className="divide-y divide-border">
          {steps.map((s, i) => (
            <li key={s.k} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
              <span
                aria-hidden
                className={cn(
                  "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold",
                  did[s.k] ? "bg-success/15 text-success" : "bg-accent-soft text-accent",
                )}
              >
                {did[s.k] ? "✓" : i + 1}
              </span>
              <div className="min-w-0 flex-1 basis-52">
                <h2 className="text-sm font-semibold">
                  {s.title}
                  {did[s.k] && <span className="sr-only"> (fait)</span>}
                </h2>
                <p className="mt-0.5 text-sm text-muted wrap-anywhere">{s.hint}</p>
              </div>
              <div className="max-sm:w-full max-sm:pl-12">{s.action}</div>
            </li>
          ))}
        </ol>
      )}
      <div aria-live="polite">{msg && <Alert tone={msg.ok ? "success" : "warning"} title={msg.text} />}</div>
      <div className="mt-4 flex flex-wrap gap-2 max-sm:flex-col">
        <Button type="button" disabled={busy} onClick={() => finish("publiee")}>
          C&apos;est publié
        </Button>
        {confirmOnly && (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => finish("pas_parue")}>
            Non, pas encore
          </Button>
        )}
        {!confirmOnly && canSchedule && (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => finish("programmee")}>
            C&apos;est programmé là-bas
          </Button>
        )}
        {!confirmOnly && (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => finish("plus_tard")}>
            Me le rappeler dans une heure
          </Button>
        )}
      </div>
      {!confirmOnly && canSchedule && (
        <p className="mt-3 text-sm text-muted">
          « Programmé là-bas » : si le site officiel vous a laissé choisir la date, il la publiera seul et ALTAIR ne
          sonnera pas.
        </p>
      )}
    </div>
  );
}
