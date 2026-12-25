"use client";
import { EmailInput } from "@/components/ui/email-input";
import { useActionState, useState } from "react";
import Link from "next/link";
import { quickHireAction, type ActionState } from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import {
  CONTRACT_KINDS,
  DIRIGEANT_ROLES,
  FIXED_TERM,
  HCR_POLES,
  HCR_POSITIONS,
  hcrPosition,
  type ContractKind,
} from "@/lib/team/hr";
import { minimumHourlyOn } from "@/lib/team/minimum-wage";

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const fr = (v: string) =>
  (v.split(".")[1]?.length === 4 ? v.replace(/0+$/, "").replace(/\.$/, "") : v).replace(".", ",");

/**
 * Embauche en 8 champs (audit RH R-13) : ce qui fait le contrat, plus l'e-mail. Le salarié complète ensuite lui-même son
 * identité, son adresse, sa sécurité sociale et son IBAN depuis Mon espace. L'équipe et la classification viennent du poste.
 */
export function QuickHireForm({ establishments }: { establishments: { id: string; name: string }[] }) {
  const [s, a, p] = useActionState<ActionState, FormData>(sansCoupure(quickHireAction), {
    status: "idle",
    message: null,
    fieldErrors: {},
  });
  const aSubmit = useKeptSubmit(s, a);
  const [kind, setKind] = useState<string>("cdi");
  const [start, setStart] = useState(today());
  const [rate, setRate] = useState("");
  const [email, setEmail] = useState("");
  const fe = s.fieldErrors;
  const fixed = FIXED_TERM.includes(kind as ContractKind);
  // Dirigeant non salarié (demande du 19/12) : un mandat au lieu d'un poste HCR, ni heures ni taux exigés.
  const boss = kind === "dirigeant";
  const [position, setPosition] = useState("");
  const err = (k: string) => (fe[k] ? <p className="mt-1 text-xs text-danger">{fe[k]}</p> : null);
  // Minimum proposé par ALTAIR : tant que personne ne l'a corrigé, il suit le poste et la date. Il restait celui du
  // premier poste choisi, donc trop bas pour un poste mieux classé (C02-135).
  const [proposed, setProposed] = useState("");
  const propose = (posLabel: string, on: string) => {
    const pos = hcrPosition(posLabel);
    if (!pos || (rate.trim() && rate !== proposed)) return;
    const m = minimumHourlyOn(pos.level, pos.step, /^\d{4}-\d{2}-\d{2}$/.test(on) ? on : today());
    if (!m) return;
    setRate(fr(m.hourlyGross));
    setProposed(fr(m.hourlyGross));
  };
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-5" data-quick-hire>
      {s.status === "error" && s.message && <Alert tone="danger" title={s.message} />}
      <div className="grid gap-4 sm:grid-cols-2">
        {establishments.length > 1 ? (
          <div className="sm:col-span-2">
            <Label htmlFor="qh-est" required>
              Établissement
            </Label>
            <Select id="qh-est" name="establishmentId" defaultValue={establishments[0]?.id}>
              {establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
        ) : (
          <input type="hidden" name="establishmentId" value={establishments[0]?.id ?? ""} />
        )}
        <div>
          <Label htmlFor="qh-first" required>
            Prénom
          </Label>
          <Input id="qh-first" name="firstName" autoComplete="off" aria-invalid={!!fe.firstName} />
          {err("firstName")}
        </div>
        <div>
          <Label htmlFor="qh-last" required>
            Nom
          </Label>
          <Input id="qh-last" name="birthName" autoComplete="off" aria-invalid={!!fe.birthName} />
          {err("birthName")}
        </div>
        <div>
          <Label htmlFor="qh-pos" required>
            Poste
          </Label>
          <Select
            id="qh-pos"
            name="position"
            value={position}
            onChange={(e) => {
              setPosition(e.target.value);
              if (!boss) propose(e.target.value, start);
            }}
            aria-invalid={!!fe.position}
          >
            <option value="" disabled>
              {boss ? "Choisir le mandat" : "Choisir le poste"}
            </option>
            {boss
              ? DIRIGEANT_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))
              : HCR_POLES.map((pole) => (
                  <optgroup key={pole} label={pole}>
                    {HCR_POSITIONS.filter((x) => x.pole === pole).map((x) => (
                      <option key={x.label} value={x.label}>
                        {x.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
          </Select>
          {err("position")}
        </div>
        <div>
          <Label htmlFor="qh-kind" required>
            Contrat
          </Label>
          <Select
            id="qh-kind"
            name="kind"
            value={kind}
            onChange={(e) => {
              if ((e.target.value === "dirigeant") !== boss) setPosition("");
              setKind(e.target.value);
            }}
          >
            {CONTRACT_KINDS.map((k) => (
              <option key={k.code} value={k.code}>
                {k.label}
              </option>
            ))}
          </Select>
          {err("kind")}
        </div>
        <div>
          <Label htmlFor="qh-start" required>
            Date d&apos;entrée
          </Label>
          <Input
            id="qh-start"
            name="startDate"
            type="date"
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              if (!boss) propose(position, e.target.value);
            }}
            aria-invalid={!!fe.startDate}
          />
          {err("startDate")}
        </div>
        {fixed && (
          <div>
            <Label htmlFor="qh-end" required>
              Date de fin
            </Label>
            <Input id="qh-end" name="endDate" type="date" aria-invalid={!!fe.endDate} />
            {err("endDate")}
          </div>
        )}
        {boss ? (
          <p className="text-sm text-muted sm:col-span-2" data-quick-boss>
            Dirigeant non salarié : ni DPAE, ni paie, ni heures de contrat. Il apparaît au planning dans l&apos;équipe
            Direction.
          </p>
        ) : (
          <>
            <div>
              <Label htmlFor="qh-hours" required>
                Heures par semaine
              </Label>
              <Input
                id="qh-hours"
                name="weeklyHours"
                inputMode="decimal"
                defaultValue="35"
                aria-invalid={!!fe.weeklyHours}
              />
              {err("weeklyHours")}
            </div>
            <div>
              <Label htmlFor="qh-rate" required>
                Taux horaire brut (€)
              </Label>
              <Input
                id="qh-rate"
                name="hourlyRateGross"
                inputMode="decimal"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                placeholder="Minimum proposé selon le poste"
                aria-invalid={!!fe.hourlyRateGross}
              />
              {err("hourlyRateGross")}
            </div>
          </>
        )}
        <div className="sm:col-span-2">
          <Label htmlFor="qh-email">E-mail du salarié</Label>
          <EmailInput
            id="qh-email"
            name="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="off"
            placeholder="Pour qu'il complète sa fiche lui-même"
            aria-invalid={!!fe.email}
          />
          {err("email")}
        </div>
      </div>
      <label className="flex items-start gap-3 rounded-xl border border-border bg-surface-2 px-4 py-3 text-sm">
        <input
          type="checkbox"
          name="sendAccess"
          defaultChecked
          disabled={!email.trim()}
          className="mt-0.5 h-5 w-5 accent-[var(--accent)]"
          data-quick-access
        />
        <span>
          <b>Lui envoyer son accès Mon planning</b>
          <span className="block text-xs text-muted">
            Il y voit son planning et complète lui-même sa date de naissance, son adresse, sa sécurité sociale et son
            IBAN. Vous êtes prévenu pour vérifier.
            {!email.trim() && " Notez d'abord son e-mail."}
          </span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={p}>
          {p ? "Création…" : "Embaucher"}
        </Button>
        <Link href="/equipe/nouveau?complet=1" className="text-sm font-medium text-accent hover:underline">
          Saisir toute la fiche moi-même
        </Link>
      </div>
    </form>
  );
}
