"use client";
/** Champs du formulaire « Photo étiquette ». */
import { Img } from "@/components/ui/img";
import { useChanged } from "@/lib/react/use-changed";
import { useRef, useState, useSyncExternalStore } from "react";
import type { Gs1 } from "@/lib/stock/gs1";
import { avisDatePassee, dateTapeePassee } from "@/lib/haccp/date-passee";
import { jourParis } from "@/lib/format/date-heure";
import { traceItemByBarcodeAction } from "../actions";
import { BarcodeScan } from "@/components/stock/barcode-scan";
import { Input, Label } from "@/components/ui/primitives";
import { envoiPerdu, MESSAGE_COUPURE, selonPanne } from "@/lib/web/coupure-reseau";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { useLabelReading } from "./use-label-reading";

type Choices = readonly { code: string; label: string }[];
const big = "h-12 text-base";

/** Photos d'une étiquette prise en rafale, à relire en la complétant. */
export function SavedPhotos({ photoIds }: { photoIds: string[] }) {
  return photoIds.length ? (
    <div className="flex flex-wrap gap-2">
      {photoIds.map((id, i) => (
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
  );
}

export function MomentPicker({
  usages,
  usage,
  onChoose,
}: {
  usages: Choices;
  usage: string;
  onChoose: (code: string) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-meta font-medium text-fg">Moment</legend>
      <div className="grid grid-cols-2 gap-2">
        {usages.map((u) => (
          <button
            key={u.code}
            type="button"
            aria-pressed={usage === u.code}
            onClick={() => onChoose(u.code)}
            className={`min-h-12 rounded-btn border px-2 py-1.5 text-sm font-medium leading-snug text-fg ${usage === u.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
          >
            {u.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** Produit tapé, choisi dans la liste, ou retrouvé par son code-barres. */
export function ProductField({
  items,
  saved,
  onLabel,
}: {
  items: string[];
  saved: object | null;
  /** Étiquette d'un carton : le lot et la date vont dans leurs champs. */
  onLabel: (lot: string | null, dlc: string | null) => void;
}) {
  const productRef = useRef<HTMLInputElement>(null);
  // H-16 : code-barres scanné (caméra ou douchette) → produit retrouvé dans les produits de l'organisation.
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  // Étiquette enregistrée : le message du code-barres précédent ne concerne pas la suivante.
  if (useChanged(saved) && saved) setScanMsg(null);
  const onScan = async (code: string) => {
    const r = await traceItemByBarcodeAction(code).catch((e: unknown) => {
      if (envoiPerdu(e)) return { name: null, message: selonPanne(e, MESSAGE_COUPURE) };
      throw e;
    });
    if (r.name && productRef.current) productRef.current.value = r.name;
    setScanMsg(r.message);
  };
  const onGs1 = async ({ gtin, dlc, lot }: Gs1) => {
    onLabel(lot, dlc);
    if (gtin) await onScan(gtin);
    else setScanMsg(null);
    const lus = lot && dlc ? "Lot et date lus" : lot ? "Lot lu" : dlc ? "Date lue" : null;
    // Dit devant le livreur, tant que le carton peut encore être refusé.
    const passee = avisDatePassee(dlc, jourParis());
    if (lus) setScanMsg((m) => [passee, m, `${lus} sur l'étiquette du carton : à vérifier.`].filter(Boolean).join(" "));
  };
  return (
    <>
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
          <BarcodeScan onCode={(c) => void onScan(c)} onGs1={(x) => void onGs1(x)} label="Scanner" />
        </div>
        {scanMsg && (
          <p
            data-trace-scan
            aria-live="polite"
            className={`mt-1 ${scanMsg.startsWith("Attention") ? "text-sm font-semibold text-danger" : "text-xs text-muted"}`}
          >
            {scanMsg}
          </p>
        )}
      </div>
      <datalist id="tr-items">
        {items.map((i) => (
          <option key={i} value={i} />
        ))}
      </datalist>
    </>
  );
}

/** Valeur du champ date, tapée, lue sur la photo, scannée ou remise à zéro : le champ reste écrit par le navigateur. */
function useValeurDate(champ: RefObject<HTMLInputElement | null>) {
  const suivre = (dire: () => void) => {
    const el = champ.current;
    const form = el?.form;
    // La remise à zéro vide les champs juste après l'événement.
    const vide = () => queueMicrotask(dire);
    el?.addEventListener("input", dire);
    form?.addEventListener("reset", vide);
    return () => {
      el?.removeEventListener("input", dire);
      form?.removeEventListener("reset", vide);
    };
  };
  return useSyncExternalStore(
    suivre,
    () => champ.current?.value ?? "",
    () => "",
  );
}

export function LotAndDate({ usage, reading }: { usage: string; reading: ReturnType<typeof useLabelReading> }) {
  const { lotRef, dlcRef, read, printedDlc } = reading;
  // Produit ouvert : la date imprimée compte aussi, un emballage périmé ne s'ouvre pas.
  const date = useValeurDate(dlcRef);
  const passee = [date, usage === "reception" ? null : printedDlc].some((d) => dateTapeePassee(d, jourParis()));
  return (
    <>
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
      <div aria-live="polite" className="empty:hidden">
        {passee && (
          <p data-date-passee className="text-sm font-semibold text-danger">
            Date déjà passée. DLC&nbsp;: n&apos;utilisez pas le produit. DDM&nbsp;: vérifiez son aspect.
          </p>
        )}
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
              : read === "perdu"
                ? "Lecture de la photo interrompue : tapez le lot et la date."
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
    </>
  );
}

export function MoreDetails({ suppliers }: { suppliers: string[] }) {
  return (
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
  );
}

export function AllergenPicker({
  allergens,
  picked,
  setPicked,
}: {
  allergens: Choices;
  picked: string[];
  setPicked: Dispatch<SetStateAction<string[]>>;
}) {
  return (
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
  );
}
