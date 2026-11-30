// Regard libre de la visite virtuelle (30/11, decide par Gilles) : en pause, glisser sur la vue tourne la camera sur place (lacet et tangage), sans changer de position.
// Logique pure, sans DOM ni xeokit : le decalage est un ecart de regard par rapport a l'axe du chemin, { lacet, tangage } en radians.
// Convention : lacet positif = regard vers la gauche, tangage positif = regard vers le haut ; glisser vers la droite ou vers le bas fait suivre la scene au doigt
// (la scene glisse avec le pointeur, comme une prise de la vue).

export const LIMITE_TANGAGE_RAD = (80 * Math.PI) / 180; // pas de regard vertical exact : la camera ne se retourne jamais
export const SENSIBILITE_RAD_PX = 0.005; // environ 0,29 degre par pixel
export const TAU_RETOUR_S = 0.1; // constante de temps du retour dans l'axe : lissage court
export const SEUIL_RETOUR_RAD = (0.5 * Math.PI) / 180; // en dessous, le regard est rendu pile dans l'axe

const DEUX_PI = 2 * Math.PI;

export function decalageNul() {
  return { lacet: 0, tangage: 0 };
}

/** Vrai quand le regard est exactement dans l'axe du chemin. */
export function estDansLAxe(decalage) {
  return decalage.lacet === 0 && decalage.tangage === 0;
}

function borner(valeur, limite) {
  return Math.max(-limite, Math.min(limite, valeur));
}

// Ramene un angle dans ]-pi, pi] : le retour dans l'axe prend toujours le chemin le plus court.
function enrouler(angle) {
  const a = angle % DEUX_PI;
  if (a > Math.PI) return a - DEUX_PI;
  if (a <= -Math.PI) return a + DEUX_PI;
  return a;
}

/**
 * Decalage apres un glisse de (dx, dy) pixels. Le tangage est borne ; une valeur non finie n'a aucun effet.
 * @returns {{ lacet: number, tangage: number }}
 */
export function tournerRegard(decalage, dx, dy, { sensibilite = SENSIBILITE_RAD_PX, limiteTangage = LIMITE_TANGAGE_RAD } = {}) {
  const mx = Number.isFinite(dx) ? dx : 0;
  const my = Number.isFinite(dy) ? dy : 0;
  return {
    lacet: enrouler(decalage.lacet + mx * sensibilite),
    tangage: borner(decalage.tangage + my * sensibilite, limiteTangage)
  };
}

/**
 * Retour progressif dans l'axe sur dtS secondes (decroissance exponentielle, independante du nombre d'images par seconde).
 * Sous le seuil, le regard est rendu pile dans l'axe : le retour se termine en temps fini.
 */
export function retourVersAxe(decalage, dtS, { tau = TAU_RETOUR_S, seuil = SEUIL_RETOUR_RAD } = {}) {
  if (!(dtS > 0)) return { lacet: decalage.lacet, tangage: decalage.tangage };
  const facteur = Math.exp(-dtS / tau);
  const lacet = decalage.lacet * facteur;
  const tangage = decalage.tangage * facteur;
  if (Math.hypot(lacet, tangage) < seuil) return decalageNul();
  return { lacet, tangage };
}

/**
 * Point regarde une fois le decalage applique : la camera reste en `eye`, seule la direction tourne autour de la verticale (lacet) puis vers le haut (tangage).
 * Decalage nul : le point `look` d'origine est rendu tel quel.
 * @param {number[]} eye position de la camera (inchangee)
 * @param {number[]} look point regarde dans l'axe du chemin
 * @returns {number[]}
 */
export function orienterRegard(eye, look, decalage, { limiteTangage = LIMITE_TANGAGE_RAD } = {}) {
  if (estDansLAxe(decalage)) return [look[0], look[1], look[2]];
  const dx = look[0] - eye[0];
  const dy = look[1] - eye[1];
  const dz = look[2] - eye[2];
  const distance = Math.hypot(dx, dy, dz);
  if (!(distance > 0)) return [look[0], look[1], look[2]];
  const lacet = Math.atan2(dx, dz) + decalage.lacet;
  const tangage = borner(Math.asin(Math.max(-1, Math.min(1, dy / distance))) + decalage.tangage, limiteTangage);
  const horizontal = Math.cos(tangage) * distance;
  return [eye[0] + Math.sin(lacet) * horizontal, eye[1] + Math.sin(tangage) * distance, eye[2] + Math.cos(lacet) * horizontal];
}
