"use client";
import { deNom } from "@/lib/format/lieu";
import { useEffect, useRef, useState } from "react";
import type { Section } from "@/lib/billing/contract";
import type { Offer } from "@/lib/services/billing/subscription";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/primitives";
import { changeIbanAction, changeInvoiceContactAction, subscribeAction } from "./actions";

const group4 = (s: string) =>
  s
    .replace(/[^0-9a-z]/gi, "")
    .toUpperCase()
    .slice(0, 34)
    .replace(/(.{4})(?=.)/g, "$1 ");

/** IBAN écrit par groupes de quatre, comme sur un RIB ; jamais gardé par le navigateur. */
function IbanField({ id, required, placeholder }: { id: string; required: boolean; placeholder?: string }) {
  const [v, setV] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // Compte changé : le formulaire se vide, ce champ aussi.
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const onReset = () => setV("");
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);
  return (
    <Input
      ref={input}
      id={id}
      name="iban"
      value={v}
      onChange={(e) => setV(group4(e.target.value))}
      required={required}
      placeholder={placeholder ?? "FR76 0000 0000 0000 0000 0000 000"}
      autoComplete="off"
      autoCapitalize="characters"
      autoCorrect="off"
      spellCheck={false}
      maxLength={42}
      className="num h-12 text-base"
      data-iban
    />
  );
}

const field = (label: string, name: string, value: string, extra: React.ComponentProps<"input"> = {}, form = "abo") => (
  <div>
    <Label htmlFor={`${form}-${name}`}>{label}</Label>
    <Input id={`${form}-${name}`} name={name} defaultValue={value} required {...extra} />
  </div>
);
type Contact = { email: string; address: string; postalCode: string; city: string };
/** E-mail et adresse écrits sur les factures : les mêmes champs à la signature et ensuite. */
const contactFields = (d: Contact, form = "abo") => (
  <>
    {field("E-mail qui reçoit les factures", "email", d.email, { type: "email", maxLength: 200 }, form)}
    <div className="sm:col-span-2">
      {field("Adresse de la société", "address", d.address, { maxLength: 120 }, form)}
    </div>
    {field("Code postal", "postalCode", d.postalCode, { inputMode: "numeric", maxLength: 6 }, form)}
    {field("Ville", "city", d.city, { maxLength: 80 }, form)}
  </>
);

export function Contract({ sections }: { sections: Section[] }) {
  return (
    <details className="rounded-tile border border-border" data-contrat>
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">
        Lire les conditions et l&apos;autorisation de prélèvement
      </summary>
      <div className="max-h-96 space-y-4 overflow-y-auto border-t border-border px-4 py-3 text-sm" tabIndex={0}>
        {sections.map((s) => (
          <section key={s.title}>
            <h3 className="font-semibold">{s.title}</h3>
            <ul className="mt-2 space-y-2 text-muted">
              {s.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </details>
  );
}

const Tick = ({ children }: { children: React.ReactNode }) => (
  <label className="flex cursor-pointer items-start gap-3 rounded-tile bg-surface-2 p-4 text-sm">
    <input
      type="checkbox"
      name="accepted"
      value="1"
      required
      className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
    />
    <span>{children}</span>
  </label>
);

/** S'abonner : un IBAN, une case, un bouton. La société et l'adresse déjà connues se corrigent si besoin. */
export function SignForm({ offer: o, sections, terms }: { offer: Offer; sections: Section[]; terms: string }) {
  const d = o.debtor;
  const complete = !!d.siren && !!d.address && !!d.postalCode && !!d.city && !!d.email;
  return (
    <ActionForm
      action={subscribeAction}
      hidden={{ companyId: o.companyId, terms }}
      submit="Signer et m'abonner"
      pending="Signature…"
      className="space-y-4"
      buttonClass="inline-flex min-h-12 w-full items-center justify-center rounded-btn bg-accent px-6 text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
    >
      <div>
        <Label htmlFor="abo-iban">IBAN du compte {deNom(d.name)}</Label>
        <IbanField
          id="abo-iban"
          required={!o.knownIban}
          {...(o.knownIban ? { placeholder: `Laisser vide pour garder le compte ···· ${o.knownIban}` } : {})}
        />
        <p className="mt-1 text-meta text-muted">Il est écrit sur votre RIB. Il est chiffré dans ALTAIR.</p>
      </div>
      <details className="rounded-tile border border-border" open={!complete} data-societe>
        <summary className="cursor-pointer px-4 py-3 text-sm">
          <span className="font-semibold">Sur vos factures : {d.name}</span>
          {complete && (
            <span className="block text-meta text-muted">
              SIREN {d.siren}, {d.address}, {d.postalCode} {d.city}, {d.email}. Toucher pour corriger.
            </span>
          )}
        </summary>
        <div className="grid gap-3 border-t border-border p-4 sm:grid-cols-2">
          {field("SIREN (9 chiffres)", "siren", d.siren, { inputMode: "numeric", maxLength: 14 })}
          {contactFields(d)}
        </div>
      </details>
      <Contract sections={sections} />
      <Tick>
        J&apos;accepte les conditions de l&apos;abonnement d&apos;un an et j&apos;autorise AJM à prélever ce compte.
        J&apos;ai le droit d&apos;engager {d.name}.
      </Tick>
    </ActionForm>
  );
}

export function IbanForm({ companyId, name }: { companyId: string; name: string }) {
  return (
    <ActionForm
      action={changeIbanAction}
      hidden={{ companyId }}
      submit="Enregistrer ce compte"
      pending="Signature…"
      reset
    >
      <div>
        <Label htmlFor={`iban-${companyId}`}>Nouvel IBAN {deNom(name)}</Label>
        <IbanField id={`iban-${companyId}`} required />
      </div>
      <Tick>
        J&apos;autorise AJM à prélever ce compte pour mon abonnement ALTAIR, et ma banque à le débiter. Je peux être
        remboursé par ma banque dans les huit semaines après un débit. L&apos;autorisation signée arrive par e-mail.
      </Tick>
    </ActionForm>
  );
}

/** Déménagement, nouveau comptable : l'adresse et l'e-mail des prochaines factures, sans rien signer. */
export function InvoiceContactForm({ companyId, contact }: { companyId: string; contact: Contact }) {
  return (
    <ActionForm
      action={changeInvoiceContactAction}
      hidden={{ companyId }}
      submit="Enregistrer"
      pending="Enregistrement…"
    >
      <div className="grid gap-3 sm:grid-cols-2">{contactFields(contact, `facture-${companyId}`)}</div>
    </ActionForm>
  );
}
