// Viewer par commande (24/10) : le bandeau « Est-ce bien votre demande ? », avec « Oui » et « Non ».
//
// Il s'affiche en haut de la zone 3D (#viewerWrap, a gauche du drawer sur ordinateur, sur toute la largeur sur mobile ou le drawer est une feuille du
// bas), au meme endroit et dans le meme style que les bandeaux « ← Retour a la conversation » (src/messagerie/messagerie.css)
// et « ← Retour a la regle » (src/reglesModale.css) : sous la barre de navigation, pleine largeur, fond de surface. Il les RECOUVRE le temps de la
// question (au-dessus d'eux, meme emplacement) ; fermé, le bandeau de retour est de nouveau visible, intact. Il redit ce qui a ete compris (relecture, entre guillemets francais)
// uniquement : jamais de compte rendu (nombre d'elements, criteres, effets).
// Accessibilite : role « alertdialog » non modal (une question urgente qui attend une reponse, annoncee a l'apparition), nom = la question, description
// = la relecture ; le focus va sur « Oui », sans piege (Tab quitte le bandeau, la page reste utilisable). La touche Echap ne tranche pas a la place de
// l'utilisateur. Le CSS vit dans src/commandesIA.css.
//
// Module sans dependance a main.js : tout passe par les parametres de creerCommandesBandeau.
//   surOui() : l'utilisateur confirme ; surNon() : il refuse (le bandeau est deja ferme quand ces rappels sont appeles)
//   conteneur : #viewerWrap (la zone 3D) ; le bandeau y est cale en haut, jamais sur le drawer ni sur le reste de l'ecran
//   retourFocus : element qui reprend le focus apres « Oui » (le bouton « IA »)

import { poserFlou, leverFlou } from "./flouDemande.js";
const QUESTION = "Est-ce bien votre demande ?";
const VARIABLE_HAUTEUR = "--commandes-bandeau-h";
const CLASSE_ACTIF = "commandes-confirm-actif";

// Reutilise par la page Quantitatif (28/10) : id, variable et classe du body changent (id = « quantitatifBandeau »), le squelette, le texte, le focus et le clavier restent les memes.
// Reutilise par la visite virtuelle (30/11, src/visite/visite.js) pour ses consignes (« Indiquer le point de départ ») : flou = false (la 3D reste cliquable),
// role « group », et montrer({ question, texte, actions }) change la ligne du haut, la ligne du dessous (sans guillemets) et les boutons ; surAction(act) recoit
// les boutons autres que Oui et Non, le bandeau reste alors affiche (c'est l'appelant qui le masque). Sans ces options, rien ne change.
export function creerCommandesBandeau({ surOui, surNon, surAction = null, conteneur = null, retourFocus = null, id = "commandesBandeau", variable = VARIABLE_HAUTEUR, classeActif = CLASSE_ACTIF, flou = true, role = "alertdialog" }) {
  let racine = null;
  let texte = null;
  let question = null;
  let actions = null;
  let observateur = null;

  function creer(tag, classe, contenu) {
    const el = document.createElement(tag);
    if (classe) el.className = classe;
    if (contenu != null) el.textContent = contenu;
    return el;
  }

  function bouton(libelle, action, principal = action === "oui") {
    const b = creer("button", null, libelle);
    b.type = "button";
    b.dataset.act = action;
    if (principal) b.classList.add("btn-principal"); // aspect commun des boutons pleins (src/boutonPrincipal.css)
    return b;
  }

  const ACTIONS_DEFAUT = [{ act: "oui", libelle: "Oui", principal: true }, { act: "non", libelle: "Non" }];
  function poserActions(liste) {
    actions.replaceChildren(...liste.map((a) => bouton(a.libelle, a.act, !!a.principal)));
  }

  function assurerSquelette() {
    if (racine) return;
    racine = creer("div");
    racine.id = id;
    racine.hidden = true;
    racine.setAttribute("role", role);
    racine.setAttribute("aria-labelledby", id + "Question");
    racine.setAttribute("aria-describedby", id + "Texte");
    // Deux blocs : le titre fixe « Est-ce bien votre demande ? » sur sa ligne, puis dessous la demande entre guillemets (« Afficher les gaines du niveau 2 »).
    // Aucun compte rendu (nombre d'elements, effets).
    const corps = creer("p", "commandes-bandeau-corps");
    question = creer("span", "commandes-bandeau-question", QUESTION);
    question.id = id + "Question";
    texte = creer("span", "commandes-bandeau-texte");
    texte.id = id + "Texte";
    corps.append(question, texte);
    actions = creer("div", "commandes-bandeau-actions");
    poserActions(ACTIONS_DEFAUT);
    racine.append(corps, actions);
    // Les clics ne remontent pas : xeokit annule l'action par defaut d'un clic tant que le pointeur est reste sur le canevas 3D.
    racine.addEventListener("click", (e) => {
      e.stopPropagation();
      const cible = e.target.closest("[data-act]");
      if (!cible || racine.hidden) return;
      if (cible.dataset.act === "oui") { masquer(true); surOui(); }
      else if (cible.dataset.act === "non") { masquer(false); surNon(); }
      else if (surAction) surAction(cible.dataset.act);
    });
    (conteneur || document.body).appendChild(racine);
  }

  // Hauteur reelle du bandeau (variable selon la longueur du texte et la largeur) : la barre d'outils du Viewer descend d'autant.
  function mesurer() {
    if (racine && !racine.hidden) document.body.style.setProperty(variable, racine.offsetHeight + "px");
  }

  // texte (visite virtuelle) : ligne du dessous telle quelle, sans guillemets ; actions : [{ act, libelle, principal }] a la place de Oui / Non ; focus = false : le focus ne bouge pas.
  function montrer({ relecture, question: titre = QUESTION, texte: brut = null, actions: liste = null, focus = true }) {
    assurerSquelette();
    question.textContent = titre;
    // Espaces insecables : le guillemet fermant reste collé au dernier mot, jamais seul sur une ligne.
    texte.textContent = brut !== null ? brut : relecture ? "«\u00a0" + relecture + "\u00a0»" : "";
    texte.hidden = !texte.textContent;
    poserActions(liste || ACTIONS_DEFAUT);
    racine.hidden = false;
    document.body.classList.add(classeActif);
    if (flou) poserFlou(id, racine); // tout le reste de la page est flou et inaccessible tant que la demande attend Oui ou Non
    mesurer();
    if (typeof ResizeObserver === "function" && !observateur) {
      observateur = new ResizeObserver(mesurer);
      observateur.observe(racine);
    }
    const premier = racine.querySelector(".btn-principal") || racine.querySelector("[data-act]");
    if (focus && premier) premier.focus({ preventScroll: true });
  }

  // rendreFocus : « Oui » remet le focus sur retourFocus (le bouton « IA ») ; « Non » et la sortie du Viewer laissent le suivant le prendre.
  function masquer(rendreFocus = false) {
    if (!racine || racine.hidden) return;
    racine.hidden = true;
    document.body.classList.remove(classeActif);
    if (flou) leverFlou(id); // Oui, Non, erreur, changement de vue : le flou est toujours leve
    document.body.style.removeProperty(variable);
    if (rendreFocus && retourFocus && document.contains(retourFocus)) retourFocus.focus({ preventScroll: true });
  }

  return { montrer, masquer, visible: () => !!racine && !racine.hidden };
}
