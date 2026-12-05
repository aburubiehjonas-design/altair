/** Tablette ou téléphone HACCP : nom de l'appareil et établissement, en haut de l'écran (ouverture directe, v0.195). */
export function OperatorBar({ name, establishment }: { name: string; establishment: string }) {
  return (
    <div className="min-w-0 text-right">
      <p className="truncate text-sm font-semibold">{name}</p>
      <p className="truncate text-[11px] text-muted">{establishment}</p>
    </div>
  );
}
