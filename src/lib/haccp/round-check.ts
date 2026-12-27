/** Contrôle d'une tournée avant l'envoi : ce que l'équipe peut encore corriger devant le frigo. */
import { correctiveTextProblem } from "@/lib/haccp/corrective-text";
import { impossibleTemperature, temperatureTapee, type OfflineEntry } from "@/lib/haccp/offline-queue";

type Row = { id: string; name: string; min: string | null; max: string | null };
/** Champ à corriger : « t » la température, « a » l'action corrective. */
export type RoundRefusal = { equipmentId: string; field: "t" | "a"; message: string };

export function roundRefusal(entries: readonly OfflineEntry[], rows: readonly Row[]): RoundRefusal | null {
  const nameOf = (id: string) => rows.find((r) => r.id === id)?.name ?? "Équipement";
  const wrong = entries.find((x) => impossibleTemperature(x.temperature));
  if (wrong)
    return {
      equipmentId: wrong.equipmentId,
      field: "t",
      message: `${nameOf(wrong.equipmentId)} : « ${wrong.temperature.replace("-", "−")} » n'est pas une température possible (−60 à 300 °C). Corrigez la valeur.`,
    };
  // Dit tout de suite, même sans réseau : au retour du réseau, l'équipe est partie (C01-088).
  const vague = entries.find((x) => {
    const r = rows.find((y) => y.id === x.equipmentId);
    const t = temperatureTapee(x.temperature);
    const out =
      !!r && ((r.min !== null && t < temperatureTapee(r.min)) || (r.max !== null && t > temperatureTapee(r.max)));
    return out && correctiveTextProblem(x.correctiveAction);
  });
  return vague
    ? {
        equipmentId: vague.equipmentId,
        field: "a",
        message: `${nameOf(vague.equipmentId)} : ${correctiveTextProblem(vague.correctiveAction)}`,
      }
    : null;
}

/** Commentaire écrit sans température : il n'est rattaché à aucun relevé et disparaissait à l'envoi sans un mot (C12-268). */
export function commentAlone(f: FormData, rows: readonly Row[]): RoundRefusal | null {
  const text = (key: string) => String(f.get(key) ?? "").trim();
  const r = rows.find((x) => text(`c:${x.id}`) && !text(`t:${x.id}`));
  return r
    ? {
        equipmentId: r.id,
        field: "t",
        message: `${r.name} : commentaire sans température, il ne serait pas enregistré. Saisissez la température ou effacez le commentaire.`,
      }
    : null;
}
