/**
 * KEEPCOOL — LP régionales : complément du plan de taggage JVWEB
 * À charger sur la page modèle LP, APRÈS le script dataLayer JVWEB, avec type="module".
 *
 * 1. Pré-remplit le club dans la pop-up essai gratuit (cartes ET modale club)
 * 2. Pousse le lead au succès Webflow (kc:form-success), avec store_id
 * 3. Pousse la navigation entre clubs dans la modale (kc:club-modal-open)
 *
 * Debug console : lpTracking.getContext()
 */

const LP_VERSION = 'v3'; // identique à la VERSION du script JVWEB
const POPUP_SELECTOR = '[data-form-popup-id="form-popup"]';
const ESSAI_SELECTOR = '[data-lp-cta="essai_gratuit"]';
// Bloc qui porte le club : carte (hero / liste) ou fiche de la modale
const CLUB_BLOCK_SELECTOR = '[data-lp-card], [data-club-modal-item]';
const INLINE_POSITION = 'bloc_bilan'; // formulaire intégré à la page
const MODAL_POSITION = 'modale_club';
const NAV_EVENTS = { next: 'lp_clic_club_suivant', prev: 'lp_clic_club_precedent' };

let lastContext = null; // contexte du dernier bouton qui a ouvert la pop-up
let isInitialized = false;

/* ---------- Utilitaires ---------- */

// Même format que le script JVWEB (window.lpPush) ; repli local si absent
function pushLpEvent(data) {
  if (typeof window.lpPush === 'function') return window.lpPush(data);
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({
    cta_position: undefined,
    club: undefined,
    store_id: undefined,
    ...data,
    lp_ville: document.body.getAttribute('data-lp-ville') || '',
    lp_version: LP_VERSION,
  });
}

// Attribut absent ou vide → undefined (GTM n'enregistre pas de chaîne vide)
function readAttr(el, name) {
  return (el && el.getAttribute(name)) || undefined;
}

function refreshFloatingLabels() {
  if (window.floatLabels && typeof window.floatLabels.refresh === 'function') window.floatLabels.refresh();
}

/* ---------- Club d'un bloc (carte ou fiche de modale) ---------- */

function getClubName(block) {
  const named = readAttr(block, 'data-lp-club-name');
  if (named) return named;
  const title = block && block.querySelector('h3'); // fiche de modale : son titre
  return (title && title.textContent.trim()) || undefined;
}

function getStoreId(block) {
  return readAttr(block, 'data-lp-store-id') || readAttr(block, 'data-club-modal-item');
}

function getClubSlug(block) {
  const withClub = block && block.querySelector('[data-lp-club]:not([data-lp-club=""])');
  return readAttr(block, 'data-lp-club') || readAttr(withClub, 'data-lp-club');
}

function buildContext(button) {
  const block = button.closest(CLUB_BLOCK_SELECTOR);
  return {
    position: readAttr(button, 'data-lp-position'),
    club: readAttr(button, 'data-lp-club'),
    clubName: getClubName(block),
    storeId: getStoreId(block),
  };
}

/* ---------- Pré-remplissage de la pop-up ---------- */

function prefillClub(form, context) {
  const input = form.querySelector('input[name="preferred_club"]');
  const hidden = form.querySelector('input[name="store_id"]'); // créé par l'autocomplete Woosmap
  if (!input) return;

  if (context.clubName && context.storeId) {
    // Sans événement "input" : l'autocomplete viderait store_id
    input.value = context.clubName;
    if (hidden) hidden.value = context.storeId;
    input.dataset.lpPrefilled = 'true';
    return;
  }

  // Bouton sans club : on efface seulement ce que CE script avait rempli
  if (input.dataset.lpPrefilled) {
    input.value = '';
    if (hidden) hidden.value = '';
    delete input.dataset.lpPrefilled;
  }
}

// L'utilisateur a modifié le club lui-même : ce n'est plus "notre" valeur
function handleClubManualInput(event) {
  delete event.currentTarget.dataset.lpPrefilled;
}

function handlePopupOpenerClick(event) {
  const opener = event.target.closest('[data-form-popup]');
  if (!opener) return;
  lastContext = opener.matches(ESSAI_SELECTOR) ? buildContext(opener) : null;
  const form = document.querySelector(POPUP_SELECTOR + ' form');
  if (!form) return;
  prefillClub(form, lastContext || {});
  refreshFloatingLabels();
}

/* ---------- Envoi du formulaire ---------- */

// Le formulaire est réinitialisé APRÈS kc:form-success : store_id est encore lisible ici
function handleFormSuccess(event) {
  const form = event.detail && event.detail.form;
  if (!form) return;
  if (typeof window.lpTrackLead !== 'function') {
    console.warn('[lp-tracking] lpTrackLead introuvable : le lead n’a pas été poussé.');
    return;
  }
  const inPopup = Boolean(form.closest(POPUP_SELECTOR));
  const context = inPopup ? lastContext || {} : { position: INLINE_POSITION };
  const hidden = form.querySelector('input[name="store_id"]');
  // Club réellement envoyé (l'utilisateur a pu en choisir un autre que celui pré-rempli)
  const storeId = (hidden && hidden.value) || context.storeId;

  window.lpTrackLead('essai', context.club, undefined, context.position, storeId);
  if (inPopup) lastContext = null;
}

/* ---------- Modale club : navigation entre clubs ---------- */

// Émis par le script de la modale. L'ouverture est déjà mesurée par lp_clic_decouvrir_club (script dataLayer) :
// ici on ne pousse que la navigation entre clubs (detail.direction = 'next' ou 'prev')
function handleClubModalOpen(event) {
  const detail = event.detail || {};
  if (!detail.item || !detail.direction) return;
  const name = NAV_EVENTS[detail.direction];
  if (!name) return;
  pushLpEvent({
    event: name,
    cta_position: MODAL_POSITION,
    club: getClubSlug(detail.item),
    store_id: getStoreId(detail.item),
  });
}

/* ---------- Point d'entrée ---------- */

function bindEvents() {
  document.addEventListener('click', handlePopupOpenerClick);
  document.addEventListener('kc:form-success', handleFormSuccess);
  document.addEventListener('kc:club-modal-open', handleClubModalOpen);
  const clubInput = document.querySelector(POPUP_SELECTOR + ' input[name="preferred_club"]');
  if (clubInput) clubInput.addEventListener('input', handleClubManualInput);
}

function init() {
  if (isInitialized) return;
  isInitialized = true;
  if (typeof window.lpTrackLead !== 'function') console.warn('[lp-tracking] Script JVWEB absent ou chargé après ce module.');
  bindEvents();
  window.lpTracking = { getContext: () => lastContext }; // debug console
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

export { init };
