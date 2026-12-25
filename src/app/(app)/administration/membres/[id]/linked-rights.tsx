"use client";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

export type RightLink = { code: string; label: string; view: string; viewLabel: string };

/**
 * Cases du réglage fin reliées (audit 360° C11-075) : décocher « Voir les stocks » décoche ce qui en dépend, cocher
 * « Gérer les stocks » coche « Voir les stocks ». Une phrase le dit ; le serveur applique la même règle.
 */
export function LinkedRights({ links, children }: { links: RightLink[]; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const follow = (e: FormEvent<HTMLDivElement>) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || input.name !== "permissions") return;
    const boxes = [...(root.current?.querySelectorAll<HTMLInputElement>('input[name="permissions"]') ?? [])];
    const box = (code: string) => boxes.find((b) => b.value === code);
    if (input.checked) {
      const link = links.find((l) => l.code === input.value);
      const view = link && box(link.view);
      if (!view || view.checked) return setNote(null);
      view.checked = true;
      return setNote(`« ${link.viewLabel} » est coché aussi : « ${link.label} » en a besoin.`);
    }
    const lost = links.filter((l) => l.view === input.value && box(l.code)?.checked);
    for (const l of lost) box(l.code)!.checked = false;
    setNote(
      lost.length
        ? `Décoché aussi, faute de « ${lost[0]!.viewLabel} » : ${lost.map((l) => `« ${l.label} »`).join(", ")}.`
        : null,
    );
  };
  return (
    <div ref={root} onChange={follow}>
      <div className="grid gap-4 lg:grid-cols-2">{children}</div>
      <p
        role="status"
        className={
          note
            ? "sticky bottom-24 z-10 mt-3 rounded-xl border border-border bg-surface p-3 text-sm text-warning shadow-xs lg:bottom-4"
            : "sr-only"
        }
        data-linked-rights
      >
        {note}
      </p>
    </div>
  );
}
