"use client";
import { tonReponse } from "@/lib/haccp/ton-reponse";
import { formulaireRefuse } from "@/lib/web/poids-envoi";
import { startTransition, useMemo, useRef, useState, type FormEvent } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { useRevokeDropped } from "@/lib/react/use-object-urls";
import { Alert } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { LABEL_PHOTO, preparerPhotos } from "@/lib/web/shrink-photo";
import { cleaningFromForm } from "@/lib/haccp/offline-actions";
import { cleaningWithFallback, garderAvecPhotos, isOffline, useEnvoiGarde, useOfflineSent } from "../offline-sync";
import { pluriel } from "@/lib/format/pluriel";
import { CleaningTask, type Shot } from "./cleaning-task";

const idle: FormState = { status: "idle", message: null };
export type CleaningZoneView = {
  id: string;
  name: string;
  tasks: {
    id: string;
    name: string;
    method: string | null;
    frequency: string;
    due: boolean;
    late?: boolean;
    dueBy?: string | null;
    last: string | null;
  }[];
};

/** Postes à nettoyer, cochés au doigt, validés en une fois. v0.263 : une photo facultative par poste coché, réduite avant l'envoi. */
export function CleaningForm({ establishmentId, zones }: { establishmentId: string; zones: CleaningZoneView[] }) {
  // HACCP-08 : un identifiant par envoi (renvoi sans doublon) ; échec réseau ou serveur : gardé sur l'appareil.
  const [ref, setRef] = useState(() => crypto.randomUUID());
  const [s, action, pending] = useEnvoiGarde(
    cleaningWithFallback(
      () => ref,
      (a, ok, sansPhotos) => {
        setOfflineMsg(
          ok && a
            ? `Envoi impossible : ${pluriel(a.payload.kind === "nettoyage" ? a.payload.taskIds.length : 0, "poste gardé")} sur l'appareil${sansPhotos ? " (sans les photos)" : ""}, envoi au retour du réseau.`
            : "Envoi impossible et stockage indisponible : recommencez au retour du réseau.",
        );
        if (ok) nextOne();
      },
    ),
    idle,
  );
  const [ticked, setChecked] = useState<Set<string>>(new Set());
  // Poste retiré du plan pendant la saisie : il quitte l'écran, il ne doit plus être compté ni renvoyé (C01-374).
  const checked = useMemo(() => {
    const known = new Set(zones.flatMap((z) => z.tasks.map((t) => t.id)));
    return new Set([...ticked].filter((id) => known.has(id)));
  }, [ticked, zones]);
  const [shots, setShots] = useState<Map<string, Shot>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  const [photoMsg, setPhotoMsg] = useState<string | null>(null);
  /** Poste dont la photo vient d'être refusée : le motif s'écrit aussi sous son nom. */
  const [photoDe, setPhotoDe] = useState<string | null>(null);
  useOfflineSent(() => setOfflineMsg(null));
  // Tour 8 : un nouvel identifiant après chaque envoi, sans réseau aussi. Deux nettoyages gardés de suite portaient le même :
  // le second passait pour un renvoi du premier (passage du soir jamais enregistré) ou quittait la file avec lui.
  function nextOne() {
    setRef(crypto.randomUUID());
    setChecked(new Set());
    setComment("");
    setShots(new Map());
  }
  if (useChanged(s) && s.status === "success") nextOne();
  useRevokeDropped(useMemo(() => [...shots.values()].map((x) => x.url), [shots]));
  const dropShot = (id: string) =>
    setShots((m) => {
      const x = m.get(id);
      if (!x) return m;
      const n = new Map(m);
      n.delete(id);
      return n;
    });
  const toggle = (id: string) =>
    setChecked((c) => {
      const n = new Set(c);
      if (n.has(id)) {
        n.delete(id);
        dropShot(id);
      } else n.add(id);
      return n;
    });
  const pick = async (id: string, files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setBusy(id);
    setPhotoDe(id);
    setPhotoMsg(
      // Même taille que les étiquettes : quinze postes avec photo tiennent dans un seul envoi.
      await preparerPhotos([f], {
        taille: LABEL_PHOTO,
        prete: (blob) => setShots((m) => new Map(m).set(id, { blob, url: URL.createObjectURL(blob) })),
      }),
    );
    setBusy(null);
  };
  /** Écriture sur l'appareil en cours : un second toucher ne garde pas deux fois la même saisie. */
  const enGarde = useRef(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    if (enGarde.current) return;
    for (const [id, x] of shots)
      if (checked.has(id))
        fd.append(`p:${id}`, new File([x.blob], `nettoyage-${id}.jpg`, { type: x.blob.type || "image/jpeg" }));
    const refus = formulaireRefuse(fd);
    if (refus) return setOfflineMsg(refus);
    // H-12 : sans réseau, gardé sur l'appareil avec l'heure réelle et ses photos (tour 251), envoyé au retour du réseau.
    if (isOffline()) {
      const a = cleaningFromForm(fd, () => ref, new Date());
      if (!a) return;
      enGarde.current = true;
      const garde = await garderAvecPhotos(a, fd);
      enGarde.current = false;
      if (garde === "rien") {
        // La sélection reste cochée : rien n'a été gardé.
        setOfflineMsg("Pas de réseau et stockage indisponible : recommencez au retour du réseau.");
        return;
      }
      setOfflineMsg(
        `Pas de réseau : ${pluriel(a.payload.kind === "nettoyage" ? a.payload.taskIds.length : 0, "poste gardé")} sur l'appareil${garde === "sans-photos" ? " (sans les photos)" : ""}, envoi au retour du réseau.`,
      );
      nextOne();
      return;
    }
    setOfflineMsg(null);
    setPhotoMsg(null);
    startTransition(() => action(fd));
  };
  const due = zones.reduce((n, z) => n + z.tasks.filter((t) => t.due).length, 0);
  return (
    <form action={action} onSubmit={(e) => void submit(e)} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="clientRef" value={ref} />
      {[...checked].map((id) => (
        <input key={id} type="hidden" name="taskId" value={id} />
      ))}
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted">{due ? `${pluriel(due, "poste")} à faire` : "Tout est à jour."}</p>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 appearance-none rounded-md border-2 border-border-strong bg-field checked:border-accent checked:bg-accent checked:shadow-[inset_0_0_0_3px_var(--field)]"
            checked={showAll}
            onChange={(e) => setShowAll(e.target.checked)}
          />
          Afficher tous les postes
        </label>
      </div>
      {zones.map((z) => {
        const tasks = z.tasks.filter((t) => showAll || t.due || checked.has(t.id));
        if (!tasks.length) return null;
        return (
          <section key={z.id} className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">{z.name}</h2>
            <ul className="grid gap-2 lg:grid-cols-2">
              {tasks.map((t) => {
                return (
                  <CleaningTask
                    key={t.id}
                    task={t}
                    on={checked.has(t.id)}
                    onToggle={toggle}
                    shot={shots.get(t.id)}
                    busy={busy === t.id}
                    onPickPhoto={(id, files) => void pick(id, files)}
                    onDropPhoto={dropShot}
                    photoRefused={photoDe === t.id ? photoMsg : null}
                  />
                );
              })}
            </ul>
          </section>
        );
      })}
      <input
        name="comment"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        maxLength={500}
        placeholder="Commentaire (facultatif)"
        aria-label="Commentaire"
        className="h-12 w-full rounded-xl border border-border px-3 text-sm text-fg"
      />
      {/* AP2-06 (v0.741) : message sur fond plein, le texte des cartes ne passe plus au travers.
          Audit design D-12 (v0.754) : tant qu'aucun poste n'est coché, le bouton gris reste en bas de la liste au lieu de
          flotter par-dessus les postes ; il colle au bas de l'écran dès qu'il y a quelque chose à valider. */}
      <div
        className={`space-y-2 ${checked.size || offlineMsg || photoMsg || s.message ? "sticky [@media(max-height:520px)]:static bottom-[calc(var(--tabbar-h)+0.5rem)] z-10 lg:bottom-[calc(var(--tabbar-h)+1rem)]" : ""}`}
      >
        <div aria-live="polite" className="rounded-tile bg-surface empty:hidden">
          {photoMsg && <Alert tone="warning" title={photoMsg} />}
          {offlineMsg ? (
            <Alert tone="warning" title={offlineMsg} />
          ) : (
            s.message && <Alert tone={tonReponse(s.status, s.message)} title={s.message} />
          )}
        </div>
        <button
          type="submit"
          disabled={pending || busy !== null || !checked.size}
          className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:border disabled:border-border-strong disabled:bg-surface-3 disabled:text-muted disabled:shadow-card"
        >
          {pending
            ? "Enregistrement…"
            : busy !== null
              ? "Préparation de la photo…"
              : checked.size
                ? `Valider ${pluriel(checked.size, "poste nettoyé")}`
                : "Cochez les postes nettoyés"}
        </button>
      </div>
    </form>
  );
}
