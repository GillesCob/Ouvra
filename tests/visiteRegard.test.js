// Tests du regard libre de la visite virtuelle (src/visite/visiteRegard.js) : glisse, limite de tangage, retour progressif dans l'axe, orientation autour de la camera.
import test from "node:test";
import assert from "node:assert/strict";
import {
  decalageNul, estDansLAxe, tournerRegard, retourVersAxe, orienterRegard, LIMITE_TANGAGE_RAD, SENSIBILITE_RAD_PX, SEUIL_RETOUR_RAD
} from "../src/visite/visiteRegard.js";

const proche = (a, b, e = 1e-9) => Math.abs(a - b) < e;

test("decalage nul : dans l'axe, et le point regarde n'est pas modifie", () => {
  assert.ok(estDansLAxe(decalageNul()));
  assert.deepEqual(orienterRegard([1, 1.8, 2], [3, 1.8, 5], decalageNul()), [3, 1.8, 5]);
});

test("glisse : lacet et tangage proportionnels aux pixels, glisser vers la droite tourne le regard vers la gauche", () => {
  const d = tournerRegard(decalageNul(), 100, 40);
  assert.ok(proche(d.lacet, 100 * SENSIBILITE_RAD_PX) && proche(d.tangage, 40 * SENSIBILITE_RAD_PX));
  const cumul = tournerRegard(d, -100, -40);
  assert.ok(proche(cumul.lacet, 0) && proche(cumul.tangage, 0));
});

test("tangage borne vers le haut et vers le bas, lacet libre", () => {
  assert.equal(tournerRegard(decalageNul(), 0, 1e6).tangage, LIMITE_TANGAGE_RAD);
  assert.equal(tournerRegard(decalageNul(), 0, -1e6).tangage, -LIMITE_TANGAGE_RAD);
  const tour = tournerRegard(decalageNul(), 3000, 0); // plusieurs tours : lacet ramene dans ]-pi, pi]
  assert.ok(tour.lacet > -Math.PI && tour.lacet <= Math.PI);
});

test("entree invalide : un glisse non fini ne change rien", () => {
  assert.deepEqual(tournerRegard({ lacet: 0.3, tangage: 0.1 }, NaN, Infinity), { lacet: 0.3, tangage: 0.1 });
  assert.deepEqual(tournerRegard(decalageNul(), 0, 0), decalageNul());
});

test("retour progressif : decroit sans changer de signe, termine pile dans l'axe en temps fini", () => {
  let d = { lacet: 1.2, tangage: -0.5 };
  const premier = retourVersAxe(d, 1 / 60);
  assert.ok(premier.lacet > 0 && premier.lacet < d.lacet && premier.tangage < 0 && premier.tangage > d.tangage);
  let images = 0;
  while (!estDansLAxe(d) && images < 600) { d = retourVersAxe(d, 1 / 60); images++; }
  assert.ok(estDansLAxe(d));
  assert.ok(images < 60, "le retour dure moins d'une seconde a 60 images par seconde");
});

test("retour : independant du rythme des images, duree nulle ou invalide sans effet, sous le seuil rendu pile dans l'axe", () => {
  const depart = { lacet: 0.8, tangage: 0.2 };
  const un = retourVersAxe(depart, 0.1);
  const deux = retourVersAxe(retourVersAxe(depart, 0.05), 0.05);
  assert.ok(proche(un.lacet, deux.lacet) && proche(un.tangage, deux.tangage));
  assert.deepEqual(retourVersAxe(depart, 0), depart);
  assert.deepEqual(retourVersAxe(depart, -1), depart);
  assert.deepEqual(retourVersAxe(depart, NaN), depart);
  assert.deepEqual(retourVersAxe({ lacet: SEUIL_RETOUR_RAD / 2, tangage: 0 }, 0.001), decalageNul());
});

test("retour par le chemin le plus court : un lacet proche d'un tour complet revient par l'autre cote", () => {
  const d = tournerRegard(decalageNul(), (2 * Math.PI - 0.2) / SENSIBILITE_RAD_PX, 0);
  assert.ok(d.lacet < 0 && proche(d.lacet, -0.2, 1e-6));
});

test("orientation : la position de la camera est le centre de rotation, la distance au point regarde est conservee", () => {
  const eye = [2, 1.8, 3];
  const look = [2, 1.8, 6]; // regard vers +z
  const l = orienterRegard(eye, look, { lacet: Math.PI / 2, tangage: 0 });
  assert.ok(proche(l[0], 5) && proche(l[1], 1.8) && proche(l[2], 3)); // un quart de tour vers +x
  const m = orienterRegard(eye, look, { lacet: 0.7, tangage: 0.4 });
  assert.ok(proche(Math.hypot(m[0] - eye[0], m[1] - eye[1], m[2] - eye[2]), 3));
});

test("orientation : tangage positif regarde plus haut, borne a la limite meme depuis un regard deja incline", () => {
  const eye = [0, 1.8, 0];
  const haut = orienterRegard(eye, [0, 1.8, 3], { lacet: 0, tangage: 0.5 });
  assert.ok(haut[1] > 1.8 && proche(haut[0], 0));
  const incline = orienterRegard(eye, [0, 1.8 + 3 * Math.sin(1), 3 * Math.cos(1)], { lacet: 0, tangage: LIMITE_TANGAGE_RAD });
  assert.ok(proche(Math.asin((incline[1] - eye[1]) / 3), LIMITE_TANGAGE_RAD, 1e-9));
});

test("orientation : point regarde confondu avec la camera, rien ne bouge", () => {
  assert.deepEqual(orienterRegard([1, 1, 1], [1, 1, 1], { lacet: 1, tangage: 0.3 }), [1, 1, 1]);
});
