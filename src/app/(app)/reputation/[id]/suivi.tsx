/** Avis client : responsable, note interne et suppression. */
import { ReponseVue } from "../reponse-vue";
import { versionTexte } from "@/lib/marketing/version-vue";
import type { reviewAssignees } from "@/lib/services/marketing/reputation-policy";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Select } from "@/components/ui/primitives";
import { assignReviewAction, deleteReviewAction, noteAction } from "../actions";
import { fmtDateTime } from "@/lib/format/date-heure";
import { platformOf } from "@/lib/reputation/platforms";
import { btn, type Fiche } from "./commun";

/** Qui s'occupe de l'avis dans l'équipe. */
export function Responsable({
  g,
  people,
  moi,
}: {
  g: Fiche;
  people: Awaited<ReturnType<typeof reviewAssignees>>;
  moi: string;
}) {
  const r = g.review;
  return (
    <Card data-assign>
      <CardTitle hint="Prise en charge interne : la personne choisie est prévenue dans ALTAIR.">
        Responsable de l&apos;avis
      </CardTitle>
      {g.assignee?.gone && (
        <p className="mb-3 text-sm text-warning" data-assignee-gone>
          <span dir="auto">{g.assignee.name}</span> n&apos;a plus accès aux avis de ce restaurant : occupez-vous de cet
          avis ou transmettez-le à quelqu&apos;un d&apos;autre.
        </p>
      )}
      {g.assignee && !g.assignee.gone && g.assignee.at && (
        <p className="mb-3 text-sm text-muted" data-assigned-by>
          {g.assignee.id === moi ? "À vous" : <span dir="auto">{g.assignee.name}</span>} depuis le{" "}
          {fmtDateTime(g.assignee.at)}
          {g.assignee.by && (
            <>
              , transmis par <span dir="auto">{g.assignee.by}</span>
            </>
          )}
          .
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        {g.assignee?.id !== moi && (
          <ActionForm
            action={assignReviewAction}
            hidden={{ id: r.id, to: "moi", vu: r.assignedTo ?? "" }}
            submit="Je m'en occupe"
            buttonClass={btn}
          />
        )}
        {people.some((u) => u.id !== moi) && (
          <ActionForm
            action={assignReviewAction}
            hidden={{ id: r.id, vu: r.assignedTo ?? "" }}
            submit="Transmettre"
            buttonClass={btn}
            className="flex flex-wrap items-end gap-2 space-y-0"
          >
            <div>
              <label htmlFor="assign-to" className="mb-1 block text-xs text-muted">
                Transmettre à…
              </label>
              <Select id="assign-to" name="to" defaultValue="" required>
                {[
                  <option key="" value="" disabled>
                    Choisir
                  </option>,
                  ...people
                    .filter((u) => u.id !== moi)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName}
                      </option>
                    )),
                ]}
              </Select>
            </div>
          </ActionForm>
        )}
        {g.assignee && (
          <ActionForm
            action={assignReviewAction}
            hidden={{ id: r.id, to: "retirer", vu: r.assignedTo ?? "" }}
            submit="Retirer la transmission"
            buttonClass={btn}
          />
        )}
      </div>
    </Card>
  );
}

/** Visible seulement dans ALTAIR. */
export function NoteInterne({ r }: { r: Fiche["review"] }) {
  return (
    <Card>
      <CardTitle hint="Note visible seulement dans ALTAIR (cause, mesure prise, client recontacté…).">
        Note interne
      </CardTitle>
      <ActionForm action={noteAction} hidden={{ id: r.id }} submit="Enregistrer la note" buttonClass={btn}>
        <ReponseVue vue={versionTexte(r.internalNote)} texte={r.internalNote ?? ""} />
        <textarea
          id="note"
          name="note"
          defaultValue={r.internalNote ?? ""}
          aria-label="Note interne"
          className="min-h-20 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm field-sizing-content"
        />
      </ActionForm>
    </Card>
  );
}

/** Retirer l'avis d'ALTAIR ; la plateforme le garde. */
export function Supprimer({ id, canPublish }: { id: string; canPublish: boolean }) {
  return (
    <Card>
      {canPublish && (
        <p className="mb-2 text-xs text-muted" data-review-report>
          Avis faux ou injurieux ? Signalez-le d&apos;abord depuis votre{" "}
          <a
            href={platformOf("google")!.manageUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent underline"
          >
            fiche Google
          </a>
          . Une fois retiré par Google, supprimez-le ici.
        </p>
      )}
      <ActionForm
        action={deleteReviewAction}
        hidden={{ id }}
        submit="Supprimer cet avis d'ALTAIR"
        confirm={
          canPublish
            ? "Supprimer cet avis d'ALTAIR ? Il reste sur Google et peut revenir ici à la prochaine lecture."
            : "Supprimer cet avis d'ALTAIR ? (Il reste sur la plateforme.)"
        }
        buttonClass={`${btn} text-danger`}
      />
    </Card>
  );
}
