"use client";
import { useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { Alert, Label, Select } from "@/components/ui/primitives";
import { PostFields, type PostFieldValues } from "../post-fields";

export type PostEstablishment = {
  id: string;
  name: string;
  ctaType: string | null;
  ctaUrl: string | null;
  /** Ce qui empêche l'envoi pour cet établissement ; null si tout est prêt. */
  notReady: { text: string; tone: "demo" | "warning" } | null;
};

/**
 * Établissement d'une nouvelle actualité : le bouton « Réserver » et l'avertissement suivent le choix. Le lien de
 * réservation du premier restaurant restait sur l'actualité du second (audit 360°, chantier 21, tour 18).
 */
export function EstablishmentPost({
  establishments,
  selected,
  v,
}: {
  establishments: PostEstablishment[];
  selected: string;
  v: Omit<PostFieldValues, "ctaType" | "ctaUrl">;
}) {
  const [id, setId] = useState(selected);
  // Restaurant changé dans l'en-tête : la page n'est pas rechargée, le formulaire suit (audit 360°, C11-087).
  if (useChanged(selected)) setId(selected);
  const est = establishments.find((e) => e.id === id) ?? establishments[0]!;
  return (
    <>
      {est.notReady && <Alert tone={est.notReady.tone} title={est.notReady.text} />}
      <div>
        <Label htmlFor="establishmentId" required>
          Établissement
        </Label>
        <Select id="establishmentId" name="establishmentId" value={est.id} onChange={(e) => setId(e.target.value)}>
          {establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      </div>
      <PostFields
        v={{ ...v, ctaType: est.ctaType, ctaUrl: est.ctaUrl }}
        otherLinks={establishments.flatMap((e) => (e.ctaUrl ? [e.ctaUrl] : []))}
      />
    </>
  );
}
