import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { lirePeriode } from "@/lib/ialtair/periode";
import { registreDemande } from "@/lib/ialtair/registres";
import { suiteDuRegistre } from "@/lib/ialtair/registres-suite";

describe("IA.LTAIR et le HACCP, tour 153", () => {
  it.each([
    ["y a t il une panne de sonde", "les sondes marchent"],
    ["les sondes ont elles sonne cette nuit", "les ecarts sur les sondes depuis hier"],
    ["quel frigo a le plus d ecarts en novembre", "quel frigo a eu le plus de releves hors limites en novembre"],
    ["quels postes ne sont pas nettoyes depuis une semaine", "quels nettoyages sont en retard"],
    ["qui n a pas sa formation hygiene", "qui doit repasser la formation hygiene"],
    ["imprime les releves de novembre", "exporte les releves de novembre"],
    ["le refroidissement de la blanquette etait bon", "la blanquette a refroidi"],
    ["quelle temperature il faisait dans le frigo cuisine hier a 14h", "les temperatures du frigo cuisine hier"],
    ["on a combien de retards en hygiene", "combien de controles en retard"],
    ["la temperature du frigo hier a 14h", "les temperatures du frigo hier"],
    ["quelle est la prochaine tournee", "a quelle heure sont les releves"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it.each([
    ["les ecarts de reception en novembre", "et en octobre", "les ecarts de reception en octobre"],
    [
      "quand a t on nettoye la hotte pour la derniere fois",
      "et le four",
      "quand a t on nettoye la four pour la derniere fois",
    ],
    [
      "les controles manques de la semaine derniere",
      "et ce mois ci",
      "quels jours on a oublie les controles ce mois ci",
    ],
    ["quand a t on nettoye la four pour la derniere fois", "et hier", "les nettoyages de la four hier"],
    ["on est pret pour un controle", "il manque quoi", "on est pret pour un controle"],
    ["quel produit pour desinfecter le plan de travail", "et le frigo", "quel produit pour nettoyer la frigo"],
    ["quand nettoyer les sols", "et la hotte", "quand nettoyer la hotte"],
    ["qui a livre le jambon", "c etait quand", "qui a livre le jambon"],
  ])("« %s » puis « %s »", (avant, suite, attendu) => {
    expect(suiteDuRegistre(suite, avant)).toBe(attendu);
  });

  it("« combien de retards ? » reste une question d'équipe", () => {
    expect(enClair("combien de retards", true)).toBeNull();
    expect(enClair("on a combien de retards", true)).toBeNull();
  });

  it("l'origine d'un écart est gardée, un export n'est pas une liste", () => {
    expect(registreDemande("les ecarts de nettoyage de novembre")).toBe("ecarts");
    expect(registreDemande("les ecarts depuis hier")).toBe("ecarts");
    expect(registreDemande("exporte les releves de novembre")).toBeNull();
  });

  it("« depuis hier » va jusqu'à aujourd'hui (C01-567)", () => {
    expect(lirePeriode("les ecarts depuis hier", "2026-12-29")?.entiere).toEqual({
      from: "2026-12-28",
      to: "2026-12-29",
    });
  });
});
