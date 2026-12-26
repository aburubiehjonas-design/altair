"use client";
import { Img } from "@/components/ui/img";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { recordTraceQuickAction } from "../actions";
import { CLE_ENVOI, avecDelai, sansCoupure, estMessageCoupure } from "@/lib/web/coupure-reseau";
import { haccpWait } from "../offline-sync";
import type { FormState } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/primitives";
import { LABEL_PHOTO, preparerPhotos } from "@/lib/web/shrink-photo";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { pluriel } from "@/lib/format/pluriel";
import { heureParis } from "@/lib/format/heure-paris";
import { TRACE_USAGES } from "@/lib/haccp/rules";
import { dropBurstPhoto, keepBurstPhoto, readBurstPhotos } from "@/lib/haccp/burst-photos";

/** Photos gardées dans le navigateur avant l'enregistrement : au-delà, le téléphone risque de manquer de mémoire. */
export const MAX_BURST = 40;
/** `cle` : même clé à chaque essai de la même photo, le serveur ne l'enregistre jamais deux fois. */
type Shot = { blob: Blob; url: string; cle: string; at: number; kept: boolean };

const camera = (
  <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
    <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
    <circle cx="12" cy="13" r="3.5" />
  </svg>
);

/**
 * Traçabilité en rafale (v0.159, revue v0.426) : on photographie les étiquettes à la suite, sans choisir le produit.
 * Chaque photo prise s'affiche aussitôt en vignette ; on retire celles qui sont ratées, puis « Enregistrer » crée une
 * étiquette par photo (heure et auteur automatiques). Rien n'est enregistré avant : un enregistrement HACCP ne se supprime
 * plus ensuite, il s'annule seulement. Une étiquette « à identifier » se complète plus tard depuis la liste.
 */
export function BurstForm({
  establishmentId,
  usages,
}: {
  establishmentId: string;
  usages: readonly { code: string; label: string }[];
}) {
  const router = useRouter();
  const [usage, setUsage] = useState("reception");
  const usageRef = useRef(usage);
  useEffect(() => {
    usageRef.current = usage;
  }, [usage]);
  const [shots, setShots] = useState<Shot[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [ecartees, setEcartees] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ n: number; total: number } | null>(null);
  const shotsRef = useRef(shots);
  useEffect(() => {
    shotsRef.current = shots;
  }, [shots]);
  const full = shots.length >= MAX_BURST;
  // Tour 8 : photos prises puis perdues (appareil photo qui vide la mémoire, onglet touché) : elles reviennent 3 heures.
  const [resumed, setResumed] = useState<{ n: number; at: number } | null>(null);
  useEffect(() => {
    let gone = false;
    void readBurstPhotos(establishmentId).then((l) => {
      if (gone || !l.length) return;
      setShots((p) => {
        const here = new Set(p.map((x) => x.cle));
        const back = l
          .filter((x) => !here.has(x.cle))
          .map((x) => ({ blob: x.blob, url: URL.createObjectURL(x.blob), cle: x.cle, at: x.at, kept: true }));
        return [...back, ...p].slice(0, MAX_BURST);
      });
      setResumed({ n: l.length, at: l[0]!.at });
      // C01-091 : le moment choisi revient avec les photos ; « Mis à décongeler » repartait en « Réception ».
      const moment = l.at(-1)!.usage;
      if (moment && TRACE_USAGES.some((u) => u.code === moment)) setUsage(moment);
    });
    return () => {
      gone = true;
    };
  }, [establishmentId]);

  // Photos que l'appareil n'a pas pu garder : on prévient avant de quitter la page, et on libère la mémoire en partant.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (shotsRef.current.some((s) => !s.kept)) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      for (const s of shotsRef.current) URL.revokeObjectURL(s.url);
    };
  }, []);

  const add = async (files: FileList | null) => {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    setPreparing(true);
    setError(null);
    setEcartees(null);
    setSaved(0);
    // Tour 16 : une photo illisible est écartée ici ; gardée, elle bloquait l'enregistrement de toutes les suivantes.
    const probleme = await preparerPhotos(list, {
      taille: LABEL_PHOTO,
      places: MAX_BURST - shotsRef.current.length,
      prete: async (blob) => {
        const cle = crypto.randomUUID(),
          at = Date.now();
        const kept = await keepBurstPhoto({ cle, establishmentId, at, blob, usage: usageRef.current });
        const shot = { blob, url: URL.createObjectURL(blob), cle, at, kept };
        setShots((p) => [...p, shot]); // chaque photo apparaît dès qu'elle est prête
      },
    });
    setEcartees(probleme);
    setPreparing(false);
  };
  const remove = ({ url, cle }: Shot) => {
    void dropBurstPhoto(cle);
    setShots((p) => {
      URL.revokeObjectURL(url);
      return p.filter((s) => s.url !== url);
    });
  };
  const clear = async () => {
    if (!(await askConfirm(`Retirer les ${shots.length} photos ? Rien n'a encore été enregistré.`))) return;
    setResumed(null);
    for (const s of shots) void dropBurstPhoto(s.cle);
    setShots((p) => {
      for (const s of p) URL.revokeObjectURL(s.url);
      return [];
    });
  };

  const chooseUsage = (code: string) => {
    setUsage(code);
    for (const s of shots)
      if (s.kept) void keepBurstPhoto({ cle: s.cle, establishmentId, at: s.at, blob: s.blob, usage: code });
  };

  /** Une requête par photo : la limite d'envoi du serveur s'applique photo par photo, et une erreur garde les photos restantes. */
  const save = async () => {
    if (!shots.length) return;
    setSaving(true);
    setError(null);
    let n = 0;
    let coupure = false;
    for (const s of shots) {
      setProgress({ n: n + 1, total: shots.length });
      const fd = new FormData();
      fd.set("establishmentId", establishmentId);
      fd.set("usage", usage);
      fd.set("photo", s.blob, "etiquette.jpg");
      // C01-090 : la photo garde son heure. L'âge plutôt que l'heure : l'horloge de l'appareil peut être fausse.
      fd.set("age", String(Math.max(0, Date.now() - s.at)));
      fd.set(CLE_ENVOI, s.cle);
      // Coupure réseau : les photos restent à l'écran, le bouton se libère (audit HACCP du 23/12).
      const r = await sansCoupure((_: FormState, f: FormData) => avecDelai(recordTraceQuickAction(f), haccpWait(f)))(
        { status: "idle", message: null },
        fd,
      );
      if (r.status !== "success") {
        // Refus du serveur (et non coupure) : le prochain essai est un nouvel envoi.
        coupure = estMessageCoupure(r.message);
        if (!coupure) {
          const cle = crypto.randomUUID();
          void dropBurstPhoto(s.cle);
          void keepBurstPhoto({ cle, establishmentId, at: s.at, blob: s.blob, usage });
          setShots((all) => all.map((x) => (x.url === s.url ? { ...x, cle } : x)));
        }
        setError(r.message ?? "Enregistrement impossible.");
        break;
      }
      n++;
      remove(s);
    }
    if (n) setResumed(null);
    setSaved(n);
    setSaving(false);
    setProgress(null);
    // Sans réseau, actualiser remplaçait la page par l'écran d'erreur du navigateur, travail en cours perdu (C14-194).
    if (n && !coupure) router.refresh();
  };

  const tile =
    "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft text-accent touch-manipulation";
  const off = preparing || saving || full;
  return (
    <div className="space-y-4" data-burst>
      {/* H-08 : l'appareil photo d'abord, le moment ensuite (réception par défaut). */}
      <input
        id="tr-burst"
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        disabled={off}
        onChange={(e) => {
          void add(e.target.files);
          e.target.value = "";
        }}
        data-burst-camera
      />
      <input
        id="tr-burst-gallery"
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        disabled={off}
        onChange={(e) => {
          void add(e.target.files);
          e.target.value = "";
        }}
        data-burst-gallery
      />
      {!full && (
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2">
          <label htmlFor="tr-burst" className={`${tile} h-28 ${off ? "opacity-60" : ""}`}>
            {camera}
            <span className="text-base font-semibold">
              {preparing ? "Préparation…" : shots.length ? "Photo suivante" : "Photographier"}
            </span>
          </label>
          <label htmlFor="tr-burst-gallery" className={`${tile} h-28 ${off ? "opacity-60" : ""}`}>
            <span className="text-2xl leading-none" aria-hidden>
              ＋
            </span>
            <span className="text-sm font-semibold">Galerie</span>
          </label>
        </div>
      )}

      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-meta font-medium text-fg">Moment</legend>
        <div className="grid grid-cols-2 gap-2">
          {usages.map((u) => (
            <button
              key={u.code}
              type="button"
              aria-pressed={usage === u.code}
              onClick={() => chooseUsage(u.code)}
              disabled={saving}
              className={`min-h-12 rounded-btn border px-2 py-1.5 text-sm font-medium leading-snug text-fg ${usage === u.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
            >
              {u.label}
            </button>
          ))}
        </div>
      </fieldset>

      {shots.length > 0 && (
        <div className="space-y-3">
          {resumed && (
            <p
              role="status"
              data-burst-reprise
              className="rounded-xl border border-border bg-accent-soft px-4 py-3 text-sm text-fg"
            >
              Série commencée à {heureParis(resumed.at)}&nbsp;: {pluriel(resumed.n, "photo reprise", "photos reprises")}
              , pas encore {resumed.n > 1 ? "enregistrées" : "enregistrée"}.
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-fg" aria-live="polite">
              {shots.length} photo{shots.length > 1 ? "s" : ""} à enregistrer
            </p>
            <button
              type="button"
              onClick={clear}
              disabled={saving}
              className="min-h-11 px-2 text-sm text-muted underline hover:text-danger"
            >
              Tout retirer
            </button>
          </div>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || preparing}
            className="flex min-h-12 w-full items-center justify-center rounded-xl bg-accent px-4 text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-60 touch-manipulation"
            data-burst-save
          >
            {saving
              ? `Enregistrement…${progress && progress.total > 1 ? ` ${progress.n} sur ${progress.total}` : ""}`
              : `Enregistrer ${shots.length > 1 ? `les ${shots.length} étiquettes` : "l'étiquette"}`}
          </button>
          <ul className="flex flex-wrap gap-3" data-burst-strip>
            {shots.map((s, i) => (
              <li key={s.url} className="relative">
                <a href={s.url} target="_blank" rel="noopener">
                  <Img
                    src={s.url}
                    alt={`Photo ${i + 1}`}
                    className="h-24 w-24 rounded-xl border border-border object-cover"
                  />
                </a>
                <button
                  type="button"
                  onClick={() => remove(s)}
                  disabled={saving}
                  aria-label={`Retirer la photo ${i + 1}`}
                  className="absolute -right-3 -top-3 grid h-11 w-11 place-items-center touch-manipulation disabled:opacity-50"
                  data-burst-remove
                >
                  <span
                    className="grid h-8 w-8 place-items-center rounded-full border border-border bg-surface text-lg leading-none text-danger shadow-xs"
                    aria-hidden
                  >
                    ×
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {full && (
            <p className="text-xs text-muted">
              {MAX_BURST} photos au plus par série&nbsp;: enregistrez-les, puis continuez.
            </p>
          )}
        </div>
      )}

      <div aria-live="polite">
        {saved > 0 && !shots.length && (
          <Alert tone="success" title={`${saved} étiquette${saved > 1 ? "s" : ""} enregistrée${saved > 1 ? "s" : ""}.`}>
            Avec l&apos;heure de la photo et votre nom. Le produit peut être précisé plus tard depuis la liste
            («&nbsp;Compléter&nbsp;»).
          </Alert>
        )}
        {!shots.length && !saved && (
          <p className="text-xs text-muted">
            Prenez les photos à la suite&nbsp;: elles s&apos;affichent ici, retirez les ratées, puis enregistrez.
          </p>
        )}
        {ecartees && (
          <div data-photo-probleme>
            <Alert tone="warning" title={ecartees} />
          </div>
        )}
        {error && (
          <Alert tone="danger" title={error}>
            {saved > 0
              ? `${pluriel(saved, "enregistrée")} ; les photos restantes sont gardées, réessayez.`
              : "Les photos sont gardées, réessayez."}
          </Alert>
        )}
      </div>
    </div>
  );
}
