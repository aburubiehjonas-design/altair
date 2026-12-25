"use client";
import { Img } from "@/components/ui/img";
import { useEffect, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { completeTraceAction, readTraceLabelAction, recordTraceAction, traceItemByBarcodeAction } from "../actions";
import { BarcodeScan } from "@/components/stock/barcode-scan";
import { Alert, Input, Label } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { PhotoPicker, usePhotoPicker } from "./photo-picker";
import { photoFile } from "@/lib/web/shrink-photo";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { estCoupureReseau, MESSAGE_COUPURE, sansCoupure, selonPanne } from "@/lib/web/coupure-reseau";
import { haccpWait, useEnvoiGarde } from "../offline-sync";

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
  // H-11 : lot et DLC lus sur la photo, pré-remplis si les champs sont vides ; l'équipe vérifie avant d'enregistrer.
  const lotRef = useRef<HTMLInputElement>(null),
    dlcRef = useRef<HTMLInputElement>(null),
    productRef = useRef<HTMLInputElement>(null);
  // H-16 : code-barres scanné (caméra ou douchette) → produit retrouvé dans les produits de l'organisation.
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const onScan = async (code: string) => {
    const r = await traceItemByBarcodeAction(code).catch((e: unknown) => {
      if (estCoupureReseau(e)) return { name: null, message: selonPanne(e, MESSAGE_COUPURE) };
      throw e;
    });
    if (r.name && productRef.current) productRef.current.value = r.name;
    setScanMsg(r.message);
  };
  const [read, setRead] = useState<"idle" | "busy" | "found" | "none">("idle");
  // C01-190 : la date imprimée ne vaut plus une fois le produit ouvert ou décongelé. Elle ne remplit donc le champ qu'à la
  // réception ; ailleurs elle est rappelée, et l'équipe tape la date après ouverture.
  const [printedDlc, setPrintedDlc] = useState<string | null>(null);
  const usageRef = useRef(usage);
  const chooseUsage = (code: string) => {
    setUsage(code);
    usageRef.current = code;
    const field = dlcRef.current;
    if (!field || !printedDlc) return;
    if (code !== "reception" && field.value === printedDlc) field.value = "";
    else if (code === "reception" && !field.value) field.value = printedDlc;
  };
  const readLabel = async (fd: FormData) => {
    setRead("busy");
    try {
      const r = await readTraceLabelAction(fd);
      let n = 0;
      if (r.lot && lotRef.current && !lotRef.current.value) {
        lotRef.current.value = r.lot;
        n++;
      }
      setPrintedDlc(r.dlc ?? null);
      if (r.dlc && usageRef.current === "reception" && dlcRef.current && !dlcRef.current.value) {
        dlcRef.current.value = r.dlc;
        n++;
      }
      setRead(n || r.lot || r.dlc ? "found" : "none");
    } catch {
      setRead("none");
    }
  };
  useEffect(() => {
    if (!complete?.photoIds.length) return;
    const fd = new FormData();
    for (const id of complete.photoIds) fd.append("photoId", id);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lecture de l'étiquette des photos déjà enregistrées, une fois
    void readLabel(fd);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une seule lecture au montage, pour les photos déjà enregistrées
  }, []);
  useEffect(() => {
    // Une seule lecture quand toutes les photos choisies sont prêtes, pas une par photo.
    if (complete || busy || !shots.photos.length) return;
    const fd = new FormData();
    for (const [i, b] of shots.photos.slice(0, 3).entries()) fd.append("photo", b.blob, `etiquette-${i + 1}.jpg`);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lecture de l'étiquette par le serveur dès qu'une photo arrive
    void readLabel(fd);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relancer seulement quand une photo est ajoutée, pas à chaque rendu de shots
  }, [shots.photos.length, busy]);
  if (useChanged(s) && s.status === "success") {
    setPicked([]);
    setUsage("reception");
    setRead("idle");
    setPrintedDlc(null);
  }
  useEffect(() => {
    if (s.status !== "success") return;
    usageRef.current = "reception";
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
        complete.photoIds.length ? (
          <div className="flex flex-wrap gap-2">
            {complete.photoIds.map((id, i) => (
              <a key={id} href={`/haccp/tracabilite/photo/${id}`} target="_blank" rel="noopener">
                <Img
                  src={`/haccp/tracabilite/photo/${id}?taille=miniature`}
                  alt={`Photo ${i + 1} de l'étiquette à compléter`}
                  className="h-28 w-28 rounded-xl border border-border object-cover"
                />
              </a>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">Étiquette sans photo.</p>
        )
      ) : (
        <PhotoPicker picker={shots} busy={busy} onFiles={onFiles} />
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
              className={`min-h-12 rounded-btn border px-2 py-1.5 text-sm font-medium leading-snug text-fg ${usage === u.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
            >
              {u.label}
            </button>
          ))}
        </div>
      </fieldset>
      <div>
        <Label htmlFor="tr-p" required>
          Produit
        </Label>
        <div className="flex flex-wrap items-stretch gap-2 [&>[data-barcode-panel]]:basis-full">
          <Input
            ref={productRef}
            id="tr-p"
            name="productLabel"
            required
            maxLength={160}
            list="tr-items"
            className={`${big} min-w-0 flex-1 basis-48`}
            placeholder="Ex. crème fraîche 35 %"
          />
          <BarcodeScan onCode={(c) => void onScan(c)} label="Scanner" />
        </div>
        {scanMsg && (
          <p data-trace-scan aria-live="polite" className="mt-1 text-xs text-muted">
            {scanMsg}
          </p>
        )}
      </div>
      <datalist id="tr-items">
        {items.map((i) => (
          <option key={i} value={i} />
        ))}
      </datalist>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="tr-l">N° de lot</Label>
          <Input ref={lotRef} id="tr-l" name="lotNumber" maxLength={60} className={big} autoCapitalize="characters" />
        </div>
        <div>
          <Label htmlFor="tr-d">{usage === "reception" ? "DLC / DDM" : "DLC après ouverture"}</Label>
          <Input ref={dlcRef} id="tr-d" name="dlc" type="date" className={big} />
        </div>
      </div>
      {read !== "idle" && (
        <p
          data-label-read={read}
          aria-live="polite"
          className={`text-xs ${read === "found" ? "font-medium text-success" : "text-muted"}`}
        >
          {read === "busy"
            ? "Lecture du lot et de la date sur la photo…"
            : read === "found"
              ? "Lu sur la photo : vérifiez le lot et la date."
              : "Lot ou date illisible sur la photo : complétez si besoin."}
        </p>
      )}
      {usage !== "reception" && printedDlc && (
        <p className="text-sm font-medium text-fg" data-dlc-imprimee>
          Date imprimée sur l&apos;emballage&nbsp;: {printedDlc.split("-").reverse().join("/")}. Une fois le produit
          ouvert ou décongelé, tapez la date plus courte à respecter.
        </p>
      )}
      {usage !== "reception" && (
        <p className="text-xs text-muted">
          Avec cette date, ALTAIR rappelle le produit la veille et le jour de sa DLC sur la page HACCP.
        </p>
      )}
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
      <details className="rounded-xl border border-border-strong bg-surface p-4 shadow-xs">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-medium text-fg after:mr-1 after:-mt-1 after:h-2 after:w-2 after:shrink-0 after:rotate-45 after:border-b-2 after:border-r-2 after:border-muted after:content-[''] [[open]>&]:after:mt-1 [[open]>&]:after:rotate-[225deg]">
          Fournisseur, marque, poids
        </summary>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="tr-s">Fournisseur</Label>
            <Input id="tr-s" name="supplierName" maxLength={120} list="tr-sup" className={big} />
          </div>
          <div>
            <Label htmlFor="tr-b">Marque</Label>
            <Input id="tr-b" name="brand" maxLength={80} className={big} />
          </div>
          <div>
            <Label htmlFor="tr-w">Poids / quantité</Label>
            <Input id="tr-w" name="weight" maxLength={40} className={big} placeholder="Ex. 5 kg" />
          </div>
        </div>
        <datalist id="tr-sup">
          {suppliers.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
      </details>
      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-meta font-medium text-fg">Allergènes indiqués sur l'étiquette</legend>
        <div className="flex flex-wrap gap-2">
          {allergens.map((a) => {
            const on = picked.includes(a.code);
            return (
              <label
                key={a.code}
                className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3.5 text-sm font-medium ${on ? "border-warning bg-warning/10 text-warning" : "border-border"}`}
              >
                <input
                  type="checkbox"
                  name="allergen"
                  value={a.code}
                  checked={on}
                  onChange={() => setPicked((p) => (on ? p.filter((x) => x !== a.code) : [...p, a.code]))}
                  className="sr-only"
                />
                {a.label}
              </label>
            );
          })}
        </div>
      </fieldset>
      <div>
        <Label htmlFor="tr-c">Commentaire</Label>
        <Input id="tr-c" name="comment" maxLength={500} className={big} />
      </div>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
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
