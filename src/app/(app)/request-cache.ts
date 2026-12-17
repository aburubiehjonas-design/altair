import "server-only";
import { cache } from "react";
import { getDashboardLayout } from "@/lib/services/steering/dashboard-layout";
import { myEmployee } from "@/lib/services/team/employee-space";

/**
 * Lectures faites à la fois par la mise en page et par la page (menu, accueil, espace salarié) : une seule requête par
 * affichage. Le contexte d'accès vient de `currentSession`, lui-même mis en cache pour la requête : même objet partout.
 */
export const requestDashboardLayout = cache(getDashboardLayout);
export const requestMyEmployee = cache(myEmployee);
