"use client";
import { useEffect, useId, useRef, useState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { OpenedSince, useLoadedAt } from "@/components/ui/opened-since";
import { Input, Label } from "@/components/ui/primitives";
import { editDocumentAction } from "./actions";
import { summaryLink } from "./summary-link";

interface EditableDocument {
  id: string;
  title: string;
  party: string | null;
  reference: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  noticeOn: string | null;
  reminderDays: number;
  annualCost: string | null;
  notes: string | null;
}

/** « Modifier » : le formulaire n'est créé qu'à l'ouverture, la page reste légère avec des centaines de documents. */
export function EditDocument({ d, est, start = false }: { d: EditableDocument; est: string; start?: boolean }) {
  const [opened, setOpened] = useState(start);
  const loadedAt = useLoadedAt(d);
  // Une pièce à traiter figure aussi dans sa famille : deux fiches ouvertes ne doivent pas partager leurs champs.
  const uid = useId();
  const field = (name: string) => `${name}-${uid}`;
  const issued = useRef<HTMLInputElement>(null);
  // « Dater » : au téléphone, la date à remplir restait sous l'écran (CA05-07).
  useEffect(() => {
    if (!start) return;
    const date = issued.current;
    date?.scrollIntoView({ block: "center" });
    date?.focus({ preventScroll: true });
  }, [start]);
  return (
    <details
      className="open:basis-full"
      open={start || undefined}
      onToggle={(e) => e.currentTarget.open && setOpened(true)}
    >
      <summary className={summaryLink} aria-label={`Modifier : ${d.title}`}>
        Modifier
      </summary>
      {opened && (
        <ActionForm
          action={editDocumentAction}
          hidden={{ id: d.id, e: est }}
          submit="Enregistrer"
          quoi={d.title}
          className="mt-2 rounded-xl border border-border bg-surface p-3"
        >
          <OpenedSince loadedAt={loadedAt} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor={field("t")} required>
                Nom du document
              </Label>
              <Input id={field("t")} name="title" required minLength={2} maxLength={120} defaultValue={d.title} />
            </div>
            <div>
              <Label htmlFor={field("p")}>Prestataire ou organisme</Label>
              <Input id={field("p")} name="party" maxLength={120} defaultValue={d.party ?? ""} />
            </div>
            <div>
              <Label htmlFor={field("r")}>Référence ou numéro de contrat</Label>
              <Input id={field("r")} name="reference" maxLength={80} defaultValue={d.reference ?? ""} />
            </div>
            <div>
              <Label htmlFor={field("i")}>Date du document</Label>
              <Input ref={issued} id={field("i")} type="date" name="issuedOn" defaultValue={d.issuedOn ?? ""} />
            </div>
            <div>
              <Label htmlFor={field("x")}>Échéance</Label>
              <Input id={field("x")} type="date" name="expiresOn" defaultValue={d.expiresOn ?? ""} />
            </div>
            <div>
              <Label htmlFor={field("n")}>Préavis à envoyer avant le</Label>
              <Input key={d.noticeOn} id={field("n")} type="date" name="noticeOn" defaultValue={d.noticeOn ?? ""} />
            </div>
            <div>
              <Label htmlFor={field("d")}>Me prévenir (jours avant)</Label>
              <Input
                id={field("d")}
                type="number"
                inputMode="numeric"
                min={0}
                max={365}
                name="reminderDays"
                defaultValue={d.reminderDays}
              />
            </div>
            <div>
              <Label htmlFor={field("c")}>Montant par an, TTC (€)</Label>
              <Input
                id={field("c")}
                name="annualCost"
                inputMode="decimal"
                placeholder="1 250,00"
                defaultValue={d.annualCost?.replace(".", ",") ?? ""}
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor={field("o")}>Notes</Label>
              <textarea
                id={field("o")}
                name="notes"
                rows={3}
                maxLength={2000}
                defaultValue={d.notes ?? ""}
                className="w-full rounded-btn border border-border bg-field px-3 py-2 text-sm text-fg shadow-xs"
              />
            </div>
          </div>
        </ActionForm>
      )}
    </details>
  );
}
