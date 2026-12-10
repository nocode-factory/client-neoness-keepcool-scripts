// @ts-nocheck
/* ═══════════════════════════════════════════════════════════════════════
   phone_intl — Champ téléphone international (Neoness + Keepcool)
   ─────────────────────────────────────────────────────────────────────
   Chargement Webflow (Site settings → Custom code → Head) :

     <script>window.PHONE_INTL_CONFIG = { brand: 'neoness' };</script>
     <script type="module" src="https://esm.town/v/<compte>/phone_intl/main.ts"></script>

   ⚠️ type="module" obligatoire : ce fichier utilise `import`. Sans ça,
   le navigateur lève une SyntaxError et rien ne s'exécute.

   Principe : on NE remplace PAS le champ Webflow. On l'« enrichit » :
   la lib intl-tel-input se greffe autour de l'input natif (drapeau +
   indicatif à gauche). Si le script ne charge pas, le champ Webflow
   d'origine continue de fonctionner comme avant.

   Envoyé au webhook : phone_number = E.164 (+33612345678)
                       phone_country = ISO (FR)

   Debug console : window.__phoneIntl
     await __phoneIntl.runChecks()  → rejoue les critères du ticket
     __phoneIntl.preview()          → ce qui partirait au webhook (sans envoyer)
   ═══════════════════════════════════════════════════════════════════════ */

// ─── Dépendances ────────────────────────────────────────────────────────
// Version épinglée : une mise à jour de la lib ne doit jamais modifier
// la prod sans avoir été testée. Pour monter de version : changer
// ITI_VERSION ET les deux imports ci-dessous, puis refaire la recette.
// La lib est livrée en vrai module ES (.mjs), sans import "nu" :
// compatible navigateur sans bundler (pas de souci CommonJS).
import intlTelInput from 'https://cdn.jsdelivr.net/npm/intl-tel-input@29.5.3/dist/js/intlTelInput.min.mjs';
import frUiTranslations from 'https://cdn.jsdelivr.net/npm/intl-tel-input@29.5.3/dist/js/locale/fr.js';

const ITI_VERSION = '29.5.3';
const CDN_BASE = `https://cdn.jsdelivr.net/npm/intl-tel-input@${ITI_VERSION}/dist`;
const CSS_URL = `${CDN_BASE}/css/intlTelInput.min.css`;
// Le moteur de validation (libphonenumber de Google, ~60 Ko compressé)
// est chargé à part, une fois la page chargée, pour ne pas ralentir l'affichage.
const UTILS_URL = `${CDN_BASE}/js/utils.js`;

// ─── Configuration ──────────────────────────────────────────────────────
// Surchargeable via window.PHONE_INTL_CONFIG (déclaré AVANT ce script).
// Pourquoi un objet global : dans un module, document.currentScript vaut
// null, donc impossible de lire un data-attribut posé sur la balise <script>.
const DEFAULTS = {
  brand: 'neoness', // 'neoness' | 'keepcool' → pilote les couleurs (section STYLES)
  // Champs ciblés. data-phone-intl = le "crochet" propre posé dans le Designer.
  // Le fallback name="phone_number" garantit qu'aucun formulaire n'est oublié.
  // Pour exclure un champ : data-phone-intl="off"
  selector: 'input[data-phone-intl], input[name="phone_number"][type="tel"]',
  countryFieldName: 'phone_country',
  errorMessage: 'Vérifie ton numéro de téléphone.',
  // À la sortie du champ, un numéro valide est réaffiché sans le 0 national,
  // puisque l'indicatif est déjà visible à côté du drapeau :
  // "0671427345" → "+33 | 6 71 42 73 45". Mettre false pour garder la saisie telle quelle.
  formatOnBlur: true,
  // Correctif annexe (voir syncWebflowChoiceVisuals) : resynchronise les cases
  // à cocher Webflow après un form.reset(). Mettre false pour le désactiver.
  fixCheckboxReset: true,
  debug: false,
};
const CONFIG = Object.assign({}, DEFAULTS, window.PHONE_INTL_CONFIG || {});

// ─── Constantes métier ──────────────────────────────────────────────────
const INITIAL_COUNTRY = 'fr';

// En tête de liste : France, DOM, puis pays frontaliers francophones.
// Le reste suit par ordre alphabétique (noms en français).
const COUNTRY_ORDER = ['fr', 're', 'gp', 'mq', 'gf', 'yt', 'be', 'ch', 'lu'];

// Types de numéros acceptés. VOIP est indispensable en France :
// les numéros en 09 (box internet) sont classés VOIP par libphonenumber
// et seraient refusés sinon. On exclut volontairement 0800, surtaxés, etc.
const NUMBER_TYPES = ['MOBILE', 'FIXED_LINE', 'FIXED_LINE_OR_MOBILE', 'VOIP', 'PERSONAL_NUMBER'];

// Caractères tolérés : chiffres, espaces, . - ( ) / et un + en tête.
// Tout le reste (lettres…) rend le numéro invalide.
const ALLOWED_CHARS = /^\+?[\d\s.\-()/]+$/;

// Préfixes des DOM. Un Réunionnais qui tape "0692…" avec la France
// sélectionnée serait refusé par la validation France (ces tranches
// n'existent pas en métropole) : on bascule le pays à sa place.
// Clé = 3 premiers chiffres du numéro national, sans le 0.
const OVERSEAS_PREFIXES = {
  262: 're', 263: 're', 692: 're', 693: 're', // La Réunion
  269: 'yt', 639: 'yt', // Mayotte
  590: 'gp', 690: 'gp', 691: 'gp', // Guadeloupe
  594: 'gf', 694: 'gf', // Guyane
  596: 'mq', 696: 'mq', 697: 'mq', // Martinique
};

// ─── État ───────────────────────────────────────────────────────────────
// Une "instance" = un champ téléphone enrichi (3 sur la home Neoness).
const instances = [];
// WeakMap : retrouver l'instance d'un input depuis un événement, sans
// retenir l'input en mémoire s'il disparaît du DOM.
const instanceByInput = new WeakMap();
let instanceCount = 0;

/* ═══════════════════════════════════════════════════════════════════════
   1. VALIDATION (fonctions pures, testables depuis la console)
   ═══════════════════════════════════════════════════════════════════════ */

function getUtils() {
  // Disponible seulement une fois le moteur libphonenumber chargé
  return intlTelInput.utils || null;
}

function findCountryData(iso2) {
  return intlTelInput.getAllCountries().find((country) => country.iso2 === iso2) || null;
}

// Vérifie un numéro pour un pays donné.
// Retourne { status: 'empty' | 'invalid' | 'valid', e164?, reason? }
function checkNumber(raw, iso2) {
  const value = String(raw || '').trim();
  if (!value) return { status: 'empty' };

  // "0033 6…" est un format international courant : on le ramène à "+33 6…"
  const normalized = value.replace(/^00/, '+');

  // Lettres, + au milieu, etc. → refusé sans même interroger libphonenumber
  if (!ALLOWED_CHARS.test(normalized)) return { status: 'invalid', reason: 'CHARS' };

  const utils = getUtils();
  if (!utils) return checkNumberFallback(normalized, iso2);

  // isValidNumberPrecise vérifie les tranches réellement attribuées dans le pays.
  // (isValidNumber ne vérifie que la longueur : "06…" passerait pour la Belgique.)
  // Espaces, points, tirets, parenthèses et "+33 06…" sont gérés par libphonenumber.
  if (!utils.isValidNumberPrecise(normalized, iso2, NUMBER_TYPES)) {
    // TOO_SHORT / TOO_LONG si la longueur est en cause. Sinon la longueur est
    // plausible mais la tranche n'existe pas dans ce pays (ex. "06…" en Belgique).
    const lengthError = utils.getValidationError(normalized, iso2);
    const reason = lengthError && lengthError !== 'IS_POSSIBLE' ? lengthError : 'INVALID_FOR_COUNTRY';
    return { status: 'invalid', reason };
  }
  return { status: 'valid', e164: utils.formatNumber(normalized, iso2, 'E164') };
}

// Filet de sécurité si le moteur de validation n'a pas (encore) chargé.
// Moins précis, mais on préfère ça à bloquer un lead légitime.
function checkNumberFallback(value, iso2) {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return { status: 'invalid', reason: 'FALLBACK_LENGTH' };
  if (value.startsWith('+')) return { status: 'valid', e164: `+${digits}`, degraded: true };
  const country = findCountryData(iso2);
  const dialCode = country ? country.dialCode : '';
  return { status: 'valid', e164: `+${dialCode}${digits.replace(/^0/, '')}`, degraded: true };
}

// Si un numéro saisi "en France" appartient en réalité à un DOM,
// retourne le code pays du DOM. Sinon null.
function detectOverseasCountry(raw) {
  const utils = getUtils();
  if (!utils) return null;
  // Un numéro valide en métropole n'est jamais basculé
  if (utils.isValidNumberPrecise(raw, 'fr', NUMBER_TYPES)) return null;

  const national = String(raw).replace(/\D/g, '').replace(/^0/, '');
  const target = OVERSEAS_PREFIXES[national.slice(0, 3)];
  // On ne bascule que si le numéro est valide pour le DOM visé :
  // impossible de "corriger" vers un pays faux.
  if (!target || !utils.isValidNumberPrecise(raw, target, NUMBER_TYPES)) return null;
  return target;
}

/* ═══════════════════════════════════════════════════════════════════════
   2. CORRECTIONS AUTOMATIQUES
   Appliquées au blur et au submit, jamais pendant la frappe.
   ═══════════════════════════════════════════════════════════════════════ */

function getSelectedIso2(inst) {
  const country = inst.iti.getSelectedCountry();
  return country ? country.iso2 : INITIAL_COUNTRY;
}

function applyAutoFixes(inst) {
  const raw = inst.input.value.trim();
  if (!raw) return;

  // Numéro international ("+32 470…" ou "0032 470…") : la lib déduit le pays
  // de l'indicatif et réaffiche le numéro au format national du pays.
  if (raw.startsWith('+') || /^00\d/.test(raw)) {
    applyInternationalNumber(inst, raw.replace(/^00/, '+'));
    return;
  }

  // Numéro DOM saisi avec la France sélectionnée
  if (getSelectedIso2(inst) === 'fr') {
    const overseasIso2 = detectOverseasCountry(raw);
    if (overseasIso2) switchCountryAutomatically(inst, overseasIso2);
  }
}

function applyInternationalNumber(inst, internationalNumber) {
  const utils = getUtils();
  // Numéro invalide : on ne touche à rien, l'utilisateur verra sa saisie + l'erreur
  if (!utils || !utils.isValidNumberPrecise(internationalNumber, getSelectedIso2(inst), NUMBER_TYPES)) return;
  inst.iti.setNumber(internationalNumber);
}

function switchCountryAutomatically(inst, iso2) {
  // Drapeau levé pendant le changement : handleCountryChange sait que ce
  // n'est pas l'utilisateur qui a changé de pays et garde le message d'aide.
  inst.isAutoSwitching = true;
  inst.iti.setSelectedCountry(iso2);
  inst.isAutoSwitching = false;

  const country = inst.iti.getSelectedCountry();
  if (country) showHint(inst, `Indicatif mis à jour : ${country.name} (+${country.dialCode}).`);
}

/* ═══════════════════════════════════════════════════════════════════════
   3. AFFICHAGE (erreur, aide, champ caché)
   ═══════════════════════════════════════════════════════════════════════ */

function showError(inst) {
  inst.errorEl.textContent = CONFIG.errorMessage;
  inst.errorEl.hidden = false;
  inst.input.setAttribute('aria-invalid', 'true');
  inst.isErrorVisible = true;
}

function hideError(inst) {
  inst.errorEl.hidden = true;
  inst.input.removeAttribute('aria-invalid');
  inst.isErrorVisible = false;
}

function showHint(inst, message) {
  inst.hintEl.textContent = message;
  inst.hintEl.hidden = false;
}

function hideHint(inst) {
  inst.hintEl.hidden = true;
  inst.hintEl.textContent = '';
}

// Valide et affiche (ou masque) l'erreur. reveal=false : on se contente
// de masquer une erreur corrigée, sans en afficher de nouvelle.
function validateInstance(inst, reveal) {
  const result = checkNumber(inst.input.value, getSelectedIso2(inst));
  if (result.status === 'invalid') {
    if (reveal) showError(inst);
  } else {
    hideError(inst);
  }
  return result;
}

function syncCountryField(inst) {
  inst.countryField.value = getSelectedIso2(inst).toUpperCase(); // "FR", "BE"…
}

// Juste avant l'envoi : phone_number reçoit le format E.164.
// On garde la saisie d'origine pour la réafficher si l'utilisateur revient
// dans le champ (cas d'un envoi Webflow en échec, par exemple).
function writeSubmitValues(inst, result) {
  syncCountryField(inst);
  if (inst.input.value === result.e164) return;
  inst.rawBeforeSubmit = inst.input.value;
  inst.input.value = result.e164;
  inst.submittedValue = result.e164;
}

function restoreRawValue(inst) {
  if (!inst.submittedValue || inst.input.value !== inst.submittedValue) return;
  inst.input.value = inst.rawBeforeSubmit;
  inst.submittedValue = null;
  inst.rawBeforeSubmit = null;
}

function resetInstance(inst) {
  inst.submittedValue = null;
  inst.rawBeforeSubmit = null;
  inst.iti.setSelectedCountry(INITIAL_COUNTRY);
  hideError(inst);
  hideHint(inst);
  syncCountryField(inst);
}

/* ═══════════════════════════════════════════════════════════════════════
   4. GESTIONNAIRES D'ÉVÉNEMENTS (délégués sur document)
   Pourquoi la délégation : 1 écouteur pour les 3 formulaires (et ceux
   qu'on ajoutera), au lieu de 3 × N écouteurs à maintenir.
   ═══════════════════════════════════════════════════════════════════════ */

// Envoi du formulaire.
// Écouté en phase de CAPTURE sur document : c'est le tout premier écouteur
// à recevoir l'événement, avant Webflow (délégué sur document en phase de
// bulle, via jQuery) et avant le tracking (écouteur posé sur le form).
// → Numéro invalide : on stoppe tout, rien ne part (ni webhook, ni generate_lead).
// → Numéro valide : on écrit l'E.164, puis Webflow et le tracking lisent la valeur.
function handleSubmit(event) {
  const form = event.target;
  const formInstances = instances.filter((inst) => inst.form === form);
  if (!formInstances.length) return;

  let firstInvalid = null;
  formInstances.forEach((inst) => {
    applyAutoFixes(inst);
    const result = validateInstance(inst, true);
    if (result.status === 'invalid' && !firstInvalid) firstInvalid = inst;
    if (result.status === 'valid') writeSubmitValues(inst, result);
    if (result.status === 'empty') syncCountryField(inst);
  });

  if (!firstInvalid) return; // tout est bon : on laisse Webflow envoyer

  event.preventDefault();
  event.stopImmediatePropagation();
  formInstances.forEach(restoreRawValue);
  firstInvalid.input.focus();
}

// form.reset() est appelé par votre script de succès : on revient sur 🇫🇷.
// setTimeout 0 : l'événement "reset" part AVANT que le navigateur vide les champs.
function handleReset(event) {
  const form = event.target;
  setTimeout(() => {
    instances.filter((inst) => inst.form === form).forEach(resetInstance);
    if (CONFIG.fixCheckboxReset) syncWebflowChoiceVisuals(form);
  }, 0);
}

// ─── Correctif annexe : cases à cocher Webflow après form.reset() ───
// Une case "custom" Webflow, ce sont 2 éléments : la vraie <input> (invisible)
// et une <div> dessinée, cochée via la classe w--redirected-checked.
// form.reset() décoche la vraie case mais ne touche pas la <div> :
// la case PARAÎT cochée alors qu'elle ne l'est plus, et au prochain envoi le
// navigateur affiche sa bulle "Veuillez cocher cette case" sur l'opt-in.
// On recale donc le dessin sur l'état réel.
// (w--redirected-* sont des classes système Webflow, pas des classes du
// Designer : elles ne peuvent pas être renommées.)
function syncWebflowChoiceVisuals(form) {
  form.querySelectorAll('input[type="checkbox"], input[type="radio"]').forEach((input) => {
    const visual = input.parentElement && input.parentElement.querySelector('.w-checkbox-input, .w-radio-input');
    if (!visual) return;
    visual.classList.toggle('w--redirected-checked', input.checked);
    visual.classList.remove('w--redirected-focus');
  });
}

// Sortie du champ : corrections auto puis validation visible.
function handleFocusOut(event) {
  const inst = instanceByInput.get(event.target);
  if (!inst) return;

  // Le focus part vers le sélecteur de pays : l'utilisateur n'a pas fini,
  // on n'affiche pas d'erreur maintenant.
  const next = event.relatedTarget;
  if (next && (inst.container.contains(next) || next.closest('.iti__country-selector'))) return;

  // Retire les espaces en bord (ex. " 470 12 34 56" après un "+32 " tapé,
  // la lib ayant déplacé l'indicatif à côté du drapeau).
  inst.input.value = inst.input.value.trim();
  if (!inst.input.value) {
    hideError(inst); // champ vide : c'est le "required" natif qui s'en charge
    return;
  }
  applyAutoFixes(inst);
  const result = validateInstance(inst, true);
  if (result.status === 'valid' && CONFIG.formatOnBlur) formatDisplay(inst, result.e164);
}

// Réécrit un numéro VALIDE au format d'affichage du pays, sans l'indicatif.
// Ex. FR : "06.71.42.73.45" → "6 71 42 73 45" (le "+33" est à côté du drapeau).
// Uniquement au blur : jamais pendant la frappe, et jamais sur un numéro invalide
// (l'utilisateur doit retrouver sa saisie pour la corriger).
function formatDisplay(inst, e164) {
  const utils = getUtils();
  const country = inst.iti.getSelectedCountry();
  if (!utils || !country) return;
  const international = utils.formatNumber(e164, country.iso2, 'INTERNATIONAL'); // "+33 6 71 42 73 45"
  const prefix = `+${country.dialCode}`;
  if (!international.startsWith(prefix)) return;
  inst.input.value = international.slice(prefix.length).trim();
}

// Retour dans le champ après un envoi : on réaffiche la saisie d'origine.
function handleFocusIn(event) {
  const inst = instanceByInput.get(event.target);
  if (inst) restoreRawValue(inst);
}

// Pendant la frappe : jamais de nouvelle erreur, mais on retire l'erreur
// dès que le numéro devient valide ("récompenser tôt, punir tard").
function handleInput(event) {
  const inst = instanceByInput.get(event.target);
  if (!inst || !inst.isErrorVisible) return;
  validateInstance(inst, false);
}

// Changement de pays (manuel ou automatique).
function handleCountryChange(event) {
  const inst = instanceByInput.get(event.target);
  if (!inst) return;
  syncCountryField(inst);
  if (!inst.isAutoSwitching) hideHint(inst);
  if (inst.isErrorVisible) validateInstance(inst, true);
}

// Par défaut, taper "+" ouvre la liste des pays, ce qui casse la saisie
// d'un numéro international d'une traite ("+32 470 12 34 56").
// En stoppant l'événement en capture, la lib ne le voit pas : le "+" s'écrit
// normalement et la lib bascule le drapeau dès qu'un indicatif complet est tapé.
function handlePlusKeydown(event) {
  if (event.key === '+' && instanceByInput.has(event.target)) event.stopImmediatePropagation();
}

// Même chose sur Android, où le clavier virtuel ne renseigne pas event.key.
function handlePlusInput(event) {
  if (event.data === '+' && instanceByInput.has(event.target)) event.stopImmediatePropagation();
}

// Les 3 formulaires partagent l'id "phone_number" (composants Webflow).
// Un clic sur le label d'une popup donnait le focus au champ de la
// section contact. On redirige vers le champ du même formulaire.
function handleLabelClick(event) {
  const label = event.target.closest('label[for]');
  if (!label) return;
  const form = label.closest('form');
  const inst = instances.find((item) => item.form === form && item.input.id && item.input.id === label.htmlFor);
  if (!inst) return;
  event.preventDefault();
  inst.input.focus();
}

function bindGlobalEvents() {
  document.addEventListener('submit', handleSubmit, true);
  document.addEventListener('keydown', handlePlusKeydown, true);
  document.addEventListener('input', handlePlusInput, true);
  document.addEventListener('reset', handleReset);
  document.addEventListener('focusout', handleFocusOut);
  document.addEventListener('focusin', handleFocusIn);
  document.addEventListener('input', handleInput);
  document.addEventListener('countrychange', handleCountryChange);
  document.addEventListener('click', handleLabelClick);
}

/* ═══════════════════════════════════════════════════════════════════════
   5. CONSTRUCTION DES INSTANCES
   ═══════════════════════════════════════════════════════════════════════ */

function buildItiOptions() {
  return {
    initialCountry: INITIAL_COUNTRY,
    countryOrder: COUNTRY_ORDER,
    countrySearch: true,
    countryNameLocale: 'fr', // noms de pays en français (Intl.DisplayNames)
    uiTranslations: frUiTranslations, // "Recherche", "Aucun résultat trouvé"…
    separateDialCode: true, // "+33" visible à côté du drapeau
    // Format d'affichage quand la lib réécrit le numéro (setNumber) : international
    // SANS l'indicatif (il est déjà à côté du drapeau), donc sans le 0 national.
    numberDisplayFormat: 'INTERNATIONAL',
    formatAsYouType: false, // demandé : pas de formatage pendant la frappe
    // strictMode bloquerait points/espaces/tirets avec une animation de refus :
    // c'est de la friction. On les accepte et on nettoie nous-mêmes.
    strictMode: false,
    allowedNumberTypes: NUMBER_TYPES,
    // On garde les placeholders du Designer ("06 00 00 00 00", "Téléphone")
    placeholderNumberPolicy: 'OFF',
    // Liste des pays rattachée au <body> : sinon elle serait coupée par
    // l'overflow et le transform GSAP des popups.
    dropdownParent: document.body,
    loadUtils: () => import(UTILS_URL),
  };
}

function prepareInput(input) {
  input.type = 'tel';
  input.setAttribute('inputmode', 'tel'); // clavier téléphone sur mobile
  // "tel" active l'autoremplissage du navigateur (numéro complet avec +33)
  if (!input.getAttribute('autocomplete') || input.getAttribute('autocomplete') === 'off') {
    input.setAttribute('autocomplete', 'tel');
  }
  input.setAttribute('data-phone-intl-ready', '');
}

function createMessageElement(kind, id) {
  const el = document.createElement('div');
  el.id = id;
  el.hidden = true;
  el.setAttribute(`data-phone-intl-${kind}`, '');
  // role=alert : l'erreur est lue immédiatement par les lecteurs d'écran.
  // aria-live=polite : l'aide est lue sans interrompre.
  if (kind === 'error') el.setAttribute('role', 'alert');
  else el.setAttribute('aria-live', 'polite');
  return el;
}

function linkDescription(input, id) {
  const current = input.getAttribute('aria-describedby');
  input.setAttribute('aria-describedby', current ? `${current} ${id}` : id);
}

// Le drapeau et l'indicatif héritent de la typo du wrapper, pas de l'input.
// On recopie couleur et police de l'input pour que "+33" ressemble au texte saisi.
function mirrorInputTypography(input, container) {
  const style = getComputedStyle(input);
  container.style.color = style.color;
  container.style.fontFamily = style.fontFamily;
  container.style.fontSize = style.fontSize;
}

function ensureCountryField(form, afterEl) {
  const name = CONFIG.countryFieldName;
  let field = form.querySelector(`input[name="${name}"]`);
  if (field) return field;
  field = document.createElement('input');
  field.type = 'hidden';
  field.name = name;
  // Webflow nomme les champs du webhook avec data-name (puis name).
  // Sans data-name, le champ risquerait d'arriver sous "Field 7" dans n8n.
  field.setAttribute('data-name', name);
  field.value = INITIAL_COUNTRY.toUpperCase();
  afterEl.after(field);
  return field;
}

function createInstance(input) {
  if (instanceByInput.has(input)) return; // déjà enrichi : on ne double pas
  const form = input.closest('form');
  if (!form) return;

  instanceCount += 1;
  prepareInput(input);

  const iti = intlTelInput(input, buildItiOptions());
  const container = input.closest('.iti') || input.parentElement;
  container.setAttribute('data-phone-intl-wrap', '');
  mirrorInputTypography(input, container);

  const errorEl = createMessageElement('error', `phone-intl-error-${instanceCount}`);
  const hintEl = createMessageElement('hint', `phone-intl-hint-${instanceCount}`);
  container.after(errorEl, hintEl);
  linkDescription(input, errorEl.id);
  linkDescription(input, hintEl.id);

  const inst = {
    id: instanceCount,
    input,
    form,
    iti,
    container,
    errorEl,
    hintEl,
    countryField: ensureCountryField(form, hintEl),
    isErrorVisible: false,
    isAutoSwitching: false,
    submittedValue: null,
    rawBeforeSubmit: null,
  };
  instances.push(inst);
  instanceByInput.set(input, inst);
  syncCountryField(inst);
}

function collectInputs() {
  return Array.from(document.querySelectorAll(CONFIG.selector)).filter(
    (input) => input.getAttribute('data-phone-intl') !== 'off',
  );
}

/* ═══════════════════════════════════════════════════════════════════════
   6. STYLES
   Couleurs pilotées par des variables CSS par marque (à ajuster ici).
   Note : on cible des classes .iti__* : ce sont celles de la lib, stables,
   pas des classes Webflow renommables dans le Designer.
   ═══════════════════════════════════════════════════════════════════════ */

const STYLES = `
:root[data-phone-intl-brand="neoness"] {
  --phone-intl-accent: #D71730;
  --phone-intl-error: #D71730;
  --phone-intl-hint: #6B6B6B;
  --phone-intl-text: #0F0E1B;
  --phone-intl-muted: #999999;
  --phone-intl-surface: #FFFFFF;
  --phone-intl-border: #F0F0F0;
}
/* Keepcool : couleurs À VALIDER avec la charte KC */
:root[data-phone-intl-brand="keepcool"] {
  --phone-intl-accent: #0D131B;
  --phone-intl-error: #D0342C;
  --phone-intl-hint: #6B6B6B;
  --phone-intl-text: #0D131B;
  --phone-intl-muted: #999999;
  --phone-intl-surface: #FFFFFF;
  --phone-intl-border: #F0F0F0;
}
:root {
  --iti-border-color: var(--phone-intl-border);
  --iti-country-selector-bg: var(--phone-intl-surface);
  --iti-hover-color: rgba(0, 0, 0, 0.05);
  --iti-icon-color: currentColor;
}
@supports (color: color-mix(in srgb, red 50%, blue)) {
  :root { --iti-hover-color: color-mix(in srgb, var(--phone-intl-accent) 8%, transparent); }
}

/* Le wrapper de la lib est inline-block par défaut : on garde la pleine largeur Webflow */
[data-phone-intl-wrap] { display: block; width: 100%; }

input[data-phone-intl-ready][aria-invalid="true"],
input[data-phone-intl-ready][aria-invalid="true"]:focus {
  border-color: var(--phone-intl-error);
}

[data-phone-intl-error],
[data-phone-intl-hint] {
  margin-top: 6px;
  font-size: 13px;
  line-height: 1.35;
  text-align: left;
}
[data-phone-intl-error] { color: var(--phone-intl-error); font-weight: 500; }
[data-phone-intl-hint] { color: var(--phone-intl-hint); }
[data-phone-intl-error][hidden],
[data-phone-intl-hint][hidden] { display: none; }

/* Liste des pays : alignée sur le dropdown "club" existant (radius 16, même ombre) */
.iti--detached-country-selector { z-index: 100000; }
.iti__country-selector {
  color: var(--phone-intl-text);
  font-family: inherit;
  font-size: 14px;
  border-radius: 16px;
  overflow: hidden;
}
.iti--inline-country-selector .iti__country-selector {
  border: 0;
  box-shadow: 0 12px 48px rgba(0, 0, 0, 0.15);
}
.iti__dial-code { color: var(--phone-intl-muted); }
/* Liste plus haute que les 185px par défaut : avec France + DOM en tête
   (5 drapeaux tricolores), 4 lignes visibles donnaient l'impression
   qu'il n'y avait "que la France". */
.iti--inline-country-selector .iti__country-list { max-height: 320px; }
/* Séparateur sous les pays prioritaires (Luxembourg = dernier de COUNTRY_ORDER),
   seulement quand la recherche est vide (sinon la liste est filtrée). */
.iti__country-selector:has(.iti__search-input:placeholder-shown) .iti__country[data-iso2="lu"] {
  border-bottom: 1px solid var(--phone-intl-border);
  margin-bottom: 4px;
}
/* 16px minimum : en dessous, iOS zoome sur le champ de recherche */
.iti__search-input { font-size: 16px; font-family: inherit; color: var(--phone-intl-text); }
/* Le contour bleu (macOS) ou noir (Android) est l'anneau de focus natif du
   navigateur (outline: auto), pas un style du site. On le retire, MAIS on le
   remplace : un indicateur de focus visible reste obligatoire pour la
   navigation clavier (WCAG 2.4.7). Ici, la ligne sous la recherche passe
   à la couleur de la marque. */
.iti__search-input:focus,
.iti__search-input:focus-visible { outline: none; box-shadow: none; }
.iti__search-input-wrapper { transition: border-color 0.15s ease; }
.iti__search-input-wrapper:focus-within { border-bottom-color: var(--phone-intl-accent); }
`;

function injectStyles() {
  const style = document.createElement('style');
  style.setAttribute('data-phone-intl-styles', '');
  style.textContent = STYLES;
  document.head.appendChild(style);
}

// Charge la feuille de style de la lib et attend qu'elle soit prête, pour
// ne pas afficher un drapeau non stylé. Timeout de sécurité : 3 s.
function loadStylesheet(href) {
  return new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    const timer = setTimeout(resolve, 3000);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    link.addEventListener('load', done);
    link.addEventListener('error', done);
    document.head.appendChild(link);
  });
}

function applyBrand() {
  document.documentElement.setAttribute('data-phone-intl-brand', CONFIG.brand);
}

/* ═══════════════════════════════════════════════════════════════════════
   7. DEBUG / RECETTE (console)
   ═══════════════════════════════════════════════════════════════════════ */

const ACCEPTANCE_CASES = [
  // [saisie, pays sélectionné, attendu valide ?, E.164 attendu]
  ['06 12 34 56 78', 'fr', true, '+33612345678'],
  ['0612345678', 'fr', true, '+33612345678'],
  ['06.12.34.56.78', 'fr', true, '+33612345678'],
  ['06-12-34-56-78', 'fr', true, '+33612345678'],
  ['(06) 12 34 56 78', 'fr', true, '+33612345678'],
  ['+33 6 12 34 56 78', 'fr', true, '+33612345678'],
  ['+33 06 12 34 56 78', 'fr', true, '+33612345678'],
  ['0033 6 12 34 56 78', 'fr', true, '+33612345678'],
  ['09 12 34 56 78', 'fr', true, '+33912345678'],
  ['01 44 55 66 77', 'fr', true, '+33144556677'],
  ['06123', 'fr', false, null],
  ['06 12 34 56 78 90', 'fr', false, null],
  ['06a2345678', 'fr', false, null],
  ['+32 470 12 34 56', 'be', true, '+32470123456'],
  ['0470 12 34 56', 'be', true, '+32470123456'],
  ['06 12 34 56 78', 'be', false, null],
  ['0692 12 34 56', 're', true, '+262692123456'],
];

async function waitForUtils() {
  if (getUtils()) return;
  if (instances.length) await instances[0].iti.promise;
  else await intlTelInput.attachUtils(() => import(UTILS_URL));
}

// Rejoue les critères du ticket. Usage : await __phoneIntl.runChecks()
async function runChecks() {
  await waitForUtils();
  const rows = ACCEPTANCE_CASES.map(([raw, iso2, expectedValid, expectedE164]) => {
    const result = checkNumber(raw, iso2);
    const isValid = result.status === 'valid';
    const ok = isValid === expectedValid && (!expectedValid || result.e164 === expectedE164);
    return {
      saisie: raw,
      pays: iso2,
      attendu: expectedValid ? expectedE164 : 'refusé',
      obtenu: isValid ? result.e164 : `refusé (${result.reason})`,
      ok: ok ? '✅' : '❌',
    };
  });
  const overseas = detectOverseasCountry('0692 12 34 56');
  rows.push({ saisie: '0692 12 34 56', pays: 'fr → ?', attendu: 're', obtenu: String(overseas), ok: overseas === 're' ? '✅' : '❌' });
  console.table(rows);
  return rows.every((row) => row.ok === '✅');
}

// Aperçu de ce que CHAQUE formulaire enverrait S'IL était soumis. Rien n'est envoyé.
// Une ligne par formulaire présent dans la page (les popups fermées sont
// dans le DOM, donc listées aussi). Usage : __phoneIntl.preview()
function preview() {
  const PREVIEW_LABELS = { empty: '(champ vide)', invalid: '(bloqué : invalide)' };
  const rows = instances.map((inst) => {
    const iso2 = getSelectedIso2(inst);
    const result = checkNumber(inst.input.value, iso2);
    return {
      formulaire: inst.form.getAttribute('name') || inst.form.id,
      // getClientRects() est vide pour un élément non affiché (popup fermée)
      affiché: inst.form.getClientRects().length > 0 ? 'oui' : 'non',
      saisie: inst.input.value,
      statut: result.status,
      phone_number: result.status === 'valid' ? result.e164 : PREVIEW_LABELS[result.status],
      phone_country: iso2.toUpperCase(),
    };
  });
  console.table(rows);
  return rows;
}

// Relance la détection si un formulaire est injecté plus tard (appel manuel,
// volontairement pas de MutationObserver : les popups sont déjà dans le DOM).
function refresh() {
  collectInputs().forEach(createInstance);
  return instances.length;
}

function exposeDebug() {
  window.__phoneIntl = {
    version: ITI_VERSION,
    config: CONFIG,
    instances,
    check: checkNumber,
    detectOverseasCountry,
    runChecks,
    preview,
    refresh,
  };
}

function log(...args) {
  if (CONFIG.debug) console.log('[phone_intl]', ...args);
}

/* ═══════════════════════════════════════════════════════════════════════
   8. POINT D'ENTRÉE
   ═══════════════════════════════════════════════════════════════════════ */

async function init() {
  // Garde-fou si le script est collé deux fois (réglages site + page, par ex.)
  if (window.__phoneIntlLoaded) return;
  window.__phoneIntlLoaded = true;

  const inputs = collectInputs();
  exposeDebug();
  if (!inputs.length) {
    log('aucun champ téléphone sur cette page');
    return;
  }

  applyBrand();
  // Écouteurs posés AVANT la construction : si un envoi arrive pendant le
  // chargement de la CSS, aucune instance n'existe encore → on laisse passer.
  bindGlobalEvents();
  // Nos styles APRÈS ceux de la lib : à spécificité égale, la dernière
  // feuille gagne. Dans l'autre ordre, nos surcharges seraient ignorées.
  await loadStylesheet(CSS_URL);
  injectStyles();
  inputs.forEach(createInstance);
  log(`${instances.length} champ(s) enrichi(s)`, instances);
}

// Un module peut s'exécuter avant OU après DOMContentLoaded :
// on vérifie l'état du document au lieu de le supposer.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
