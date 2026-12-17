"use client";
import { useMemo, useState } from "react";
import { Camera } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import {
  cashCountAction,
  cashWithdrawalAction,
  waiterClosingAction,
  closeIncidentAction,
  logbookDoneAction,
  postLogbookAction,
  reportIncidentAction,
} from "./actions";

type Opt = { code: string; label: string };
const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg shadow-xs";

function PhotoField({ label = "Photo (facultative)" }: { label?: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-dashed border-border-strong bg-surface-2/60 px-3 py-2 text-sm text-muted">
      <Camera className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-[9rem] flex-1">{label}</span>
      <input
        type="file"
        name="photo"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        aria-label={label}
        className="max-w-40 text-xs"
      />
    </label>
  );
}

export function LogbookForm({
  establishmentId,
  categories,
  teams,
}: {
  establishmentId: string;
  categories: readonly Opt[];
  teams: string[];
}) {
  return (
    <ActionForm action={postLogbookAction} hidden={{ establishmentId }} submit="Ajouter au cahier" reset>
      <div>
        <Label htmlFor="lb-body" required>
          Message
        </Label>
        <textarea
          id="lb-body"
          name="body"
          required
          minLength={2}
          maxLength={2000}
          rows={3}
          className={area}
          placeholder="Ex. Livraison boucher reportée à demain 8 h ; table 12 a réservé pour un anniversaire ; il manque des citrons."
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="lb-cat">Type</Label>
          <Select id="lb-cat" name="category" defaultValue="info">
            {categories.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="lb-team">Pour</Label>
          <Select id="lb-team" name="team" defaultValue="">
            <option value="">Tout le monde</option>
            {teams.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="important" className="h-5 w-5" />
        Important (mis en avant)
      </label>
      <PhotoField />
    </ActionForm>
  );
}

export function LogbookDoneForm({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-accent hover:underline">
        Marquer traité
      </button>
    );
  return (
    <ActionForm action={logbookDoneAction} hidden={{ id }} submit="Valider" className="mt-2">
      <Input
        name="note"
        required
        minLength={2}
        maxLength={500}
        placeholder="Ce qui a été fait"
        aria-label="Ce qui a été fait"
      />
    </ActionForm>
  );
}

/** Comptage de caisse : nombre de billets et de pièces, total calculé en centimes entiers (affichage seulement ; le serveur recalcule en décimal). */
export function CashCountForm({
  establishmentId,
  denominations,
}: {
  establishmentId: string;
  denominations: readonly { code: string; label: string; kind: string }[];
}) {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const totalCents = useMemo(
    () =>
      denominations.reduce((t, d) => {
        const n = /^\d+$/.test(counts[d.code] ?? "") ? BigInt(counts[d.code]!) : 0n;
        const [eur, cents = ""] = d.code.split(".");
        return t + n * (BigInt(eur!) * 100n + BigInt((cents + "00").slice(0, 2)));
      }, 0n),
    [counts, denominations],
  );
  const total = `${(totalCents / 100n).toString()},${(totalCents % 100n).toString().padStart(2, "0")} €`;
  return (
    <ActionForm
      action={cashCountAction}
      hidden={{ establishmentId, kind: "fermeture" }}
      submit={`Enregistrer le comptage (${total})`}
    >
      {(["billet", "piece"] as const).map((k) => (
        <fieldset key={k} className="min-w-0">
          <legend className="mb-1.5 text-meta font-medium text-fg/90">{k === "billet" ? "Billets" : "Pièces"}</legend>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
            {denominations
              .filter((d) => d.kind === k)
              .map((d) => (
                <label key={d.code} className="flex items-center gap-2 text-sm">
                  <span className="num w-12 shrink-0 font-semibold text-fg">{d.label}</span>
                  <input
                    name={`n:${d.code}`}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    aria-label={`Nombre de ${d.label}`}
                    placeholder="0"
                    value={counts[d.code] ?? ""}
                    onChange={(e) => setCounts((c) => ({ ...c, [d.code]: e.target.value.replace(/\D/g, "") }))}
                    className="num h-10 w-full min-w-0 rounded-btn border border-border px-2 text-right text-base text-fg"
                  />
                </label>
              ))}
          </div>
        </fieldset>
      ))}
      <p className="num text-lead font-bold text-fg" aria-live="polite">
        Total compté : {total}
      </p>
      <div>
        <Label htmlFor="cc-com">Commentaire</Label>
        <Input id="cc-com" name="comment" maxLength={1000} placeholder="Ex. 2 € de pièces étrangères mises de côté" />
      </div>
      <PhotoField label="Photo du ticket Z ou de l'enveloppe (facultative)" />
    </ActionForm>
  );
}

export function CashWithdrawalForm({ establishmentId, kinds }: { establishmentId: string; kinds: readonly Opt[] }) {
  return (
    <ActionForm action={cashWithdrawalAction} hidden={{ establishmentId }} submit="Noter la sortie" reset>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="cw-kind">Type</Label>
          <Select id="cw-kind" name="kind" defaultValue="fournisseur">
            {kinds.map((k) => (
              <option key={k.code} value={k.code}>
                {k.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="cw-amount" required>
            Montant (€)
          </Label>
          <Input id="cw-amount" name="amount" inputMode="decimal" required placeholder="ex. 45,50" />
        </div>
      </div>
      <div>
        <Label htmlFor="cw-label" required>
          Pour quoi
        </Label>
        <Input
          id="cw-label"
          name="label"
          required
          minLength={2}
          maxLength={200}
          placeholder="Ex. Pain du boulanger, dépôt Crédit Agricole, pourboires de la semaine"
        />
      </div>
      <PhotoField label="Photo du reçu ou du bordereau (facultative)" />
    </ActionForm>
  );
}

/** Saisie de secours de la caisse d'un serveur (quand la caisse officielle n'est pas encore reliée). */
export function WaiterClosingForm({
  establishmentId,
  waiters,
  buckets,
}: {
  establishmentId: string;
  waiters: readonly string[];
  buckets: readonly Opt[];
}) {
  return (
    <ActionForm action={waiterClosingAction} hidden={{ establishmentId }} submit="Ajouter à la clôture" reset>
      <div className="max-w-sm">
        <Label htmlFor="wc-waiter" required>
          Serveur
        </Label>
        <Input id="wc-waiter" name="waiter" required maxLength={120} list="wc-waiters" placeholder="Ex. Léa" />
        <datalist id="wc-waiters">
          {waiters.map((w) => (
            <option key={w} value={w} />
          ))}
        </datalist>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {buckets.map((b) => (
          <div key={b.code}>
            <Label htmlFor={`wc-${b.code}`}>{b.label} (€)</Label>
            <Input id={`wc-${b.code}`} name={b.code} inputMode="decimal" placeholder="0,00" />
          </div>
        ))}
      </div>
    </ActionForm>
  );
}

export function IncidentForm({
  establishmentId,
  kinds,
  severities,
  notice,
}: {
  establishmentId: string;
  kinds: readonly Opt[];
  severities: readonly Opt[];
  notice: string;
}) {
  const [kind, setKind] = useState("client");
  return (
    <ActionForm action={reportIncidentAction} hidden={{ establishmentId }} submit="Enregistrer l'incident" reset>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="in-kind" required>
            Type
          </Label>
          <Select id="in-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            {kinds.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="in-sev" required>
            Gravité
          </Label>
          <Select id="in-sev" name="severity" defaultValue="mineur">
            {severities.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {kind === "accident" && (
        <p className="rounded-tile border border-warning/25 bg-warning/8 px-3 py-2 text-xs leading-relaxed">{notice}</p>
      )}
      <div>
        <Label htmlFor="in-title" required>
          En quelques mots
        </Label>
        <Input
          id="in-title"
          name="title"
          required
          minLength={3}
          maxLength={160}
          placeholder="Ex. Client mécontent de l'attente, verre cassé en salle"
        />
      </div>
      <div>
        <Label htmlFor="in-desc">Ce qui s&apos;est passé</Label>
        <textarea id="in-desc" name="description" maxLength={2000} rows={3} className={area} />
      </div>
      <div>
        <Label htmlFor="in-act">Ce qui a été fait sur le moment</Label>
        <textarea
          id="in-act"
          name="actionsTaken"
          maxLength={1000}
          rows={2}
          className={area}
          placeholder="Ex. Dessert offert, zone sécurisée, responsable prévenu"
        />
      </div>
      <div className="max-w-56">
        <Label htmlFor="in-time">Heure (vide = maintenant)</Label>
        <Input id="in-time" name="occurredTime" type="time" />
      </div>
      <PhotoField />
    </ActionForm>
  );
}

export function CloseIncidentForm({ id }: { id: string }) {
  return (
    <ActionForm action={closeIncidentAction} hidden={{ id }} submit="Clore l'incident" className="mt-2">
      <Input
        name="followUp"
        required
        minLength={3}
        maxLength={1000}
        placeholder="Suite donnée (remboursement, réparation, déclaration…)"
        aria-label="Suite donnée"
      />
    </ActionForm>
  );
}
