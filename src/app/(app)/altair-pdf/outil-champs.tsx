/** AltaïrPDF : réglage d'un outil et choix des pages. */
import { useState } from "react";
import { ArrowLeft, ArrowRight, CircleCheck, Copy, LayoutGrid, Trash2 } from "lucide-react";
import { pluriel } from "@/lib/format/pluriel";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { type OptionSpec } from "@/lib/pdf-engine/catalog";
import { chosenPages, togglePage } from "./page-choice";

export function OptionField({
  spec,
  value,
  onChange,
}: {
  spec: OptionSpec;
  value: string;
  onChange: (v: string) => void;
}) {
  const id = `opt-${spec.key}`;
  if (spec.type === "checkbox")
    return (
      <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-0">
        <input
          type="checkbox"
          checked={value === "1"}
          onChange={(e) => onChange(e.target.checked ? "1" : "0")}
          className="h-4 w-4"
        />
        {spec.label}
      </label>
    );
  return (
    <div>
      <Label htmlFor={id}>{spec.label}</Label>
      {spec.type === "select" ? (
        <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {spec.choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>
      ) : spec.type === "number" ? (
        <div className="flex items-center gap-2">
          <Input
            id={id}
            type="number"
            inputMode={spec.step ? "decimal" : "numeric"}
            step={spec.step}
            min={spec.min}
            max={spec.max}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          {spec.unit && <span className="text-sm text-muted">{spec.unit}</span>}
        </div>
      ) : spec.type === "password" ? (
        <Input
          id={id}
          type="password"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          data-pdf-password={spec.key}
        />
      ) : (
        <Input
          id={id}
          type="text"
          value={value}
          maxLength={spec.type === "text" ? (spec.max ?? 200) : 200}
          placeholder={spec.type === "pages" ? "1-3, 5, 8-fin" : spec.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

/** Ordre des pages par glisser-déposer : miniatures réelles, dupliquer, retirer. */
export function PageOrder({
  thumbs,
  order,
  setOrder,
  onLoad,
  busy,
  pick,
}: {
  thumbs: string[];
  order: number[] | null;
  setOrder: (o: number[]) => void;
  onLoad: () => void;
  busy: boolean;
  /** Pages à choisir en les touchant ; `null` : aperçu seul ; absent : pages à remettre dans l'ordre. */
  pick?: { value: string; onChange: (v: string) => void } | null;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  if (!order)
    return (
      <Button type="button" variant="secondary" onClick={onLoad} disabled={busy} data-pdf-thumbs>
        <LayoutGrid className="h-4 w-4" aria-hidden /> Afficher les pages
      </Button>
    );
  if (pick !== undefined) {
    const chosen = pick ? chosenPages(pick.value, order.length) : [];
    return (
      <div>
        {pick && (
          <p className="mb-2 text-sm text-muted" role="status" data-pdf-chosen>
            {chosen.length
              ? `${pluriel(chosen.length, "page choisie", "pages choisies")} sur ${order.length}`
              : "Touchez les pages à choisir, ou écrivez leurs numéros."}
          </p>
        )}
        <ol className="grid grid-cols-3 gap-3 sm:grid-cols-5 xl:grid-cols-6" data-pdf-pages>
          {order.map((p) => {
            const on = chosen.includes(p);
            const view = (
              <>
                {thumbs[p - 1] ? (
                  // eslint-disable-next-line @next/next/no-img-element -- vignette en data: URL produite par le serveur, pas d'optimisation possible
                  <img
                    src={thumbs[p - 1]}
                    alt={pick ? "" : `Page ${p}`}
                    className="mx-auto h-36 w-auto object-contain"
                  />
                ) : (
                  <span className="grid h-36 place-items-center text-muted">Page {p}</span>
                )}
                <span className="num">{p}</span>
              </>
            );
            return (
              <li key={p} className="text-center text-xs">
                {pick ? (
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-label={`Page ${p}`}
                    onClick={() => pick.onChange(togglePage(pick.value, p, order.length))}
                    className={`relative w-full rounded-btn border p-1 ${on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong"}`}
                  >
                    {view}
                    {on && (
                      <CircleCheck
                        className="absolute right-1 top-1 h-5 w-5 rounded-full bg-surface text-accent"
                        aria-hidden
                      />
                    )}
                  </button>
                ) : (
                  <div className="rounded-btn border border-border bg-surface p-1">{view}</div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    );
  }
  const moveTo = (from: number, to: number) => {
    if (from === to) return;
    const n = [...order];
    const [x] = n.splice(from, 1);
    n.splice(to, 0, x!);
    setOrder(n);
  };
  return (
    <div>
      <p className="mb-2 text-xs text-muted">
        <span className="max-lg:hidden">Glissez les pages pour changer l&apos;ordre</span>
        <span className="lg:hidden">Déplacez les pages avec les flèches</span> ({order.length} page
        {order.length > 1 ? "s" : ""}).
      </p>
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5" data-pdf-pages>
        {order.map((p, i) => (
          <li
            key={`${p}-${i}`}
            draggable
            onDragStart={(e) => {
              // Firefox ne commence pas un glissement sans contenu.
              e.dataTransfer.setData("application/x-altair-page", String(i));
              setDrag(i);
            }}
            onDragEnd={() => setDrag(null)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (drag !== null) moveTo(drag, i);
              setDrag(null);
            }}
            className={`group relative cursor-grab rounded-btn border bg-surface p-1 ${drag === i ? "opacity-50" : ""} border-border`}
          >
            {thumbs[p - 1] ? (
              // eslint-disable-next-line @next/next/no-img-element -- vignette en data: URL produite par le serveur, pas d'optimisation possible
              <img
                src={thumbs[p - 1]}
                alt={`Page ${p}`}
                className="mx-auto h-28 w-auto object-contain"
                draggable={false}
              />
            ) : (
              <div className="grid h-28 place-items-center text-xs text-muted">Page {p}</div>
            )}
            <span className="num absolute left-1 top-1.5 rounded bg-surface/90 px-1.5 text-xs font-semibold shadow-xs">
              {p}
            </span>
            <div className="mt-1 grid grid-cols-2 sm:grid-cols-4">
              {[
                {
                  label: `Avancer la page ${p}`,
                  Icon: ArrowLeft,
                  off: i === 0,
                  act: () => moveTo(i, i - 1),
                },
                {
                  label: `Reculer la page ${p}`,
                  Icon: ArrowRight,
                  off: i === order.length - 1,
                  act: () => moveTo(i, i + 1),
                },
                {
                  label: `Dupliquer la page ${p}`,
                  Icon: Copy,
                  off: false,
                  act: () => setOrder([...order.slice(0, i + 1), p, ...order.slice(i + 1)]),
                },
                {
                  label: `Retirer la page ${p}`,
                  Icon: Trash2,
                  off: order.length <= 1,
                  act: () => setOrder(order.filter((_, k) => k !== i)),
                },
              ].map(({ label, Icon: I, off, act }) => (
                <button
                  key={label}
                  type="button"
                  aria-label={label}
                  disabled={off}
                  onClick={act}
                  className="grid h-11 min-w-0 place-items-center rounded hover:bg-surface-2 disabled:opacity-30 lg:h-8"
                >
                  <I className="h-4 w-4" aria-hidden />
                </button>
              ))}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
