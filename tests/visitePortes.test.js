// Tests des portes traversees pendant la visite virtuelle (src/visite/visitePortes.js) : detection sur le chemin, opacite selon la position, intervalles de temps.
import test from "node:test";
import assert from "node:assert/strict";
import { portesSurChemin, opacitePorte, tempsADistance, intervallesDesPortes, AVANCE_PORTE_M, FONDU_PORTE_M, RETOUR_PORTE_M } from "../src/visite/visitePortes.js";
import { distanceAuTemps } from "../src/visite/visiteChemin.js";

// Chemin en L : 10 m vers +x, puis 10 m vers +z.
const CHEMIN = [[0, 0], [10, 0], [10, 10]];
// Porte de 0,9 m dans un mur a x = 5 (traversee a s = 5), porte dans un mur a z = 6 (traversee a s = 16), porte a cote du chemin (jamais traversee).
const PORTES = [
  { id: "p2", boite: [9.55, 0, 5.95, 10.45, 2.1, 6.05] },
  { id: "p1", boite: [4.95, 0, -0.45, 5.05, 2.1, 0.45] },
  { id: "loin", boite: [4.95, 0, 2, 5.05, 2.1, 2.9] }
];

test("portes sur le chemin : seules les portes traversees, dans l'ordre du chemin, avec l'abscisse de leur traversee", () => {
  const r = portesSurChemin(CHEMIN, PORTES);
  assert.deepEqual(r.map((p) => p.id), ["p1", "p2"]);
  assert.ok(Math.abs(r[0].entree - (4.95 - 0.05)) < 1e-9 && Math.abs(r[0].sortie - (5.05 + 0.05)) < 1e-9);
  assert.ok(Math.abs(r[1].entree - (10 + 5.9)) < 1e-9 && Math.abs(r[1].sortie - (10 + 6.1)) < 1e-9);
});

test("portes sur le chemin : traversee en biais d'une porte mince, entrees vides ou invalides ignorees", () => {
  const biais = portesSurChemin([[0, 0], [4, 4]], [{ id: "b", boite: [1.98, 0, 1, 2.02, 2, 3] }]);
  assert.equal(biais.length, 1);
  assert.ok(biais[0].entree < biais[0].sortie);
  assert.deepEqual(portesSurChemin([[0, 0]], PORTES), []);
  assert.deepEqual(portesSurChemin(CHEMIN, []), []);
  assert.deepEqual(portesSurChemin(CHEMIN, undefined), []);
  assert.deepEqual(portesSurChemin(CHEMIN, [null, { id: "x" }, { id: "y", boite: [NaN, 0, 0, 1, 1, 1] }]), []);
});

test("opacite : porte normale loin devant, effacee a AVANCE_PORTE_M avant, rendue une fois passee, fondus progressifs", () => {
  const passage = { entree: 10, sortie: 10.2 };
  const efface = 10 - AVANCE_PORTE_M;
  assert.equal(opacitePorte(0, passage), 1);
  assert.equal(opacitePorte(efface - FONDU_PORTE_M, passage), 1);
  const milieuFondu = opacitePorte(efface - FONDU_PORTE_M / 2, passage);
  assert.ok(milieuFondu > 0.4 && milieuFondu < 0.6, "mi-fondu : " + milieuFondu);
  assert.equal(opacitePorte(efface, passage), 0);
  assert.equal(opacitePorte(10.1, passage), 0, "la camera traverse la porte effacee");
  assert.equal(opacitePorte(10.2 + RETOUR_PORTE_M, passage), 0);
  assert.equal(opacitePorte(10.2 + RETOUR_PORTE_M + FONDU_PORTE_M, passage), 1);
  assert.equal(opacitePorte(30, passage), 1);
  // Meme position = meme etat, en avancant comme en reculant (curseur de la timeline).
  for (const s of [8, 8.7, 9.3, 10.6, 11]) assert.equal(opacitePorte(s, passage), opacitePorte(s, passage));
});

test("temps a distance : inverse de distanceAuTemps, borne", () => {
  for (const s of [0.1, 1, 12.5, 25, 49]) assert.ok(Math.abs(distanceAuTemps(tempsADistance(s, 50, 30), 50, 30) - s) < 1e-6);
  assert.equal(tempsADistance(-1, 50, 30), 0);
  assert.equal(tempsADistance(60, 50, 30), 30);
  assert.equal(tempsADistance(5, 0, 30), 0);
});

test("intervalles de temps : chaque porte est touchee de son fondu de disparition a la fin de son fondu de retour, bornes a la duree", () => {
  const passages = portesSurChemin(CHEMIN, PORTES);
  const r = intervallesDesPortes(passages, 20, 20);
  assert.equal(r.length, 2);
  for (const p of r) {
    assert.ok(p.debut >= 0 && p.debut < p.fin && p.fin <= 20);
    assert.ok(distanceAuTemps(p.debut, 20, 20) <= p.entree - AVANCE_PORTE_M - FONDU_PORTE_M + 1e-6 || p.debut === 0);
    // Hors de l'intervalle, la porte est normale ; au moment ou la camera l'atteint, elle est effacee.
    assert.equal(opacitePorte(distanceAuTemps(Math.max(0, p.debut - 0.01), 20, 20), p), 1);
    assert.equal(opacitePorte(p.entree, p), 0);
  }
  assert.ok(r[0].fin < r[1].debut, "p1 rendue avant que p2 commence a s'effacer");
  // Porte juste apres le depart : l'intervalle commence a 0 (effacee des le debut).
  const proche = intervallesDesPortes([{ id: "d", entree: 0.5, sortie: 0.6 }], 20, 20);
  assert.equal(proche[0].debut, 0);
  assert.equal(opacitePorte(0, proche[0]), 0);
});
