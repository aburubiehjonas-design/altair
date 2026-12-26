"use client";
import { deNom } from "@/lib/format/lieu";
import { formulaireRefuse } from "@/lib/web/poids-envoi";
import { heure } from "@/lib/haccp/now";
import { Img } from "@/components/ui/img";
import { startTransition, useMemo, useState, type FormEvent } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { useRevokeDropped } from "@/lib/react/use-object-urls";
import { Camera, Check } from "lucide-react";
import { Alert } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { LABEL_PHOTO, preparerPhotos } from "@/lib/web/shrink-photo";
import { cleaningFromForm } from "@/lib/haccp/offline-actions";
import { cleaningWithFallback, isOffline, keepOffline, useEnvoiGarde, useOfflineSent } from "../offline-sync";
import { pluriel } from "@/lib/format/pluriel";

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

type Shot = { blob: Blob; url: string };

/** Postes à nettoyer, cochés au doigt, validés en une fois. v0.263 : une photo facultative par poste coché, réduite avant l'envoi. */
export function CleaningForm({ establishmentId, zones }: { establishmentId: string; zones: CleaningZoneView[] }) {
  // HACCP-08 : un identifiant par envoi (renvoi sans doublon) ; échec réseau ou serveur : gardé sur l'appareil.
  const [ref, setRef] = useState(() => crypto.randomUUID());
  const [s, action, pending] = useEnvoiGarde(
    cleaningWithFallback(
      () => ref,
      (a, ok) => {
        setOfflineMsg(
          ok && a
            ? `Envoi impossible : ${pluriel(a.payload.kind === "nettoyage" ? a.payload.taskIds.length : 0, "poste gardé")} sur l'appareil (sans les photos), envoi au retour du réseau.`
            : "Envoi impossible et stockage indisponible : recommencez au retour du réseau.",
        );
        if (ok) nextOne();
      },
    ),
    idle,
  );
  const [checked, setChecked] = useState<Set<string>>(new Set());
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
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    // H-12 : sans réseau, gardé sur l'appareil avec l'heure réelle (sans les photos), envoyé au retour du réseau.
    if (isOffline()) {
      const a = cleaningFromForm(fd, () => ref, new Date());
      if (!a) return;
      if (!keepOffline(a)) {
        // La sélection reste cochée : rien n'a été gardé.
        setOfflineMsg("Pas de réseau et stockage indisponible : recommencez au retour du réseau.");
        return;
      }
      setOfflineMsg(
        `Pas de réseau : ${pluriel(a.payload.kind === "nettoyage" ? a.payload.taskIds.length : 0, "poste gardé")} sur l'appareil${shots.size ? " (sans les photos)" : ""}, envoi au retour du réseau.`,
      );
      nextOne();
      return;
    }
    setOfflineMsg(null);
    setPhotoMsg(null);
    for (const [id, x] of shots)
      if (checked.has(id))
        fd.append(`p:${id}`, new File([x.blob], `nettoyage-${id}.jpg`, { type: x.blob.type || "image/jpeg" }));
    const refus = formulaireRefuse(fd);
    if (refus) return setOfflineMsg(refus);
    startTransition(() => action(fd));
  };
  const due = zones.reduce((n, z) => n + z.tasks.filter((t) => t.due).length, 0);
  return (
    <form action={action} onSubmit={submit} className="space-y-4">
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
                const on = checked.has(t.id);
                const shot = shots.get(t.id);
                return (
                  <li
                    key={t.id}
                    className={`flex flex-wrap items-stretch gap-2 rounded-2xl border ${on ? "border-success bg-success/10" : "border-border bg-surface"}`}
                  >
                    <button
                      type="button"
                      onClick={() => toggle(t.id)}
                      aria-pressed={on}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-4 text-left touch-manipulation"
                    >
                      <span
                        className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border-2 ${on ? "border-success bg-success text-white" : "border-border-strong"}`}
                      >
                        {on && <Check className="h-5 w-5" aria-hidden />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-fg">
                          {t.name}
                          {t.late && (
                            <span className="ml-2 whitespace-nowrap rounded-full bg-danger/12 px-2 py-0.5 text-xs font-semibold text-danger">
                              En retard
                            </span>
                          )}
                        </span>
                        <span className="block text-xs text-muted">
                          {t.frequency}
                          {t.dueBy ? ` · avant ${heure(t.dueBy)}` : ""}
                          {t.method ? ` · ${t.method}` : ""}
                        </span>
                        {t.last && <span className="block text-xs text-muted">Dernier&nbsp;: {t.last}</span>}
                      </span>
                    </button>
                    {on &&
                      (shot ? (
                        <span className="relative my-3 mr-4 shrink-0 self-center">
                          <Img
                            src={shot.url}
                            alt={`Photo : ${t.name}`}
                            className="h-16 w-16 rounded-xl border border-border object-cover"
                            data-cleaning-photo={t.id}
                          />
                          <button
                            type="button"
                            onClick={() => dropShot(t.id)}
                            aria-label={`Retirer la photo ${deNom(t.name)}`}
                            className="absolute -right-3 -top-3 grid h-11 w-11 place-items-center touch-manipulation"
                          >
                            <span
                              className="grid h-8 w-8 place-items-center rounded-full border border-border bg-surface text-lg leading-none text-danger shadow-xs"
                              aria-hidden
                            >
                              ×
                            </span>
                          </button>
                        </span>
                      ) : (
                        <label className="my-3 mr-3 flex shrink-0 cursor-pointer items-center gap-1.5 self-center rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft px-3 py-2 text-xs font-semibold text-accent touch-manipulation">
                          <Camera className="h-4 w-4" aria-hidden />
                          {/* Au téléphone, « (facultatif) » écrasait le nom du poste sur 5 lignes. */}
                          {busy === t.id ? (
                            "Préparation…"
                          ) : (
                            <span>
                              Photo<span className="max-sm:hidden"> (facultatif)</span>
                            </span>
                          )}
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            className="sr-only"
                            aria-label={`Photo (facultatif) : ${t.name}`}
                            data-cleaning-photo-input={t.id}
                            onChange={(e) => {
                              void pick(t.id, e.target.files);
                              e.target.value = "";
                            }}
                          />
                        </label>
                      ))}
                    {/* Tour 64 : téléphone couché, la barre du bas n'est plus collée ; la photo refusée ne disait rien. */}
                    {on && photoMsg && photoDe === t.id && (
                      <p
                        className="hidden basis-full px-4 pb-3 text-sm font-semibold text-danger [@media(max-height:520px)]:block"
                        data-photo-refusee
                      >
                        {photoMsg}
                      </p>
                    )}
                  </li>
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
            s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />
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
