/**
 * « Payslip », « fridge », « 排班 » : le mot tapé par quelqu'un de l'équipe qui parle peu français, rendu par le mot des
 * pages d'ALTAIR (C08-274). Seulement la recherche entière, jamais un mot dans une phrase, et jamais un mot qui existe aussi
 * en français (« menu », « stock », « four »). Règles pures.
 */
import { sansAccent } from "@/lib/format/sans-accent";

/** Mot français des pages, puis ses équivalents. Les pluriels anglais en « s » se lisent seuls. */
const MOTS: readonly [string, string][] = [
  ["bulletin de paie", "payslip|pay slip|payroll|salary|wages|nomina|工资|工资单"],
  ["planning", "schedule|work schedule|shift schedule|rota|roster|horario|排班|班表"],
  ["facture", "invoice|bill|发票"],
  ["commande", "order|purchase order|pedido|订单|订货"],
  ["livraison", "delivery|entrega|送货|收货"],
  ["fournisseur", "supplier|vendor|proveedor|供应商"],
  ["frigo", "fridge|refrigerator|nevera|冰箱"],
  ["congélateur", "freezer|congelador|冷冻柜"],
  ["température", "temperature check|temperature log|temperatura|温度"],
  ["nettoyage", "cleaning|limpieza|清洁|打扫"],
  ["allergènes", "allergen|allergy|allergies|alergenos|过敏原"],
  ["étiquette", "label|food label|etiqueta|标签"],
  ["dlc", "expiry date|expiration date|expiry|use by|best before|caducidad|保质期"],
  ["pertes", "waste|food waste|breakage|损耗"],
  ["inventaire", "inventory|stock count|stocktake|inventario|库存|盘点"],
  ["fiches techniques", "recipe|receta|食谱|菜谱"],
  ["équipe", "staff|employee|team|empleado|员工"],
  ["congés", "holiday|day off|days off|time off|leave|annual leave|paid leave|vacation|vacaciones|休假|请假"],
  ["arrêt maladie", "sick leave|sick day|病假"],
  ["contrat", "contract|work contract|contrato|合同"],
  ["pointeuse", "clock in|clock out|time clock|timesheet|打卡|考勤"],
  ["réservations", "booking|reservation list|reserva|预订"],
  ["avis", "review|google review|reseña|评价"],
  ["ventes", "sale|revenue|turnover|销售"],
  ["trésorerie", "bank|bank account|cash flow|银行"],
  ["panne", "broken|breakdown|repair|out of order|故障|维修"],
  ["mot de passe", "password|change password|contraseña|密码"],
  ["déconnexion", "logout|log out|sign out|退出"],
  ["réglages", "settings|ajustes|设置"],
  // Un danger : lu ensuite par `emergencyFor`, qui donne la consigne et les numéros.
  ["samu", "emergency|ambulance|emergency number|call an ambulance|emergencia|救命|急救"],
  ["feu", "fire|fuego|着火|火灾"],
  ["étouffement", "choking|窒息"],
  ["arrêt cardiaque", "heart attack|cardiac arrest|cpr"],
];

const cle = (v: string) =>
  sansAccent(v)
    .toLowerCase()
    .replace(/[?!.,;:]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
const PAR_MOT = new Map(MOTS.flatMap(([fr, mots]) => mots.split("|").map((m) => [cle(m), fr] as const)));

/** Le mot français pour cette recherche, ou null si elle n'est pas un mot connu d'une autre langue. */
export function enFrancais(q: string): string | null {
  const k = cle(q).replace(/^(?:my|the|mi|el|la) (?=[a-z])/, "");
  return PAR_MOT.get(k) ?? (k.endsWith("s") ? PAR_MOT.get(k.slice(0, -1)) : undefined) ?? null;
}

/** Dite au-dessus des résultats : la personne apprend le mot affiché dans les pages. */
export const motFrancais = (fr: string) => `En français : « ${fr} ».`;
