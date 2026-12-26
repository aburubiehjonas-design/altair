/** Accueil « À faire » : équipe (à surveiller, fin de mois, demandes, planning, transport, pointages, acomptes, signatures). */
import { canReadPayroll } from "@/lib/auth/permissions";
import { defaultCloseMonth, monthLabel } from "@/lib/team/month-close";
import { fromAbsenceRequests, fromClockToFix, fromWatchItem, fromWeekToPublish } from "@/lib/home/todo";
import { fromMySignatures } from "@/lib/home/todo-waiting";
import { fromPayslips } from "@/lib/home/todo-suivi";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { monthAlreadySent } from "@/lib/services/finance/month-close";
import { pendingAbsenceRequests } from "@/lib/services/team/employee-demandes";
import { clockToFix, payslipsToCheck, transportToReview, weeksToPublish } from "@/lib/services/team/team-waiting";
import { pendingAdvancesByPlace } from "@/lib/services/team/payroll-deductions";
import { mySignatures } from "@/lib/services/team/signatures";
import type { LectureAccueil } from "@/lib/services/steering/home-todo-lecture";

/** À surveiller dans chaque restaurant, puis la fin de mois à envoyer à la comptable. */
export function suiviEquipe({ ctx, packs, today, ests, multi, where, can, jobs, safe }: LectureAccueil): void {
  if (packs.includes("rh") && can("team.manage")) {
    for (const e of ests)
      jobs.push(
        safe("rh", "rh", async () =>
          (await rhWatch(ctx, e.id, today)).items
            // Les pointages sans réseau ont leur ligne plus bas, avec leur journée et le mois d'avant.
            .filter((i) => i.key !== "pointages-a-valider" || !can("clock.manage"))
            .map((i) => {
              const t = fromWatchItem(i, multi ? `-${e.id}` : "");
              // Plusieurs salariés : la page RH les nomme, la liste de l'équipe ne dit pas lesquels sont concernés.
              if (t.href === "/equipe") t.href = `/rh?e=${e.id}`;
              return multi ? { ...t, detail: `${t.detail} · ${e.name}`, place: e.name } : t;
            }),
        ),
      );
    // Fin de mois : du 1er au 10, tant que le mois précédent n'est pas parti chez la comptable.
    if (canReadPayroll(ctx) && can("clock.manage") && Number(today.slice(8, 10)) <= 10) {
      const month = defaultCloseMonth(today);
      for (const e of ests)
        jobs.push(
          safe("rh", "fin-de-mois", async () =>
            (await monthAlreadySent(ctx, e.id, month))
              ? []
              : [
                  {
                    key: `rh-mois-${e.id}`,
                    module: "rh" as const,
                    level: "semaine" as const,
                    title: `Envoyer ${monthLabel(month)} à la comptable`,
                    detail: ["avant le 10", where(e.name)].filter(Boolean).join(" · "),
                    date: `${today.slice(0, 7)}-10`,
                    amount: null,
                    minutes: 10,
                    href: `/rh/fin-de-mois?e=${e.id}&mois=${month}`,
                    action: "Préparer",
                    ...(multi ? { place: e.name } : {}),
                  },
                ],
          ),
        );
    }
  }
}

/** Absences, plannings à publier, justificatifs de transport et pointages à corriger. */
export function demandesEquipe({ ctx, packs, now, today, ids, whereId, can, jobs, safe }: LectureAccueil): void {
  if (packs.includes("rh") && can("team.manage"))
    jobs.push(
      safe("rh", "demandes-absence", async () => fromAbsenceRequests(await pendingAbsenceRequests(ctx, ids))),
      safe("rh", "planning", async () =>
        (await weeksToPublish(ctx, ids, today)).map((w) => fromWeekToPublish(w, today, whereId(w.establishmentId))),
      ),
      safe("rh", "transport", async () =>
        (await transportToReview(ctx, ids)).map(({ establishmentId, n, month }) => {
          const name = whereId(establishmentId);
          const tally = {
            key: "rh-transport",
            n,
            one: "Justificatif de transport",
            many: "Justificatifs de transport",
            end: " à vérifier",
          };
          return {
            key: `rh-transport-${establishmentId}`,
            module: "rh" as const,
            level: "semaine" as const,
            title: n > 1 ? `${n} justificatifs de transport à vérifier` : "Justificatif de transport à vérifier",
            tally,
            detail: ["avant la paie", name].filter(Boolean).join(" · "),
            date: null,
            amount: null,
            minutes: 2 * n,
            href: `/rh/transports?e=${establishmentId}&mois=${month}`,
            action: "Vérifier",
            ...(name ? { place: name } : {}),
          };
        }),
      ),
    );
  // Un pointage se corrige avec le droit de la pointeuse.
  if (packs.includes("rh") && can("team.manage") && can("clock.manage"))
    jobs.push(
      safe("rh", "pointages", async () =>
        (await clockToFix(ctx, ids, today, now)).map((c) => fromClockToFix(c, whereId(c.establishmentId))),
      ),
    );
}

/** Demandes d'acompte à accepter ou refuser, bulletins de paie déposés et pas encore distribués. */
export function acomptesEquipe({
  ctx,
  packs,
  allEsts,
  ids,
  multi,
  where,
  whereId,
  can,
  jobs,
  safe,
}: LectureAccueil): void {
  // Demandes d'acompte : la page des acomptes montre un restaurant à la fois, donc une ligne par restaurant.
  if (packs.includes("rh") && can("team.sensitive"))
    jobs.push(
      safe("rh", "acomptes", async () =>
        (await pendingAdvancesByPlace(ctx, ids)).map(({ establishmentId, n }) => {
          const name = allEsts.find((r) => r.e.id === establishmentId)!.e.name;
          return {
            key: `rh-acomptes-${establishmentId}`,
            module: "rh" as const,
            level: "semaine" as const,
            title: n > 1 ? `${n} demandes d'acompte` : "Demande d'acompte",
            tally: { key: "rh-acomptes", n, one: "Demande d'acompte", many: "Demandes d'acompte", end: "" },
            detail: ["à accepter ou refuser", where(name)].filter(Boolean).join(" · "),
            date: null,
            amount: null,
            minutes: 2 * n,
            href: `/rh/acomptes?e=${establishmentId}&filtre=a_traiter`,
            action: "Répondre",
            ...(multi ? { place: name } : {}),
          };
        }),
      ),
    );
  if (packs.includes("rh") && can("team.sensitive"))
    jobs.push(safe("rh", "bulletins", async () => fromPayslips(await payslipsToCheck(ctx, ids), whereId)));
}

/** Documents que la personne doit signer elle-même. */
export function mesSignatures({ ctx, packs, now, can, jobs, safe }: LectureAccueil): void {
  // Pour la personne elle-même : un gérant salarié a aussi son contrat ou son avenant à signer.
  if (packs.includes("rh") && can("self.view"))
    jobs.push(
      safe("rh", "a-signer", async () =>
        fromMySignatures((await mySignatures(ctx)).filter((r) => r.status === "en_attente" && r.expiresAt > now)),
      ),
    );
}
