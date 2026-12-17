"use client";
import { Img } from "@/components/ui/img";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { useChanged } from "@/lib/react/use-changed";
import {
  commentAction,
  deleteFeedbackAction,
  mergeAction,
  similarAction,
  statusAction,
  submitFeedbackAction,
  testerAction,
} from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { confirmSubmit } from "@/components/ui/confirm-dialog";

const idle: FormState = { status: "idle", message: null };
const Msg = ({ s }: { s: FormState }) => (
  <div aria-live="polite">
    {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
  </div>
);
type Opt = { code: string; label: string; hint?: string };
type Similar = { id: string; number: number; title: string; status: string; votes: number; kind: string };

/** Formulaire : type, titre (avec idées proches proposées pendant la saisie), détails, module, capture facultative. */
export function SubmitForm({
  kinds,
  modules,
  pagePath,
  defaultModule,
  defaultKind,
  statusLabels,
}: {
  kinds: readonly Opt[];
  modules: { slug: string; label: string }[];
  pagePath: string | null;
  defaultModule: string | null;
  defaultKind: string;
  statusLabels: Record<string, string>;
}) {
  const [s, dispatch, pending] = useActionState(submitFeedbackAction, idle);
  const [kind, setKind] = useState(defaultKind);
  const [title, setTitle] = useState("");
  const [found, setSimilar] = useState<Similar[]>([]);
  const similar = title.trim().length < 6 ? [] : found;
  const [, startSearch] = useTransition();
  const [shot, setShot] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (title.trim().length < 6) return;
    timer.current = setTimeout(() => startSearch(async () => setSimilar(await similarAction(title))), 400);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [title]);

  const onFile = async (f?: File) => {
    if (!f) return;
    const b = await shrinkPhoto(f);
    setShot(b);
    setPreview((p) => {
      if (p) URL.revokeObjectURL(p);
      return URL.createObjectURL(b);
    });
  };
  const submit = (fd: FormData) => {
    fd.delete("screenshotInput");
    if (shot) fd.set("screenshot", shot, "capture.jpg");
    dispatch(fd);
  };
  const keptSubmit = useKeptSubmit(s, submit);

  return (
    <form action={submit} onSubmit={keptSubmit} className="space-y-4">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="pagePath" value={pagePath ?? ""} />
      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-meta font-medium text-fg/90">C&apos;est…</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {kinds.map((k) => (
            <button
              key={k.code}
              type="button"
              aria-pressed={kind === k.code}
              onClick={() => setKind(k.code)}
              className={`min-h-14 rounded-xl border px-3 py-2 text-left ${kind === k.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
            >
              <span className="block text-sm font-semibold text-fg">{k.label}</span>
              <span className="block text-xs text-muted">{k.hint}</span>
            </button>
          ))}
        </div>
      </fieldset>
      <div>
        <Label htmlFor="fb-title" required>
          {kind === "probleme"
            ? "Ce qui ne va pas"
            : kind === "question"
              ? "Votre question"
              : "Votre idée en une phrase"}
        </Label>
        <Input
          id="fb-title"
          name="title"
          required
          minLength={5}
          maxLength={140}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="h-12 text-base"
          placeholder={
            kind === "probleme"
              ? "Ex. le total des ventes du lundi est faux"
              : kind === "question"
                ? "Ex. comment dupliquer une semaine de planning ?"
                : "Ex. pouvoir commander chez le fournisseur depuis la fiche produit"
          }
        />
      </div>
      {similar.length > 0 && kind !== "probleme" && (
        <div className="rounded-tile border border-info/25 bg-info/8 px-4 py-3 text-sm" aria-live="polite">
          <p className="font-medium text-fg">
            Ces idées ressemblent à la vôtre : votez plutôt, elles avanceront plus vite.
          </p>
          <ul className="mt-2 space-y-1">
            {similar.map((x) => (
              <li key={x.id}>
                <Link href={`/idees/${x.id}`} className="text-accent hover:underline">
                  n°{x.number} · {x.title}
                </Link>{" "}
                <span className="text-xs text-muted">
                  ({statusLabels[x.status] ?? x.status}, {x.votes} voix)
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <Label htmlFor="fb-body">Détails</Label>
        <textarea
          id="fb-body"
          name="body"
          maxLength={4000}
          rows={4}
          className="w-full rounded-btn border border-border px-3 py-2 text-sm text-fg shadow-xs"
          placeholder={
            kind === "probleme"
              ? "Ce que vous avez fait, ce que vous attendiez, ce qui s'est passé."
              : "Comment vous l'utiliseriez au quotidien, ce que cela vous ferait gagner."
          }
        />
      </div>
      <div>
        <Label htmlFor="fb-module">Partie d&apos;ALTAIR concernée</Label>
        <Select id="fb-module" name="module" defaultValue={defaultModule ?? ""}>
          <option value="">Je ne sais pas</option>
          {modules.map((m) => (
            <option key={m.slug} value={m.slug}>
              {m.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <input
          id="fb-shot"
          name="screenshotInput"
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        {preview ? (
          <div className="flex items-center gap-3">
            <Img
              src={preview}
              alt="Capture jointe"
              className="h-20 w-20 rounded-xl border border-border object-cover"
            />
            <label htmlFor="fb-shot" className="cursor-pointer text-sm text-accent">
              Changer la capture
            </label>
            <button
              type="button"
              className="text-sm text-muted hover:text-danger"
              onClick={() => {
                setShot(null);
                setPreview(null);
              }}
            >
              Retirer
            </button>
          </div>
        ) : (
          <label
            htmlFor="fb-shot"
            className="flex h-12 cursor-pointer items-center justify-center rounded-xl border border-dashed border-border-strong bg-surface-2/60 px-3 text-center text-sm font-medium text-muted hover:border-accent hover:text-fg touch-manipulation"
          >
            Joindre une capture d&apos;écran ou une photo (facultatif)
          </label>
        )}
        {kind === "probleme" && (
          <p className="mt-1.5 text-xs text-muted">Un problème n&apos;est visible que par vous et la direction.</p>
        )}
      </div>
      {pagePath && (
        <p className="text-xs text-muted">
          Envoyé depuis la page <code>{pagePath}</code> : la page, votre rôle et la version d&apos;ALTAIR sont joints
          automatiquement.
        </p>
      )}
      <Msg s={s} />
      <button
        type="submit"
        disabled={pending}
        className="h-11 w-full rounded-btn bg-accent text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none sm:h-10 sm:w-auto sm:px-6"
      >
        {pending ? "Envoi…" : "Envoyer"}
      </button>
    </form>
  );
}

export function CommentForm({ id, official }: { id: string; official: boolean }) {
  const [s, action, pending] = useActionState(commentAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (s.status === "success") ref.current?.reset();
  }, [s]);
  return (
    <form ref={ref} action={action} onSubmit={actionSubmit} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <Label htmlFor="fb-c">{official ? "Répondre au nom de la direction" : "Ajouter un commentaire"}</Label>
      <textarea
        id="fb-c"
        name="body"
        required
        minLength={2}
        maxLength={2000}
        rows={3}
        className="w-full rounded-btn border border-border px-3 py-2 text-sm text-fg shadow-xs"
        placeholder={
          official ? "Merci, voici ce qu'on en pense…" : "Comment vous l'utiliseriez, un exemple, une précision…"
        }
      />
      <Button type="submit" disabled={pending}>
        {pending ? "Envoi…" : "Publier"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

export function StatusForm({
  id,
  status,
  statuses,
  version,
}: {
  id: string;
  status: string;
  statuses: readonly Opt[];
  version: string;
}) {
  const [s, action, pending] = useActionState(statusAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  const [st, setSt] = useState(status);
  // Après l'envoi, React remet le formulaire à zéro : on recale le statut affiché sur celui enregistré.
  const [round, setRound] = useState(0);
  if (useChanged(s) && s.status !== "idle") {
    if (s.status === "success") setSt(status);
    setRound((r) => r + 1);
  }
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <div>
        <Label htmlFor="fb-st">Statut</Label>
        <Select key={round} id="fb-st" name="status" value={st} onChange={(e) => setSt(e.target.value)}>
          {statuses.map((x) => (
            <option key={x.code} value={x.code}>
              {x.label}
            </option>
          ))}
        </Select>
      </div>
      {st === "livree" && (
        <div>
          <Label htmlFor="fb-v">Livrée dans la version</Label>
          <Input id="fb-v" name="releaseVersion" defaultValue={version} pattern="\d+\.\d+\.\d+" />
        </div>
      )}
      <div>
        <Label htmlFor="fb-n" required={st === "pas_maintenant"}>
          Le mot pour l&apos;équipe
        </Label>
        <textarea
          id="fb-n"
          name="note"
          maxLength={1000}
          rows={2}
          required={st === "pas_maintenant"}
          className="w-full rounded-btn border border-border px-3 py-2 text-sm text-fg shadow-xs"
          placeholder={st === "pas_maintenant" ? "Pourquoi, en une phrase" : "Facultatif : ce qui va se passer"}
        />
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Enregistrement…" : "Enregistrer et prévenir"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

export function MergeForm({ id }: { id: string }) {
  const [s, action, pending] = useActionState(mergeAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  return (
    <form
      action={action}
      className="space-y-2"
      onSubmit={(e) =>
        confirmSubmit(e, "Regrouper cette idée dans l'autre ? Ses voix y seront transférées.", actionSubmit)
      }
    >
      <input type="hidden" name="id" value={id} />
      <Label htmlFor="fb-m">Doublon : regrouper avec l&apos;idée n°</Label>
      <div className="flex gap-2">
        <Input id="fb-m" name="keepNumber" inputMode="numeric" required className="w-24" placeholder="12" />
        <Button type="submit" variant="secondary" disabled={pending}>
          Regrouper
        </Button>
      </div>
      <Msg s={s} />
    </form>
  );
}

/** Bouton du programme Testeurs ALTAIR : rejoindre ou quitter. */
export function TesterForm({ on }: { on: boolean }) {
  const [s, dispatch, pending] = useActionState(testerAction, idle);
  const dispatchSubmit = useKeptSubmit(s, dispatch);
  return (
    <form action={dispatch} onSubmit={dispatchSubmit} className="space-y-2">
      <input type="hidden" name="on" value={on ? "0" : "1"} />
      <Button type="submit" variant={on ? "secondary" : "primary"} disabled={pending}>
        {on ? "Quitter les testeurs" : "Devenir testeur"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

/** Suppression définitive d'une idée, après confirmation (votes, commentaires et capture partent avec elle). */
export function DeleteIdeaForm({
  id,
  number,
  back,
  compact,
}: {
  id: string;
  number: number;
  back?: string;
  compact?: boolean;
}) {
  const [s, action, pending] = useActionState(deleteFeedbackAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  return (
    <form
      action={action}
      className="space-y-2"
      data-delete-idea={number}
      onSubmit={(e) =>
        confirmSubmit(
          e,
          `Supprimer définitivement l'idée n°${number} ? Ses votes, ses commentaires et sa capture seront effacés.`,
          actionSubmit,
        )
      }
    >
      <input type="hidden" name="id" value={id} />
      {back && <input type="hidden" name="back" value={back} />}
      <button
        type="submit"
        disabled={pending}
        className={
          compact
            ? "text-xs text-danger underline-offset-2 hover:underline disabled:opacity-50"
            : "inline-flex h-9 items-center justify-center rounded-btn border border-danger/40 bg-surface px-4 text-sm font-semibold text-danger shadow-xs hover:bg-danger/8 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
        }
      >
        {pending ? "Suppression…" : "Supprimer l'idée"}
      </button>
      <Msg s={s} />
    </form>
  );
}
