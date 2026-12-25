import { describe, expect, it } from "vitest";
import {
  dailyChecks,
  incidentDuration,
  mustAlert,
  passFailure,
  planIncidents,
  safeTaskError,
  taskChecks,
} from "@/lib/platform/incidents";

// Audit 360° chantier 14 (C14-025).
const c = (code: string, status: string, detail = "Détail fictif") => ({ code, label: code, status, detail });
const o = (code: string, status: string, detail = "Détail fictif") => ({ id: `id-${code}`, code, status, detail });

describe("incidents du site : relevé", () => {
  it("un défaut ouvre, le retour à la normale ferme, une mesure impossible ne change rien", () => {
    expect(planIncidents([c("disque", "attention")], []).start.map((x) => x.code)).toEqual(["disque"]);
    expect(planIncidents([c("disque", "ok")], [o("disque", "attention")]).end).toEqual(["id-disque"]);
    expect(planIncidents([c("disque", "inconnu"), c("memoire", "inconnu")], [o("disque", "attention")])).toEqual({
      start: [],
      update: [],
      end: [],
    });
  });
  it("garde le plus grave atteint et signale une aggravation une seule fois", () => {
    const worse = planIncidents([c("disque", "panne")], [o("disque", "attention")]).update;
    expect(worse).toMatchObject([{ status: "panne", escalated: true }]);
    const better = planIncidents([c("disque", "attention", "86 %")], [o("disque", "panne")]).update;
    expect(better).toMatchObject([{ status: "panne", detail: "86 %", escalated: false }]);
    expect(planIncidents([c("disque", "panne")], [o("disque", "panne")]).update).toEqual([]);
  });
  it("une source de plus en panne resonne, même quand l'incident est déjà ouvert (C14-138)", () => {
    const s = (...parts: string[]) => ({
      ...c("sources_publiques", "attention", `Sans réponse : ${parts.join(" ; ")}.`),
      parts,
    });
    const open = [o("sources_publiques", "attention", s("Que faire à Paris").detail)];
    expect(planIncidents([s("Que faire à Paris", "RappelConso")], open).update).toMatchObject([{ escalated: true }]);
    // Une source rétablie : le détail suit, sans sonner.
    const two = [o("sources_publiques", "attention", s("Que faire à Paris", "RappelConso").detail)];
    expect(planIncidents([s("RappelConso")], two).update).toMatchObject([{ escalated: false }]);
  });
  it("ignore le réglage du signal extérieur", () => {
    expect(planIncidents([c("exterieur", "attention")], []).start).toEqual([]);
  });
  it("alerte pour une panne, ou pour ce qui finit par arrêter le site", () => {
    expect(mustAlert(c("emails", "panne"))).toBe(true);
    expect(mustAlert(c("disque", "attention"))).toBe(true);
    expect(mustAlert(c("emails", "attention"))).toBe(false);
    expect(mustAlert(c("disque", "ok"))).toBe(false);
  });
  it("une tâche en échec ne laisse passer ni requête ni adresse", () => {
    expect(taskChecks([], [])).toEqual([]);
    expect(
      taskChecks([{ name: "rappels", error: "délai dépassé" }], ["tache:rappels", "tache:météo", "taches", "disque"]),
    ).toEqual([
      { code: "tache:rappels", label: "Tâche automatique : rappels", status: "attention", detail: "délai dépassé" },
      { code: "tache:météo", label: "tache:météo", status: "ok", detail: "" },
      { code: "taches", label: "taches", status: "ok", detail: "" },
    ]);
    expect(safeTaskError('Failed query: select 1 params: "x"')).toBe("détail dans le journal du serveur");
    expect(safeTaskError("refus de personne@exemple.test")).toBe("détail dans le journal du serveur");
    // « Santé du site » : la requête refusée s'y lisait avec ses valeurs (C14-139).
    const line = passFailure([
      { name: "rappels", error: "Failed query: insert params: Jean,Dupont" },
      { name: "météo", error: "délai dépassé" },
    ]);
    expect(line).toBe("Étape(s) en échec : rappels (détail dans le journal du serveur) ; météo (délai dépassé)");
  });
  it("une tâche du jour a son propre incident, fermé seulement quand elle a vraiment retourné (C12-028)", () => {
    const [ko] = dailyChecks([{ name: "durées de conservation", error: "effacement impossible : sessions" }], []);
    expect(ko).toMatchObject({ code: "quotidien:durées de conservation", status: "attention" });
    expect(mustAlert(ko!)).toBe(true);
    const ouvert = [o("quotidien:durées de conservation", "attention")];
    expect(planIncidents(dailyChecks([], []), ouvert).end).toEqual([]);
    expect(planIncidents(dailyChecks([], ["durées de conservation"]), ouvert).end).toEqual([
      "id-quotidien:durées de conservation",
    ]);
  });
  it("durée lisible", () => {
    const at = (min: number) => new Date(Date.UTC(2026, 11, 23) + min * 60_000);
    expect([0, 45, 180, 2880].map((m) => incidentDuration(at(0), at(m)))).toEqual([
      "moins de 15 min",
      "45 min",
      "3 h",
      "2 jours",
    ]);
  });
});
