// Visite virtuelle (30/11) : le calcul du CHEMIN, en logique pure (sans DOM, sans xeokit, teste sous node --test).
//
// Entree : une grille d'occupation 2D du niveau (plan horizontal X / Z de la scene, Y vers le haut), construite ailleurs depuis la scene
// (src/visite/visiteGrille.js) : `obstacle` = la coupe des murs et des obstacles a 1,20 m au-dessus du sol, `sol` = la ou il y a un plancher (null = partout).
// Etapes :
//   0. ouverture des portes (traitees comme ouvertes : leur emprise est videe dans la coupe des murs) ;
//   1. bouchage des ecarts de quelques centimetres entre murs (dilatation de BOUCHAGE_M) ; hors plancher = bloque (on ne sort pas du batiment) ;
//   2. transformee de distance euclidienne exacte (Felzenszwalb) : distance de chaque cellule a la paroi la plus proche ;
//   3. zone de passage = cellules a au moins DEGAGEMENT_M d'une paroi, composantes connexes (pour dire « aucun chemin » sans chercher) ;
//   4. recalage d'un clic (dans un mur, hors du batiment) sur la cellule de passage la plus proche ;
//   5. plus court chemin PONDERE (A* sur 8 voisins, sans couper les angles) : le cout d'un pas augmente pres des parois (1 + POIDS_PAROIS / distance),
//      le chemin suit donc l'axe median des couloirs et reste le plus court dans les grands espaces ;
//   6. simplification en segments droits (Ramer-Douglas-Peucker, chaque segment verifie sur la grille : jamais a travers un mur), virages arrondis aux
//      seuls changements de direction (decide par Gilles le 30/11 : les mouvements gauche-droite d'un chemin lisse point par point etaient inconfortables) ;
//   7. trajet en fonction du temps : position et point de regard anticipe (en ligne droite, le regard reste dans l'axe), t de 0 a la duree.
// Unites : metres (verifie le 30/11 sur l'hopital : portes de 2,21 m, niveaux espaces de 5 m).

export const RESOLUTION_M = 0.1; // taille d'une cellule
export const BOUCHAGE_M = 0.1; // ecarts bouches entre parois : jusqu'a 2 x 0,1 m
export const DEGAGEMENT_M = 0.15; // distance minimale du chemin aux parois (apres bouchage) : mesure le 30/11 sur le niveau 2 de l'hopital, 0,25 m isolait des pieces derriere des portes de 0,8 m
export const POIDS_PAROIS = 0.6; // force qui eloigne le chemin des parois (0 = plus court chemin pur, colle aux angles)
export const TOLERANCE_SIMPLIFICATION_M = 0.4; // ecart maximal entre le chemin brut et ses segments droits
export const COUPE_VIRAGE_M = 1.2; // un virage commence au plus a cette distance du coin (arrondi, borne a 45 % des segments voisins)
export const ANGLE_VIRAGE_MIN_RAD = (3 * Math.PI) / 180; // en dessous, le coin n'est pas arrondi (ligne quasi droite)
const PAS_VERIFICATION = 0.25; // verification d'un segment sur la grille : un point tous les quarts de cellule
const POINTS_VIRAGE = 8;
export const REGARD_M = 2.5; // le regard vise ce point du chemin en avant de la camera
export const ACCELERATION_MAX_S = 1.5; // depart et arrivee en douceur
export const DISTANCE_MIN_M = 1; // depart et arrivee plus proches : rien a visiter

const INFINI = 1e20;
const RACINE_2 = Math.SQRT2;
// 8 voisins : [di, dj, longueur en cellules]
const VOISINS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, RACINE_2], [1, -1, RACINE_2], [-1, 1, RACINE_2], [-1, -1, RACINE_2]];

/**
 * Grille vide du plan d'un niveau.
 * @param {{ x0: number, z0: number, nx: number, nz: number, res?: number }} cadre coin (x0, z0) en metres, nombre de cellules en X et en Z
 * @returns {{ x0: number, z0: number, nx: number, nz: number, res: number, obstacle: Uint8Array, sol: Uint8Array|null }}
 */
export function creerGrille({ x0, z0, nx, nz, res = RESOLUTION_M }) {
  if (!(nx > 0 && nz > 0 && res > 0) || !Number.isFinite(x0) || !Number.isFinite(z0)) throw new Error("Grille de visite mal formée.");
  return { x0, z0, nx, nz, res, obstacle: new Uint8Array(nx * nz), sol: null };
}

/** Cellule (i, j) qui contient le point (x, z), bornee a la grille. */
export function celluleDe(grille, x, z) {
  const i = Math.min(grille.nx - 1, Math.max(0, Math.floor((x - grille.x0) / grille.res)));
  const j = Math.min(grille.nz - 1, Math.max(0, Math.floor((z - grille.z0) / grille.res)));
  return { i, j };
}

/** Centre (x, z) de la cellule (i, j). */
export function centreDe(grille, i, j) {
  return [grille.x0 + (i + 0.5) * grille.res, grille.z0 + (j + 0.5) * grille.res];
}

/**
 * Ouvre les portes : vide les cellules d'obstacle sous l'emprise (x, z) de chaque porte. Les murs de l'hopital ne sont pas perces a leurs portes (verifie le
 * 30/11 : les 56 portes du niveau 2 tombaient dans un mur plein) ; une porte est traitee comme ouverte, donc on la decoupe dans le mur.
 * @param {ReturnType<typeof creerGrille>} grille modifiee en place
 * @param {Array<number[]>} boites boites [xmin, ymin, zmin, xmax, ymax, zmax] des portes
 * @returns {number} nombre de cellules ouvertes
 */
export function ouvrirPortes(grille, boites) {
  let ouvertes = 0;
  for (const b of boites || []) {
    if (!b || !Number.isFinite(b[0]) || !Number.isFinite(b[5])) continue;
    const debut = celluleDe(grille, b[0], b[2]);
    const fin = celluleDe(grille, b[3], b[5]);
    for (let j = debut.j; j <= fin.j; j++) {
      for (let i = debut.i; i <= fin.i; i++) {
        const k = j * grille.nx + i;
        if (grille.obstacle[k]) { grille.obstacle[k] = 0; ouvertes++; }
      }
    }
  }
  return ouvertes;
}

// Transformee de distance 1D (Felzenszwalb et Huttenlocher) : d[q] = min_p ((q - p)^2 + f[p]).
function distance1D(f, n, d, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -INFINI;
  z[1] = INFINI;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INFINI;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/**
 * Transformee de distance euclidienne exacte : pour chaque cellule, distance (en cellules) a la cellule marquee la plus proche.
 * @param {Uint8Array} masque 1 = paroi
 * @returns {Float64Array} 0 sur les parois, Infinity si la grille n'a aucune paroi
 */
export function transformeeDistance(masque, nx, nz) {
  const n = nx * nz;
  const carres = new Float64Array(n);
  let aucune = true;
  for (let k = 0; k < n; k++) {
    carres[k] = masque[k] ? 0 : INFINI;
    if (masque[k]) aucune = false;
  }
  const sortie = new Float64Array(n);
  if (aucune) return sortie.fill(Infinity);
  const max = Math.max(nx, nz);
  const f = new Float64Array(max);
  const d = new Float64Array(max);
  const v = new Int32Array(max);
  const z = new Float64Array(max + 1);
  for (let i = 0; i < nx; i++) { // colonnes
    for (let j = 0; j < nz; j++) f[j] = carres[j * nx + i];
    distance1D(f, nz, d, v, z);
    for (let j = 0; j < nz; j++) carres[j * nx + i] = d[j];
  }
  for (let j = 0; j < nz; j++) { // lignes
    const base = j * nx;
    for (let i = 0; i < nx; i++) f[i] = carres[base + i];
    distance1D(f, nx, d, v, z);
    for (let i = 0; i < nx; i++) sortie[base + i] = Math.sqrt(d[i]);
  }
  return sortie;
}

/**
 * Prepare la grille pour la recherche : bouchage, distances aux parois (metres), zone de passage et ses composantes connexes.
 * @param {ReturnType<typeof creerGrille>} grille
 * @param {{ bouchageM?: number, degagementM?: number }} [options]
 */
export function preparerGrille(grille, { bouchageM = BOUCHAGE_M, degagementM = DEGAGEMENT_M } = {}) {
  const { nx, nz, res } = grille;
  const n = nx * nz;
  const versParois = transformeeDistance(grille.obstacle, nx, nz);
  const rayon = bouchageM / res + 1e-9;
  const bloque = new Uint8Array(n);
  for (let k = 0; k < n; k++) bloque[k] = versParois[k] <= rayon || (grille.sol && !grille.sol[k]) ? 1 : 0;
  const cellules = transformeeDistance(bloque, nx, nz);
  const distance = new Float64Array(n);
  const libre = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    distance[k] = cellules[k] * res;
    libre[k] = !bloque[k] && distance[k] >= degagementM ? 1 : 0;
  }
  return { ...grille, distance, libre, composantes: composantesConnexes(libre, nx, nz) };
}

// Numero de composante (8-connexite, angles non coupes comme dans l'A*) de chaque cellule libre, -1 ailleurs.
function composantesConnexes(libre, nx, nz) {
  const n = nx * nz;
  const comp = new Int32Array(n).fill(-1);
  const file = new Int32Array(n);
  let numero = 0;
  for (let depart = 0; depart < n; depart++) {
    if (!libre[depart] || comp[depart] !== -1) continue;
    let tete = 0;
    let queue = 0;
    file[queue++] = depart;
    comp[depart] = numero;
    while (tete < queue) {
      const k = file[tete++];
      const i = k % nx;
      const j = (k - i) / nx;
      for (const [di, dj] of VOISINS) {
        const vi = i + di;
        const vj = j + dj;
        if (vi < 0 || vj < 0 || vi >= nx || vj >= nz) continue;
        const kv = vj * nx + vi;
        if (!libre[kv] || comp[kv] !== -1) continue;
        if (di && dj && (!libre[j * nx + vi] || !libre[vj * nx + i])) continue;
        comp[kv] = numero;
        file[queue++] = kv;
      }
    }
    numero++;
  }
  return comp;
}

/**
 * Recale un point sur la zone de passage la plus proche (clic dans un mur, hors du batiment ou hors de la grille).
 * @returns {{ i: number, j: number, point: [number, number], recale: boolean } | null} null si la grille n'a aucune zone de passage
 */
export function recaler(prepa, x, z) {
  const { nx, nz, libre } = prepa;
  const dedans = x >= prepa.x0 && z >= prepa.z0 && x < prepa.x0 + nx * prepa.res && z < prepa.z0 + nz * prepa.res;
  const { i, j } = celluleDe(prepa, x, z);
  const k0 = j * nx + i;
  if (dedans && libre[k0]) return { i, j, point: centreDe(prepa, i, j), recale: false };
  // Parcours en largeur depuis la cellule visee : la premiere cellule libre rencontree est (a la discretisation pres) la plus proche.
  const vu = new Uint8Array(nx * nz);
  const file = new Int32Array(nx * nz);
  let tete = 0;
  let queue = 0;
  file[queue++] = k0;
  vu[k0] = 1;
  let meilleur = -1;
  let meilleureDistance = Infinity;
  let anneauLimite = Infinity;
  while (tete < queue) {
    const k = file[tete++];
    const ci = k % nx;
    const cj = (k - ci) / nx;
    const anneau = Math.max(Math.abs(ci - i), Math.abs(cj - j));
    if (anneau > anneauLimite) break;
    if (libre[k]) {
      const dist = Math.hypot(ci - i, cj - j);
      if (dist < meilleureDistance) { meilleureDistance = dist; meilleur = k; }
      anneauLimite = Math.ceil(meilleureDistance); // une cellule plus proche ne peut plus etre au-dela de cet anneau
      continue;
    }
    for (const [di, dj] of VOISINS) {
      const vi = ci + di;
      const vj = cj + dj;
      if (vi < 0 || vj < 0 || vi >= nx || vj >= nz) continue;
      const kv = vj * nx + vi;
      if (vu[kv]) continue;
      vu[kv] = 1;
      file[queue++] = kv;
    }
  }
  if (meilleur < 0) return null;
  const ri = meilleur % nx;
  const rj = (meilleur - ri) / nx;
  return { i: ri, j: rj, point: centreDe(prepa, ri, rj), recale: true };
}

// File de priorite (tas binaire) sur des indices de cellules.
function creerTas() {
  let cles = new Float64Array(1024);
  let valeurs = new Int32Array(1024);
  let taille = 0;
  return {
    get taille() { return taille; },
    pousser(cle, valeur) {
      if (taille === cles.length) {
        const c = new Float64Array(taille * 2); c.set(cles); cles = c;
        const v = new Int32Array(taille * 2); v.set(valeurs); valeurs = v;
      }
      let k = taille++;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (cles[p] <= cle) break;
        cles[k] = cles[p]; valeurs[k] = valeurs[p]; k = p;
      }
      cles[k] = cle; valeurs[k] = valeur;
    },
    extraire() {
      const sortie = valeurs[0];
      const cle = cles[--taille];
      const valeur = valeurs[taille];
      let k = 0;
      for (;;) {
        let e = 2 * k + 1;
        if (e >= taille) break;
        if (e + 1 < taille && cles[e + 1] < cles[e]) e++;
        if (cles[e] >= cle) break;
        cles[k] = cles[e]; valeurs[k] = valeurs[e]; k = e;
      }
      cles[k] = cle; valeurs[k] = valeur;
      return sortie;
    }
  };
}

/**
 * Plus court chemin pondere entre deux cellules libres (A*), qui reste a distance des parois.
 * @returns {Array<[number, number]> | null} centres (x, z) des cellules, du depart a l'arrivee ; null si aucun chemin
 */
export function plusCourtChemin(prepa, depart, arrivee, { poids = POIDS_PAROIS } = {}) {
  const { nx, nz, libre, distance, res } = prepa;
  const kd = depart.j * nx + depart.i;
  const ka = arrivee.j * nx + arrivee.i;
  if (!libre[kd] || !libre[ka] || prepa.composantes[kd] !== prepa.composantes[ka]) return null;
  const n = nx * nz;
  const g = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const ferme = new Uint8Array(n);
  const tas = creerTas();
  const heuristique = (k) => {
    const i = k % nx;
    return Math.hypot(i - arrivee.i, (k - i) / nx - arrivee.j) * res;
  };
  g[kd] = 0;
  tas.pousser(heuristique(kd), kd);
  while (tas.taille) {
    const k = tas.extraire();
    if (ferme[k]) continue;
    if (k === ka) break;
    ferme[k] = 1;
    const i = k % nx;
    const j = (k - i) / nx;
    for (const [di, dj, longueur] of VOISINS) {
      const vi = i + di;
      const vj = j + dj;
      if (vi < 0 || vj < 0 || vi >= nx || vj >= nz) continue;
      const kv = vj * nx + vi;
      if (!libre[kv] || ferme[kv]) continue;
      if (di && dj && (!libre[j * nx + vi] || !libre[vj * nx + i])) continue; // jamais en coupant l'angle d'un mur
      const cout = g[k] + longueur * res * (1 + poids / Math.max(distance[kv], 0.05));
      if (cout < g[kv]) {
        g[kv] = cout;
        parent[kv] = k;
        tas.pousser(cout + heuristique(kv), kv);
      }
    }
  }
  if (parent[ka] === -1 && ka !== kd) return null;
  const cellules = [];
  for (let k = ka; k !== -1; k = parent[k]) cellules.push(k);
  cellules.reverse();
  return cellules.map((k) => { const i = k % nx; return centreDe(prepa, i, (k - i) / nx); });
}

// Longueurs cumulees d'une polyligne [[x, z], ...].
function cumuls(points) {
  const c = [0];
  for (let k = 1; k < points.length; k++) c.push(c[k - 1] + Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]));
  return c;
}

// Point a l'abscisse curviligne s (bornee) d'une polyligne dont les cumuls sont donnes.
function pointA(points, c, s) {
  const total = c[c.length - 1];
  if (points.length === 1 || s <= 0) return points[0].slice();
  if (s >= total) return points[points.length - 1].slice();
  let bas = 0;
  let haut = c.length - 1;
  while (haut - bas > 1) {
    const milieu = (bas + haut) >> 1;
    if (c[milieu] <= s) bas = milieu; else haut = milieu;
  }
  const t = (s - c[bas]) / Math.max(c[haut] - c[bas], 1e-12);
  return [points[bas][0] + (points[haut][0] - points[bas][0]) * t, points[bas][1] + (points[haut][1] - points[bas][1]) * t];
}

/** Reechantillonne une polyligne a pas constant (le premier et le dernier point sont gardes). */
export function reechantillonner(points, pas) {
  if (points.length < 2) return points.map((p) => p.slice());
  const c = cumuls(points);
  const total = c[c.length - 1];
  const nombre = Math.max(1, Math.round(total / pas));
  const sortie = [];
  for (let k = 0; k <= nombre; k++) sortie.push(pointA(points, c, (total * k) / nombre));
  return sortie;
}

/**
 * Le segment [a, b] reste-t-il dans la zone de passage ? Verifie point par point (un quart de cellule) : il ne traverse ni mur ni angle de mur.
 * @param {[number, number]} a
 * @param {[number, number]} b
 */
export function segmentLibre(prepa, a, b) {
  const { nx, nz, res, libre, x0, z0 } = prepa;
  const longueur = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const pas = Math.max(1, Math.ceil(longueur / (res * PAS_VERIFICATION)));
  for (let k = 0; k <= pas; k++) {
    const x = a[0] + ((b[0] - a[0]) * k) / pas;
    const z = a[1] + ((b[1] - a[1]) * k) / pas;
    const i = Math.floor((x - x0) / res);
    const j = Math.floor((z - z0) / res);
    if (i < 0 || j < 0 || i >= nx || j >= nz || !libre[j * nx + i]) return false;
  }
  return true;
}

// Distance du point p a la droite (a, b) (au point a si a et b sont confondus).
function ecartALaDroite(p, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const n = Math.hypot(dx, dz);
  if (n < 1e-12) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs(dx * (p[1] - a[1]) - dz * (p[0] - a[0])) / n;
}

/**
 * Simplifie un chemin en segments droits (Ramer-Douglas-Peucker) : un point intermediaire est garde s'il s'ecarte de plus de `tolerance` du segment
 * qui le remplacerait, ou si ce segment sortirait de la zone de passage (il traverserait un mur).
 * @param {Array<[number, number]>} points chemin brut (centres de cellules libres)
 * @returns {Array<[number, number]>} sous-liste des points, extremites gardees
 */
export function simplifierChemin(prepa, points, { tolerance = TOLERANCE_SIMPLIFICATION_M } = {}) {
  if (points.length < 3) return points.map((p) => p.slice());
  const garde = new Uint8Array(points.length);
  garde[0] = 1;
  garde[points.length - 1] = 1;
  const pile = [[0, points.length - 1]];
  while (pile.length) {
    const [a, b] = pile.pop();
    if (b - a < 2) continue;
    let pire = -1;
    let ecart = -1;
    for (let k = a + 1; k < b; k++) {
      const e = ecartALaDroite(points[k], points[a], points[b]);
      if (e > ecart) { ecart = e; pire = k; }
    }
    if (ecart <= tolerance && segmentLibre(prepa, points[a], points[b])) continue;
    const coupe = ecart > 1e-9 ? pire : (a + b) >> 1; // points alignes mais segment bloque : coupe au milieu
    garde[coupe] = 1;
    pile.push([a, coupe], [coupe, b]);
  }
  return points.filter((_, k) => garde[k]).map((p) => p.slice());
}

/**
 * Arrondit les coins d'un chemin en segments droits : a chaque changement de direction, le coin est remplace par une courbe de Bezier quadratique qui
 * commence et finit sur les deux segments. La courbe est verifiee sur la grille ; si elle frole un mur, elle est resserree, au pire le coin reste vif.
 * Les segments droits restent droits.
 * @param {Array<[number, number]>} points sortie de simplifierChemin
 * @returns {Array<[number, number]>}
 */
export function arrondirVirages(prepa, points, { coupe = COUPE_VIRAGE_M, angleMin = ANGLE_VIRAGE_MIN_RAD } = {}) {
  if (points.length < 3) return points.map((p) => p.slice());
  const sortie = [points[0].slice()];
  for (let k = 1; k < points.length - 1; k++) {
    const avant = points[k - 1];
    const coin = points[k];
    const apres = points[k + 1];
    const l1 = Math.hypot(coin[0] - avant[0], coin[1] - avant[1]);
    const l2 = Math.hypot(apres[0] - coin[0], apres[1] - coin[1]);
    const u1 = [(coin[0] - avant[0]) / (l1 || 1), (coin[1] - avant[1]) / (l1 || 1)];
    const u2 = [(apres[0] - coin[0]) / (l2 || 1), (apres[1] - coin[1]) / (l2 || 1)];
    const angle = Math.acos(Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1])));
    let courbe = null;
    if (angle >= angleMin) {
      for (let c = Math.min(coupe, 0.45 * l1, 0.45 * l2), essai = 0; essai < 4 && c > prepa.res; essai++, c /= 2) {
        const p1 = [coin[0] - u1[0] * c, coin[1] - u1[1] * c];
        const p2 = [coin[0] + u2[0] * c, coin[1] + u2[1] * c];
        const candidats = [];
        for (let s = 0; s <= POINTS_VIRAGE; s++) {
          const t = s / POINTS_VIRAGE;
          const a = (1 - t) * (1 - t);
          const b = 2 * t * (1 - t);
          const d = t * t;
          candidats.push([a * p1[0] + b * coin[0] + d * p2[0], a * p1[1] + b * coin[1] + d * p2[1]]);
        }
        if (candidats.every((q, n) => n === 0 || segmentLibre(prepa, candidats[n - 1], q))) { courbe = candidats; break; }
      }
    }
    if (courbe) sortie.push(...courbe);
    else sortie.push(coin.slice());
  }
  sortie.push(points[points.length - 1].slice());
  return sortie;
}

/**
 * Distance parcourue au temps t : acceleration douce au depart, vitesse constante, deceleration a l'arrivee (profil trapezoidal).
 * @returns {number} de 0 a longueur
 */
export function distanceAuTemps(t, longueur, duree) {
  if (!(duree > 0) || !(longueur > 0)) return 0;
  const tc = Math.min(Math.max(t, 0), duree);
  const ta = Math.min(ACCELERATION_MAX_S, duree / 4);
  const vitesse = longueur / (duree - ta);
  const a = vitesse / ta;
  if (tc <= ta) return 0.5 * a * tc * tc;
  if (tc >= duree - ta) {
    const reste = duree - tc;
    return longueur - 0.5 * a * reste * reste;
  }
  return 0.5 * vitesse * ta + vitesse * (tc - ta);
}

/**
 * Trajet d'une visite : position et point de regard en fonction du temps.
 * @param {Array<[number, number]>} points chemin (x, z) : segments droits et virages arrondis
 * @param {number} duree en secondes
 * @returns {{ longueur: number, duree: number, echantillonner: (t: number) => { position: [number, number], regard: [number, number] } }}
 */
export function creerTrajet(points, duree, { regardM = REGARD_M } = {}) {
  if (!Array.isArray(points) || points.length < 2) throw new Error("Trajet sans chemin.");
  if (!(duree > 0)) throw new Error("Durée de visite invalide.");
  const c = cumuls(points);
  const longueur = c[c.length - 1];
  const fin = points[points.length - 1];
  const avantFin = pointA(points, c, Math.max(0, longueur - 0.5));
  const dirFin = (() => {
    const dx = fin[0] - avantFin[0];
    const dz = fin[1] - avantFin[1];
    const n = Math.hypot(dx, dz) || 1;
    return [dx / n, dz / n];
  })();
  function echantillonner(t) {
    const s = distanceAuTemps(t, longueur, duree);
    const position = pointA(points, c, s);
    const visee = s + regardM;
    // Au-dela de l'arrivee, le regard continue tout droit dans la derniere direction : il ne se confond jamais avec la position.
    const regard = visee <= longueur ? pointA(points, c, visee) : [fin[0] + dirFin[0] * (visee - longueur), fin[1] + dirFin[1] * (visee - longueur)];
    return { position, regard };
  }
  return { longueur, duree, echantillonner };
}

/**
 * Chemin complet entre deux points cliques : recalage des deux points, verification qu'ils sont relies, A*, segments droits, virages arrondis.
 * @returns {{ ok: true, depart: [number, number], arrivee: [number, number], points: Array<[number, number]>, longueur: number }
 *   | { ok: false, raison: "aucune_zone" | "aucun_chemin" | "trop_proche" }}
 */
export function calculerChemin(prepa, departXZ, arriveeXZ) {
  const d = recaler(prepa, departXZ[0], departXZ[1]);
  const a = recaler(prepa, arriveeXZ[0], arriveeXZ[1]);
  if (!d || !a) return { ok: false, raison: "aucune_zone" };
  if (prepa.composantes[d.j * prepa.nx + d.i] !== prepa.composantes[a.j * prepa.nx + a.i]) return { ok: false, raison: "aucun_chemin" };
  if (Math.hypot(a.point[0] - d.point[0], a.point[1] - d.point[1]) < DISTANCE_MIN_M) return { ok: false, raison: "trop_proche" };
  const brut = plusCourtChemin(prepa, d, a);
  if (!brut) return { ok: false, raison: "aucun_chemin" };
  const points = arrondirVirages(prepa, simplifierChemin(prepa, brut));
  return { ok: true, depart: d.point, arrivee: a.point, points, longueur: cumuls(points).pop() };
}
