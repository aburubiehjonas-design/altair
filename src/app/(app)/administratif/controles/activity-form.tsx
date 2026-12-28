"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useActionState } from "react";
import { ACTIVITY_KINDS, ACTIVITY_QUESTIONS, type Activity } from "@/lib/administratif/catalogue";
import { IDLE } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { Alert, Badge, Select, buttonClass } from "@/components/ui/primitives";
import { saveActivityAction } from "./actions";

const say = (v: boolean | null) => (v === null ? "" : v ? "oui" : "non");
const word = (v: boolean | null) => (v === null ? "à préciser" : v ? "oui" : "non");

/** « Mon activité » : type de restaurant et réponses oui / non ; un « non » masque les contrôles et pièces sans objet. */
export function ActivityForm({
  establishmentId,
  kind,
  activity,
  editable,
  kindEditable,
  open,
}: {
  establishmentId: string;
  kind: string;
  activity: Activity;
  editable: boolean;
  kindEditable: boolean;
  /** Arrivée depuis « réponses à donner » : les questions sont déjà ouvertes. */
  open?: boolean;
}) {
  const [s, action, pending] = useActionState(sansCoupure(saveActivityAction), IDLE);
  const known = ACTIVITY_KINDS.find((k) => k.code === kind);
  const unknown = ACTIVITY_QUESTIONS.filter((x) => activity[x.flag] === null);
  const line = `${known?.label ?? "Type à préciser"} · ${ACTIVITY_QUESTIONS.map((x) => `${x.label} : ${word(activity[x.flag])}`).join(" · ")}`;
  if (!editable)
    return (
      <p className="mb-4 text-sm text-muted" data-activity>
        Mon activité : {line}
      </p>
    );
  return (
    <details
      className="group mb-4 rounded-[var(--radius-card)] border border-border bg-surface"
      data-activity
      open={open}
    >
      <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-2 px-4 py-2 text-sm">
        <span className="font-semibold">Mon activité</span>
        <span className="min-w-0 flex-1 text-muted max-sm:order-last max-sm:basis-full">{line}</span>
        {unknown.length > 0 && (
          <Badge tone="warning">{pluriel(unknown.length, "réponse à donner", "réponses à donner")}</Badge>
        )}
        <span className="font-semibold text-accent group-open:hidden max-sm:ml-auto">
          {unknown.length ? "Répondre" : "Modifier"}
        </span>
      </summary>
      <form action={action} className="border-t border-border p-4">
        <input type="hidden" name="establishmentId" value={establishmentId} />
        <input type="hidden" name="avant_kind" value={kind} />
        {ACTIVITY_QUESTIONS.map((x) => (
          <input key={x.flag} type="hidden" name={`avant_${x.flag}`} value={say(activity[x.flag])} />
        ))}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
          <label className="block text-meta font-medium">
            <span className="mb-1.5 block">Type</span>
            {kindEditable ? (
              <Select name="kind" defaultValue={kind}>
                {ACTIVITY_KINDS.map((k) => (
                  <option key={k.code} value={k.code}>
                    {k.label}
                  </option>
                ))}
                {!known && <option value={kind}>Autre</option>}
              </Select>
            ) : (
              <>
                <input type="hidden" name="kind" value={kind} />
                <span className="flex h-10 items-center text-sm font-normal">{known?.label ?? "Autre"}</span>
              </>
            )}
          </label>
          {ACTIVITY_QUESTIONS.map((x) => (
            <label key={x.flag} className="block text-meta font-medium">
              <span className="mb-1.5 block">{x.label}</span>
              <Select name={x.flag} defaultValue={say(activity[x.flag])}>
                <option value="">À préciser</option>
                <option value="oui">Oui</option>
                <option value="non">Non</option>
              </Select>
            </label>
          ))}
        </div>
        <button type="submit" disabled={pending} className={buttonClass() + " mt-3"}>
          {pending ? "Enregistrement…" : "Enregistrer"}
        </button>
        <div aria-live="polite" className="mt-2">
          {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
        </div>
      </form>
    </details>
  );
}
