"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ComponentProps } from "react";
import { resteIci } from "@/lib/web/establishment-choice";

/** Adresse gardée sur le restaurant de la page ouverte (« ?e= »). */
export function useResteIci() {
  const e = useSearchParams().get("e");
  return (href: string) => resteIci(href, e);
}

/** Lien qui reste sur le restaurant de la page ouverte (C11-099). */
export function LienIci({ href, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  return <Link href={useResteIci()(href)} {...props} />;
}
