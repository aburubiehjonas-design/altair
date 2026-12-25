"use client";

/** « Tout cocher » pour les cases d'un même formulaire (`name`) : un second appui les décoche toutes. */
export function CheckAll({ name, className }: { name: string; className?: string }) {
  return (
    <button
      type="button"
      className={className ?? "min-h-10 text-sm font-medium text-accent hover:underline pointer-coarse:min-h-12"}
      onClick={(e) => {
        const boxes = [
          ...(e.currentTarget.form?.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ?? []),
        ].filter((b) => b.name === name && !b.disabled);
        const on = boxes.some((b) => !b.checked);
        for (const b of boxes) b.checked = on;
      }}
    >
      Tout cocher ou décocher
    </button>
  );
}
