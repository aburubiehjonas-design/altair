"use client";
import { useState } from "react";
import { Input, Label } from "@/components/ui/primitives";
import { parisTime } from "@/lib/ops/rules";
import { useNowSecond } from "@/lib/react/use-client-value";
import { jourParis } from "@/lib/format/date-heure";

/**
 * Date et heure de la livraison : l'heure qu'il est, à la minute, tant que personne ne les change. Avant, l'heure était celle
 * de l'ouverture de la page, ramenée au quart d'heure : une réception pouvait précéder sa commande, et une page restée
 * ouverte sur la tablette inscrivait une heure fausse au registre HACCP.
 */
export function ReceptionMoment({ today, deliveryNoteNumber }: { today: string; deliveryNoteNumber?: string | null }) {
  const now = useNowSecond();
  const [chosenDate, setDate] = useState<string | null>(null);
  const [chosenTime, setTime] = useState<string | null>(null);
  const clock = now === null ? null : new Date(now);
  // Page ouverte la veille : le jour avance aussi.
  const current = clock && jourParis(clock) > today ? jourParis(clock) : today;
  const date = chosenDate ?? current;
  const time = chosenTime ?? (clock ? parisTime(clock) : "");
  return (
    <details className="rounded-xl border border-border px-4 py-2 text-sm" data-reception-details>
      <summary className="cursor-pointer py-1 font-medium text-muted">
        Reçue {date === current || !date ? "aujourd'hui" : `le ${date.split("-").reverse().join("/")}`}
        {time && ` à ${time}`}
        {deliveryNoteNumber ? ` · BL ${deliveryNoteNumber}` : ""} · modifier
      </summary>
      <div className="mt-2 grid gap-4 pb-2 sm:grid-cols-4">
        <div>
          <Label htmlFor="r-date" required>
            Date de réception
          </Label>
          <Input
            id="r-date"
            type="date"
            name="receivedDate"
            value={date}
            max={current}
            required
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="r-time">Heure</Label>
          <Input id="r-time" type="time" name="receivedTime" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="r-bl">N° de bon de livraison</Label>
          <Input id="r-bl" name="deliveryNoteNumber" defaultValue={deliveryNoteNumber ?? undefined} maxLength={60} />
        </div>
        <div>
          <Label htmlFor="r-comment">Commentaire</Label>
          <Input id="r-comment" name="comment" />
        </div>
      </div>
    </details>
  );
}
