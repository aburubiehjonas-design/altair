"use client";
import { useActionState, useEffect, useState, useTransition } from "react";
import { bookAction, timesAction, type BookState } from "./actions";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";

type Info = { restaurant: string; maxCovers: number; firstDay: string; lastDay: string; autoConfirm: boolean };
const frDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export function PublicBooking({ token, info, via = null }: { token: string; info: Info; via?: string | null }) {
  const [day, setDay] = useState(info.firstDay);
  const [covers, setCovers] = useState(2);
  const [times, setTimes] = useState<{ time: string; service: string }[] | null>(null);
  const [time, setTime] = useState("");
  const [loading, start] = useTransition();
  const [state, action, pending] = useActionState<BookState, FormData>(bookAction, { status: "idle", message: null });
  const actionSubmit = useKeptSubmit(state, action);
  useEffect(() => {
    setTime("");
    start(async () => setTimes(await timesAction(token, day, covers)));
  }, [token, day, covers]);
  if (state.status === "done") return (
    <div role="status" className="space-y-2 text-sm" data-booking-done>
      <p className="text-base font-semibold">{state.confirmed ? "Réservation confirmée" : "Demande envoyée"}</p>
      <p>{covers} personne{covers > 1 ? "s" : ""}, {frDay(day)} à {time.replace(":", " h ")}.</p>
      <p className="text-muted">{state.confirmed ? "À bientôt ! Une confirmation vous est envoyée par e-mail si vous l'avez indiqué." : "Le restaurant vous confirme votre table très vite (par téléphone ou par e-mail)."}</p>
    </div>
  );
  const services = [...new Set((times ?? []).map((t) => t.service))];
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      {via && <input type="hidden" name="via" value={via} />}
      <input type="hidden" name="day" value={day} /><input type="hidden" name="covers" value={covers} /><input type="hidden" name="time" value={time} />
      <div aria-hidden className="absolute -left-[9999px]"><label>Site web<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="bk-day" required>Date</Label><Input id="bk-day" type="date" min={info.firstDay} max={info.lastDay} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} required /></div>
        <div><Label htmlFor="bk-covers" required>Personnes</Label>
          <Select id="bk-covers" value={covers} onChange={(e) => setCovers(Number(e.target.value))}>{Array.from({ length: info.maxCovers }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}</Select></div>
      </div>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium text-fg">Heure</legend>
        {loading || times === null ? <p className="text-sm text-muted">Recherche des disponibilités…</p>
          : !times.length ? <p className="text-sm text-muted" data-no-times>Aucune disponibilité ce jour-là pour {covers} personne{covers > 1 ? "s" : ""}. Essayez une autre date ou appelez le restaurant.</p>
          : services.map((sv) => (
            <div key={sv} className="mb-2"><p className="mb-1 text-xs text-muted">{sv}</p>
              <div className="flex flex-wrap gap-2">{times.filter((t) => t.service === sv).map((t) => (
                <button key={t.time} type="button" onClick={() => setTime(t.time)} aria-pressed={time === t.time} data-time={t.time}
                  className={`num h-11 min-w-16 rounded-[10px] border px-3 text-sm font-semibold ${time === t.time ? "border-accent bg-accent text-white shadow-accent" : "border-border bg-surface shadow-xs hover:border-accent"}`}>{t.time.replace(":", " h ")}</button>
              ))}</div></div>
          ))}
      </fieldset>
      {time && (
        <div className="space-y-3 border-t border-border pt-4">
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="bk-name" required>Nom</Label><Input id="bk-name" name="name" required autoComplete="family-name" /></div>
            <div><Label htmlFor="bk-first">Prénom</Label><Input id="bk-first" name="firstName" autoComplete="given-name" /></div>
          </div>
          <div><Label htmlFor="bk-phone" required>Téléphone</Label><Input id="bk-phone" name="phone" type="tel" required autoComplete="tel" /></div>
          <div><Label htmlFor="bk-email">E-mail (pour recevoir la confirmation)</Label><Input id="bk-email" name="email" type="email" autoComplete="email" /></div>
          <div><Label htmlFor="bk-req">Une demande particulière ?</Label><Input id="bk-req" name="request" maxLength={300} placeholder="Anniversaire, chaise haute…" /></div>
          <div><Label htmlFor="bk-allergies">Allergies ou régime (facultatif)</Label><Input id="bk-allergies" name="allergies" maxLength={200} placeholder="Ex. arachide, sans gluten" />
            <label className="mt-1 flex items-start gap-2 text-[11px] text-muted"><input type="checkbox" name="allergiesConsent" value="1" className="mt-0.5 h-4 w-4 shrink-0" data-booking-allergies-consent />
              <span>J&apos;accepte que {info.restaurant} connaisse ces allergies pour préparer mon repas (donnée de santé). Sans cette case, ne les indiquez pas ici : dites-les sur place.</span></label></div>
          <p className="text-[11px] text-muted">Vos coordonnées servent uniquement à gérer cette réservation avec {info.restaurant}. Aucune publicité sans votre accord. <a href={`/reserver/${token}/confidentialite`} className="underline" data-booking-notice-link>Vos données et vos droits</a></p>
          {state.status === "error" && <p role="alert" className="rounded-[14px] border border-danger/25 bg-danger/8 px-4 py-3 text-sm text-danger">{state.message}</p>}
          <Button type="submit" className="w-full" disabled={pending}>{pending ? "Envoi…" : info.autoConfirm ? `Réserver pour ${covers} à ${time.replace(":", " h ")}` : `Demander une table pour ${covers} à ${time.replace(":", " h ")}`}</Button>
        </div>
      )}
    </form>
  );
}
