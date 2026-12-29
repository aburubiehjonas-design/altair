"use client";
import { MESSAGE_COUPURE, estCoupureReseau, sansCoupure, selonPanne } from "@/lib/web/coupure-reseau";
import { useActionState, useEffect, useId, useRef, useState, useTransition, type RefObject } from "react";
import { Search, X } from "lucide-react";
import { CONTACT_TRADES, TRADE_GROUPS, siretStillFits, tradeOf, tradeOnChoice } from "@/lib/administratif/directory";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { IDLE, type FormState } from "@/components/ui/action-form";
import { OpenedSince } from "@/components/ui/opened-since";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { Alert, Input, Label, Select, buttonClass } from "@/components/ui/primitives";
import { showToast } from "@/components/ui/toast";
import { archiveContactAction, findCompaniesAction, saveContactAction } from "./actions";

export interface ContactDraft {
  id: string | null;
  name: string;
  trade: string;
  contactName: string;
  phone: string;
  email: string;
  siret: string;
  addressLine: string;
  postalCode: string;
  city: string;
  note: string;
  urgent: boolean;
}
export const EMPTY_CONTACT: ContactDraft = {
  id: null,
  name: "",
  trade: "",
  contactName: "",
  phone: "",
  email: "",
  siret: "",
  addressLine: "",
  postalCode: "",
  city: "",
  note: "",
  urgent: false,
};
type Company = Awaited<ReturnType<typeof findCompaniesAction>>["rows"][number];

/** Fenêtre « Ajouter un contact » : le nom ou le SIRET remplit la fiche, il reste le téléphone. */
export function ContactDialog({
  draft,
  loadedAt,
  establishmentId,
  onClose,
}: {
  draft: ContactDraft;
  loadedAt: RefObject<number>;
  establishmentId: string;
  onClose: () => void;
}) {
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const phone = useRef<HTMLInputElement>(null);
  const [v, setV] = useState(draft);
  /** Nom auquel le SIRET appartient. */
  const [found, setFound] = useState(draft.name);
  /** Métier rempli par la société choisie, et case « En urgence » touchée à la main (toujours, sur un contact déjà noté). */
  const [filledTrade, setFilledTrade] = useState("");
  const [urgentByHand, setUrgentByHand] = useState(!!draft.id);
  const siret = v.siret && siretStillFits(v.name, found) ? v.siret : "";
  const [rows, setRows] = useState<Company[]>([]);
  const [info, setInfo] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();
  const set = (patch: Partial<ContactDraft>) => setV((x) => ({ ...x, ...patch }));
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);
  const done = (r: FormState) => {
    if (r.status === "success") {
      // Le retrait nomme les équipements à revoir : plus long à lire.
      if (r.message) showToast(r.message, "ok", r.message.length > 60 ? 10_000 : undefined);
      dialog.current?.close();
    }
    return r;
  };
  const [s, save, saving] = useActionState(
    async (p: FormState, f: FormData) => done(await sansCoupure(saveContactAction, { uneFois: true })(p, f)),
    IDLE,
  );
  const [a, archive, archiving] = useActionState(
    async (p: FormState, f: FormData) => done(await sansCoupure(archiveContactAction)(p, f)),
    IDLE,
  );
  const submit = useKeptSubmit(s, save);
  const submitArchive = useKeptSubmit(a, archive);
  const find = () =>
    startSearch(async () => {
      const r = await findCompaniesAction(v.name).catch((e: unknown) => {
        if (estCoupureReseau(e)) return { rows: [], error: selonPanne(e, MESSAGE_COUPURE) };
        throw e;
      });
      setRows(r.rows);
      setInfo(r.error ?? (r.rows.length ? null : "Aucune société à ce nom : remplissez la fiche à la main."));
    });
  const choose = (c: Company) => {
    const next = tradeOnChoice(v, c.trade, { filledTrade, urgent: urgentByHand });
    if (next.trade !== v.trade) setFilledTrade(next.trade);
    set({
      name: c.name,
      siret: c.siret,
      addressLine: c.addressLine ?? "",
      postalCode: c.postalCode ?? "",
      city: c.city ?? "",
      ...next,
    });
    setFound(c.name);
    setRows([]);
    setInfo("Fiche remplie avec l'annuaire public des entreprises. Il reste le téléphone.");
    phone.current?.focus();
  };
  const id = (k: string) => `${uid}-${k}`;
  const text = (k: keyof ContactDraft, label: string, props: React.ComponentProps<"input"> = {}) => (
    <div>
      <Label htmlFor={id(k)}>{label}</Label>
      <Input id={id(k)} name={k} value={String(v[k])} onChange={(e) => set({ [k]: e.target.value })} {...props} />
    </div>
  );
  return (
    <dialog
      ref={dialog}
      aria-label={v.id ? "Modifier le contact" : "Ajouter un contact"}
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current?.close()}
      className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30"
      data-contact-dialog
    >
      <div className="flex items-center justify-between border-b border-border px-5 py-4">
        <h2 className="text-lg font-semibold">{v.id ? "Modifier le contact" : "Ajouter un contact"}</h2>
        <button
          type="button"
          onClick={() => dialog.current?.close()}
          aria-label="Fermer"
          className="grid h-11 w-11 place-items-center rounded-full hover:bg-surface-2"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <div className="max-h-[75vh] overflow-y-auto px-5 py-4">
        <form onSubmit={submit} className="space-y-4">
          <input type="hidden" name="establishmentId" value={establishmentId} />
          <input type="hidden" name="id" value={v.id ?? ""} />
          <input type="hidden" name="siret" value={siret} />
          {v.id && <OpenedSince loadedAt={loadedAt} />}
          <div>
            <Label htmlFor={id("name")} required>
              Société (nom ou SIRET)
            </Label>
            <div className="flex gap-2">
              <Input
                id={id("name")}
                name="name"
                value={v.name}
                required
                autoComplete="off"
                onChange={(e) => set({ name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || siret) return;
                  e.preventDefault();
                  find();
                }}
              />
              <button
                type="button"
                onClick={find}
                disabled={searching || v.name.trim().length < 3}
                className={buttonClass("secondary", "md") + " shrink-0 gap-2 pointer-coarse:h-12"}
              >
                <Search className="h-4 w-4" aria-hidden />
                {searching ? "Recherche…" : "Remplir"}
              </button>
            </div>
            <div aria-live="polite">{info && <p className="mt-1.5 text-xs text-muted">{info}</p>}</div>
            {rows.length > 0 && (
              <ul className="mt-2 divide-y divide-border rounded-xl border border-border" data-company-results>
                {rows.map((c) => (
                  <li key={c.siret}>
                    <button
                      type="button"
                      onClick={() => choose(c)}
                      className="block min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-surface-2"
                    >
                      <span className="block font-semibold">{c.name}</span>
                      <span className="block text-xs text-muted">
                        {[c.addressLine, [c.postalCode, c.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor={id("trade")} required>
                Pour
              </Label>
              <Select
                id={id("trade")}
                name="trade"
                required
                value={v.trade}
                onChange={(e) => {
                  setFilledTrade("");
                  set({ trade: e.target.value, ...(urgentByHand ? {} : { urgent: tradeOf(e.target.value).urgent }) });
                }}
              >
                <option value="">Choisir…</option>
                {TRADE_GROUPS.map((g) => (
                  <optgroup key={g.code} label={g.label}>
                    {CONTACT_TRADES.filter((t) => t.group === g.code).map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor={id("phone")}>Téléphone</Label>
              <Input
                ref={phone}
                id={id("phone")}
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                value={v.phone}
                onChange={(e) => set({ phone: e.target.value })}
              />
            </div>
            {text("contactName", "Interlocuteur", { autoComplete: "off" })}
            {text("email", "E-mail", { type: "email", autoComplete: "off" })}
          </div>
          {text("note", "Note (contrat, horaires, numéro de client)", { maxLength: 200 })}
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              name="urgent"
              checked={v.urgent}
              onChange={(e) => {
                setUrgentByHand(true);
                set({ urgent: e.target.checked });
              }}
              className="h-5 w-5 accent-[var(--accent)]"
            />
            Afficher dans « En urgence » et sur la fiche à imprimer
          </label>
          <details open={!!v.addressLine}>
            <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">
              Adresse{siret && " et SIRET"}
            </summary>
            {siret && <p className="text-sm text-muted">SIRET {siret}</p>}
            <div className="mt-2 grid gap-4 sm:grid-cols-[1fr_7rem_10rem]">
              {text("addressLine", "Rue")}
              {text("postalCode", "Code postal", { inputMode: "numeric" })}
              {text("city", "Ville")}
            </div>
          </details>
          <button type="submit" disabled={saving} className={buttonClass("primary", "md") + " h-11 w-full"}>
            {saving ? "Enregistrement…" : v.id ? "Enregistrer" : "Ajouter à l'annuaire"}
          </button>
          <div aria-live="polite">{s.status === "error" && <Alert tone="danger" title={s.message ?? ""} />}</div>
        </form>
        {v.id && (
          <form
            onSubmit={(e) => confirmSubmit(e, `Retirer « ${draft.name} » de l'annuaire ?`, submitArchive)}
            className="mt-2 text-center"
          >
            <input type="hidden" name="id" value={v.id} />
            <button
              type="submit"
              disabled={archiving}
              className="inline-flex min-h-11 items-center px-3 text-sm font-semibold text-muted hover:text-danger"
            >
              Retirer de l&apos;annuaire
            </button>
            <div aria-live="polite">{a.status === "error" && <Alert tone="danger" title={a.message ?? ""} />}</div>
          </form>
        )}
      </div>
    </dialog>
  );
}
