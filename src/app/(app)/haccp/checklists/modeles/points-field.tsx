"use client";
import { Camera, Check } from "lucide-react";
import { useState } from "react";
import { Label } from "@/components/ui/primitives";
import { lirePoints } from "@/lib/haccp/points-controle";
import { pluriel } from "@/lib/format/pluriel";

/** Points de contrôle, un par ligne, avec à côté ce que l'équipe verra au moment du contrôle. */
export function PointsField({ initial }: { initial: string }) {
  const [texte, setTexte] = useState(initial);
  const points = lirePoints(texte);
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 xl:gap-6">
      <div>
        <Label htmlFor="cl-items" required>
          Points de contrôle (un par ligne)
        </Label>
        <textarea
          id="cl-items"
          name="items"
          required
          rows={10}
          defaultValue={initial}
          onChange={(e) => setTexte(e.target.value)}
          placeholder={"Mains lavées, tenue propre\nTempératures relevées\nAlarme activée [photo]"}
          className="w-full rounded-btn border border-border bg-field p-3 text-sm text-fg shadow-xs placeholder:text-muted"
        />
        <p className="mt-1 text-xs text-muted">
          Ajoutez «&nbsp;[photo]&nbsp;» à la fin d&apos;un point pour exiger une photo de preuve (prise avec le
          téléphone au moment du contrôle).
        </p>
      </div>
      <div data-points-apercu>
        <p className="mb-1.5 text-sm font-medium text-fg">
          Ce que l&apos;équipe verra{points.length > 0 && ` (${pluriel(points.length, "point", "points")})`}
        </p>
        {points.length ? (
          <ol className="divide-y divide-border rounded-xl border border-border bg-surface-2/60 px-3 text-sm text-fg">
            {points.map((p, i) => (
              <li key={i} className="flex items-center gap-2.5 py-2.5">
                <Check className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1 wrap-anywhere">{p.label}</span>
                {p.photo && (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent">
                    <Camera className="h-4 w-4" aria-hidden />
                    Photo exigée
                  </span>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted">
            Les points s&apos;affichent ici pendant que vous écrivez.
          </p>
        )}
      </div>
    </div>
  );
}
