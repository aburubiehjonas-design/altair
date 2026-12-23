"use client";
import { useActionState } from "react";
import { groupAction, type GroupState } from "../actions";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const KINDS = [
  { code: "groupe", label: "Repas de groupe" },
  { code: "privatisation", label: "Privatisation" },
  { code: "seminaire", label: "Séminaire / repas d'affaires" },
  { code: "mariage", label: "Mariage / fête familiale" },
  { code: "traiteur", label: "Traiteur / à emporter" },
  { code: "autre", label: "Autre" },
];

type PublicMenu = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  perPerson: string;
  minGuests: number | null;
  maxGuests: number | null;
  availableFrom: string | null;
  availableTo: string | null;
};
const fr = (d: string) => d.split("-").reverse().join("/");
const euro = (v: string) => `${v.replace(".", ",")} €`;
function menuHint(m: PublicMenu) {
  const parts = [`${euro(m.perPerson)} TTC / pers.`];
  if (m.availableFrom && m.availableTo)
    parts.push(
      m.availableFrom === m.availableTo
        ? `le ${fr(m.availableFrom)}`
        : `du ${fr(m.availableFrom)} au ${fr(m.availableTo)}`,
    );
  if (m.minGuests || m.maxGuests) parts.push(`${m.minGuests ?? 1} à ${m.maxGuests ?? "∞"} pers.`);
  return parts.join(" · ");
}

export function GroupRequest({
  token,
  info,
}: {
  token: string;
  info: { restaurant: string; firstDay: string; lastDay: string; menus: PublicMenu[] };
}) {
  const [state, action, pending] = useActionState<GroupState, FormData>(sansCoupure(groupAction), {
    status: "idle",
    message: null,
  });
  const actionSubmit = useKeptSubmit(state, action);
  if (state.status === "done")
    return (
      <div role="status" className="space-y-2 text-sm" data-group-done>
        <p className="text-base font-semibold">Demande envoyée</p>
        <p className="text-muted">Merci ! {info.restaurant} revient vers vous très vite avec une proposition.</p>
      </div>
    );
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-3">
      <input type="hidden" name="token" value={token} />
      <div aria-hidden className="absolute -left-[9999px]">
        <label>
          Site web
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <div>
        <Label htmlFor="gr-kind" required>
          Type d&apos;événement
        </Label>
        <Select id="gr-kind" name="eventKind" defaultValue="groupe">
          {KINDS.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="gr-date">Date souhaitée</Label>
          <Input id="gr-date" name="eventDate" type="date" min={info.firstDay} max={info.lastDay} />
        </div>
        <div>
          <Label htmlFor="gr-guests" required>
            Personnes
          </Label>
          <Input id="gr-guests" name="guests" type="number" inputMode="numeric" min={1} max={5000} required />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="gr-name" required>
            Nom
          </Label>
          <Input id="gr-name" name="contactName" required autoComplete="name" />
        </div>
        <div>
          <Label htmlFor="gr-company">Société</Label>
          <Input id="gr-company" name="company" autoComplete="organization" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="gr-phone">Téléphone</Label>
          <Input id="gr-phone" name="phone" type="tel" autoComplete="tel" />
        </div>
        <div>
          <Label htmlFor="gr-email">E-mail</Label>
          <Input id="gr-email" name="email" type="email" autoComplete="email" />
        </div>
      </div>
      <p className="text-xs text-muted">Un téléphone ou un e-mail suffit.</p>
      {info.menus.length > 0 && (
        <fieldset className="space-y-2" data-group-menus>
          <legend className="mb-1.5 text-meta font-medium text-fg">Menu souhaité</legend>
          <label className="flex items-start gap-2 rounded-xl border border-border bg-surface-2/60 p-3 text-sm">
            <input type="radio" name="menuId" value="" defaultChecked className="mt-1" />
            Sans préférence : le restaurant vous propose un menu
          </label>
          {info.menus.map((m) => (
            <label
              key={m.id}
              className="flex items-start gap-2 rounded-xl border border-border bg-surface-2/60 p-3 text-sm"
            >
              <input type="radio" name="menuId" value={m.id} className="mt-1" />
              <span>
                <span className="font-medium">{m.name}</span>
                <span className="block text-xs text-muted">{menuHint(m)}</span>
                {m.description && <span className="block whitespace-pre-line text-xs">{m.description}</span>}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <div>
        <Label htmlFor="gr-msg">Votre projet</Label>
        <textarea
          id="gr-msg"
          name="message"
          maxLength={2000}
          rows={4}
          placeholder="Horaire, budget par personne, menu, besoins particuliers…"
          className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-base lg:text-sm"
        />
      </div>
      <p className="text-xs text-muted">
        Vos coordonnées servent uniquement à répondre à cette demande avec {info.restaurant}. Aucune publicité sans
        votre accord.
      </p>
      {state.status === "error" && (
        <p role="alert" className="rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm text-danger">
          {state.message}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Envoi…" : "Envoyer ma demande"}
      </Button>
    </form>
  );
}
