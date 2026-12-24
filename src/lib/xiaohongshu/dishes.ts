/**
 * Plats français courants et leur nom usuel en chinois simplifié (v0.791). Correspondance exacte seulement (après retrait
 * de « maison », « du chef »…) : un plat inconnu n'est jamais traduit à moitié, le restaurant écrit lui-même son nom.
 */
const TABLE: Record<string, string> = {
  "soupe à l'oignon": "法式洋葱汤",
  "soupe à l'oignon gratinée": "法式焗洋葱汤",
  "gratinée à l'oignon": "法式焗洋葱汤",
  "soupe de poisson": "法式鱼汤",
  bouillabaisse: "马赛鱼汤",
  velouté: "法式浓汤",
  escargots: "法式焗蜗牛",
  "escargots de bourgogne": "勃艮第焗蜗牛",
  "foie gras": "法式鹅肝",
  "foie gras poêlé": "香煎鹅肝",
  "terrine de campagne": "乡村肉冻",
  "oeufs mayonnaise": "蛋黄酱鸡蛋",
  "oeuf mayonnaise": "蛋黄酱鸡蛋",
  "oeufs mimosa": "含羞草鸡蛋",
  "oeuf parfait": "低温慢煮蛋",
  "poireaux vinaigrette": "油醋汁韭葱",
  "salade niçoise": "尼斯沙拉",
  "salade césar": "凯撒沙拉",
  "salade de chèvre chaud": "热山羊奶酪沙拉",
  "salade verte": "蔬菜沙拉",
  "tartare de saumon": "三文鱼塔塔",
  "saumon fumé": "烟熏三文鱼",
  "tartare de thon": "金枪鱼塔塔",
  "carpaccio de boeuf": "生牛肉薄片",
  huîtres: "生蚝",
  "plateau de fruits de mer": "法式海鲜拼盘",
  burrata: "布拉塔奶酪",
  "planche mixte": "火腿奶酪拼盘",
  "planche de charcuterie": "法式火腿拼盘",
  "plateau de fromages": "法式奶酪拼盘",
  "assiette de fromages": "法式奶酪拼盘",
  "planche de fromages": "法式奶酪拼盘",
  "boeuf bourguignon": "勃艮第炖牛肉",
  "pot-au-feu": "法式炖牛肉蔬菜",
  "blanquette de veau": "白汁炖小牛肉",
  "coq au vin": "红酒炖鸡",
  cassoulet: "法式白豆炖肉",
  "confit de canard": "油封鸭腿",
  "cuisse de canard confite": "油封鸭腿",
  "magret de canard": "香煎鸭胸",
  "parmentier de canard": "鸭肉土豆泥焗",
  "hachis parmentier": "法式牛肉土豆泥焗",
  "steak frites": "牛排配薯条",
  "steak-frites": "牛排配薯条",
  "entrecôte frites": "肋眼牛排配薯条",
  entrecôte: "肋眼牛排",
  "côte de boeuf": "带骨肋眼牛排",
  "filet de boeuf": "菲力牛排",
  "faux-filet": "西冷牛排",
  "bavette à l'échalote": "红葱头牛排",
  "onglet à l'échalote": "红葱头牛排",
  "pavé de rumsteck": "臀肉牛排",
  "steak au poivre": "黑胡椒牛排",
  "tartare de boeuf": "鞑靼牛肉",
  "steak tartare": "鞑靼牛肉",
  "tournedos rossini": "罗西尼鹅肝牛排",
  "souris d'agneau": "慢炖羊腿",
  "gigot d'agneau": "烤羊腿",
  "carré d'agneau": "烤羊排",
  "côtelettes d'agneau": "香煎羊排",
  "escalope de veau": "小牛排",
  "escalope milanaise": "米兰炸小牛排",
  "poulet rôti": "法式烤鸡",
  "demi-poulet rôti": "法式烤半鸡",
  "suprême de volaille": "香煎鸡胸",
  "saucisse purée": "香肠配土豆泥",
  "choucroute garnie": "阿尔萨斯酸菜香肠锅",
  choucroute: "阿尔萨斯酸菜香肠锅",
  "moules frites": "青口贝配薯条",
  "moules-frites": "青口贝配薯条",
  "moules marinières": "白酒煮青口贝",
  "sole meunière": "黄油煎龙利鱼",
  "pavé de saumon": "香煎三文鱼",
  "dos de cabillaud": "香煎鳕鱼",
  "filet de bar": "香煎鲈鱼",
  "fish and chips": "炸鱼薯条",
  "noix de saint-jacques": "香煎扇贝",
  "saint-jacques": "香煎扇贝",
  "croque-monsieur": "法式火腿奶酪三明治",
  "croque monsieur": "法式火腿奶酪三明治",
  "croque-madame": "法式煎蛋火腿三明治",
  "croque madame": "法式煎蛋火腿三明治",
  "quiche lorraine": "洛林咸派",
  omelette: "法式煎蛋卷",
  ratatouille: "普罗旺斯炖菜",
  "gratin dauphinois": "奶油焗土豆",
  "risotto aux champignons": "蘑菇烩饭",
  "raclette savoyarde": "萨瓦烤奶酪",
  raclette: "烤奶酪",
  "fondue savoyarde": "奶酪火锅",
  tartiflette: "奶酪土豆焗",
  "galette complète": "布列塔尼荞麦可丽饼",
  cheeseburger: "芝士汉堡",
  "burger frites": "汉堡配薯条",
  "crème brûlée": "焦糖布丁",
  "crème caramel": "焦糖炖蛋",
  "mousse au chocolat": "巧克力慕斯",
  "fondant au chocolat": "熔岩巧克力蛋糕",
  "moelleux au chocolat": "熔岩巧克力蛋糕",
  "coulant au chocolat": "熔岩巧克力蛋糕",
  "tarte tatin": "反烤苹果塔",
  "tarte aux pommes": "法式苹果塔",
  "tarte au citron": "柠檬塔",
  "tarte au citron meringuée": "蛋白霜柠檬塔",
  "tarte aux fraises": "草莓塔",
  profiteroles: "巧克力泡芙",
  "paris-brest": "巴黎车轮泡芙",
  "île flottante": "漂浮之岛",
  "baba au rhum": "朗姆酒蛋糕",
  "café gourmand": "咖啡配小甜点",
  "crêpe suzette": "橙香可丽饼",
  crêpes: "法式可丽饼",
  gaufre: "华夫饼",
  "pain perdu": "法式吐司",
  profiterole: "巧克力泡芙",
  tiramisu: "提拉米苏",
  macarons: "马卡龙",
  croissant: "可颂",
  "pain au chocolat": "巧克力面包",
  "vin chaud": "热红酒",
  "chocolat chaud": "热巧克力",
};

/** Nom comparable : minuscules, sans accents ni ligature, sans « maison », « du chef », « traditionnel »… */
export function dishKey(name: string): string {
  return name
    .toLocaleLowerCase("fr")
    .replaceAll("œ", "oe")
    .replace(/[’`]/g, "'")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/(^|\s)(faite? maison|maison|du chef|de la maison|traditionnel(le)?s?|notre|nos)(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
const BY_KEY = new Map(Object.entries(TABLE).map(([fr, zh]) => [dishKey(fr), zh]));

/** Nom chinois d'un plat : celui écrit par le restaurant d'abord, puis la liste ; null si inconnu (jamais inventé). */
export function dishInChinese(name: string, own: Readonly<Record<string, string>> = {}): string | null {
  const k = dishKey(name);
  if (!k) return null;
  return (Object.hasOwn(own, k) ? own[k] : null) || BY_KEY.get(k) || null;
}

/**
 * Photos gardées quand le sujet change : celle mise d'office pour le plat précédent s'en va (sinon la photo du premier plat
 * partait avec le nom du second), celles choisies à la main restent (C04-111).
 */
export function photosDuSujet(current: string[], previousAuto?: string, nextAuto?: string): string[] {
  const untouched = !current.length || (current.length === 1 && current[0] === previousAuto);
  if (!untouched) return current;
  return nextAuto ? [nextAuto] : [];
}
