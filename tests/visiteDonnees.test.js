// Tests des regles pures de la visite virtuelle (src/visite/visiteDonnees.js) : duree, niveaux affiches, sol, obstacles, temps, projection camera.
import test from "node:test";
import assert from "node:assert/strict";
import {
  dureeDeLaVisite, niveauxDeLaVisite, solDuNiveau, estObstacle, estPlancher, estFondDuPlan, estPorte, unionBoites, formaterTemps, inverser, projeter, pointDuPlan,
  DUREE_DEFAUT_S, DUREE_MAX_S, DUREE_MIN_S
} from "../src/visite/visiteDonnees.js";

const NIVEAUX = ["Level 1", "Level 2", "Level 3", "Level 4"];

test("duree : celle de la phrase, bornee ; 0, negative ou absente = duree par defaut", () => {
  assert.equal(dureeDeLaVisite(30), 30);
  assert.equal(dureeDeLaVisite(12.6), 13);
  assert.equal(dureeDeLaVisite(0), DUREE_DEFAUT_S);
  assert.equal(dureeDeLaVisite(-4), DUREE_DEFAUT_S);
  assert.equal(dureeDeLaVisite(undefined), DUREE_DEFAUT_S);
  assert.equal(dureeDeLaVisite("30"), DUREE_DEFAUT_S);
  assert.equal(dureeDeLaVisite(1), DUREE_MIN_S);
  assert.equal(dureeDeLaVisite(5000), DUREE_MAX_S);
});

test("niveaux : dessous, demande et dessus ; deux seulement aux extremites ; niveau inconnu = null", () => {
  assert.deepEqual(niveauxDeLaVisite(NIVEAUX, "Level 2"), { dessous: "Level 1", niveau: "Level 2", dessus: "Level 3", tous: ["Level 1", "Level 2", "Level 3"] });
  assert.deepEqual(niveauxDeLaVisite(NIVEAUX, "Level 1").tous, ["Level 1", "Level 2"]);
  assert.deepEqual(niveauxDeLaVisite(NIVEAUX, "Level 4").tous, ["Level 3", "Level 4"]);
  assert.deepEqual(niveauxDeLaVisite(["Level 1"], "Level 1").tous, ["Level 1"]);
  assert.equal(niveauxDeLaVisite(NIVEAUX, "Level 9"), null);
  assert.equal(niveauxDeLaVisite([], "Level 1"), null);
  assert.equal(niveauxDeLaVisite(null, "Level 1"), null);
});

test("sol : mediane du bas des murs ; sans mur, dixieme centile des elements ; rien = null", () => {
  // Valeurs relevees sur l'hopital le 30/11 : murs du niveau 2 a 171,81, un muret plus bas, du mobilier.
  const elements = [
    { type: "IfcWallStandardCase", bas: 171.81 }, { type: "IfcWallStandardCase", bas: 171.81 }, { type: "IfcWall", bas: 171.01 },
    { type: "IfcWallStandardCase", bas: 171.81 }, { type: "IfcFurniture", bas: 171.81 }, { type: "IfcCovering", bas: 174.56 }
  ];
  assert.equal(solDuNiveau(elements), 171.81);
  assert.equal(solDuNiveau([{ type: "IfcFurniture", bas: 5 }, { type: "IfcCovering", bas: 8 }]), 5);
  assert.equal(solDuNiveau([]), null);
  assert.equal(solDuNiveau(null), null);
  assert.equal(solDuNiveau([{ type: "IfcWall", bas: NaN }]), null);
});

test("obstacles : murs, poteaux, mobilier dans la tranche de marche ; portes, faux plafonds, plinthes et elements hors tranche ignores", () => {
  const sol = 100;
  const boite = (bas, haut) => [0, bas, 0, 1, haut, 1];
  assert.equal(estObstacle({ type: "IfcWallStandardCase", aabb: boite(100, 104.8) }, sol), true);
  assert.equal(estObstacle({ type: "IfcColumn", aabb: boite(95, 110) }, sol), true, "poteau sur deux niveaux");
  assert.equal(estObstacle({ type: "IfcFurniture", aabb: boite(100, 100.8) }, sol), true, "mobilier bas");
  assert.equal(estObstacle({ type: "IfcDoor", aabb: boite(100, 102.2) }, sol), false, "porte : ouverte");
  assert.equal(estObstacle({ type: "IfcCovering", aabb: boite(102.5, 102.55) }, sol), false);
  assert.equal(estObstacle({ type: "IfcWall", aabb: boite(100, 100.1) }, sol), false, "trop bas pour arreter la marche");
  assert.equal(estObstacle({ type: "IfcWall", aabb: boite(101.5, 104) }, sol), false, "au-dessus de la coupe");
  assert.equal(estObstacle({ type: "IfcWall", aabb: boite(90, 95) }, sol), false, "niveau du dessous");
  assert.equal(estObstacle(null, sol), false);
  assert.equal(estObstacle({ type: "IfcWall" }, sol), false);
});

test("plancher : une dalle dont le dessus est au niveau du sol", () => {
  assert.equal(estPlancher({ type: "IfcSlab", aabb: [0, 99.85, 0, 1, 100, 1] }, 100), true);
  assert.equal(estPlancher({ type: "IfcSlab", aabb: [0, 104.85, 0, 1, 105, 1] }, 100), false, "dalle du dessus");
  assert.equal(estPlancher({ type: "IfcCovering", aabb: [0, 99.9, 0, 1, 100, 1] }, 100), false);
});

test("union de boites et temps de la timeline", () => {
  assert.deepEqual(unionBoites([[0, 0, 0, 1, 1, 1], null, [-1, 2, 0, 0.5, 3, 4]]), [-1, 0, 0, 1, 3, 4]);
  assert.equal(unionBoites([]), null);
  assert.equal(formaterTemps(0), "0:00");
  assert.equal(formaterTemps(7.9), "0:07");
  assert.equal(formaterTemps(90), "1:30");
  assert.equal(formaterTemps(-2), "0:00");
  assert.equal(formaterTemps(NaN), "0:00");
});

// Camera orthographique au-dessus de (10, 0, 20), regard vers le bas, haut de l'ecran = -z (vue en plan de la visite), 40 m x 20 m visibles.
function vueDeDessus() {
  const eye = [10, 50, 20];
  // Matrice de vue (colonnes) : axes camera x = +x monde, y = -z monde, z (vers l'arriere) = +y monde.
  const vue = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, -eye[0], eye[2], -eye[1], 1];
  const g = 20; const d = 10; const n = 0.1; const f = 1000;
  const projection = [1 / g, 0, 0, 0, 0, 1 / d, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1];
  return { vue, projection };
}

test("projection : un point du sol se projette au bon pixel, et le pixel revient au meme point du plan", () => {
  const { vue, projection } = vueDeDessus();
  assert.deepEqual(projeter(vue, projection, 800, 400, [10, 0, 20]).map((v) => Math.round(v)), [400, 200]);
  const droite = projeter(vue, projection, 800, 400, [30, 0, 20]);
  assert.equal(Math.round(droite[0]), 800);
  const haut = projeter(vue, projection, 800, 400, [10, 0, 10]);
  assert.equal(Math.round(haut[1]), 0, "nord (-z) en haut de l'ecran");
  const point = pointDuPlan(vue, projection, 800, 400, [600, 100], 0);
  assert.ok(Math.abs(point[0] - 20) < 1e-6 && Math.abs(point[1] - 15) < 1e-6, String(point));
});

test("inverse : matrice identite, matrice quelconque, matrice non inversible", () => {
  const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  assert.deepEqual(inverser(id).map((v) => v + 0), id);
  const m = [2, 0, 0, 0, 0, 4, 0, 0, 0, 0, 5, 0, 3, -1, 2, 1];
  const inv = inverser(m);
  assert.ok(Math.abs(inv[0] - 0.5) < 1e-12 && Math.abs(inv[12] + 1.5) < 1e-12);
  assert.equal(inverser(new Array(16).fill(0)), null);
});

test("porte : IfcDoor du niveau seulement", () => {
  assert.equal(estPorte({ type: "IfcDoor", aabb: [0, 100, 0, 1, 102.2, 1] }, 100), true);
  assert.equal(estPorte({ type: "IfcDoor", aabb: [0, 105, 0, 1, 107.2, 1] }, 100), false, "porte du dessus");
  assert.equal(estPorte({ type: "IfcWall", aabb: [0, 100, 0, 1, 102.2, 1] }, 100), false);
  assert.equal(estPorte(null, 100), false);
});

test("fond du plan : dalles et revetements du sol (dessus au plus 0,15 m au-dessus du sol) ; murs, mobilier, faux plafonds exclus", () => {
  // Releves sur l'hopital le 30/11, sol du niveau 2 a 171,81 : dalle Structure (dessus 171,81), dalle Archi (171,84), dalle « TOS » (171,74), murs, faux plafond.
  const sol = 171.81;
  assert.equal(estFondDuPlan({ aabb: [0, 171.66, 0, 10, 171.81, 10] }, sol), true);
  assert.equal(estFondDuPlan({ aabb: [0, 171.7, 0, 10, 171.84, 10] }, sol), true);
  assert.equal(estFondDuPlan({ aabb: [0, 171.5, 0, 10, 171.74, 10] }, sol), true);
  assert.equal(estFondDuPlan({ aabb: [0, 171.81, 0, 0.2, 176.6, 5] }, sol), false); // mur : sa face du bas doit rester visible au-dessus du fond
  assert.equal(estFondDuPlan({ aabb: [0, 171.81, 0, 1, 172.57, 1] }, sol), false); // mobilier
  assert.equal(estFondDuPlan({ aabb: [0, 174.56, 0, 10, 174.6, 10] }, sol), false); // faux plafond (deja retire par la coupe a 1,50 m)
  assert.equal(estFondDuPlan({ aabb: null }, sol), false);
  assert.equal(estFondDuPlan({ aabb: [0, 0, 0, 1, 1, 1] }, NaN), false);
});
