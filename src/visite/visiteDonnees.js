// Visite virtuelle (30/11) : regles et calculs purs autour de la scene (niveaux affiches, sol du niveau, tri des obstacles, projection camera, temps).
// Sans DOM ni xeokit : les donnees de la scene sont passees en parametre, tout est teste sous node --test.

export const DUREE_DEFAUT_S = 30; // la phrase ne donne pas de duree
export const DUREE_MIN_S = 5;
export const DUREE_MAX_S = 600;
export const HAUTEUR_COUPE_CHEMIN_M = 1.2; // coupe des murs pour le calcul du chemin (sous les faux plafonds et les gaines)
export const HAUTEUR_COUPE_PLAN_M = 1.5; // plan de coupe de la vue en plan pendant les clics
export const HAUTEUR_YEUX_M = 1.8; // camera pendant la visite
export const BAS_OBSTACLE_M = 0.15; // un element plus bas (plinthe, seuil, revetement) n'arrete pas la marche
// Ce qui arrete la marche a hauteur d'homme. Les portes (IfcDoor) n'y sont pas : elles sont traitees comme ouvertes. Les fenetres sont dans les murs.
export const TYPES_OBSTACLES = ["IfcWall", "IfcWallStandardCase", "IfcCurtainWall", "IfcColumn", "IfcFurniture", "IfcBuildingElementProxy", "IfcStair", "IfcRailing", "IfcMember", "IfcPlate"];
export const TYPES_SOL = ["IfcSlab"];

/**
 * Duree de la visite en secondes : celle de la phrase, bornee ; la duree par defaut si la phrase n'en donne pas (0).
 * @param {number} valeur
 */
export function dureeDeLaVisite(valeur) {
  if (typeof valeur !== "number" || !Number.isFinite(valeur) || valeur <= 0) return DUREE_DEFAUT_S;
  return Math.min(DUREE_MAX_S, Math.max(DUREE_MIN_S, Math.round(valeur)));
}

/**
 * Niveaux affiches pendant la visite : celui du dessous (la dalle de sol peut lui etre rattachee), le niveau demande et celui du dessus (il ferme le volume).
 * Au plus bas (ou au plus haut) niveau du batiment, seuls deux niveaux.
 * @param {string[]} nomsTries noms des niveaux du drawer, du plus bas au plus haut
 * @param {string} demande nom du niveau demande
 * @returns {{ dessous: string|null, niveau: string, dessus: string|null, tous: string[] } | null} null si le niveau n'existe pas
 */
export function niveauxDeLaVisite(nomsTries, demande) {
  const k = (nomsTries || []).indexOf(demande);
  if (k < 0) return null;
  const dessous = k > 0 ? nomsTries[k - 1] : null;
  const dessus = k < nomsTries.length - 1 ? nomsTries[k + 1] : null;
  return { dessous, niveau: demande, dessus, tous: [dessous, demande, dessus].filter(Boolean) };
}

const mediane = (valeurs) => {
  const t = valeurs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!t.length) return null;
  const m = t.length >> 1;
  return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2;
};

/**
 * Altitude du sol d'un niveau, sans metadonnee d'altitude (les JSON allegés de l'hopital n'en portent pas) : mediane du bas des murs du niveau
 * (ils partent du plancher) ; a defaut, dixieme centile du bas de tous ses elements.
 * @param {Array<{ type: string, bas: number }>} elements elements du niveau (type IFC et bas de la boite)
 * @returns {number|null}
 */
export function solDuNiveau(elements) {
  const murs = (elements || []).filter((e) => e.type === "IfcWall" || e.type === "IfcWallStandardCase").map((e) => e.bas);
  const parMurs = mediane(murs);
  if (parMurs !== null) return parMurs;
  const tous = (elements || []).map((e) => e.bas).filter(Number.isFinite).sort((a, b) => a - b);
  return tous.length ? tous[Math.floor((tous.length - 1) * 0.1)] : null;
}

/**
 * Un element arrete-t-il la marche ? Type d'obstacle, et sa boite traverse la tranche entre BAS_OBSTACLE_M et la coupe au-dessus du sol.
 * @param {{ type: string, aabb: number[] }} element
 * @param {number} sol altitude du sol du niveau
 */
export function estObstacle(element, sol, coupe = HAUTEUR_COUPE_CHEMIN_M) {
  if (!element || !TYPES_OBSTACLES.includes(element.type) || !Array.isArray(element.aabb) && !ArrayBuffer.isView(element.aabb)) return false;
  return element.aabb[1] < sol + coupe && element.aabb[4] > sol + BAS_OBSTACLE_M;
}

/** Une porte du niveau (traitee comme ouverte) : IfcDoor dont la boite traverse la tranche de marche. */
export function estPorte(element, sol, coupe = HAUTEUR_COUPE_CHEMIN_M) {
  if (!element || element.type !== "IfcDoor" || !element.aabb) return false;
  return element.aabb[1] < sol + coupe && element.aabb[4] > sol + BAS_OBSTACLE_M;
}

/** Un element est-il le plancher du niveau ? Une dalle dont le dessus est au niveau du sol. */
export function estPlancher(element, sol) {
  if (!element || !TYPES_SOL.includes(element.type) || !element.aabb) return false;
  return element.aabb[4] >= sol - 0.5 && element.aabb[4] <= sol + 0.3;
}

/**
 * Un element fait-il partie du fond de la vue en plan (dalles, revetements, chapes : tout ce qui ne depasse pas du sol de plus de BAS_OBSTACLE_M) ?
 * Vu de dessus en orthographique, la coupe d'un mur ne montre que sa face du bas, a l'altitude exacte du dessus de la dalle : opaque, la dalle la recouvre
 * (constate le 30/11 : niveau 2 tout bleu, aucune cloison). Ce fond est donc rendu translucide, les murs restent visibles au-dessus.
 * @param {{ aabb: number[] }} element
 * @param {number} sol altitude du sol du niveau
 */
export function estFondDuPlan(element, sol) {
  if (!element || !element.aabb || !Number.isFinite(sol)) return false;
  return element.aabb[4] <= sol + BAS_OBSTACLE_M;
}

/** Union de boites [xmin, ymin, zmin, xmax, ymax, zmax], ou null. */
export function unionBoites(boites) {
  let u = null;
  for (const b of boites) {
    if (!b || !Number.isFinite(b[0]) || !Number.isFinite(b[3])) continue;
    u = u ? [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.min(u[2], b[2]), Math.max(u[3], b[3]), Math.max(u[4], b[4]), Math.max(u[5], b[5])] : Array.from(b);
  }
  return u;
}

/** « 0:07 », « 1:30 » : temps de la timeline. */
export function formaterTemps(secondes) {
  const s = Math.max(0, Math.floor(Number.isFinite(secondes) ? secondes : 0));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

// Produit de matrices 4 x 4 en colonnes (convention WebGL et xeokit).
function multiplier(a, b) {
  const r = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let l = 0; l < 4; l++) for (let k = 0; k < 4; k++) r[c * 4 + l] += a[k * 4 + l] * b[c * 4 + k];
  return r;
}

/** Inverse d'une matrice 4 x 4 (Gauss-Jordan), ou null si elle n'est pas inversible. */
export function inverser(m) {
  const a = [];
  for (let l = 0; l < 4; l++) a.push([m[l], m[4 + l], m[8 + l], m[12 + l], l === 0 ? 1 : 0, l === 1 ? 1 : 0, l === 2 ? 1 : 0, l === 3 ? 1 : 0]);
  for (let c = 0; c < 4; c++) {
    let pivot = c;
    for (let l = c + 1; l < 4; l++) if (Math.abs(a[l][c]) > Math.abs(a[pivot][c])) pivot = l;
    if (Math.abs(a[pivot][c]) < 1e-12) return null;
    [a[c], a[pivot]] = [a[pivot], a[c]];
    const p = a[c][c];
    for (let k = 0; k < 8; k++) a[c][k] /= p;
    for (let l = 0; l < 4; l++) {
      if (l === c) continue;
      const f = a[l][c];
      for (let k = 0; k < 8; k++) a[l][k] -= f * a[c][k];
    }
  }
  const r = new Array(16);
  for (let l = 0; l < 4; l++) for (let c = 0; c < 4; c++) r[c * 4 + l] = a[l][4 + c];
  return r;
}

/**
 * Projette un point du monde sur le canevas (pixels CSS, origine en haut a gauche).
 * @returns {[number, number] | null} null derriere la camera
 */
export function projeter(vue, projection, largeur, hauteur, point) {
  const pv = multiplier(Array.from(projection), Array.from(vue));
  const [x, y, z] = point;
  const cx = pv[0] * x + pv[4] * y + pv[8] * z + pv[12];
  const cy = pv[1] * x + pv[5] * y + pv[9] * z + pv[13];
  const cw = pv[3] * x + pv[7] * y + pv[11] * z + pv[15];
  if (cw <= 1e-9) return null;
  return [(cx / cw * 0.5 + 0.5) * largeur, (1 - (cy / cw * 0.5 + 0.5)) * hauteur];
}

/**
 * Point du plan horizontal y = altitude vise par un pixel du canevas (rayon de la camera prolonge jusqu'au plan).
 * @returns {[number, number] | null} (x, z), ou null si le rayon ne coupe pas le plan
 */
export function pointDuPlan(vue, projection, largeur, hauteur, pixel, altitude) {
  const inverse = inverser(multiplier(Array.from(projection), Array.from(vue)));
  if (!inverse) return null;
  const nx = (pixel[0] / largeur) * 2 - 1;
  const ny = 1 - (pixel[1] / hauteur) * 2;
  const deprojeter = (nz) => {
    const x = inverse[0] * nx + inverse[4] * ny + inverse[8] * nz + inverse[12];
    const y = inverse[1] * nx + inverse[5] * ny + inverse[9] * nz + inverse[13];
    const z = inverse[2] * nx + inverse[6] * ny + inverse[10] * nz + inverse[14];
    const w = inverse[3] * nx + inverse[7] * ny + inverse[11] * nz + inverse[15];
    return [x / w, y / w, z / w];
  };
  const proche = deprojeter(-1);
  const loin = deprojeter(1);
  const dy = loin[1] - proche[1];
  if (Math.abs(dy) < 1e-12) return null;
  const t = (altitude - proche[1]) / dy;
  return [proche[0] + (loin[0] - proche[0]) * t, proche[2] + (loin[2] - proche[2]) * t];
}
