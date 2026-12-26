"use client";
/** Étape 1 de la réception : bon de livraison, fournisseur, produits livrés et état. */

import { shrinkInputPhoto } from "@/lib/web/shrink-photo";
import { Img } from "@/components/ui/img";
import { useRef } from "react";
import Link from "next/link";
import { Camera, Check, X } from "lucide-react";
import { Alert, CODE_INPUT, NAME_INPUT } from "@/components/ui/primitives";
import { GOODS, champ, titreChamp } from "./reception-form-commun";
import { type Reception } from "./reception-form-etat";
import { NonConforme, Requis } from "./reception-form-champs";

/** Numéro et photo du bon. */
function BonDeLivraison({ f }: { f: Reception }) {
  const { initial, deliveryNote, setDeliveryNote, photoUrl, setPhotoUrl } = f;
  const photoRef = useRef<HTMLInputElement>(null);
  return (
    <div>
      <label htmlFor="rc-bl" className={titreChamp}>
        Bon de livraison ou facture
      </label>
      <div className="flex gap-2">
        <input
          id="rc-bl"
          {...CODE_INPUT}
          className={champ}
          value={deliveryNote}
          onChange={(e) => setDeliveryNote(e.target.value)}
          maxLength={80}
          placeholder="N° (facultatif)"
        />
        <button
          type="button"
          onClick={() => photoRef.current?.click()}
          aria-label="Photographier le bon de livraison"
          className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-accent-soft text-accent"
        >
          {photoUrl ? (
            <Img src={photoUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <Camera className="h-6 w-6" aria-hidden />
          )}
        </button>
        <input
          ref={photoRef}
          id="rc-photo"
          aria-label="Photo du bon de livraison"
          name="photo"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          className="sr-only"
          tabIndex={-1}
          data-reception-photo
          onChange={(e) => {
            const input = e.currentTarget;
            const f = input.files?.[0];
            setPhotoUrl((old) => {
              if (old) URL.revokeObjectURL(old);
              return f ? URL.createObjectURL(f) : null;
            });
            void shrinkInputPhoto(input);
          }}
        />
      </div>
      {photoUrl ? (
        <p className="mt-1 text-xs text-success">Photo du bon prise · toucher l&apos;image pour la reprendre</p>
      ) : initial ? (
        <p className="mt-1 text-xs text-muted">Sans nouvelle photo, celle du contrôle corrigé est gardée.</p>
      ) : null}
    </div>
  );
}

/** Choisi dans la liste, ou ajouté. */
function Fournisseur({ f }: { f: Reception }) {
  const { suppliers, otherSuppliers, canManageSuppliers, supplier, setSupplier, newSupplier, setNewSupplier } = f;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <label htmlFor="rc-sup" className="text-body font-semibold text-fg">
          Fournisseur
          <Requis />
        </label>
        <span className="flex gap-3 text-sm font-semibold">
          <button type="button" className="text-accent" onClick={() => setSupplier("__nouveau")}>
            Ajouter
          </button>
          {canManageSuppliers && supplier && !supplier.startsWith("nom:") && supplier !== "__nouveau" && (
            <Link href={`/fournisseurs/${supplier}`} target="_blank" className="text-accent">
              Modifier
            </Link>
          )}
        </span>
      </div>
      <select id="rc-sup" className={champ} value={supplier} onChange={(e) => setSupplier(e.target.value)}>
        <option value="">Sélectionner un fournisseur</option>
        {suppliers.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
        {otherSuppliers.map((n) => (
          <option key={n} value={`nom:${n}`}>
            {n}
          </option>
        ))}
        <option value="__nouveau">＋ Nouveau fournisseur…</option>
      </select>
      {supplier === "__nouveau" && (
        <input
          className={`mt-2 ${champ}`}
          aria-label="Nom du nouveau fournisseur"
          {...NAME_INPUT}
          value={newSupplier}
          onChange={(e) => setNewSupplier(e.target.value)}
          placeholder="Nom du fournisseur"
          maxLength={120}
          autoFocus
        />
      )}
    </div>
  );
}

/** Frais, surgelé, sec ou autres. */
function ProduitsLivres({ f }: { f: Reception }) {
  const { goods, setGoods, sansCategorie } = f;
  return (
    <fieldset>
      <legend className={titreChamp}>
        Produits livrés
        {sansCategorie ? <span className="font-normal text-muted"> (facultatif)</span> : <Requis />}
      </legend>
      <div className="grid grid-cols-2 gap-2">
        {GOODS.map(({ code, label: l, Icon }) => {
          const on = goods.includes(code);
          return (
            <button
              key={code}
              type="button"
              aria-pressed={on}
              onClick={() => setGoods((g) => (on ? g.filter((x) => x !== code) : [...g, code]))}
              className={`flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-base font-semibold touch-manipulation ${on ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-fg"}`}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {l}
              {on && <Check className="h-4 w-4" aria-hidden />}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Conforme ou non conforme. */
function EtatLivraison({ f }: { f: Reception }) {
  const { declared, setDeclared } = f;
  return (
    <fieldset>
      <legend className={titreChamp}>
        État de la livraison
        <Requis />
      </legend>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-pressed={declared === true}
          onClick={() => setDeclared(true)}
          className={`flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-base font-semibold ${declared === true ? "border-success bg-success/10 text-success" : "border-border bg-surface text-success"}`}
        >
          <Check className="h-5 w-5" aria-hidden />
          Conforme
        </button>
        <button
          type="button"
          aria-pressed={declared === false}
          onClick={() => setDeclared(false)}
          className={`flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-base font-semibold ${declared === false ? "border-danger bg-danger/10 text-danger" : "border-border bg-surface text-danger"}`}
        >
          <X className="h-5 w-5" aria-hidden />
          Non conforme
        </button>
      </div>
    </fieldset>
  );
}

/** Reste dans la page à l'étape 2 : la photo choisie part avec le formulaire. */
export function EtapeLivraison({ f }: { f: Reception }) {
  const { step, stepError, declared, comment, setComment, next } = f;
  return (
    <div className={step === 1 ? "space-y-5" : "hidden"} data-reception-step="1">
      <BonDeLivraison f={f} />
      <Fournisseur f={f} />
      <ProduitsLivres f={f} />
      <EtatLivraison f={f} />
      {declared === false && <NonConforme f={f} where="1" />}

      <div>
        <label htmlFor="rc-comment" className={titreChamp}>
          Commentaire
        </label>
        <input
          id="rc-comment"
          className={champ}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={1000}
          placeholder="Facultatif"
        />
      </div>

      {stepError && <Alert tone="danger" title={stepError} />}
      <button
        type="button"
        onClick={next}
        className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong"
      >
        Étape suivante
      </button>
    </div>
  );
}
