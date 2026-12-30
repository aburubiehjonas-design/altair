"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { Img } from "@/components/ui/img";
import Link from "next/link";
import { Camera, Check, OctagonX, TriangleAlert, Wrench } from "lucide-react";
import { startTransition, useActionState, useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { CHOICE_MANY, equipmentChoices } from "@/lib/maintenance/choice";
import {
  addQuoteAction,
  attachInvoiceAction,
  correctIssueAction,
  decideQuoteAction,
  detachInvoiceAction,
  recordInterventionAction,
  releaseQuoteAction,
  withdrawQuoteAction,
  reportIssueAction,
  setIssueStatusAction,
} from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { photoFile, preparerPhotos } from "@/lib/web/shrink-photo";
import { AlsoFold } from "@/components/ui/also-fold";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { OpenedSince, useLoadedAt } from "@/components/ui/opened-since";

const idle: FormState = { status: "idle", message: null };
const big = "h-12 text-base";
type Opt = { code: string; label: string };
const Msg = ({ s }: { s: FormState }) => (
  <div aria-live="polite">
    {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
  </div>
);

/** Choix de l'équipement : tous à l'écran quand il y en a peu, sinon les premiers et une recherche par nom ou emplacement. */
function EquipmentPicker({
  equipment,
  value,
  onPick,
}: {
  equipment: { id: string; name: string; location: string | null }[];
  value: string;
  onPick: (id: string) => void;
}) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const many = equipment.length > CHOICE_MANY;
  const { shown, cut } = equipmentChoices(equipment, { query: q, showAll: all, chosen: value });
  return (
    <>
      {many && (
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          aria-label="Chercher un équipement"
          placeholder={`Chercher parmi ${equipment.length} équipements`}
          className={`mb-2 ${big}`}
        />
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2" data-equipment-choice>
        {shown.map((e) => (
          <button
            key={e.id}
            type="button"
            aria-pressed={value === e.id}
            onClick={() => onPick(e.id)}
            className={`flex min-h-14 items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm ${value === e.id ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
          >
            <span className="min-w-0 break-words">
              <span className="block font-semibold text-fg">{e.name}</span>
              {e.location && <span className="block text-xs text-muted">{e.location}</span>}
            </span>
            {value === e.id && <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden />}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="text-sm text-muted">
        {!shown.length && <span className="block pt-2">Aucun équipement à ce nom. Essayez un mot plus court.</span>}
      </p>
      {cut && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-1 min-h-11 text-sm font-semibold text-accent hover:underline"
        >
          Voir les {equipment.length} équipements
        </button>
      )}
    </>
  );
}

const SEVERITY_ICON: Record<string, typeof Wrench> = { bloquant: OctagonX, genant: TriangleAlert, mineur: Wrench };

/**
 * Photo réduite avant l'envoi, avec son aperçu. L'envoi attend qu'elle soit prête : touché juste après la photo, « Signaler »
 * partait sans elle et sans le dire (C06-293).
 */
function usePhoto() {
  const ready = useRef<File | null>(null);
  const job = useRef<Promise<void>>(Promise.resolve());
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const show = useCallback((file: File | null) => {
    ready.current = file;
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return file && URL.createObjectURL(file);
    });
  }, []);
  const clear = useCallback(() => {
    setProblem(null);
    show(null);
  }, [show]);
  const prepare = async (input: HTMLInputElement) => {
    setBusy(true);
    const why = await preparerPhotos(input.files, {
      places: 1,
      prete: (blob, f) => show(photoFile(blob, "panne.jpg", f.lastModified)),
    });
    // Vidé : la même photo peut être reprise après avoir été enlevée.
    input.value = "";
    setProblem(why);
    setBusy(false);
  };
  const pick = (input: HTMLInputElement) => {
    if (input.files?.length) job.current = prepare(input);
  };
  /** Ajoute la photo prête, puis envoie. */
  const send = async (fd: FormData, dispatch: (fd: FormData) => void) => {
    await job.current;
    fd.delete("photoInput");
    if (ready.current) fd.set("photo", ready.current);
    startTransition(() => dispatch(fd));
  };
  return { preview, busy, problem, pick, clear, send };
}

const photoLink = "inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-accent hover:underline";

function PhotoField({
  id,
  photo: { preview, busy, problem, pick, clear },
  label = "Ajouter une photo (facultatif)",
}: {
  id: string;
  photo: ReturnType<typeof usePhoto>;
  label?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // Correction enregistrée : la photo est partie, elle ne repart pas à l'enregistrement suivant.
  useEffect(() => {
    const form = ref.current?.form;
    form?.addEventListener("reset", clear);
    return () => form?.removeEventListener("reset", clear);
  }, [clear]);
  const input = {
    name: "photoInput",
    type: "file",
    accept: "image/*",
    disabled: busy,
    onChange: (e: ChangeEvent<HTMLInputElement>) => pick(e.target),
  } as const;
  return (
    // Hauteur gardée du choix à l'aperçu : « Signaler » ne bouge pas sous le doigt au moment où la photo arrive (C11-204).
    <div data-photo-field className="min-h-25">
      <input ref={ref} id={id} {...input} capture="environment" className="peer sr-only" />
      {preview ? (
        <div className="flex items-center gap-3">
          <Img
            src={preview}
            alt="Photo de la panne"
            className="h-20 w-20 rounded-xl border border-border object-cover"
          />
          <div className="flex flex-wrap gap-x-4">
            <label htmlFor={id} className={photoLink}>
              Reprendre la photo
            </label>
            <button type="button" onClick={clear} className={photoLink}>
              Enlever
            </button>
          </div>
        </div>
      ) : (
        <label
          htmlFor={id}
          className="flex h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong bg-surface-2/60 px-3 text-center text-sm font-medium text-muted hover:border-accent hover:text-fg peer-focus-visible:border-accent peer-focus-visible:text-fg peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 touch-manipulation"
        >
          <Camera className="h-4 w-4" aria-hidden />
          {busy ? "Préparation de la photo…" : label}
        </label>
      )}
      {/* Sur un téléphone, le premier bouton ouvre l'appareil photo : une photo reçue ou déjà prise passe par ici (C06-294). */}
      {!preview && !busy && (
        <>
          <input id={`${id}-deja`} {...input} className="peer sr-only" />
          <label htmlFor={`${id}-deja`} className={`${photoLink} peer-focus-visible:underline`}>
            Choisir une photo déjà prise
          </label>
        </>
      )}
      {problem && (
        <p role="alert" className="mt-1 text-sm text-danger">
          {problem}
        </p>
      )}
    </div>
  );
}

/** Signaler une panne au téléphone : équipement, gravité, ce qui ne va pas, photo. */
export function IssueForm({
  equipment,
  severities,
  selected,
  subject,
  known,
  establishmentId,
}: {
  equipment: { id: string; name: string; location: string | null }[];
  /** Pannes déjà en cours, ou réparées depuis peu : montrées avant d'en signaler une deuxième pour le même équipement. */
  known: { id: string; equipmentId: string; title: string; reported: string; repaired: string | null }[];
  severities: readonly Opt[];
  selected?: string;
  /** Établissement montré : les locaux n'ont pas encore de ligne à eux. */
  establishmentId: string;
  /** Texte proposé quand la panne vient d'ailleurs (écart de température), modifiable. */
  subject?: string;
}) {
  const [s, dispatch, pending] = useActionState(sansCoupure(reportIssueAction), idle);
  const [eq, setEq] = useState(equipment.some((e) => e.id === selected) ? selected! : "");
  const [sev, setSev] = useState("genant");
  const photo = usePhoto();
  const mine = known.filter((k) => k.equipmentId === eq);
  const already = mine.filter((k) => !k.repaired),
    back = mine.filter((k) => k.repaired);
  const submit = (fd: FormData) => void photo.send(fd, dispatch);
  const onSubmit = useKeptSubmit(s, submit);
  return (
    <form
      action={submit}
      onSubmit={onSubmit}
      className="grid grid-cols-1 items-start gap-x-8 gap-y-4 lg:grid-cols-2"
      data-report-issue
    >
      <input type="hidden" name="equipmentId" value={eq} />
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="severity" value={sev} />
      <div className="min-w-0 space-y-4">
        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-meta font-medium text-fg">Équipement ou locaux</legend>
          <EquipmentPicker equipment={equipment} value={eq} onPick={setEq} />
        </fieldset>
        <div aria-live="polite" className="space-y-3">
          {already.length > 0 && (
            <Alert tone="info" title="Déjà signalé pour cet équipement">
              <ul data-known-issues>
                {already.slice(0, 3).map((k) => (
                  <li key={k.id}>
                    <Link
                      href={`/maintenance/pannes/${k.id}`}
                      className="inline-flex min-h-11 items-center break-words text-accent hover:underline lg:min-h-8"
                    >
                      {k.title}, le {k.reported}
                    </Link>
                  </li>
                ))}
              </ul>
              Continuez seulement si c&apos;est une autre panne.
            </Alert>
          )}
          {back.length > 0 && (
            <Alert tone="info" title="Réparé il y a peu : la même panne est revenue ?">
              <ul data-repaired-issues>
                {back.slice(0, 3).map((k) => (
                  <li key={k.id}>
                    <Link
                      href={`/maintenance/pannes/${k.id}`}
                      className="inline-flex min-h-11 items-center break-words text-accent hover:underline lg:min-h-8"
                    >
                      Rouvrir « {k.title} », réparée le {k.repaired}
                    </Link>
                  </li>
                ))}
              </ul>
            </Alert>
          )}
        </div>
      </div>
      <div className="min-w-0 space-y-4">
        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-meta font-medium text-fg">Gravité</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {severities.map((x) => {
              const Icon = SEVERITY_ICON[x.code] ?? Wrench;
              return (
                <button
                  key={x.code}
                  type="button"
                  aria-pressed={sev === x.code}
                  onClick={() => setSev(x.code)}
                  className={`flex min-h-12 items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm font-semibold leading-tight ${sev === x.code ? (x.code === "bloquant" ? "border-danger bg-danger/10 text-danger" : "border-accent bg-accent-soft text-fg") : "border-border bg-surface text-fg hover:border-border-strong hover:bg-surface-2"}`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                  {x.label}
                </button>
              );
            })}
          </div>
        </fieldset>
        <div>
          <Label htmlFor="is-t" required>
            Ce qui ne va pas
          </Label>
          <Input
            id="is-t"
            name="title"
            required
            minLength={3}
            maxLength={160}
            defaultValue={subject}
            className={big}
            placeholder="Ex. ne chauffe plus, fuite d'eau, bruit anormal"
          />
        </div>
        <div>
          <Label htmlFor="is-d">Détails</Label>
          <textarea
            id="is-d"
            name="description"
            maxLength={2000}
            rows={3}
            className="w-full rounded-btn border border-border px-3 py-2 text-base text-fg shadow-xs"
          />
        </div>
        <div>
          <PhotoField id="is-photo" photo={photo} />
        </div>
        <Msg s={s} />
        <button
          type="submit"
          disabled={pending || photo.busy || !eq}
          className="h-14 w-full rounded-btn bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
        >
          {pending
            ? "Envoi…"
            : photo.busy
              ? "Préparation de la photo…"
              : eq
                ? "Signaler la panne"
                : "Choisissez l'équipement"}
        </button>
      </div>
    </form>
  );
}

/** Mauvais équipement, gravité ou texte : le signalement se corrige sans marquer la panne « réparée ». */
export function CorrectIssueForm({
  issue,
  equipment,
  severities,
}: {
  issue: {
    id: string;
    equipmentId: string;
    title: string;
    description: string | null;
    severity: string;
    hasPhoto: boolean;
  };
  /** Vide : la panne a déjà un devis, une facture ou une intervention, son équipement ne change plus. */
  equipment: { id: string; name: string }[];
  severities: readonly Opt[];
}) {
  const [s, action, pending] = useActionState(sansCoupure(correctIssueAction), idle);
  const [open, setOpen] = useState(false);
  const loadedAt = useLoadedAt(issue);
  const photo = usePhoto();
  const submit = (fd: FormData) => void photo.send(fd, action);
  const actionSubmit = useKeptSubmit(s, submit);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 text-xs font-medium text-muted hover:text-fg lg:min-h-8"
      >
        Corriger le signalement
      </button>
    );
  return (
    <form action={submit} onSubmit={actionSubmit} className="space-y-3" data-correct-issue>
      <OpenedSince loadedAt={loadedAt} />
      <input type="hidden" name="id" value={issue.id} />
      {equipment.length > 1 ? (
        <div>
          <Label htmlFor="ci-e">Équipement</Label>
          <Select id="ci-e" name="equipmentId" defaultValue={issue.equipmentId}>
            {equipment.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <input type="hidden" name="equipmentId" value={issue.equipmentId} />
      )}
      <div>
        <Label htmlFor="ci-s">Gravité</Label>
        <Select id="ci-s" name="severity" defaultValue={issue.severity}>
          {severities.map((x) => (
            <option key={x.code} value={x.code}>
              {x.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="ci-t" required>
          Ce qui ne va pas
        </Label>
        <Input id="ci-t" name="title" required minLength={3} maxLength={160} defaultValue={issue.title} />
      </div>
      <div>
        <Label htmlFor="ci-d">Détails</Label>
        <textarea
          id="ci-d"
          name="description"
          maxLength={2000}
          rows={3}
          defaultValue={issue.description ?? ""}
          className="w-full rounded-btn border border-border px-3 py-2 text-base text-fg shadow-xs"
        />
      </div>
      <div className="space-y-2">
        <PhotoField id="ci-photo" photo={photo} label={issue.hasPhoto ? "Remplacer la photo" : undefined} />
        {issue.hasPhoto && !photo.preview && (
          <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-8">
            <input type="checkbox" name="removePhoto" value="oui" className="h-4 w-4" />
            Retirer la photo pour de bon
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending || photo.busy}>
          Enregistrer la correction
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Fermer
        </Button>
      </div>
      <Msg s={s} />
    </form>
  );
}

export function IssueStatusForm({ id, status }: { id: string; status: string }) {
  const [s, action, pending] = useActionState(sansCoupure(setIssueStatusAction), idle);
  const actionSubmit = useKeptSubmit(s, action);
  return (
    <div className="space-y-3">
      {status === "ouvert" && (
        <form action={action} onSubmit={actionSubmit}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="status" value="en_cours" />
          <Button type="submit" disabled={pending}>
            Prendre en charge
          </Button>
        </form>
      )}
      {status !== "resolu" ? (
        <form action={action} onSubmit={actionSubmit} className="space-y-2">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="status" value="resolu" />
          <Label htmlFor="iss-r" required>
            Réparée : ce qui a été fait
          </Label>
          <Input id="iss-r" name="resolution" required maxLength={2000} placeholder="Ex. joint changé par nos soins" />
          <Button type="submit" variant={status === "ouvert" ? "secondary" : "primary"} disabled={pending}>
            Marquer réparée
          </Button>
        </form>
      ) : (
        <form action={action} onSubmit={actionSubmit}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="status" value="ouvert" />
          <button type="submit" disabled={pending} className="min-h-11 text-xs text-muted hover:text-danger lg:min-h-8">
            Rouvrir la panne
          </button>
        </form>
      )}
      <Msg s={s} />
    </div>
  );
}

export function InterventionForm({
  equipment,
  kinds,
  issueId,
  repaired = false,
  today,
  defaultKind = "preventive",
  defaultProvider,
  known = [],
  registerTopics = [],
  others,
  establishmentId,
}: {
  equipment: { id: string; name: string; kind?: string; every?: number | null }[];
  /** Autres équipements vus au même passage ; par défaut, ceux de la liste. */
  others?: readonly { id: string; name: string }[];
  /** Restaurant de la liste : un texte commencé pour l'un ne revient jamais dans la page d'un autre (C05-142). */
  establishmentId?: string;
  /** Pannes en cours : une réparation notée depuis la liste ou la fiche dit laquelle elle clôt. */
  known?: { id: string; equipmentId: string; title: string }[];
  /** Contrôles du registre de sécurité, pour qui le tient : vide, rien n'est proposé. */
  registerTopics?: readonly Opt[];
  kinds: readonly Opt[];
  issueId?: string;
  /** Panne déjà réparée : la visite lui reste reliée, sinon son coût compte en plus de la facture (C06-118). */
  repaired?: boolean;
  today: string;
  defaultKind?: string;
  defaultProvider?: string | null;
}) {
  const [s, action, pending] = useActionState(sansCoupure(recordInterventionAction, { uneFois: true }), idle);
  const actionSubmit = useKeptSubmit(s, action);
  const ref = useRef<HTMLFormElement>(null);
  const [eq, setEq] = useState(equipment[0]?.id ?? "");
  const [picked, setIssue] = useState("");
  const [type, setType] = useState(defaultKind);
  const chosen = equipment.find((e) => e.id === eq);
  const kind = chosen?.kind;
  const open = issueId ? [] : known.filter((k) => k.equipmentId === eq);
  // Une panne réparée quitte la liste : elle n'est plus choisie.
  const issue = open.some((k) => k.id === picked) ? picked : "";
  const seen = issueId ? [] : (others ?? equipment).filter((e) => e.id !== eq);
  const topics = kind === "hotte" || kind === "securite" ? registerTopics : [];
  useEffect(() => {
    if (s.status === "success") ref.current?.reset();
  }, [s]);
  return (
    <form ref={ref} action={action} onSubmit={actionSubmit} className="space-y-3">
      {issueId && <input type="hidden" name="issueId" value={issueId} />}
      {establishmentId && <input type="hidden" name="establishmentId" value={establishmentId} />}
      {equipment.length === 1 ? (
        <input type="hidden" name="equipmentId" value={equipment[0]!.id} />
      ) : (
        <div>
          <Label htmlFor="in-eq" required>
            Équipement
          </Label>
          <Select
            id="in-eq"
            name="equipmentId"
            required
            value={eq}
            onChange={(e) => {
              setEq(e.target.value);
              setIssue("");
            }}
          >
            {equipment.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="in-d" required>
            Date
          </Label>
          <Input id="in-d" name="performedOn" type="date" required max={today} defaultValue={today} />
        </div>
        <div>
          <Label htmlFor="in-k" required>
            Type
          </Label>
          <Select id="in-k" name="kind" value={type} onChange={(e) => setType(e.target.value)}>
            {kinds.map((k) => (
              <option key={k.code} value={k.code}>
                {k.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div>
        <Label htmlFor="in-desc" required>
          Ce qui a été fait
        </Label>
        <Input
          id="in-desc"
          name="description"
          required
          minLength={3}
          maxLength={2000}
          placeholder="Ex. nettoyage du condenseur, remplacement du thermostat"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="in-p">Prestataire</Label>
          <Input id="in-p" name="provider" maxLength={120} defaultValue={defaultProvider ?? ""} />
        </div>
        <div>
          <Label htmlFor="in-c">Coût HT (€)</Label>
          <Input id="in-c" name="costHt" inputMode="decimal" maxLength={20} placeholder="Ex. 180,50" />
        </div>
        <div>
          <Label htmlFor="in-f">N° de facture</Label>
          <Input id="in-f" name="invoiceRef" maxLength={80} />
        </div>
        <div>
          <Label htmlFor="in-n">Prochain entretien</Label>
          <Input id="in-n" name="nextDueOn" type="date" />
        </div>
        {type !== "curative" && !issueId && !chosen?.every && (
          <div className="col-span-2" data-visit-rhythm>
            <Label htmlFor="in-m">À refaire tous les (mois)</Label>
            <Input
              id="in-m"
              name="everyMonths"
              type="number"
              inputMode="numeric"
              min={1}
              max={60}
              placeholder="Ex. 6"
              className="max-w-32"
            />
          </div>
        )}
      </div>
      {type !== "curative" && (
        <p className="text-xs text-muted">
          {chosen?.every
            ? `Cet équipement s'entretient tous les ${chosen.every} mois : sans date choisie, ALTAIR calcule la prochaine.`
            : "Sans prochaine date ni nombre de mois, ALTAIR ne peut pas vous prévenir du prochain entretien."}
        </p>
      )}
      {open.length > 0 && (
        <div data-intervention-issue>
          <Label htmlFor="in-i">Panne en cours concernée</Label>
          <Select id="in-i" name="issueId" value={issue} onChange={(e) => setIssue(e.target.value)}>
            <option value="">Aucune</option>
            {open.map((k) => (
              <option key={k.id} value={k.id}>
                {k.title}
              </option>
            ))}
          </Select>
        </div>
      )}
      {topics.length > 0 && (
        <div data-intervention-register>
          <Label htmlFor="in-t">Noter aussi au registre de sécurité</Label>
          <Select id="in-t" name="registerTopic" key={eq} defaultValue="">
            <option value="">Non</option>
            {topics.map((t) => (
              <option key={t.code} value={t.code}>
                {t.label}
              </option>
            ))}
          </Select>
        </div>
      )}
      {seen.length > 0 && (
        <AlsoFold
          name="alsoEquipment"
          label="Ce passage concernait aussi un autre équipement"
          hint="Même date, même prestataire et même travail. Le coût, la facture et la prochaine date restent sur l'équipement choisi plus haut."
          choices={seen}
        />
      )}
      {((issueId && !repaired) || issue) && (
        <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-8">
          <input type="checkbox" name="resolveIssue" defaultChecked />
          La panne est réparée
        </label>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Enregistrement…" : "Enregistrer l'intervention"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

const fileBox =
  "block w-full cursor-pointer rounded-xl border border-dashed border-border-strong bg-surface-2/60 px-3 py-3 text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-accent-soft file:px-3 file:py-1.5 file:text-meta file:font-semibold file:text-accent";

/** Devis du réparateur : PDF lu automatiquement (montants, numéro, date) ; la saisie l'emporte toujours sur la lecture. */
export function QuoteForm({
  issueId,
  today,
  defaultRepairer,
}: {
  issueId: string;
  today: string;
  defaultRepairer?: string | null;
}) {
  const [s, action, pending] = useActionState(sansCoupure(addQuoteAction), idle);
  const actionSubmit = useKeptSubmit(s, action);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (s.status === "success") ref.current?.reset();
  }, [s]);
  return (
    <form ref={ref} action={action} onSubmit={actionSubmit} className="space-y-3" data-quote-form>
      <input type="hidden" name="issueId" value={issueId} />
      <div>
        <Label htmlFor="qf-doc">Devis (PDF ou photo)</Label>
        <input id="qf-doc" name="document" type="file" accept="application/pdf,image/*" className={fileBox} />
        <p className="mt-1.5 text-xs text-muted">
          Un PDF est lu automatiquement : montants, numéro et date. Laissez les champs vides pour les reprendre du PDF.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="qf-r">Réparateur</Label>
          <Input
            id="qf-r"
            name="repairer"
            maxLength={120}
            defaultValue={defaultRepairer ?? ""}
            placeholder="Ex. Froid Service 75"
          />
        </div>
        <div>
          <Label htmlFor="qf-d">Reçu le</Label>
          <Input id="qf-d" name="receivedOn" type="date" max={today} />
        </div>
        <div>
          <Label htmlFor="qf-ht">Montant HT (€)</Label>
          <Input id="qf-ht" name="amountHt" inputMode="decimal" maxLength={20} placeholder="lu dans le PDF" />
        </div>
        <div>
          <Label htmlFor="qf-ttc">Montant TTC (€)</Label>
          <Input id="qf-ttc" name="amountTtc" inputMode="decimal" maxLength={20} placeholder="lu dans le PDF" />
        </div>
        <div>
          <Label htmlFor="qf-n">N° du devis</Label>
          <Input id="qf-n" name="quoteRef" maxLength={80} />
        </div>
        <div>
          <Label htmlFor="qf-note">Remarque</Label>
          <Input id="qf-note" name="note" maxLength={1000} placeholder="Ex. pièce sous 48 h" />
        </div>
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Lecture et envoi…" : "Ajouter le devis"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

/** Valider ou refuser un devis (direction). */
export function DecideQuoteForm({ id }: { id: string }) {
  const [s, action, pending] = useActionState(sansCoupure(decideQuoteAction), idle);
  const actionSubmit = useKeptSubmit(s, action);
  const [refusing, setRefusing] = useState(false);
  return (
    <div className="space-y-2" data-decide-quote>
      {!refusing ? (
        <div className="flex flex-wrap gap-2">
          <form action={action} onSubmit={actionSubmit}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="decision" value="valide" />
            <Button type="submit" disabled={pending}>
              Valider le devis
            </Button>
          </form>
          <Button type="button" variant="secondary" onClick={() => setRefusing(true)}>
            Refuser
          </Button>
        </div>
      ) : (
        <form action={action} onSubmit={actionSubmit} className="space-y-2">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="decision" value="refuse" />
          <Label htmlFor={`dq-${id}`} required>
            Pourquoi ?
          </Label>
          <Input
            id={`dq-${id}`}
            name="note"
            required
            minLength={3}
            maxLength={500}
            placeholder="Ex. trop cher, demander un autre devis"
          />
          <div className="flex gap-2">
            <Button type="submit" variant="danger" disabled={pending}>
              Refuser le devis
            </Button>
            <Button type="button" variant="ghost" onClick={() => setRefusing(false)}>
              Annuler
            </Button>
          </div>
        </form>
      )}
      <Msg s={s} />
    </div>
  );
}

/**
 * Devis validé par erreur, réparateur qui renonce, ou aucune facture à attendre (direction). `withdraw` : devis mal saisi, pas
 * encore décidé, retiré par qui suit la panne.
 */
export function ReleaseQuoteForm({ id, repaired, withdraw }: { id: string; repaired?: boolean; withdraw?: boolean }) {
  const [s, action, pending] = useActionState(sansCoupure(withdraw ? withdrawQuoteAction : releaseQuoteAction), idle);
  const actionSubmit = useKeptSubmit(s, action);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 text-xs font-medium text-muted hover:text-danger lg:min-h-8"
      >
        {withdraw ? "Retirer ce devis" : repaired ? "Aucune facture à attendre" : "Ce devis ne tient plus"}
      </button>
    );
  return (
    <form action={action} onSubmit={actionSubmit} className="mt-2 space-y-2" data-release-quote>
      <input type="hidden" name="id" value={id} />
      <Label htmlFor={`rq-${id}`} required>
        Pourquoi ?
      </Label>
      <Input
        id={`rq-${id}`}
        name="reason"
        required
        minLength={3}
        maxLength={500}
        placeholder={
          withdraw ? "Ex. mauvais montant" : repaired ? "Ex. pris sous garantie" : "Ex. le réparateur ne vient plus"
        }
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" disabled={pending}>
          {withdraw ? "Retirer ce devis" : "Abandonner ce devis"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Annuler
        </Button>
      </div>
      <Msg s={s} />
    </form>
  );
}

/** Rattacher une facture Pennylane proposée (un clic). */
export function PickPennylaneInvoice({
  issueId,
  recordId,
  label,
}: {
  issueId: string;
  recordId: string;
  label: string;
}) {
  const [s, action, pending] = useActionState(sansCoupure(attachInvoiceAction), idle);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="issueId" value={issueId} />
      <input type="hidden" name="pennylaneRecordId" value={recordId} />
      <Button type="submit" size="sm" disabled={pending || s.status === "success"} aria-label={`Rattacher ${label}`}>
        {s.status === "success" ? "Rattachée" : "Rattacher"}
      </Button>
      {s.status === "error" && (
        <span role="alert" className="ml-2 text-xs text-danger">
          {s.message}
        </span>
      )}
    </form>
  );
}

/** Facture déposée (PDF lu automatiquement) ou saisie, pour une panne ou pour l'entretien d'un équipement. */
export function InvoiceForm({
  issueId,
  equipmentId,
  today,
  withKind = false,
}: {
  issueId?: string;
  equipmentId?: string;
  today: string;
  withKind?: boolean;
}) {
  const [s, action, pending] = useActionState(sansCoupure(attachInvoiceAction), idle);
  const actionSubmit = useKeptSubmit(s, action);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (s.status === "success") ref.current?.reset();
  }, [s]);
  return (
    <form ref={ref} action={action} onSubmit={actionSubmit} className="space-y-3" data-invoice-form>
      {issueId && <input type="hidden" name="issueId" value={issueId} />}
      {equipmentId && <input type="hidden" name="equipmentId" value={equipmentId} />}
      <div>
        <Label htmlFor={`if-doc-${issueId ?? equipmentId}`}>Facture (PDF ou photo)</Label>
        <input
          id={`if-doc-${issueId ?? equipmentId}`}
          name="document"
          type="file"
          accept="application/pdf,image/*"
          className={fileBox}
        />
        <p className="mt-1.5 text-xs text-muted">
          Un PDF est lu automatiquement (facture électronique ou texte). Laissez les champs vides pour les reprendre du
          PDF.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {withKind && (
          <div>
            <Label htmlFor="if-k">Type</Label>
            <Select id="if-k" name="kind" defaultValue="entretien">
              <option value="entretien">Entretien</option>
              <option value="reparation">Réparation</option>
              <option value="controle">Contrôle réglementaire</option>
            </Select>
          </div>
        )}
        <div>
          <Label htmlFor="if-r">Réparateur</Label>
          <Input id="if-r" name="repairer" maxLength={120} />
        </div>
        <div>
          <Label htmlFor="if-d">Date de facture</Label>
          <Input id="if-d" name="invoiceDate" type="date" max={today} />
        </div>
        <div>
          <Label htmlFor="if-n">N° de facture</Label>
          <Input id="if-n" name="invoiceNumber" maxLength={80} />
        </div>
        <div>
          <Label htmlFor="if-ht">Montant HT (€)</Label>
          <Input id="if-ht" name="amountHt" inputMode="decimal" maxLength={20} placeholder="lu dans le PDF" />
        </div>
        <div>
          <Label htmlFor="if-ttc">Montant TTC (€)</Label>
          <Input id="if-ttc" name="amountTtc" inputMode="decimal" maxLength={20} placeholder="lu dans le PDF" />
        </div>
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Lecture et enregistrement…" : "Rattacher la facture"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

export function DetachInvoiceForm({ id }: { id: string }) {
  const [s, action, pending] = useActionState(sansCoupure(detachInvoiceAction), idle);
  const actionSubmit = useKeptSubmit(s, action);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 text-xs text-muted hover:text-danger lg:min-h-8"
      >
        Ce n&apos;est pas la bonne facture
      </button>
    );
  return (
    <form action={action} onSubmit={actionSubmit} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <div className="min-w-0 flex-1">
        <Label htmlFor={`di-${id}`} required>
          Motif
        </Label>
        <Input
          id={`di-${id}`}
          name="reason"
          required
          minLength={3}
          maxLength={300}
          placeholder="Ex. facture d'un autre équipement"
        />
      </div>
      <Button type="submit" variant="danger" size="sm" disabled={pending}>
        Détacher
      </Button>
      <Msg s={s} />
    </form>
  );
}
