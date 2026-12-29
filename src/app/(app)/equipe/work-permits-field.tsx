"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, ChevronUp, FileBadge, Plus, Search, Trash2 } from "lucide-react";
import { Input, Label } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { VLS_TS_NOTE, searchWorkPermitTypes, workPermitType, type WorkPermit } from "@/lib/team/work-permits";

const EMPTY: WorkPermit = {
  type: null,
  number: null,
  validFrom: null,
  expiry: null,
  authorizationDate: null,
  pending: false,
};
const fr = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");

/** Liste déroulante avec recherche (« Sélectionnez une option… »), au clavier comme au doigt. */
function PermitTypeSelect({
  id,
  value,
  onChange,
  invalid,
}: {
  id: string;
  value: string | null;
  onChange: (v: string) => void;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listId = useId();
  const results = searchWorkPermitTypes(q);
  // Un intitulé ancien ou saisi avant la liste reste affiché tel quel, choisissable à nouveau.
  const options = value && !workPermitType(value) && !q ? [{ label: value }, ...results] : results;

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const pick = (label: string) => {
    onChange(label);
    setOpen(false);
    setQ("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (options[active]) pick(options[active]!.label);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div ref={box} className="relative" data-permit-type>
      <button
        type="button"
        id={id}
        role="combobox"
        aria-haspopup="listbox"
        aria-controls={listId}
        aria-expanded={open}
        aria-invalid={invalid}
        onClick={() => {
          setOpen((o) => !o);
          setActive(0);
        }}
        className={cn(
          "flex min-h-10 w-full items-center justify-between gap-2 rounded-lg border bg-surface px-3 py-2 text-left text-sm transition-colors",
          invalid ? "border-danger" : "border-border hover:border-border-strong",
          open && "border-accent ring-2 ring-accent/15",
        )}
      >
        <span className={cn("min-w-0", value ? "text-fg" : "text-muted")}>{value || "Sélectionnez une option…"}</span>
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 text-muted transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>
      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1 overflow-hidden rounded-xl border border-border bg-surface shadow-lg">
          <div className="relative border-b border-border p-2">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <Input
              ref={search}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKey}
              placeholder="Rechercher"
              className="pl-8"
              role="combobox"
              aria-controls={listId}
              aria-expanded
              aria-autocomplete="list"
              aria-label="Rechercher un type de document"
              aria-activedescendant={options[active] ? `${listId}-${active}` : undefined}
            />
          </div>
          <ul id={listId} role="listbox" aria-label="Types de document" className="max-h-64 overflow-auto py-1">
            {options.map((o, i) => (
              <li key={o.label} id={`${listId}-${i}`} role="option" aria-selected={o.label === value}>
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(o.label)}
                  onMouseEnter={() => setActive(i)}
                  className={cn(
                    "block w-full px-3 py-2 text-left text-sm touch-manipulation",
                    i === active && "bg-surface-2",
                    o.label === value ? "font-semibold text-accent" : "text-fg",
                  )}
                >
                  {o.label}
                </button>
              </li>
            ))}
            {options.length === 0 && (
              <li className="px-3 py-2 text-sm text-muted">
                Aucun document ne correspond. Choisissez « Autre document autorisant à travailler ».
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

function Row({
  label,
  htmlFor,
  children,
  hint,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="grid gap-1.5 border-b border-border/70 py-3 last:border-b-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:items-center sm:gap-4">
      <div>
        <Label htmlFor={htmlFor}>{label}</Label>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * Autorisations de travail (v0.326) : une carte par document (titre de séjour, récépissé…), autant que nécessaire.
 * La liste part dans un champ caché `workPermits` (JSON) ; le serveur la vérifie et en déduit l'autorisation en cours.
 */
export function WorkPermitsField({ initial, errors }: { initial: WorkPermit[]; errors: Record<string, string> }) {
  const [list, setList] = useState<WorkPermit[]>(initial);
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const base = useId();
  const set = (i: number, patch: Partial<WorkPermit>) =>
    setList((l) => l.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const err = (i: number, k: keyof WorkPermit) => errors[`workPermits.${i}.${k}`];

  return (
    <div className="space-y-3 sm:col-span-2" data-work-permits>
      <input type="hidden" name="workPermits" value={JSON.stringify(list)} />
      <p className="text-xs text-muted">
        Pour un salarié étranger hors UE : titre de séjour, visa ou récépissé. Ajoutez chaque document reçu (l'ancien et
        le nouveau titre, par exemple).
      </p>
      {list.map((p, i) => {
        const id = `${base}-${i}`;
        const expanded = openIdx === i || !p.type || Object.keys(errors).some((k) => k.startsWith(`workPermits.${i}.`));
        const hint = workPermitType(p.type)?.hint;
        const title = p.number ? `N° ${p.number}` : (p.type ?? "Nouvelle autorisation de travail");
        const dates = [fr(p.validFrom), fr(p.expiry)].filter(Boolean).join(" - ");
        return (
          <div key={i} className="rounded-xl border border-border bg-surface" data-work-permit>
            <button
              type="button"
              onClick={() => setOpenIdx(expanded && p.type ? null : i)}
              aria-expanded={expanded}
              className="flex w-full items-center gap-3 px-4 py-3 text-left"
            >
              <span
                aria-hidden
                className="grid h-10 w-9 shrink-0 place-items-center rounded-btn bg-accent-soft text-accent"
              >
                <FileBadge className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-fg">{title}</span>
                <span className="block truncate text-xs text-muted">
                  {p.pending ? "Pas encore reçue" : dates || (p.number ? p.type : "-")}
                </span>
              </span>
              {expanded ? (
                <ChevronUp className="h-4 w-4 text-muted" aria-hidden />
              ) : (
                <ChevronDown className="h-4 w-4 text-muted" aria-hidden />
              )}
            </button>
            {expanded && (
              <div className="border-t border-border px-4 pb-3">
                <Row label="Type de document" htmlFor={`${id}-type`} hint={VLS_TS_NOTE}>
                  <PermitTypeSelect
                    id={`${id}-type`}
                    value={p.type}
                    onChange={(v) => set(i, { type: v })}
                    invalid={!!err(i, "type")}
                  />
                  {hint && <p className="mt-1 text-xs text-warning">{hint}</p>}
                  {err(i, "type") && <p className="mt-1 text-xs text-danger">{err(i, "type")}</p>}
                </Row>
                <Row label="Numéro du document" htmlFor={`${id}-number`}>
                  <Input
                    id={`${id}-number`}
                    value={p.number ?? ""}
                    autoComplete="off"
                    maxLength={40}
                    onChange={(e) => set(i, { number: e.target.value || null })}
                  />
                </Row>
                <Row label="Date de début de validité" htmlFor={`${id}-from`}>
                  <Input
                    id={`${id}-from`}
                    type="date"
                    value={p.validFrom ?? ""}
                    aria-invalid={!!err(i, "validFrom")}
                    onChange={(e) => set(i, { validFrom: e.target.value || null })}
                  />
                  {err(i, "validFrom") && <p className="mt-1 text-xs text-danger">{err(i, "validFrom")}</p>}
                </Row>
                <Row label="Date d'expiration" htmlFor={`${id}-exp`}>
                  <Input
                    id={`${id}-exp`}
                    type="date"
                    value={p.expiry ?? ""}
                    aria-invalid={!!err(i, "expiry")}
                    onChange={(e) => set(i, { expiry: e.target.value || null })}
                  />
                  {err(i, "expiry") && <p className="mt-1 text-xs text-danger">{err(i, "expiry")}</p>}
                </Row>
                <Row label="Date d'autorisation de travail" htmlFor={`${id}-auth`}>
                  <Input
                    id={`${id}-auth`}
                    type="date"
                    value={p.authorizationDate ?? ""}
                    aria-invalid={!!err(i, "authorizationDate")}
                    onChange={(e) => set(i, { authorizationDate: e.target.value || null })}
                  />
                  {err(i, "authorizationDate") && (
                    <p className="mt-1 text-xs text-danger">{err(i, "authorizationDate")}</p>
                  )}
                </Row>
                <Row label="L'autorisation n'a pas encore été reçue" htmlFor={`${id}-pending`}>
                  <button
                    type="button"
                    id={`${id}-pending`}
                    role="switch"
                    aria-checked={p.pending}
                    onClick={() => set(i, { pending: !p.pending })}
                    className={cn(
                      "relative h-6 w-11 shrink-0 rounded-full transition-colors",
                      p.pending ? "bg-accent" : "bg-border-strong",
                    )}
                  >
                    <span
                      className={cn(
                        "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all",
                        p.pending ? "right-0.5" : "left-0.5",
                      )}
                    />
                  </button>
                </Row>
                <button
                  type="button"
                  onClick={() => {
                    setList((l) => l.filter((_, j) => j !== i));
                    setOpenIdx(null);
                  }}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger/15"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden /> Supprimer ce document
                </button>
              </div>
            )}
          </div>
        );
      })}
      {list.length < 10 && (
        <button
          type="button"
          onClick={() => {
            setList((l) => [...l, { ...EMPTY }]);
            setOpenIdx(list.length);
          }}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline"
          data-add-permit
        >
          <Plus className="h-4 w-4" aria-hidden /> Ajouter une autorisation de travail
        </button>
      )}
    </div>
  );
}
