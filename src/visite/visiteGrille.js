// Visite virtuelle (30/11) : construction de la grille d'occupation du niveau DEPUIS LA SCENE xeokit (navigateur seulement).
//
// Methode retenue : un rendu orthographique vu du dessus, lu en pixels (gl.readPixels), le tout dans la meme tache JS (rien n'est peint a l'ecran, comme le plan
// de la page Collision, genererPlanCollision dans src/main.js). Pourquoi pas les triangles : xeokit ne garde la geometrie lisible que si le Viewer est cree avec
// readableGeometryEnabled (getEachVertex rend sinon rien), ce qui doublerait la memoire sur mobile ; les boites englobantes seules boucheraient les portes.
//   - Obstacles : seuls les elements retenus (murs, poteaux, mobilier...) sont visibles, en noir sur fond blanc. L'oeil est a la hauteur de coupe et le plan proche
//     de la camera coupe tout ce qui est au-dessus : on voit, au travers du mur ouvert par la coupe, ses faces du bas (xeokit 2.6 rend toujours les faces arriere).
//     Les murs de l'hopital n'etant pas perces a leurs portes, l'emprise de chaque porte (IfcDoor) est ensuite videe : une porte est toujours ouverte.
//   - Plancher : les dalles du niveau seules, vues de dessus ; hors plancher = hors du batiment.
//   Deux pixels par cellule (une cellule = 0,1 m) pour ne pas perdre une cloison fine ; la zone est rendue par tuiles de la taille du canevas si elle ne tient pas.
// Tout l'etat touche (visibilite, couleurs, opacites, x-ray, selection, surlignage, elimination, plans de coupe, fond, camera) est rendu dans un finally.

import { creerGrille, ouvrirPortes, RESOLUTION_M } from "./visiteChemin.js";
import { HAUTEUR_COUPE_CHEMIN_M } from "./visiteDonnees.js";

const CELLULES_MAX = 3000000; // au-dela, la cellule grandit (batiment tres grand) : calcul et memoire restent raisonnables
const MARGE_M = 1.5;
const PIXELS_PAR_CELLULE = 2;
const SEUIL_SOMBRE = 128; // composante rouge sous ce seuil = pixel d'un element (noir sur blanc)
const PART_PLANCHER_MIN = 0.05; // moins de plancher vu que cela : la maquette n'a pas de dalle exploitable, on ne restreint pas au plancher

// Rendu orthographique de dessus des seuls `ids`, oeil a l'altitude `oeilY` (plan proche 0,1 m dessous) : appelle marquer(i, j) pour chaque cellule touchee.
function rendreVuDessus({ viewer, grille, ids, oeilY, marquer }) {
  const scene = viewer.scene;
  const camera = viewer.camera;
  const gl = scene.canvas.gl;
  const W = gl.drawingBufferWidth;
  const H = gl.drawingBufferHeight;
  if (!W || !H || W < 2 || H < 2) throw new Error("Zone 3D non mesurable.");
  scene.setObjectsVisible(ids, true);
  const largeur = grille.nx * grille.res;
  const profondeur = grille.nz * grille.res;
  const taillePixel = grille.res / PIXELS_PAR_CELLULE;
  const boundary = scene.canvas.boundary;
  const aspect = boundary && boundary[3] ? boundary[2] / boundary[3] : W / H;
  camera.projection = "ortho";
  camera.ortho.near = 0.1;
  camera.ortho.far = 10000;
  camera.ortho.scale = aspect >= 1 ? W * taillePixel : H * taillePixel;
  const P = camera.projMatrix;
  const demiL = 1 / P[0];
  const demiH = 1 / P[5];
  const pixels = new Uint8Array(W * H * 4);
  for (let tz = 0; tz * 2 * demiH < profondeur + 1e-9; tz++) {
    for (let tx = 0; tx * 2 * demiL < largeur + 1e-9; tx++) {
      const cx = grille.x0 + demiL + tx * 2 * demiL;
      const cz = grille.z0 + demiH + tz * 2 * demiH;
      camera.eye = [cx, oeilY, cz];
      camera.look = [cx, oeilY - 1, cz];
      camera.up = [0, 0, -1]; // x vers la droite, nord (-z) en haut de l'image
      scene.render(true);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const pasX = (2 * demiL) / W;
      const pasZ = (2 * demiH) / H;
      for (let ligne = 0; ligne < H; ligne++) {
        const z = cz - demiH + (H - 1 - ligne + 0.5) * pasZ; // readPixels part du bas de l'image : la ligne 0 est le bas (z le plus grand)
        const j = Math.floor((z - grille.z0) / grille.res);
        if (j < 0 || j >= grille.nz) continue;
        const base = ligne * W * 4;
        for (let colonne = 0; colonne < W; colonne++) {
          if (pixels[base + colonne * 4] >= SEUIL_SOMBRE) continue;
          const x = cx - demiL + (colonne + 0.5) * pasX;
          const i = Math.floor((x - grille.x0) / grille.res);
          if (i >= 0 && i < grille.nx) marquer(i, j);
        }
      }
    }
  }
  scene.setObjectsVisible(ids, false);
}

/**
 * Grille d'occupation du niveau, lue dans la scene.
 * @param {{ viewer: object, obstacles: string[], planchers: string[], portes?: string[], sol: number, boite: number[], res?: number }} params
 *   obstacles : ids des elements qui arretent la marche (deja tries, voir estObstacle de src/visite/visiteDonnees.js) ; planchers : ids des dalles du niveau ;
 *   portes : ids des portes du niveau, decoupees dans la coupe des murs (les murs de la maquette ne sont pas perces) ;
 *   sol : altitude du sol du niveau ; boite : emprise [xmin, ymin, zmin, xmax, ymax, zmax] a couvrir
 * @returns {ReturnType<typeof creerGrille>}
 */
export function construireGrille({ viewer, obstacles, planchers, portes = [], sol, boite, res = RESOLUTION_M }) {
  const scene = viewer.scene;
  const camera = viewer.camera;
  let r = res;
  let nx;
  let nz;
  for (;;) {
    nx = Math.max(2, Math.ceil((boite[3] - boite[0] + 2 * MARGE_M) / r));
    nz = Math.max(2, Math.ceil((boite[5] - boite[2] + 2 * MARGE_M) / r));
    if (nx * nz <= CELLULES_MAX) break;
    r *= 1.25;
  }
  const grille = creerGrille({ x0: boite[0] - MARGE_M, z0: boite[2] - MARGE_M, nx, nz, res: r });
  const touches = [...new Set([...obstacles, ...planchers])].filter((id) => scene.objects[id]);
  // ---------- Photo de tout ce qui va changer ----------
  const sauve = {
    visibles: scene.visibleObjectIds.slice(),
    xray: scene.xrayedObjectIds.slice(),
    surlignes: scene.highlightedObjectIds.slice(),
    selection: scene.selectedObjectIds.slice(),
    couleurs: touches.map((id) => {
      const e = scene.objects[id];
      // Le getter rend des valeurs ramenees a 0..1 depuis des entiers 0..255 ; +0,5/255 evite qu'un arrondi a l'inferieur ne les decale d'un cran au retour.
      return [id, e.colorize && scene.colorizedObjects && scene.colorizedObjects[id] ? Array.from(e.colorize, (c) => Math.min(1, c + 0.5 / 255)) : null];
    }),
    opacites: touches.map((id) => [id, scene.objects[id].opacity]),
    elimines: touches.filter((id) => scene.objects[id].culled),
    coupes: Object.values(scene.sectionPlanes || {}).map((p) => [p, p.active]),
    fond: Array.from(scene.canvas.backgroundColor),
    camera: {
      eye: Array.from(camera.eye), look: Array.from(camera.look), up: Array.from(camera.up), projection: camera.projection,
      scale: camera.ortho.scale, near: camera.ortho.near, far: camera.ortho.far
    }
  };
  try {
    scene.setObjectsVisible(sauve.visibles, false);
    scene.setObjectsXRayed(touches, false);
    scene.setObjectsHighlighted(touches, false);
    scene.setObjectsSelected(touches, false);
    scene.setObjectsCulled(touches, false);
    scene.setObjectsOpacity(touches, 1);
    scene.setObjectsColorized(touches, [0, 0, 0]);
    sauve.coupes.forEach(([p]) => { p.active = false; });
    scene.canvas.backgroundColor = [1, 1, 1];
    const oeil = sol + HAUTEUR_COUPE_CHEMIN_M + 0.1; // plan proche 0,1 m sous l'oeil : coupe exactement a 1,20 m
    rendreVuDessus({ viewer, grille, ids: obstacles, oeilY: oeil, marquer: (i, j) => { grille.obstacle[j * nx + i] = 1; } });
    ouvrirPortes(grille, portes.filter((id) => scene.objects[id]).map((id) => scene.objects[id].aabb));
    if (planchers.length) {
      const sol8 = new Uint8Array(nx * nz);
      let vus = 0;
      rendreVuDessus({ viewer, grille, ids: planchers, oeilY: oeil, marquer: (i, j) => { if (!sol8[j * nx + i]) { sol8[j * nx + i] = 1; vus++; } } });
      if (vus >= PART_PLANCHER_MIN * nx * nz) grille.sol = sol8;
    }
  } finally {
    scene.canvas.backgroundColor = sauve.fond;
    sauve.coupes.forEach(([p, actif]) => { p.active = actif; });
    scene.setObjectsColorized(touches, null);
    sauve.couleurs.forEach(([id, c]) => { if (c) scene.objects[id].colorize = c; });
    sauve.opacites.forEach(([id, o]) => { scene.objects[id].opacity = o; });
    if (sauve.elimines.length) scene.setObjectsCulled(sauve.elimines, true);
    scene.setObjectsVisible(touches, false);
    scene.setObjectsVisible(sauve.visibles, true);
    scene.setObjectsXRayed(sauve.xray, true);
    scene.setObjectsHighlighted(sauve.surlignes, true);
    scene.setObjectsSelected(sauve.selection, true);
    camera.ortho.scale = sauve.camera.scale;
    camera.ortho.near = sauve.camera.near;
    camera.ortho.far = sauve.camera.far;
    camera.projection = sauve.camera.projection;
    camera.eye = sauve.camera.eye;
    camera.look = sauve.camera.look;
    camera.up = sauve.camera.up;
    scene.render(true); // l'image a l'ecran redevient celle d'avant dans la meme tache : le rendu de calcul n'est jamais peint
  }
  return grille;
}
