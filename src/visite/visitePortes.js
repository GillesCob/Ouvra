// Visite virtuelle (30/11, decide par Gilles) : les portes traversees par le chemin s'effacent devant la camera, en logique pure (teste sous node --test).
//
// Une porte (IfcDoor) dont l'emprise au sol (x, z) est coupee par le chemin disparait en fondu juste avant que la camera l'atteigne et reapparait une fois
// passee. Tout se calcule sur l'abscisse curviligne s de la camera (metres parcourus) : l'opacite d'une porte ne depend que de s, donc lecture, Rejouer et
// curseur de la timeline (en avant comme en arriere) donnent toujours le meme etat de porte pour un meme instant.

import { distanceAuTemps } from "./visiteChemin.js";

export const AVANCE_PORTE_M = 1.5; // la porte est entierement effacee a cette distance avant son emprise
export const FONDU_PORTE_M = 0.6; // longueur parcourue pendant le fondu (disparition comme reapparition)
export const RETOUR_PORTE_M = 0.5; // la porte commence a reapparaitre a cette distance apres son emprise (derriere la camera)
export const MARGE_PORTE_M = 0.05; // emprise de la porte elargie de cette marge (porte mince, chemin qui la coupe en biais)

// Parametres d'entree et de sortie du segment [a, b] dans le rectangle (x0, z0, x1, z1) (methode des dalles) ; null s'il ne le coupe pas.
function intersectionSegment(a, b, x0, z0, x1, z1) {
  let t0 = 0;
  let t1 = 1;
  const d = [b[0] - a[0], b[1] - a[1]];
  const bornes = [[x0, x1], [z0, z1]];
  for (let axe = 0; axe < 2; axe++) {
    const [min, max] = bornes[axe];
    if (Math.abs(d[axe]) < 1e-12) {
      if (a[axe] < min || a[axe] > max) return null;
      continue;
    }
    let ta = (min - a[axe]) / d[axe];
    let tb = (max - a[axe]) / d[axe];
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

/**
 * Portes traversees par le chemin et l'abscisse curviligne de leur traversee.
 * @param {Array<[number, number]>} points chemin (x, z)
 * @param {Array<{ id: string, boite: number[] }>} portes boite [xmin, ymin, zmin, xmax, ymax, zmax]
 * @returns {Array<{ id: string, entree: number, sortie: number }>} une entree par porte traversee (de la premiere entree a la derniere sortie), dans l'ordre du chemin
 */
export function portesSurChemin(points, portes, { marge = MARGE_PORTE_M } = {}) {
  if (!Array.isArray(points) || points.length < 2) return [];
  const sortie = [];
  for (const porte of portes || []) {
    const b = porte && porte.boite;
    if (!b || ![0, 2, 3, 5].every((k) => Number.isFinite(b[k]))) continue;
    let entree = Infinity;
    let fin = -Infinity;
    let s = 0;
    for (let k = 1; k < points.length; k++) {
      const p = points[k - 1];
      const q = points[k];
      const longueur = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const r = intersectionSegment(p, q, b[0] - marge, b[2] - marge, b[3] + marge, b[5] + marge);
      if (r) {
        entree = Math.min(entree, s + r[0] * longueur);
        fin = Math.max(fin, s + r[1] * longueur);
      }
      s += longueur;
    }
    if (entree <= fin) sortie.push({ id: porte.id, entree, sortie: fin });
  }
  return sortie.sort((p, q) => p.entree - q.entree);
}

/**
 * Opacite d'une porte (1 = normale, 0 = effacee) quand la camera a parcouru s metres.
 * @param {number} s
 * @param {{ entree: number, sortie: number }} passage
 */
export function opacitePorte(s, passage, { avance = AVANCE_PORTE_M, fondu = FONDU_PORTE_M, retour = RETOUR_PORTE_M } = {}) {
  const effacee = passage.entree - avance; // entierement effacee a partir d'ici
  const revenue = passage.sortie + retour; // commence a revenir a partir d'ici
  if (s <= effacee - fondu || s >= revenue + fondu) return 1;
  if (s < effacee) return (effacee - s) / fondu;
  if (s > revenue) return (s - revenue) / fondu;
  return 0;
}

/** Temps auquel la camera a parcouru s metres (inverse de distanceAuTemps, par dichotomie : la distance croit avec le temps). */
export function tempsADistance(s, longueur, duree) {
  if (!(duree > 0) || !(longueur > 0) || s <= 0) return 0;
  if (s >= longueur) return duree;
  let bas = 0;
  let haut = duree;
  for (let n = 0; n < 50; n++) {
    const milieu = (bas + haut) / 2;
    if (distanceAuTemps(milieu, longueur, duree) < s) bas = milieu; else haut = milieu;
  }
  return (bas + haut) / 2;
}

/**
 * Intervalle de temps pendant lequel chaque porte traversee n'est pas a son opacite normale (fondus compris), bornes a la duree de la visite.
 * @returns {Array<{ id: string, entree: number, sortie: number, debut: number, fin: number }>}
 */
export function intervallesDesPortes(passages, longueur, duree, { avance = AVANCE_PORTE_M, fondu = FONDU_PORTE_M, retour = RETOUR_PORTE_M } = {}) {
  return passages.map((p) => ({
    ...p,
    debut: tempsADistance(p.entree - avance - fondu, longueur, duree),
    fin: tempsADistance(p.sortie + retour + fondu, longueur, duree)
  }));
}
