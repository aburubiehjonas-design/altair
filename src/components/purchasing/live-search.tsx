"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * Recherche au fil de la frappe (demande du porteur, 14/12/2026) : comme Commander, chaque lettre tapée filtre la liste
 * (« B », puis « Bi »…) sans touche Entrée. La page serveur filtre par début de mot (`searchRank`).
 */
export function LiveSearchInput({
  placeholder,
  className,
  label,
}: {
  placeholder: string;
  className?: string;
  label: string;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [value, setValue] = useState(params.get("q") ?? "");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  // Lien qui change la recherche (ex. « 3 offres ») : la case suit l'adresse quand on n'est pas en train d'y taper.
  const input = useRef<HTMLInputElement>(null);
  const urlQ = params.get("q") ?? "";
  useEffect(() => {
    if (document.activeElement !== input.current) setValue(urlQ);
  }, [urlQ]);
  const push = (v: string) => {
    const u = new URLSearchParams(params.toString());
    if (v.trim()) u.set("q", v);
    else u.delete("q");
    u.delete("page");
    const qs = u.toString();
    router.replace(qs ? `${path}?${qs}` : path, { scroll: false });
  };
  return (
    <input
      ref={input}
      name="q"
      value={value}
      aria-label={label}
      placeholder={placeholder}
      className={className}
      autoComplete="off"
      data-live-search
      onChange={(e) => {
        const v = e.target.value;
        setValue(v);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => push(v), 150);
      }}
    />
  );
}
