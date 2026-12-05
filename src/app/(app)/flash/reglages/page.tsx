import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { FLASH_DEFS, FLASH_KINDS } from "@/lib/flash/rules";
import { getFlashSettings } from "@/lib/services/flash";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, Input, Label, PageHeader, buttonClass } from "@/components/ui/primitives";
import { settingsAction } from "../actions";
import { flashQuery } from "../query";

export const metadata: Metadata = { title: "Réglages des Flash" };

function Check({ name, label, checked }: { name: string; label: string; checked: boolean }) {
  return <label className="flex items-center gap-2 text-sm text-fg"><input type="checkbox" name={name} defaultChecked={checked} />{label}</label>;
}

export default async function FlashSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("flash.view");
  const q = await flashQuery(s.ctx, await searchParams);
  if (!q.establishmentId) return <EmptyState title="Aucun établissement accessible" />;
  if (!hasPermission(s.ctx, "structure.manage") || !hasPermission(s.ctx, "flash.record")) return <EmptyState title="Réservé à la direction">Les réglages des Flash se font avec le droit de configuration de l&apos;établissement.</EmptyState>;
  const st = await getFlashSettings(s.ctx, q.establishmentId);
  const est = q.scope.establishments.find((e) => e.id === q.establishmentId);

  return (
    <div className="max-w-2xl">
      <Link href={`/flash?${q.qs()}`} className={`${buttonClass("ghost", "sm")} -ml-2 mb-2`}><ArrowLeft className="h-4 w-4" aria-hidden />Flash</Link>
      <PageHeader eyebrow="ALTAIR Pilotage" title="Réglages des Flash" description={est?.name} />
      <ActionForm action={settingsAction} submit="Enregistrer" hidden={{ establishmentId: q.establishmentId }} className="space-y-4">
        <Card className="space-y-3">
          <h2 className="text-[15px] font-semibold text-fg">Heures prévues</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {FLASH_KINDS.map((k) => <div key={k}><Label htmlFor={`t-${k}`}>{FLASH_DEFS[k].label}</Label><Input id={`t-${k}`} type="time" name={`t.${k}`} defaultValue={st.times[k]} required /></div>)}
          </div>
        </Card>
        <Card className="space-y-3">
          <h2 className="text-[15px] font-semibold text-fg">Chiffre d&apos;affaires</h2>
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="mf">« Avant midi » : de</Label><Input id="mf" type="time" name="morningFrom" defaultValue={st.morningFrom} required /></div>
            <div><Label htmlFor="mt">à</Label><Input id="mt" type="time" name="morningTo" defaultValue={st.morningTo} required /></div>
            <div><Label htmlFor="lf">Midi (si la caisse ne donne pas le service) : de</Label><Input id="lf" type="time" name="lunchFrom" defaultValue={st.lunchFrom} required /></div>
            <div><Label htmlFor="lt">à</Label><Input id="lt" type="time" name="lunchTo" defaultValue={st.lunchTo} required /></div>
            <div className="col-span-2"><Label htmlFor="ls">Nom du service du midi dans la caisse</Label><Input id="ls" name="lunchService" defaultValue={st.lunchService} maxLength={40} required /></div>
          </div>
        </Card>
        <Card className="space-y-3">
          <h2 className="text-[15px] font-semibold text-fg">Groupes et Go City</h2>
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="gm">Un groupe compte à partir de (couverts réservés)</Label><Input id="gm" type="number" min={2} max={500} name="groupMinCovers" defaultValue={st.groupMinCovers} required /></div>
            <div><Label htmlFor="gk">Mot repérant un ticket de groupe (table, catégorie ou produit)</Label><Input id="gk" name="groupKeyword" defaultValue={st.groupKeyword} maxLength={40} placeholder="Vide = saisie à la main" /></div>
            <div className="col-span-2"><Check name="goCityEnabled" label="Afficher Go City" checked={st.goCityEnabled} /></div>
            <div className="col-span-2"><Label htmlFor="ck">Mot repérant Go City (produit, catégorie ou mode de paiement)</Label><Input id="ck" name="goCityKeyword" defaultValue={st.goCityKeyword} maxLength={40} placeholder="Vide = saisie à la main" /></div>
          </div>
        </Card>
        <Card className="space-y-2">
          <h2 className="text-[15px] font-semibold text-fg">Options</h2>
          <Check name="cashSheetPhoto" label="Photo de la feuille de caisse dans « Avant midi »" checked={st.cashSheetPhoto} />
          <Check name="show16hTarget" label="Flash 16h : objectif du jour et pourcentage atteint" checked={st.show16hTarget} />
          <Check name="show16hN1" label="Flash 16h : CA midi du même jour l'an dernier" checked={st.show16hN1} />
        </Card>
      </ActionForm>
    </div>
  );
}
