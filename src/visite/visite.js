// Visite virtuelle (30/11, decidee par Gilles) : le mode du Viewer lance par une phrase (presentation « visite », src/commandesPresentations.js).
//
// Deroule : preparation (sol du niveau, grille d'occupation lue dans la scene, src/visite/visiteGrille.js) ; vue en plan orthographique du niveau, coupe a 1,50 m,
// Architecture affichee en gris clair ; clic du depart (repere D) puis de l'arrivee (repere A), recales sur la zone de passage, chemin calcule (src/visite/visiteChemin.js)
// et montre en plan un instant ; puis coupe retiree, niveaux du dessous, demande et du dessus, maquettes demandees seules, perspective, camera a 1,80 m au depart,
// orientee vers le chemin, parcours dans la duree demandee (timeline : lecture et pause, temps, curseur) ; a la fin « Rejouer » et « Quitter ».
// Portes traversees par le chemin (src/visite/visitePortes.js) : effacees en fondu juste avant la camera, rendues une fois passees ; leur etat ne depend que
// de la position sur le trajet (lecture, Rejouer, curseur), et « Quitter » les rend telles qu'avant.
// Regard libre (src/visite/visiteRegard.js) : en pause, glisser sur la vue (souris ou doigt) tourne la camera sur place, sans changer de position ; a la reprise
// (Lecture), le regard revient en douceur dans l'axe du chemin, puis le parcours repart au temps de la pause (v.t et timeline inchanges). Le curseur de la timeline n'est pas la vue.
// Pendant toute la visite : les niveaux du drawer sont verrouilles, les maquettes restent libres (sans effet sur le trajet, calcule une fois puis fige), la selection
// d'element est coupee, le recadrage apres commande est desactive (main.js lit active()). « Quitter » (a tout moment) rend la scene, le drawer, la pile de commandes et
// la camera d'avant.
// Module sans dependance a main.js : la scene et le drawer passent par `adaptateur` (voir creerVisite).

import "./visite.css";
import { creerCommandesBandeau } from "../commandesBandeau.js";
import { normaliser } from "../reglesCollision.js";
import { preparerGrille, recaler, calculerChemin, creerTrajet, distanceAuTemps } from "./visiteChemin.js";
import { portesSurChemin, intervallesDesPortes, opacitePorte } from "./visitePortes.js";
import { construireGrille } from "./visiteGrille.js";
import { decalageNul, estDansLAxe, tournerRegard, retourVersAxe, orienterRegard } from "./visiteRegard.js";
import {
  dureeDeLaVisite, niveauxDeLaVisite, solDuNiveau, estObstacle, estPlancher, estPorte, estFondDuPlan, unionBoites, formaterTemps, projeter, pointDuPlan,
  HAUTEUR_COUPE_PLAN_M, HAUTEUR_YEUX_M
} from "./visiteDonnees.js";

const ID_COUPE = "visiteCoupe";
const GRIS_CLAIR = [0.82, 0.84, 0.86]; // Architecture pendant les clics
// Sol du niveau pendant les clics : fond discret et translucide. Opaque, il recouvrait les murs coupes (leur face du bas est a l'altitude du dessus de la dalle).
const COULEUR_FOND = [0.55, 0.58, 0.62];
const OPACITE_FOND = 0.3;
const APERCU_MS = 1800; // le chemin reste affiche en plan ce temps-la
const DUREE_VOL_PLAN_S = 1.4;
const DUREE_VOL_DEPART_S = 2;
const PLAN_PROCHE_M = 0.05; // plan proche de la camera pendant le parcours : un mur frole n'est pas coupe
const MARGE_PLAN = 1.1;
const QUITTER = { act: "quitter", libelle: "Quitter" };
const MESSAGES = {
  depart: "Indiquer le point de départ",
  arrivee: "Indiquer le point d'arrivée",
  architecture: "L'Architecture est affichée exprès. Elle est nécessaire au tracé du chemin.",
  recale: "Point recalé sur la zone de passage la plus proche.",
  aucun_chemin: "Aucun chemin ne relie ces deux points. Indiquer un autre point d'arrivée.",
  trop_proche: "Le point d'arrivée est trop près du départ. Indiquer un autre point d'arrivée.",
  aucune_zone: "Aucune zone de passage trouvée à cet endroit. Indiquer un autre point."
};

/**
 * Cree le mode visite du Viewer.
 * @param {object} p
 * @param {object} p.viewer viewer xeokit
 * @param {HTMLElement} p.conteneur zone 3D (#viewerWrap) : bandeau, calque du chemin et timeline y sont places
 * @param {object} p.sectionPlanes SectionPlanesPlugin du Viewer
 * @param {object} p.adaptateur ce que le Viewer fournit :
 *   niveaux() : [{ name, objectsByMaquette }] du drawer, du plus bas au plus haut ;
 *   maquettes() : [{ id, label, model, colorize }] ; idsDeMaquette(id) : ids de ses elements ; exclus : Set d'ids jamais touches ;
 *   afficher({ maquettes: Set<id>, niveaux: Set<nom> }) : coche ces cases du drawer (les autres decochees) et applique la visibilite ;
 *   verrouillerNiveaux(bool) ; entrer() : photo de l'etat du Viewer (drawer, coupe, pile de commandes) avant la visite ; sortir() : retour a cette photo
 */
export function creerVisite({ viewer, conteneur, sectionPlanes, adaptateur }) {
  let v = null; // etat de la visite en cours, null hors visite
  const scene = viewer.scene;
  const camera = viewer.camera;
  const bandeau = creerCommandesBandeau({
    surOui() {}, surNon() {},
    surAction: (act) => {
      if (act === "quitter") quitter();
      else if (act === "rejouer") rejouer();
    },
    conteneur, id: "visiteBandeau", variable: "--visite-bandeau-h", classeActif: "visite-bandeau-actif", flou: false, role: "group"
  });

  const montrer = (question, texte = "", actions = [QUITTER]) => bandeau.montrer({ question, texte, actions, focus: false });

  // ---------- Elements de la scene ----------
  function typeDe(id) {
    const meta = viewer.metaScene.metaObjects[id];
    return meta ? meta.type : "";
  }

  function maquetteParNom(nom) {
    const cle = normaliser(nom).trim();
    return adaptateur.maquettes().find((m) => normaliser(m.label).trim() === cle || normaliser(m.id) === cle) || null;
  }

  function maquetteArchitecture() {
    return adaptateur.maquettes().find((m) => /architect/i.test(m.label)) || null; // par le libelle seul : l'id « archi » du projet de demo est une structure
  }

  function idsDuNiveau(niveau, idMaquette = null) {
    const ids = [];
    for (const [maquette, liste] of Object.entries(niveau.objectsByMaquette || {})) if (!idMaquette || maquette === idMaquette) ids.push(...liste);
    return ids.filter((id) => scene.objects[id]);
  }

  // ---------- Lancement ----------
  /**
   * Lance une visite depuis une commande « afficher » de presentation « visite » deja validee.
   * @returns {{ ok: true } | { ok: false, message: string }} rien n'est change si ok est faux
   */
  function lancer(commande) {
    const parametres = commande.parametres || {};
    const nomNiveau = (parametres.niveaux || [])[0];
    const niveaux = adaptateur.niveaux();
    const repartition = niveauxDeLaVisite(niveaux.map((n) => n.name), nomNiveau);
    if (!repartition) return { ok: false, message: "Ce niveau n'existe pas dans la maquette affichée." };
    const architecture = maquetteArchitecture();
    if (!architecture || !architecture.model) return { ok: false, message: "La maquette Architecture n'est pas chargée : elle est nécessaire au tracé du chemin." };
    const demandees = (parametres.maquettes || []).map(maquetteParNom).filter(Boolean);
    if ((parametres.maquettes || []).length && !demandees.length) return { ok: false, message: "Aucune des maquettes demandées n'est chargée." };
    const maquettes = new Set((demandees.length ? demandees : adaptateur.maquettes().filter((m) => m.model)).map((m) => m.id));
    const niveau = niveaux.find((n) => n.name === nomNiveau);
    const elementsNiveau = idsDuNiveau(niveau, architecture.id).map((id) => ({ type: typeDe(id), bas: scene.objects[id].aabb[1] }));
    const sol = solDuNiveau(elementsNiveau.length ? elementsNiveau : idsDuNiveau(niveau).map((id) => ({ type: typeDe(id), bas: scene.objects[id].aabb[1] })));
    if (sol === null) return { ok: false, message: "Le sol de ce niveau est introuvable." };
    if (v) quitter();
    v = {
      nomNiveau, repartition, sol, maquettes, architecture, duree: dureeDeLaVisite(parametres.dureeSecondes),
      archForcee: !maquettes.has(architecture.id), phase: "preparation", depart: null, arrivee: null, points: null, trajet: null,
      t: 0, lecture: false, regard: decalageNul(), glisse: null, ecoutesRegard: null, raf: 0, minuteur: 0, colories: [], fond: [], boitesPortes: [], portes: [], calque: null, timeline: null, ecouteCamera: null, photoCamera: photographierCamera()
    };
    document.body.classList.add("visite-active");
    adaptateur.entrer();
    adaptateur.verrouillerNiveaux(true);
    controleCamera(false, "planView");
    montrer("Préparation de la visite…");
    // Deux images : le bandeau est peint avant le calcul (une seconde environ sur un grand niveau).
    const jeton = v;
    requestAnimationFrame(() => requestAnimationFrame(() => { if (v === jeton) preparer(); }));
    return { ok: true };
  }

  function preparer() {
    const ids = [];
    for (const id of [...adaptateur.idsDeMaquette(v.architecture.id), ...adaptateur.maquettes().filter((m) => /struct/i.test(m.label) || /struct/i.test(m.id)).flatMap((m) => adaptateur.idsDeMaquette(m.id))]) {
      if (scene.objects[id] && !(adaptateur.exclus && adaptateur.exclus.has(id))) ids.push(id);
    }
    const obstacles = ids.filter((id) => estObstacle({ type: typeDe(id), aabb: scene.objects[id].aabb }, v.sol));
    const tous = adaptateur.maquettes().filter((m) => m.model).flatMap((m) => adaptateur.idsDeMaquette(m.id)).filter((id) => scene.objects[id]);
    const planchers = tous.filter((id) => estPlancher({ type: typeDe(id), aabb: scene.objects[id].aabb }, v.sol));
    const portes = tous.filter((id) => estPorte({ type: typeDe(id), aabb: scene.objects[id].aabb }, v.sol));
    const boite = unionBoites(obstacles.map((id) => scene.objects[id].aabb));
    if (!obstacles.length || !boite) { echec("Aucun mur trouvé à ce niveau : la visite est impossible."); return; }
    try {
      v.prepa = preparerGrille(construireGrille({ viewer, obstacles, planchers, portes, sol: v.sol, boite }));
    } catch (e) {
      echec("Le plan du niveau n'a pas pu être calculé.");
      return;
    }
    v.boite = boite;
    v.boitesPortes = portes.map((id) => ({ id, boite: Array.from(scene.objects[id].aabb) }));
    entrerEnPlan();
  }

  function echec(message) {
    v.phase = "echec";
    montrer("Visite impossible", message);
  }

  // ---------- Vue en plan et clics ----------
  function entrerEnPlan() {
    const avecArchitecture = new Set(v.maquettes);
    avecArchitecture.add(v.architecture.id);
    adaptateur.afficher({ maquettes: avecArchitecture, niveaux: new Set([v.nomNiveau]) });
    const niveau = adaptateur.niveaux().find((n) => n.name === v.nomNiveau);
    v.colories = idsDuNiveau(niveau, v.architecture.id);
    // Fond du plan : photo de sa couleur et de son opacite avant tout changement (la dalle Archi est aussi dans v.colories).
    const fond = scene.visibleObjectIds.filter((id) => scene.objects[id] && estFondDuPlan(scene.objects[id], v.sol));
    v.fond = fond.map((id) => {
      const e = scene.objects[id];
      // Meme precaution que src/visite/visiteGrille.js : +0,5/255 evite qu'un arrondi a l'inferieur ne decale la couleur d'un cran au retour.
      const couleur = scene.colorizedObjects && scene.colorizedObjects[id] ? Array.from(e.colorize, (c) => Math.min(1, c + 0.5 / 255)) : null;
      return [id, couleur, scene.opacityObjects && scene.opacityObjects[id] ? e.opacity : null]; // null : opacite par defaut, l'element ne reste pas dans la liste des translucides
    });
    if (v.colories.length) scene.setObjectsColorized(v.colories, GRIS_CLAIR);
    if (fond.length) {
      scene.setObjectsColorized(fond, COULEUR_FOND);
      scene.setObjectsOpacity(fond, OPACITE_FOND);
    }
    const [x0, , z0, x1, , z1] = v.boite;
    const centre = [(x0 + x1) / 2, v.sol, (z0 + z1) / 2];
    sectionPlanes.createSectionPlane({ id: ID_COUPE, pos: [centre[0], v.sol + HAUTEUR_COUPE_PLAN_M, centre[2]], dir: [0, -1, 0] });
    const toile = scene.canvas.canvas;
    const aspect = Math.max(toile.clientWidth, 1) / Math.max(toile.clientHeight, 1);
    const l = (x1 - x0) * MARGE_PLAN;
    const p = (z1 - z0) * MARGE_PLAN;
    const echelle = aspect >= 1 ? Math.max(l, p * aspect) : Math.max(p, l / aspect);
    viewer.cameraFlight.cancel();
    viewer.cameraFlight.flyTo({ eye: [centre[0], v.sol + 60, centre[2]], look: centre, up: [0, 0, -1], projection: "ortho", orthoScale: echelle, duration: DUREE_VOL_PLAN_S });
    creerCalque();
    v.phase = "depart";
    montrer(MESSAGES.depart, v.archForcee ? MESSAGES.architecture : "");
  }

  /**
   * Clic (ou toucher) dans la 3D. Rend vrai si la visite le prend (toujours pendant une visite : pas de selection d'element).
   * @param {[number, number]} coords pixels CSS dans le canevas
   */
  function surClic(coords) {
    if (!v) return false;
    if (v.phase !== "depart" && v.phase !== "arrivee") return true;
    const toile = scene.canvas.canvas;
    const point = pointDuPlan(camera.viewMatrix, camera.projMatrix, toile.clientWidth, toile.clientHeight, coords, v.sol);
    if (!point) return true;
    if (v.phase === "depart") {
      const r = recaler(v.prepa, point[0], point[1]);
      if (!r) { montrer(MESSAGES.depart, MESSAGES.aucune_zone); return true; }
      v.depart = r.point;
      v.arrivee = null;
      v.phase = "arrivee";
      dessinerCalque();
      montrer(MESSAGES.arrivee, r.recale ? MESSAGES.recale : "");
      return true;
    }
    const chemin = calculerChemin(v.prepa, v.depart, point);
    const arrivee = recaler(v.prepa, point[0], point[1]);
    v.arrivee = arrivee ? arrivee.point : null;
    if (!chemin.ok) {
      v.points = null;
      dessinerCalque();
      montrer(MESSAGES.arrivee, MESSAGES[chemin.raison] || MESSAGES.aucun_chemin);
      return true;
    }
    v.points = chemin.points;
    v.arrivee = chemin.arrivee;
    v.phase = "apercu";
    dessinerCalque();
    montrer("Chemin trouvé", Math.round(chemin.longueur) + " m à parcourir en " + v.duree + " secondes.");
    v.minuteur = setTimeout(demarrerParcours, APERCU_MS);
    return true;
  }

  // ---------- Calque du chemin (vue en plan) ----------
  function creerCalque() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "visite-calque");
    svg.setAttribute("aria-hidden", "true");
    const trace = document.createElementNS(ns, "polyline");
    trace.setAttribute("class", "visite-chemin");
    svg.appendChild(trace);
    const repere = (lettre) => {
      const g = document.createElementNS(ns, "g");
      g.setAttribute("class", "visite-repere");
      const rond = document.createElementNS(ns, "circle");
      rond.setAttribute("r", "13");
      const texte = document.createElementNS(ns, "text");
      texte.setAttribute("text-anchor", "middle");
      texte.setAttribute("dominant-baseline", "central");
      texte.textContent = lettre;
      g.append(rond, texte);
      g.style.display = "none";
      svg.appendChild(g);
      return g;
    };
    v.calque = { svg, trace, d: repere("D"), a: repere("A") };
    conteneur.appendChild(svg);
    v.ecouteCamera = camera.on("matrix", () => dessinerCalque());
    v.ecouteRedim = () => dessinerCalque();
    window.addEventListener("resize", v.ecouteRedim);
  }

  function dessinerCalque() {
    if (!v || !v.calque) return;
    const toile = scene.canvas.canvas;
    const { svg, trace, d, a } = v.calque;
    svg.style.left = toile.offsetLeft + "px";
    svg.style.top = toile.offsetTop + "px";
    svg.style.width = toile.clientWidth + "px";
    svg.style.height = toile.clientHeight + "px";
    const ecran = (p) => projeter(camera.viewMatrix, camera.projMatrix, toile.clientWidth, toile.clientHeight, [p[0], v.sol, p[1]]);
    const placer = (g, p) => {
      const e = p ? ecran(p) : null;
      g.style.display = e ? "" : "none";
      if (e) g.setAttribute("transform", "translate(" + e[0].toFixed(1) + " " + e[1].toFixed(1) + ")");
    };
    placer(d, v.depart);
    placer(a, v.arrivee);
    trace.setAttribute("points", v.points ? v.points.map(ecran).filter(Boolean).map((e) => e[0].toFixed(1) + "," + e[1].toFixed(1)).join(" ") : "");
  }

  function retirerCalque() {
    if (!v || !v.calque) return;
    if (v.ecouteCamera !== null) camera.off(v.ecouteCamera);
    window.removeEventListener("resize", v.ecouteRedim);
    v.calque.svg.remove();
    v.calque = null;
    v.ecouteCamera = null;
  }

  // ---------- Parcours ----------
  function demarrerParcours() {
    if (!v || v.phase !== "apercu") return;
    v.phase = "transition";
    retirerCalque();
    if (scene.sectionPlanes[ID_COUPE]) sectionPlanes.destroySectionPlane(ID_COUPE);
    retirerGris();
    adaptateur.afficher({ maquettes: v.maquettes, niveaux: new Set(v.repartition.tous) });
    v.trajet = creerTrajet(v.points, v.duree);
    v.t = 0;
    preparerPortes();
    camera.perspective.near = PLAN_PROCHE_M;
    controleCamera(false);
    montrer("Visite virtuelle du " + libelleNiveau(v.nomNiveau));
    const pose = poseAuTemps(0);
    viewer.cameraFlight.cancel();
    viewer.cameraFlight.flyTo({ ...pose, projection: "perspective", duration: DUREE_VOL_DEPART_S }, () => {
      if (!v || v.phase !== "transition") return;
      creerTimeline();
      v.phase = "lecture";
      lire();
    });
  }

  function libelleNiveau(nom) {
    const m = /^\s*(?:level|niveau)\s+(\S+)\s*$/i.exec(nom);
    return m ? "niveau " + m[1] : nom;
  }

  function poseAuTemps(t) {
    const { position, regard } = v.trajet.echantillonner(t);
    const y = v.sol + HAUTEUR_YEUX_M;
    return { eye: [position[0], y, position[1]], look: [regard[0], y, regard[1]], up: [0, 1, 0] };
  }

  function poserCamera() {
    const pose = poseAuTemps(v.t);
    camera.eye = pose.eye;
    camera.look = orienterRegard(pose.eye, pose.look, v.regard);
    camera.up = pose.up;
    appliquerPortes();
    majTimeline();
  }

  // ---------- Portes traversees ----------
  // Photo de chaque porte traversee : opacite d'avant (null = par defaut) ; `cachee` dit si la visite l'a rendue invisible (a opacite nulle).
  function preparerPortes() {
    const passages = portesSurChemin(v.points, v.boitesPortes);
    v.portes = intervallesDesPortes(passages, v.trajet.longueur, v.duree).filter((p) => scene.objects[p.id]).map((p) => {
      const e = scene.objects[p.id];
      return { ...p, opacite: scene.opacityObjects && scene.opacityObjects[p.id] ? e.opacity : null, cachee: false, facteur: 1 };
    });
  }

  // Etat des portes a l'instant v.t : il ne depend que de la position sur le trajet (lecture, Rejouer, curseur en avant comme en arriere).
  function appliquerPortes() {
    const s = distanceAuTemps(v.t, v.trajet.longueur, v.duree);
    for (const p of v.portes) {
      const e = scene.objects[p.id];
      if (!e) continue;
      const facteur = v.t < p.debut || v.t > p.fin ? 1 : opacitePorte(s, p);
      if (facteur === p.facteur && (facteur > 0 || !e.visible)) continue; // rien n'a change depuis l'image precedente
      p.facteur = facteur;
      if (facteur <= 0) {
        if (e.visible) { e.visible = false; p.cachee = true; }
        continue;
      }
      if (p.cachee) { e.visible = true; p.cachee = false; }
      e.opacity = facteur >= 1 ? p.opacite : (p.opacite === null ? 1 : p.opacite) * facteur;
    }
  }

  function rendrePortes() {
    if (!v) return;
    for (const p of v.portes) {
      const e = scene.objects[p.id];
      if (!e) continue;
      if (p.cachee) e.visible = true;
      e.opacity = p.opacite;
    }
    v.portes = [];
  }

  function lire() {
    if (!v || !v.trajet) return;
    if (v.t >= v.duree) { v.t = 0; v.regard = decalageNul(); }
    v.lecture = true;
    if (v.phase === "fin") { v.phase = "lecture"; montrer("Visite virtuelle du " + libelleNiveau(v.nomNiveau)); }
    let avant = performance.now();
    cancelAnimationFrame(v.raf);
    const image = (maintenant) => {
      if (!v || !v.lecture) return;
      const dt = (maintenant - avant) / 1000;
      avant = maintenant;
      if (!estDansLAxe(v.regard)) { // retour dans l'axe du chemin d'abord : le temps du parcours n'avance pas
        v.regard = retourVersAxe(v.regard, dt);
        poserCamera();
        v.raf = requestAnimationFrame(image);
        return;
      }
      v.t = Math.min(v.duree, v.t + dt);
      poserCamera();
      if (v.t >= v.duree) { terminer(); return; }
      v.raf = requestAnimationFrame(image);
    };
    v.raf = requestAnimationFrame(image);
    majTimeline();
  }

  function pause() {
    if (!v) return;
    v.lecture = false;
    cancelAnimationFrame(v.raf);
    majTimeline();
  }

  function terminer() {
    v.lecture = false;
    v.phase = "fin";
    majTimeline();
    montrer("Visite terminée", "", [{ act: "rejouer", libelle: "Rejouer", principal: true }, QUITTER]);
  }

  function rejouer() {
    if (!v || !v.trajet) return;
    v.t = 0;
    v.regard = decalageNul();
    poserCamera();
    lire();
  }

  // ---------- Timeline ----------
  function creerTimeline() {
    const barre = document.createElement("div");
    barre.id = "visiteTimeline";
    barre.setAttribute("role", "group");
    barre.setAttribute("aria-label", "Lecture de la visite");
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.className = "visite-lecture";
    const temps = document.createElement("span");
    temps.className = "visite-temps";
    const curseur = document.createElement("input");
    curseur.type = "range";
    curseur.min = "0";
    curseur.max = "1000";
    curseur.step = "1";
    curseur.value = "0";
    curseur.setAttribute("aria-label", "Position dans la visite");
    barre.append(bouton, temps, curseur);
    // Les clics ne remontent pas : xeokit annule l'action par defaut d'un clic tant que le pointeur est reste sur le canevas 3D.
    barre.addEventListener("click", (e) => e.stopPropagation());
    bouton.addEventListener("click", () => { if (v.lecture) pause(); else lire(); });
    let reprendre = false;
    const TOUCHES_CURSEUR = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"];
    const debutGlisse = (e) => {
      if (e.type === "keydown" && !TOUCHES_CURSEUR.includes(e.key)) return; // Tab et les autres touches ne mettent pas en pause
      if (v && v.lecture) { reprendre = true; pause(); }
    };
    const finGlisse = () => { if (reprendre && v) { reprendre = false; if (v.t < v.duree) lire(); } };
    curseur.addEventListener("pointerdown", debutGlisse);
    curseur.addEventListener("keydown", debutGlisse);
    curseur.addEventListener("input", () => {
      if (!v || !v.trajet) return;
      v.t = (Number(curseur.value) / 1000) * v.duree;
      if (v.phase === "fin" && v.t < v.duree) { v.phase = "lecture"; montrer("Visite virtuelle du " + libelleNiveau(v.nomNiveau)); }
      poserCamera();
      if (v.t >= v.duree && v.phase !== "fin") { pause(); terminer(); } // curseur pousse jusqu'au bout : meme fin qu'une lecture complete
    });
    curseur.addEventListener("change", finGlisse);
    curseur.addEventListener("pointerup", finGlisse);
    curseur.addEventListener("keyup", finGlisse);
    conteneur.appendChild(barre);
    v.timeline = { barre, bouton, temps, curseur };
    attacherRegard();
    majTimeline();
  }

  // ---------- Regard libre en pause ----------
  // Glisser sur le canevas (la timeline et le bandeau sont a cote, pas dessus) : lacet et tangage, position inchangee. Une seule prise a la fois (un second doigt est ignore).
  function attacherRegard() {
    const toile = scene.canvas.canvas;
    const fin = (e) => {
      if (!v || !v.glisse || (e && e.pointerId !== v.glisse.id)) return;
      v.glisse = null;
    };
    const debut = (e) => {
      if (!v || v.lecture || v.glisse || !v.timeline || (e.pointerType === "mouse" && e.button !== 0)) return;
      v.glisse = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try { toile.setPointerCapture(e.pointerId); } catch (erreur) { /* prise de pointeur indisponible : le glisse suit quand meme le canevas */ }
    };
    const bouger = (e) => {
      if (!v || !v.glisse || e.pointerId !== v.glisse.id) return;
      if (v.lecture) { v.glisse = null; return; } // reprise de la lecture pendant le glisse : le retour dans l'axe commence
      v.regard = tournerRegard(v.regard, e.clientX - v.glisse.x, e.clientY - v.glisse.y);
      v.glisse.x = e.clientX;
      v.glisse.y = e.clientY;
      poserCamera();
    };
    const evenements = [["pointerdown", debut], ["pointermove", bouger], ["pointerup", fin], ["pointercancel", fin]];
    evenements.forEach(([nom, ecoute]) => toile.addEventListener(nom, ecoute));
    v.ecoutesRegard = { toile, evenements };
  }

  function detacherRegard(etat) {
    if (!etat.ecoutesRegard) return;
    const { toile, evenements } = etat.ecoutesRegard;
    evenements.forEach(([nom, ecoute]) => toile.removeEventListener(nom, ecoute));
    toile.classList.remove("visite-regard-libre");
    etat.ecoutesRegard = null;
    etat.glisse = null;
  }

  function majTimeline() {
    if (!v || !v.timeline) return;
    const { bouton, temps, curseur } = v.timeline;
    bouton.textContent = v.lecture ? "Pause" : "Lecture";
    bouton.setAttribute("aria-label", v.lecture ? "Mettre la visite en pause" : "Lancer la visite");
    if (v.ecoutesRegard) v.ecoutesRegard.toile.classList.toggle("visite-regard-libre", !v.lecture);
    temps.textContent = formaterTemps(v.t) + " / " + formaterTemps(v.duree);
    if (document.activeElement !== curseur || v.lecture) curseur.value = String(Math.round((v.t / v.duree) * 1000));
    curseur.setAttribute("aria-valuetext", formaterTemps(v.t) + " sur " + formaterTemps(v.duree));
  }

  // ---------- Camera et sortie ----------
  function photographierCamera() {
    const c = viewer.cameraControl;
    return {
      eye: Array.from(camera.eye), look: Array.from(camera.look), up: Array.from(camera.up), projection: camera.projection,
      near: camera.perspective.near, ortho: { scale: camera.ortho.scale, near: camera.ortho.near, far: camera.ortho.far },
      controle: { active: c.active, navMode: c.navMode, doublePickFlyTo: c.doublePickFlyTo }
    };
  }

  // actif : la camera repond a la souris et au doigt (vue en plan : deplacer et zoomer seulement) ; pendant le parcours, c'est le temps qui la pose.
  function controleCamera(actif, navMode = null) {
    const c = viewer.cameraControl;
    c.doublePickFlyTo = false;
    if (navMode) c.navMode = navMode;
    c.active = navMode ? true : actif;
  }

  function retirerGris() {
    if (!v) return;
    if (v.colories.length) scene.setObjectsColorized(v.colories, v.architecture.colorize || null);
    v.colories = [];
    v.fond.forEach(([id, couleur, opacite]) => {
      const e = scene.objects[id];
      if (!e) return;
      e.colorize = couleur;
      e.opacity = opacite;
    });
    v.fond = [];
  }

  /** Quitte la visite a tout moment et rend l'etat d'avant (scene, drawer, pile de commandes, camera). */
  function quitter() {
    if (!v) return;
    const etat = v;
    cancelAnimationFrame(etat.raf);
    clearTimeout(etat.minuteur);
    etat.lecture = false;
    viewer.cameraFlight.cancel();
    retirerCalque();
    if (etat.timeline) etat.timeline.barre.remove();
    detacherRegard(etat);
    if (scene.sectionPlanes[ID_COUPE]) sectionPlanes.destroySectionPlane(ID_COUPE);
    retirerGris();
    rendrePortes();
    bandeau.masquer(false);
    v = null;
    adaptateur.verrouillerNiveaux(false);
    adaptateur.sortir();
    const p = etat.photoCamera;
    const c = viewer.cameraControl;
    camera.perspective.near = p.near;
    camera.ortho.scale = p.ortho.scale;
    camera.ortho.near = p.ortho.near;
    camera.ortho.far = p.ortho.far;
    camera.projection = p.projection;
    camera.eye = p.eye;
    camera.look = p.look;
    camera.up = p.up;
    c.navMode = p.controle.navMode;
    c.doublePickFlyTo = p.controle.doublePickFlyTo;
    c.active = p.controle.active;
    document.body.classList.remove("visite-active");
  }

  return { lancer, quitter, surClic, active: () => !!v, phase: () => (v ? v.phase : null) };
}
