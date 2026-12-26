/** Programme de fidélité : la règle. */
import { OpenedSince } from "@/components/ui/opened-since";
import { MAX_VISITS_PER_REWARD, MIN_VISITS_PER_REWARD } from "@/lib/loyalty/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Card, Input, Label } from "@/components/ui/primitives";
import { saveLoyaltyProgramAction } from "../actions";
import { btn, fmt, type Programme } from "./commun";

/** Nombre de visites, récompense et date de départ ; en lecture sans le droit de gérer. */
export function RegleDuProgramme({
  establishmentId,
  p,
  today,
  manage,
}: {
  establishmentId: string;
  p: Programme | null;
  today: string;
  manage: boolean;
}) {
  return (
    <Card>
      <h2 className="mb-1 text-lead font-semibold text-fg">Règle du programme</h2>
      {manage ? (
        <ActionForm
          action={saveLoyaltyProgramAction}
          hidden={{ establishmentId: establishmentId }}
          submit={p ? "Enregistrer la règle" : "Lancer le programme"}
          buttonClass={`${btn} w-full bg-accent text-white shadow-accent hover:bg-accent-strong`}
        >
          {p && <OpenedSince />}
          <div>
            <Label htmlFor="l-n" required>
              Nombre de visites pour une récompense
            </Label>
            <Input
              id="l-n"
              name="visitsPerReward"
              type="number"
              inputMode="numeric"
              min={MIN_VISITS_PER_REWARD}
              max={MAX_VISITS_PER_REWARD}
              step={1}
              required
              defaultValue={p?.visitsPerReward ?? 10}
            />
          </div>
          <div>
            <Label htmlFor="l-r" required>
              Récompense
            </Label>
            <Input
              id="l-r"
              name="rewardLabel"
              required
              minLength={3}
              maxLength={80}
              defaultValue={p?.rewardLabel ?? ""}
              placeholder="Ex. Dessert offert, Coupe de champagne"
            />
          </div>
          <div>
            <Label htmlFor="l-d" required>
              Visites comptées à partir du
            </Label>
            <Input id="l-d" name="startsOn" type="date" required defaultValue={p?.startsOn ?? today} />
            <p className="mt-1 text-xs text-muted">
              Une date passée reprend l&apos;historique des réservations honorées.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="active" value="1" defaultChecked={p?.active ?? true} className="h-5 w-5" />
            Programme actif
          </label>
          <p className="text-xs text-muted">
            Changer le nombre de visites s&apos;applique aux soldes en cours ; les récompenses déjà remises restent
            comptées pour le nombre de visites exigé ce jour-là.
          </p>
        </ActionForm>
      ) : p ? (
        <p className="text-sm">
          {p.visitsPerReward} visites = <b>{p.rewardLabel}</b>, visites comptées depuis le {fmt(p.startsOn)}.
        </p>
      ) : (
        <p className="text-sm text-muted">Un responsable peut lancer le programme.</p>
      )}
    </Card>
  );
}
