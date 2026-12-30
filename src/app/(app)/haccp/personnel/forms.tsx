"use client";
import { Img } from "@/components/ui/img";
import { startTransition, useActionState, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { useRevokeDropped } from "@/lib/react/use-object-urls";
import { Camera } from "lucide-react";
import { ActionForm, IDLE } from "@/components/ui/action-form";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { SignaturePad } from "@/components/ui/signature-pad";
import { photoFile, preparerPhotos } from "@/lib/web/shrink-photo";
import { HYGIENE_PROOFS, RENEWAL_CHOICES } from "@/lib/haccp/personnel";
import { DEFAULT_TEAMS } from "@/lib/team/hr";
import {
  addHygieneProofAction,
  ajouterPersonneAction,
  remettrePersonneAction,
  retirerPersonneAction,
  setHygieneRenewalAction,
  signHygieneRulesAction,
} from "./actions";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const big =
  "inline-flex h-12 items-center justify-center rounded-xl bg-accent px-5 text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 touch-manipulation";

/** Attestation : on la photographie (réduite dans le navigateur) ou on choisit un PDF. */
export function ProofForm({
  establishmentId,
  staff,
  today,
  defaultEmployeeId,
}: {
  establishmentId: string;
  staff: { id: string; name: string }[];
  today: string;
  defaultEmployeeId?: string;
}) {
  const [s, action, pending] = useActionState(sansCoupure(addHygieneProofAction, { uneFois: true }), IDLE);
  const [shot, setShot] = useState<{ blob: Blob; url: string; name: string; takenAt: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [photoMsg, setPhotoMsg] = useState<string | null>(null);
  const [renew, setRenew] = useState("0");
  const ref = useRef<HTMLFormElement>(null);
  if (useChanged(s) && s.status === "success") {
    setRenew("0");
    setShot(null);
  }
  useEffect(() => {
    if (s.status === "success") ref.current?.reset();
  }, [s]);
  useRevokeDropped(useMemo(() => (shot ? [shot.url] : []), [shot]));
  const pick = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setBusy(true);
    const isPdf = f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");
    const garder = (blob: Blob) =>
      setShot({
        blob,
        url: URL.createObjectURL(blob),
        name: isPdf ? f.name : "attestation-hygiene.jpg",
        takenAt: f.lastModified,
      });
    setPhotoMsg(null);
    if (isPdf) garder(f);
    else setPhotoMsg(await preparerPhotos([f], { prete: garder }));
    setBusy(false);
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.delete("photoInput");
    if (shot) fd.set("photo", photoFile(shot.blob, shot.name, shot.takenAt));
    startTransition(() => action(fd));
  };
  return (
    <form ref={ref} action={action} onSubmit={submit} className="space-y-3" data-proof-form>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <div>
        <Label htmlFor="pf-emp" required>
          Salarié
        </Label>
        <Select id="pf-emp" name="employeeId" required defaultValue={defaultEmployeeId ?? ""}>
          <option value="" disabled>
            Choisir…
          </option>
          {staff.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="pf-date" required>
          Date de l&apos;attestation
        </Label>
        <Input id="pf-date" name="doneOn" type="date" max={today} required />
      </div>
      <div>
        <input
          id="pf-photo"
          name="photoInput"
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          onChange={(e) => {
            void pick(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          id="pf-file"
          name="photoInput"
          type="file"
          accept="image/*,application/pdf"
          className="sr-only"
          onChange={(e) => {
            void pick(e.target.files);
            e.target.value = "";
          }}
        />
        {photoMsg && (
          <p role="alert" className="mb-2 text-sm font-medium text-danger" data-photo-probleme>
            {photoMsg}
          </p>
        )}
        {shot ? (
          <div className="flex items-center gap-3">
            {shot.blob.type === "application/pdf" ? (
              <span className="rounded-lg border border-border px-3 py-2 text-sm">PDF&nbsp;: {shot.name}</span>
            ) : (
              <Img
                src={shot.url}
                alt="Attestation photographiée"
                className="h-24 w-24 rounded-xl border border-border object-cover"
              />
            )}
            <button type="button" onClick={() => setShot(null)} className="text-sm text-danger underline">
              Retirer
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <label
              htmlFor="pf-photo"
              className="flex h-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft text-accent touch-manipulation"
            >
              <Camera className="h-6 w-6" aria-hidden />
              <span className="text-sm font-semibold">{busy ? "Préparation…" : "Photo"}</span>
            </label>
            <label
              htmlFor="pf-file"
              className="flex h-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border bg-surface text-fg touch-manipulation"
            >
              <span className="text-xl leading-none" aria-hidden>
                ＋
              </span>
              <span className="text-sm font-semibold">Photo ou PDF</span>
            </label>
          </div>
        )}
      </div>
      <details className="rounded-xl border border-border bg-surface px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium">Plus d&apos;options</summary>
        <div className="mt-3 space-y-3">
          <div>
            <Label htmlFor="pf-proof">Preuve</Label>
            <Select id="pf-proof" name="proof" defaultValue="formation_14h">
              {HYGIENE_PROOFS.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="pf-org">Organisme</Label>
            <Input id="pf-org" name="provider" maxLength={120} />
          </div>
          <div>
            <Label htmlFor="pf-renew">Rappel de recyclage</Label>
            <Select id="pf-renew" name="renewYears" value={renew} onChange={(e) => setRenew(e.target.value)}>
              {RENEWAL_CHOICES.map((r) => (
                <option key={r.years} value={String(r.years)}>
                  {r.label}
                </option>
              ))}
              <option value="date">Me le rappeler à une date</option>
            </Select>
            {renew === "date" && (
              <Input name="renewOn" type="date" min={today} required className="mt-2" aria-label="Date du rappel" />
            )}
            <p className="mt-1 text-xs text-muted">Aucune durée légale (à faire valider)&nbsp;: votre choix.</p>
          </div>
        </div>
      </details>
      <button type="submit" disabled={pending || busy} className={big}>
        {pending ? "Enregistrement…" : "Enregistrer"}
      </button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}

/** Changer ou retirer le rappel de recyclage d'une attestation déjà enregistrée. */
export function RenewalForm({
  establishmentId,
  trainingId,
  validUntil,
  min,
}: {
  establishmentId: string;
  trainingId: string;
  validUntil: string | null;
  min: string;
}) {
  return (
    <ActionForm
      action={setHygieneRenewalAction}
      hidden={{ establishmentId, trainingId }}
      submit="OK"
      className="flex flex-wrap items-end gap-2 space-y-0"
      buttonClass="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold hover:bg-surface-2"
    >
      <Input
        name="validUntil"
        type="date"
        min={min}
        defaultValue={validUntil ?? ""}
        aria-label="Date du rappel de recyclage (vide : aucun)"
        className="h-9 w-40"
      />
    </ActionForm>
  );
}

/**
 * Signature des règles d'hygiène, pensée pour la tablette : le salarié touche son nom, lit, signe au doigt (signer vaut engagement).
 */
export function SignRulesForm({
  establishmentId,
  employee,
  rules,
}: {
  establishmentId: string;
  employee: { id: string; name: string };
  rules: readonly { title: string; text: string }[];
}) {
  return (
    <ActionForm
      action={signHygieneRulesAction}
      uneFois
      hidden={{ establishmentId, employeeId: employee.id, agreed: "1" }}
      submit="Je signe"
      pending="Signature…"
      buttonClass={big}
    >
      <ol className="space-y-2" data-hygiene-rules>
        {rules.map((r, i) => (
          <li key={r.title} className="flex gap-3 rounded-xl border border-border bg-surface p-3">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-soft text-sm font-semibold text-accent">
              {i + 1}
            </span>
            <span>
              <span className="block font-semibold">{r.title}</span>
              <span className="block text-sm text-muted">{r.text}</span>
            </span>
          </li>
        ))}
      </ol>
      <SignaturePad name="drawing" label="Signez avec le doigt" canvasClassName="h-48" />
    </ActionForm>
  );
}

/** Ajouter un prénom à la tablette, sans contrat ni paie : ce restaurant n'a que le HACCP. */
export function AjouterPersonneForm({ establishmentId }: { establishmentId: string }) {
  return (
    <ActionForm action={ajouterPersonneAction} submit="Ajouter" reset uneFois hidden={{ establishmentId }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="ap-prenom" required>
            Prénom
          </Label>
          <Input id="ap-prenom" name="firstName" required maxLength={80} autoComplete="off" />
        </div>
        <div>
          <Label htmlFor="ap-nom" required>
            Nom
          </Label>
          <Input id="ap-nom" name="birthName" required maxLength={80} autoComplete="off" />
        </div>
        <div>
          <Label htmlFor="ap-equipe" required>
            Équipe
          </Label>
          <Select id="ap-equipe" name="team" required defaultValue={DEFAULT_TEAMS[0]}>
            {DEFAULT_TEAMS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </ActionForm>
  );
}

export function RemettrePersonneForm({ employeeId, name }: { employeeId: string; name: string }) {
  return (
    <ActionForm
      action={remettrePersonneAction}
      submit="Remettre"
      quoi={name}
      pending="…"
      hidden={{ employeeId }}
      className="shrink-0 space-y-0"
      buttonClass="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline disabled:opacity-50"
    />
  );
}

export function RetirerPersonneForm({ employeeId, name }: { employeeId: string; name: string }) {
  return (
    <ActionForm
      action={retirerPersonneAction}
      submit="Retirer"
      quoi={name}
      pending="…"
      hidden={{ employeeId }}
      className="space-y-0"
      buttonClass="inline-flex min-h-11 items-center text-sm text-muted hover:text-danger disabled:opacity-50"
      confirm={{
        title: `Retirer ${name} de l'équipe ?`,
        message:
          "Son prénom quitte la tablette et son accès à ALTAIR est fermé. Ses relevés et signatures sont gardés.",
        confirmLabel: "Retirer",
      }}
    />
  );
}
