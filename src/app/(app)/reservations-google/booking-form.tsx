"use client";
import { DansLeVolet } from "@/components/ui/dans-le-volet";
import { deNom } from "@/lib/format/lieu";
import { OpenedSince, useLoadedAt } from "@/components/ui/opened-since";
import { useState, type ReactNode } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { addBookingAction, editBookingAction, reservationStatusAction } from "./actions";

export function StatusButton({
  id,
  status,
  seen,
  label,
  confirm,
  buttonClass,
}: {
  id: string;
  status: string;
  /** Statut affiché : le geste est refusé s'il a changé depuis. */
  seen: string;
  label: string;
  confirm?: string;
  buttonClass: string;
}) {
  return (
    <ActionForm
      action={reservationStatusAction}
      hidden={{ id, status, vu: seen }}
      submit={label}
      pending="…"
      className="space-y-1"
      buttonClass={buttonClass}
      confirm={confirm}
    />
  );
}

export type BookingValues = {
  id: string;
  day: string;
  time: string;
  covers: number;
  name: string;
  phone: string | null;
  email: string | null;
  request: string | null;
};

const Check = ({ name, on, children }: { name: string; on?: boolean; children: ReactNode }) => (
  <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-9">
    <input type="checkbox" name={name} value="1" defaultChecked={on} className="h-5 w-5 shrink-0" />
    {children}
  </label>
);

function Fields({ k, today, v }: { k: string; today: string; v?: Partial<BookingValues> }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1">
          <Label htmlFor={`${k}-day`}>Date</Label>
          <Input id={`${k}-day`} name="day" type="date" min={today} defaultValue={v?.day ?? today} required />
        </div>
        <div>
          <Label htmlFor={`${k}-time`}>Heure</Label>
          <Input id={`${k}-time`} name="time" type="time" defaultValue={v?.time} required />
        </div>
        <div>
          <Label htmlFor={`${k}-covers`}>Personnes</Label>
          <Input
            id={`${k}-covers`}
            name="covers"
            type="number"
            inputMode="numeric"
            min={1}
            max={500}
            defaultValue={v?.covers ?? 2}
            required
          />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${k}-name`}>Nom</Label>
          <Input id={`${k}-name`} name="name" maxLength={80} autoComplete="off" defaultValue={v?.name} required />
        </div>
        <div>
          <Label htmlFor={`${k}-phone`}>Téléphone (facultatif)</Label>
          <Input
            id={`${k}-phone`}
            name="phone"
            type="tel"
            maxLength={30}
            autoComplete="off"
            defaultValue={v?.phone ?? ""}
          />
        </div>
        <div>
          <Label htmlFor={`${k}-email`}>E-mail (facultatif)</Label>
          <Input
            id={`${k}-email`}
            name="email"
            type="email"
            maxLength={200}
            autoComplete="off"
            defaultValue={v?.email ?? ""}
          />
        </div>
        <div>
          <Label htmlFor={`${k}-request`}>Demande (facultatif)</Label>
          <Input id={`${k}-request`} name="request" maxLength={500} defaultValue={v?.request ?? ""} />
        </div>
      </div>
    </>
  );
}

/** Ajouter une réservation prise au téléphone, sur place ou par e-mail. */
export function AddBooking({
  establishmentId,
  today,
  buttonClass,
  from,
}: {
  establishmentId: string;
  today: string;
  buttonClass: string;
  /** Demande de groupe acceptée : il ne reste que l'heure à écrire (C04-289). */ from?: Partial<BookingValues> | null;
}) {
  // Ouvert à l'arrivée seulement : une fois la réservation ajoutée, « Réservation ajoutée » reste lisible.
  const [open] = useState(!!from);
  return (
    <details data-add-booking id="ajouter" open={open} className="scroll-mt-20">
      <summary className={`${buttonClass} cursor-pointer list-none`}>Ajouter une réservation</summary>
      <DansLeVolet ouvert={open}>
        <div className="mt-3 rounded-card border border-border bg-surface p-5">
          <ActionForm action={addBookingAction} hidden={{ establishmentId }} submit="Ajouter" reset uneFois>
            {from && (
              <p className="text-sm text-muted">
                Demande de groupe{from.name ? ` ${deNom(from.name)}` : ""} : indiquez l&apos;heure.
              </p>
            )}
            <Fields k="rg-new" today={today} v={from ?? undefined} />
            <div className="max-w-48">
              <Label htmlFor="rg-new-source">Prise</Label>
              <Select id="rg-new-source" name="source" defaultValue="telephone">
                <option value="telephone">Au téléphone</option>
                <option value="sur_place">Sur place</option>
                <option value="email">Par e-mail</option>
              </Select>
            </div>
            <Check name="sendEmail" on>
              Envoyer la confirmation si l&apos;e-mail est rempli
            </Check>
            <Check name="force">Accepter quand même si c&apos;est complet ou fermé</Check>
          </ActionForm>
        </div>
      </DansLeVolet>
    </details>
  );
}

/** Modifier une réservation : le formulaire n'existe qu'une fois ouvert (la liste peut compter des centaines de lignes). */
/** Boutons d'une réservation (`children`), « Modifier » à la suite sur la même ligne, et le formulaire dessous. */
export function EditBooking({
  v,
  today,
  buttonClass,
  children,
}: {
  v: BookingValues;
  today: string;
  buttonClass: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const loadedAt = useLoadedAt(v);
  return (
    <>
      <span className="flex w-full flex-wrap gap-1.5 sm:w-auto">
        {children}
        <button type="button" className={buttonClass} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Fermer" : "Modifier"}
        </button>
      </span>
      {open && (
        <div className="w-full border-t border-border pb-2 pt-3" data-edit-booking>
          <ActionForm
            action={editBookingAction}
            hidden={{
              id: v.id,
              [CHAMPS_LUS]: champsLus({
                day: v.day,
                time: v.time,
                covers: String(v.covers),
                name: v.name,
                phone: v.phone,
                email: v.email,
                request: v.request,
              }),
            }}
            submit="Enregistrer"
          >
            <OpenedSince loadedAt={loadedAt} />
            <Fields k={`rg-${v.id}`} today={today} v={v} />
            <Check name="sendEmail" on>
              Prévenir le client par e-mail si la date, l&apos;heure ou le nombre change
            </Check>
            <Check name="force">Accepter quand même si c&apos;est complet ou fermé</Check>
          </ActionForm>
        </div>
      )}
    </>
  );
}
