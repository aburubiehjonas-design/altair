"use client";
import { useEffect, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { completeTraceAction, recordTraceAction } from "../actions";
import { Alert, Input, Label } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { PhotoPicker, usePhotoPicker } from "./photo-picker";
import { photoFile } from "@/lib/web/shrink-photo";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { haccpWait, useEnvoiGarde } from "../offline-sync";
import { useLabelReading } from "./use-label-reading";
import { AllergenPicker, LotAndDate, MomentPicker, MoreDetails, ProductField, SavedPhotos } from "./trace-champs";
import { tonReponse } from "@/lib/haccp/ton-reponse";

const idle: FormState = { status: "idle", message: null };
export function TraceForm({
  establishmentId,
  usages,
  allergens,
  items,
  suppliers,
  complete,
}: {
  establishmentId: string;
  usages: readonly { code: string; label: string }[];
  allergens: readonly { code: string; label: string }[];
  items: string[];
  suppliers: string[];
  /** Compléter une étiquette prise en rafale : la photo d'origine est reprise. */
  complete?: { id: string; usage: string; photoIds: string[] };
}) {
  // Tour 8 : Wi-Fi sans Internet, le bouton restait bloqué plusieurs minutes ; et un refus vidait tous les champs.
  const [s, dispatch, pending] = useEnvoiGarde(
    sansCoupure(complete ? completeTraceAction : recordTraceAction, { uneFois: true, attente: haccpWait }),
    idle,
  );
  const [usage, setUsage] = useState(complete?.usage ?? "reception");
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const ref = useRef<HTMLFormElement>(null);
  const shots = usePhotoPicker();
  const reading = useLabelReading({ usage, photos: shots.photos, busy, complete });
  const chooseUsage = (code: string) => {
    setUsage(code);
    reading.follow(code);
  };
  if (useChanged(s) && s.status === "success") {
    setPicked([]);
    setUsage("reception");
    reading.forget();
  }
  useEffect(() => {
    if (s.status !== "success") return;
    reading.backToReception();
    ref.current?.reset();
    shots.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- vider le formulaire une fois par envoi réussi ; shots est recréé à chaque rendu
  }, [s]);
  const onFiles = async (files: FileList | null) => {
    setBusy(true);
    await shots.add(files);
    setBusy(false);
  };
  const submit = (fd: FormData) => {
    fd.delete("photoInput");
    for (const [i, b] of shots.photos.entries())
      fd.append("photo", photoFile(b.blob, `etiquette-${i + 1}.jpg`, b.takenAt));
    dispatch(fd);
  };
  const onSubmit = useKeptSubmit(s, submit);
  const big = "h-12 text-base";
  return (
    <form ref={ref} action={submit} onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="usage" value={usage} />
      {complete && <input type="hidden" name="completeId" value={complete.id} />}
      {complete ? (
        <SavedPhotos photoIds={complete.photoIds} />
      ) : (
        <PhotoPicker picker={shots} busy={busy} onFiles={onFiles} />
      )}
      <MomentPicker usages={usages} usage={usage} onChoose={chooseUsage} />
      <ProductField items={items} saved={s.status === "success" ? s : null} onLabel={reading.scanned} />
      <LotAndDate usage={usage} reading={reading} />
      {usage === "production" && (
        <div>
          <Label htmlFor="tr-pr">Préparation concernée</Label>
          <Input
            id="tr-pr"
            name="productionName"
            maxLength={120}
            className={big}
            placeholder="Ex. blanquette du jour"
          />
        </div>
      )}
      <MoreDetails suppliers={suppliers} />
      <AllergenPicker allergens={allergens} picked={picked} setPicked={setPicked} />
      <div>
        <Label htmlFor="tr-c">Commentaire</Label>
        <Input id="tr-c" name="comment" maxLength={500} className={big} />
      </div>
      <div aria-live="polite">{s.message && <Alert tone={tonReponse(s.status, s.message)} title={s.message} />}</div>
      <button
        type="submit"
        disabled={pending || busy}
        className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white hover:bg-accent-strong disabled:opacity-50 shadow-accent"
      >
        {pending ? "Enregistrement…" : complete ? "Enregistrer l'étiquette complétée" : "Enregistrer"}
      </button>
    </form>
  );
}
