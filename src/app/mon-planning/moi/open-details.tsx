"use client";
import { useState, type ComponentProps } from "react";

/** `<details>` ouvert ou fermé au premier affichage, puis laissé à la personne : la confirmation d'un envoi reste visible. */
export function OpenDetails({ initial, ...props }: { initial: boolean } & ComponentProps<"details">) {
  const [open, setOpen] = useState(initial);
  return <details {...props} open={open} onToggle={(e) => setOpen(e.currentTarget.open)} />;
}
