// Tests du calcul de chemin de la visite virtuelle (src/visite/visiteChemin.js) : grille, bouchage, distances, recalage, A* pondere, segments droits, virages, trajet.
import test from "node:test";
import assert from "node:assert/strict";
import {
  creerGrille, celluleDe, centreDe, transformeeDistance, preparerGrille, recaler, plusCourtChemin, reechantillonner,
  distanceAuTemps, creerTrajet, calculerChemin, ouvrirPortes, simplifierChemin, arrondirVirages, segmentLibre, DEGAGEMENT_M, TOLERANCE_SIMPLIFICATION_M
} from "../src/visite/visiteChemin.js";

// Plan dessine en texte : « # » = paroi, « . » = libre, « - » = hors plancher. Une cellule = `res` metres, x vers la droite, z vers le bas.
function plan(lignes, res = 0.1) {
  const nz = lignes.length;
  const nx = lignes[0].length;
  const g = creerGrille({ x0: 0, z0: 0, nx, nz, res });
  let avecSol = false;
  lignes.forEach((ligne, j) => [...ligne].forEach((c, i) => {
    if (c === "#") g.obstacle[j * nx + i] = 1;
    if (c === "-") avecSol = true;
  }));
  if (avecSol) {
    g.sol = new Uint8Array(nx * nz);
    lignes.forEach((ligne, j) => [...ligne].forEach((c, i) => { g.sol[j * nx + i] = c === "-" ? 0 : 1; }));
  }
  return g;
}

// Rectangle de murs (epaisseur 1 cellule) avec, en option, des cloisons verticales percees : grille de nx x nz cellules.
function salle(nx, nz, cloisons = []) {
  const g = creerGrille({ x0: 0, z0: 0, nx, nz, res: 0.1 });
  for (let i = 0; i < nx; i++) { g.obstacle[i] = 1; g.obstacle[(nz - 1) * nx + i] = 1; }
  for (let j = 0; j < nz; j++) { g.obstacle[j * nx] = 1; g.obstacle[j * nx + nx - 1] = 1; }
  for (const { i, porte } of cloisons) {
    for (let j = 0; j < nz; j++) if (!porte || j < porte[0] || j > porte[1]) g.obstacle[j * nx + i] = 1;
  }
  return g;
}

test("grille : creation, cellule d'un point bornee, centre d'une cellule ; grille mal formee refusee", () => {
  const g = creerGrille({ x0: -5, z0: 10, nx: 20, nz: 10, res: 0.5 });
  assert.equal(g.obstacle.length, 200);
  assert.deepEqual(celluleDe(g, -5, 10), { i: 0, j: 0 });
  assert.deepEqual(celluleDe(g, -4.4, 11.2), { i: 1, j: 2 });
  assert.deepEqual(celluleDe(g, 1000, -1000), { i: 19, j: 0 });
  assert.deepEqual(centreDe(g, 1, 2), [-4.25, 11.25]);
  assert.throws(() => creerGrille({ x0: 0, z0: 0, nx: 0, nz: 5 }), /mal formée/);
  assert.throws(() => creerGrille({ x0: NaN, z0: 0, nx: 5, nz: 5 }), /mal formée/);
});

test("transformee de distance : euclidienne exacte, 0 sur les parois, Infinity sans aucune paroi", () => {
  const masque = new Uint8Array(25);
  masque[0] = 1; // coin (0, 0) d'une grille 5 x 5
  const d = transformeeDistance(masque, 5, 5);
  assert.equal(d[0], 0);
  assert.equal(d[4], 4);
  assert.ok(Math.abs(d[24] - Math.hypot(4, 4)) < 1e-9);
  assert.ok(Math.abs(d[2 * 5 + 1] - Math.hypot(1, 2)) < 1e-9);
  assert.ok(transformeeDistance(new Uint8Array(9), 3, 3).every((v) => v === Infinity));
});

test("preparation : zone de passage a DEGAGEMENT_M des parois, hors plancher bloque", () => {
  const g = salle(30, 20);
  const p = preparerGrille(g);
  assert.equal(p.libre[10 * 30 + 15], 1);
  assert.equal(p.libre[10 * 30 + 1], 0, "contre le mur : trop pres");
  assert.ok(p.distance[10 * 30 + 15] >= DEGAGEMENT_M);
  const avecTrou = plan([
    "##########",
    "#........#",
    "#...--...#",
    "#...--...#",
    "#........#",
    "##########"
  ], 0.5);
  const q = preparerGrille(avecTrou, { bouchageM: 0, degagementM: 0.1 });
  assert.equal(q.libre[2 * 10 + 4], 0, "hors plancher : jamais une zone de passage");
});

test("bouchage : un ecart de quelques centimetres entre deux murs est bouche, une porte de 0,9 m reste ouverte", () => {
  // Cloison a x = 3 m, percee d'une fente d'une cellule (0,1 m) a z = 1 m et d'une porte de 9 cellules (0,9 m) a z = 3 m.
  const g = salle(60, 50);
  for (let j = 0; j < 50; j++) if (j !== 10 && (j < 26 || j > 34)) g.obstacle[j * 60 + 30] = 1;
  const p = preparerGrille(g);
  const gauche = celluleDe(p, 1.5, 1);
  const droite = celluleDe(p, 4.5, 1);
  assert.equal(p.composantes[gauche.j * 60 + gauche.i], p.composantes[droite.j * 60 + droite.i], "la porte relie les deux pieces");
  const chemin = plusCourtChemin(p, gauche, droite);
  assert.ok(chemin, "un chemin existe");
  assert.ok(chemin.every(([x, z]) => Math.abs(x - 3) > 0.3 || (z > 2.6 && z < 3.5)), "il passe par la porte, jamais par la fente bouchee");
});

test("aucun chemin : deux pieces sans porte ne sont pas reliees, calculerChemin le dit", () => {
  const g = salle(60, 30, [{ i: 30 }]);
  const p = preparerGrille(g);
  const r = calculerChemin(p, [1.5, 1.5], [4.5, 1.5]);
  assert.deepEqual(r, { ok: false, raison: "aucun_chemin" });
  const d = recaler(p, 1.5, 1.5);
  const a = recaler(p, 4.5, 1.5);
  assert.equal(plusCourtChemin(p, d, a), null);
});

test("recalage : un clic dans un mur ou hors de la grille revient sur la zone de passage la plus proche ; grille sans passage = null", () => {
  const p = preparerGrille(salle(40, 40));
  const dedans = recaler(p, 2, 2);
  assert.equal(dedans.recale, false);
  const mur = recaler(p, 0.05, 2);
  assert.equal(mur.recale, true);
  assert.equal(p.libre[mur.j * 40 + mur.i], 1);
  assert.ok(Math.abs(mur.point[0] - 0.45) < 0.11, "au plus pres du mur, du bon cote : " + mur.point[0]);
  assert.ok(Math.abs(mur.point[1] - 2) < 0.11);
  const dehors = recaler(p, -50, 2);
  assert.equal(dehors.recale, true);
  assert.equal(p.libre[dehors.j * 40 + dehors.i], 1);
  const plein = creerGrille({ x0: 0, z0: 0, nx: 5, nz: 5 });
  plein.obstacle.fill(1);
  assert.equal(recaler(preparerGrille(plein), 0.2, 0.2), null);
  assert.deepEqual(calculerChemin(preparerGrille(plein), [0.1, 0.1], [0.4, 0.4]), { ok: false, raison: "aucune_zone" });
});

test("axe median : dans un couloir de 2 m, le chemin reste au centre, loin des murs", () => {
  // Couloir horizontal de 20 m sur 2 m (murs a z = 0 et z = 2), depart et arrivee cliques pres du mur du haut.
  const g = salle(201, 21);
  const p = preparerGrille(g);
  const r = calculerChemin(p, [1, 0.5], [19, 0.5]);
  assert.equal(r.ok, true);
  const milieu = reechantillonner(r.points, 0.5).filter(([x]) => x > 5 && x < 15);
  assert.ok(milieu.length > 5);
  assert.ok(milieu.every(([, z]) => Math.abs(z - 1.05) < 0.2), "centre du couloir : " + milieu.map((q) => q[1].toFixed(2)).join(" "));
});

test("plus court chemin : dans une grande salle vide, le chemin est presque droit (pas de zigzag)", () => {
  const p = preparerGrille(salle(201, 201));
  const r = calculerChemin(p, [3, 10], [17, 10]);
  assert.equal(r.ok, true);
  assert.ok(r.longueur < 14 * 1.08, "longueur " + r.longueur.toFixed(2));
});

test("chemin trop court : depart et arrivee presque confondus", () => {
  const p = preparerGrille(salle(60, 60));
  assert.deepEqual(calculerChemin(p, [3, 3], [3.2, 3.1]), { ok: false, raison: "trop_proche" });
});

test("reechantillonnage : pas constant, extremites gardees", () => {
  const r = reechantillonner([[0, 0], [10, 0]], 1);
  assert.equal(r.length, 11);
  assert.deepEqual(r[5], [5, 0]);
  assert.deepEqual(reechantillonner([[1, 2]], 1), [[1, 2]]);
});

// Ecart angulaire (radians) entre deux directions successives du chemin, le plus grand sur les points dont x est dans [xmin, xmax].
function lacetMax(points, xmin, xmax) {
  let max = 0;
  for (let k = 2; k < points.length; k++) {
    if (points[k - 1][0] < xmin || points[k - 1][0] > xmax) continue;
    const a = Math.atan2(points[k - 1][1] - points[k - 2][1], points[k - 1][0] - points[k - 2][0]);
    const b = Math.atan2(points[k][1] - points[k - 1][1], points[k][0] - points[k - 1][0]);
    max = Math.max(max, Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))));
  }
  return max;
}

test("segments droits : dans un couloir droit, le chemin n'a plus de mouvement gauche-droite, extremites gardees", () => {
  const p = preparerGrille(salle(201, 21));
  const brut = plusCourtChemin(p, recaler(p, 1, 1.05), recaler(p, 19, 1.05));
  const droit = simplifierChemin(p, brut);
  assert.deepEqual(droit[0], brut[0]);
  assert.deepEqual(droit[droit.length - 1], brut[brut.length - 1]);
  assert.ok(droit.length <= 3, "points gardes : " + droit.length);
  const r = calculerChemin(p, [1, 1.05], [19, 1.05]);
  const fin = reechantillonner(r.points, 0.25);
  assert.ok(lacetMax(fin, 3, 17) < 1e-6, "lacet en ligne droite : " + lacetMax(fin, 3, 17));
});

test("segments droits : tolerance respectee, chaque point brut reste a moins de TOLERANCE_SIMPLIFICATION_M des segments", () => {
  const marches = [];
  for (let k = 0; k < 60; k++) marches.push([0.55 + k * 0.1, 0.55 + Math.floor(k / 3) * 0.1]);
  const p = preparerGrille(salle(120, 60));
  const droit = simplifierChemin(p, marches);
  assert.ok(droit.length < 6, "points gardes : " + droit.length);
  const distanceAuSegment = ([x, z], a, b) => {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
  };
  for (const q of marches) {
    const d = Math.min(...droit.slice(1).map((b, k) => distanceAuSegment(q, droit[k], b)));
    assert.ok(d <= TOLERANCE_SIMPLIFICATION_M + 1e-9, "ecart " + d.toFixed(3));
  }
  assert.deepEqual(simplifierChemin(p, [[1, 1], [2, 2]]), [[1, 1], [2, 2]]);
});

test("segments droits : la simplification ne traverse jamais un mur, meme sous la tolerance (le point du coin est garde)", () => {
  // Mur fin qui avance de 0,3 m dans un couloir : le segment direct le couperait alors que le chemin ne s'en ecarte que de 0,3 m.
  const g = salle(120, 30);
  for (let j = 1; j <= 8; j++) g.obstacle[j * 120 + 60] = 1; // mur de x = 6,0 a 6,1, de z = 0 a 0,9
  const p = preparerGrille(g);
  const r = calculerChemin(p, [1, 0.6], [11, 0.6]);
  assert.equal(r.ok, true);
  const direct = segmentLibre(p, r.depart, r.arrivee);
  assert.equal(direct, false, "le segment direct traverserait le mur");
  for (let k = 1; k < r.points.length; k++) assert.ok(segmentLibre(p, r.points[k - 1], r.points[k]), "segment " + k + " dans un mur");
  const brut = plusCourtChemin(p, recaler(p, 1, 0.6), recaler(p, 11, 0.6));
  const large = simplifierChemin(p, brut, { tolerance: 5 });
  assert.ok(large.length >= 3, "meme avec une tolerance de 5 m, le coin est garde");
  for (let k = 1; k < large.length; k++) assert.ok(segmentLibre(p, large[k - 1], large[k]));
});

test("virages : arrondis aux seuls changements de direction, segments droits gardes, courbe dans la zone de passage", () => {
  const p = preparerGrille(salle(200, 200));
  const coin = [[2, 2], [10, 2], [10, 10]];
  const arrondi = arrondirVirages(p, coin);
  assert.deepEqual(arrondi[0], [2, 2]);
  assert.deepEqual(arrondi[arrondi.length - 1], [10, 10]);
  assert.ok(!arrondi.some(([x, z]) => x === 10 && z === 2), "le coin vif est remplace par une courbe");
  assert.ok(arrondi.length > 5);
  for (let k = 1; k < arrondi.length; k++) assert.ok(segmentLibre(p, arrondi[k - 1], arrondi[k]));
  // Le virage ne commence qu'a COUPE_VIRAGE_M du coin : avant, la ligne reste droite.
  assert.ok(arrondi[1][0] >= 10 - 1.2 - 1e-9 && arrondi[1][1] === 2);
  // Points alignes : rien a arrondir.
  assert.deepEqual(arrondirVirages(p, [[2, 2], [5, 2], [9, 2]]), [[2, 2], [5, 2], [9, 2]]);
  assert.deepEqual(arrondirVirages(p, [[2, 2], [5, 2]]), [[2, 2], [5, 2]]);
});

test("segment libre : faux dans un mur, hors de la grille ou trop pres d'une paroi", () => {
  const g = salle(100, 40, [{ i: 50 }]);
  const p = preparerGrille(g);
  assert.equal(segmentLibre(p, [1, 2], [4, 2]), true);
  assert.equal(segmentLibre(p, [1, 2], [8, 2]), false);
  assert.equal(segmentLibre(p, [1, 2], [-1, 2]), false);
  assert.equal(segmentLibre(p, [1, 2], [1, 0.12]), false, "a moins de DEGAGEMENT_M du mur du haut");
});

test("temps : depart et arrivee en douceur, distance croissante, bornee de 0 a la longueur", () => {
  assert.equal(distanceAuTemps(0, 50, 30), 0);
  assert.equal(distanceAuTemps(30, 50, 30), 50);
  assert.equal(distanceAuTemps(-3, 50, 30), 0);
  assert.equal(distanceAuTemps(99, 50, 30), 50);
  let avant = -1;
  for (let t = 0; t <= 30; t += 0.25) {
    const s = distanceAuTemps(t, 50, 30);
    assert.ok(s >= avant - 1e-9);
    avant = s;
  }
  assert.ok(Math.abs(distanceAuTemps(15, 50, 30) - 25) < 1e-9, "a mi-temps, a mi-chemin (profil symetrique)");
  assert.ok(distanceAuTemps(0.5, 50, 30) < 0.5 * (50 / 30), "depart plus lent que la vitesse moyenne");
  assert.equal(distanceAuTemps(5, 0, 30), 0);
  assert.equal(distanceAuTemps(5, 10, 0), 0);
});

test("trajet : position au depart et a l'arrivee, regard toujours en avant, jamais confondu avec la position", () => {
  const trajet = creerTrajet([[0, 0], [10, 0], [10, 10]], 20);
  assert.equal(trajet.longueur, 20);
  const debut = trajet.echantillonner(0);
  assert.deepEqual(debut.position, [0, 0]);
  assert.ok(debut.regard[0] > 0 && debut.regard[1] === 0);
  const fin = trajet.echantillonner(20);
  assert.deepEqual(fin.position, [10, 10]);
  assert.ok(fin.regard[1] > 10, "au bout, le regard continue dans la derniere direction");
  const virage = trajet.echantillonner(9.5);
  assert.ok(virage.regard[1] > virage.position[1], "dans le virage, le regard anticipe la suite");
  assert.throws(() => creerTrajet([[0, 0]], 10), /sans chemin/);
  assert.throws(() => creerTrajet([[0, 0], [1, 0]], 0), /Durée/);
});

test("portes : l'emprise d'une porte est videe dans un mur plein (les murs de la maquette ne sont pas perces), boite invalide ignoree", () => {
  // Deux pieces separees par un mur plein a x = 3 m ; une porte de 0,9 m (boite qui deborde du mur) a z = 2 m.
  const g = salle(60, 40, [{ i: 30 }]);
  assert.equal(calculerChemin(preparerGrille(g), [1.5, 2], [4.5, 2]).ok, false);
  const ouvertes = ouvrirPortes(g, [[2.85, 0, 1.55, 3.2, 2.1, 2.45], null, [NaN, 0, 0, 1, 1, 1]]);
  assert.ok(ouvertes >= 9, "cellules ouvertes : " + ouvertes);
  const r = calculerChemin(preparerGrille(g), [1.5, 2], [4.5, 2]);
  assert.equal(r.ok, true);
  assert.ok(reechantillonner(r.points, 0.05).some(([x, z]) => Math.abs(x - 3.05) < 0.1 && z > 1.5 && z < 2.5), "le chemin passe par la porte");
  assert.equal(ouvrirPortes(g, []), 0);
  assert.equal(ouvrirPortes(g, undefined), 0);
});
