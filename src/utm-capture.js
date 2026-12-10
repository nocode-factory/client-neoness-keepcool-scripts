// @ts-nocheck
/* ═══════════════════════════════════════════════════════════════════════
   utm_capture — UTM de campagne → formulaires n8n (Keepcool + Neoness)
   Ticket : « Capter dynamiquement le Campaign Id dans l'UTM et l'envoyer vers n8n »
   Créé le 27/11/2026.
   ─────────────────────────────────────────────────────────────────────
   Chargement Webflow (Footer ou Head site, section « 3. FORMULAIRES & LEADS ») :

     <script>window.UTM_CAPTURE_CONFIG = { prefix: 'kc' };</script>   // 'neo' sur Neoness
     <script type="module" src="https://esm.town/v/ncf/neoness-keepcool/utm-capture.js"></script>

   Paramètres captés : utm_source, utm_medium, utm_campaign, utm_campaign_id

   Règles :
   - L'URL contient au moins 1 paramètre valide → l'ensemble stocké est
     REMPLACÉ en bloc (les absents deviennent vides, jamais d'anciennes valeurs).
   - Aucun paramètre valide dans l'URL → le stockage n'est pas touché.
   - Valeur invalide (trop longue, < > ou caractère de contrôle) → vide.
   - Valeurs transmises telles quelles (seuls les espaces en début/fin sont retirés).
   - Stockage : sessionStorage, clé <prefix>_utm (kc_utm / neo_utm).
     ttlDays > 0 → localStorage avec expiration (durée à valider côté acquisition).
   - Stockage indisponible → valeurs de l'URL courante, sans erreur.
   - Chaque form wf-form-n8n* reçoit 4 champs cachés (créés s'ils sont absents),
     remplis au chargement puis re-remplis au submit (couvre popups et
     2e envoi après form.reset()).

   Ordre au submit : phone_intl (capture, head) → ce script (capture) →
   Webflow (bulle) → envoi au webhook n8n.
   ═══════════════════════════════════════════════════════════════════════ */

const DEFAULTS = {
    prefix: 'kc', // 'kc' | 'neo' → clé de stockage kc_utm / neo_utm
    ttlDays: 0,   // 0 = durée de l'onglet (sessionStorage) ; > 0 = localStorage N jours
};
const CONFIG = Object.assign({}, DEFAULTS, window.UTM_CAPTURE_CONFIG || {});
const STORAGE_KEY = CONFIG.prefix + '_utm';
const FORMS_SELECTOR = 'form[id^="wf-form-n8n"], form[name^="wf-form-n8n"]';

// Texte libre : 1 à 150 caractères, sans < > ni caractères de contrôle.
const TEXT_RULE = /^[^<>\u0000-\u001F\u007F]{1,150}$/;
// ID de campagne : A-Z a-z 0-9 . _ - , 1 à 100 caractères.
const ID_RULE = /^[A-Za-z0-9._-]{1,100}$/;
const RULES = {
    utm_source: TEXT_RULE,
    utm_medium: TEXT_RULE,
    utm_campaign: TEXT_RULE,
    utm_campaign_id: ID_RULE,
};
const KEYS = Object.keys(RULES);

let urlSet = null; // UTM valides de l'URL courante (null si aucun)

// Ne garde que les 4 clés, valides ou vides.
function sanitize(source) {
    const set = {};
    let found = false;
    KEYS.forEach((key) => {
        const value = String((source && source[key]) || '').trim();
        set[key] = RULES[key].test(value) ? value : '';
        if (set[key]) found = true;
    });
    return found ? set : null;
}

function readUrl() {
    const params = new URLSearchParams(window.location.search);
    const raw = {};
    KEYS.forEach((key) => { raw[key] = params.get(key); });
    return sanitize(raw);
}

// L'accès à window.sessionStorage peut lui-même lever une exception.
function getStorage() {
    try {
        return CONFIG.ttlDays > 0 ? window.localStorage : window.sessionStorage;
    } catch (e) {
        return null;
    }
}

function save(set) {
    try {
        const storage = getStorage();
        if (!storage) return;
        storage.setItem(STORAGE_KEY, JSON.stringify(Object.assign({}, set, { captured_at: Date.now() })));
    } catch (e) { /* quota, navigation privée : on se rabat sur l'URL */ }
}

function load() {
    try {
        const storage = getStorage();
        if (!storage) return null;
        const data = JSON.parse(storage.getItem(STORAGE_KEY));
        if (!data) return null;
        if (CONFIG.ttlDays > 0 && Date.now() - (data.captured_at || 0) > CONFIG.ttlDays * 86400000) {
            storage.removeItem(STORAGE_KEY);
            return null;
        }
        return sanitize(data);
    } catch (e) {
        return null;
    }
}

// L'URL courante passe AVANT le stockage : si l'écriture a échoué,
// on n'envoie jamais une ancienne campagne à la place de la nouvelle.
function currentSet() {
    return urlSet || load() || {};
}

function ensureField(form, name) {
    let input = form.querySelector('input[name="' + name + '"]');
    if (input) return input;
    input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    // Webflow nomme les champs du webhook avec data-name, puis name.
    input.setAttribute('data-name', name);
    form.appendChild(input);
    return input;
}

function fillForm(form) {
    const set = currentSet();
    KEYS.forEach((key) => {
        ensureField(form, key).value = set[key] || '';
    });
}

function fillAllForms() {
    document.querySelectorAll(FORMS_SELECTOR).forEach(fillForm);
}

// Phase de capture sur document : s'exécute avant le handler Webflow.
function handleSubmit(event) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.matches(FORMS_SELECTOR)) return;
    fillForm(form);
}

function init() {
    if (window.__utmCapture) return; // garde contre un double chargement
    urlSet = readUrl();
    if (urlSet) save(urlSet);
    document.addEventListener('submit', handleSubmit, true);
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', fillAllForms);
    } else {
        fillAllForms();
    }
    // Recette en console : __utmCapture.current()
    window.__utmCapture = { key: STORAGE_KEY, current: currentSet };
}

init();
