(function () {
  'use strict';
  if (window.__floatLabels) { window.floatLabels.rescan(); return; }
  window.__floatLabels = true;

  var CFG = {
    skip: ['checkbox','radio','hidden','submit','button','reset','file','range','image','color'],
    ms: 180,
    scale: 0.82,
    rest: '#6b6b6b',
    active: '#1a1a1a',
    pad: 4,
    restOffset: 0,
    riseGap: 0,
    optOut: 'data-no-float'
  };

  var css = document.createElement('style');
  css.textContent =
    '@keyframes flAutofill{from{}to{}}input:-webkit-autofill{animation-name:flAutofill}' +
    'input::placeholder,textarea::placeholder{color:' + CFG.rest + ' !important;opacity:1 !important}';
  document.head.appendChild(css);

  function imp(el, p, v) { el.style.setProperty(p, v, 'important'); }

  function autofilled(el) {
    try { return el.matches(':-webkit-autofill'); } catch (e) { return false; }
  }

  function bg(el) {
    var n = el;
    while (n && n !== document.documentElement) {
      var c = getComputedStyle(n).backgroundColor;
      if (c && c !== 'transparent' && !/rgba\(0,\s*0,\s*0,\s*0\)/.test(c)) return c;
      n = n.parentElement;
    }
    return '#fff';
  }

  /* --- ids dupliqués entre les 3 formulaires : le frère direct prime --- */
  function findLabel(input) {
    var p = input.previousElementSibling;
    if (p && p.tagName === 'LABEL') return p;

    if (input.id) {
      var scope = input.closest('form') || document;
      var l = scope.querySelector('label[for="' + CSS.escape(input.id) + '"]');
      if (l) return l;
    }

    return input.closest('label');
  }

  function commonParent(a, b) {
    var n = a;
    while (n) { if (n.contains(b)) return n; n = n.parentElement; }
    return null;
  }

  function offsetIn(el, ancestor) {
    var t = 0, l = 0, n = el;
    while (n && n !== ancestor) { t += n.offsetTop; l += n.offsetLeft; n = n.offsetParent; }
    return n ? { top: t, left: l } : null;
  }

  var fields = [];

  var ro = window.ResizeObserver ? new ResizeObserver(function (entries) {
    entries.forEach(function (e) {
      var f = e.target.__flField;
      if (f && e.target.offsetHeight > 0) { place(f); render(f); }
    });
  }) : null;

  function setup(input) {
    if (input.__fl) return;
    if (CFG.skip.indexOf((input.type || '').toLowerCase()) > -1) return;
    if (input.hasAttribute(CFG.optOut) || input.closest('[' + CFG.optOut + ']')) return;

    var label = findLabel(input);
    if (!label) return;

    var wrap;
    if (label.contains(input)) {
      var span = document.createElement('span'), nodes = [];
      label.childNodes.forEach(function (n) {
        if (n.nodeType === 3 && n.textContent.trim()) nodes.push(n);
      });
      if (!nodes.length) return;
      label.insertBefore(span, nodes[0]);
      nodes.forEach(function (n) { span.appendChild(n); });
      wrap = label; label = span;
    } else {
      wrap = commonParent(label, input);
    }
    if (!wrap) return;

    input.__fl = true;

    var f = { input: input, label: label, wrap: wrap,
              ph: input.getAttribute('placeholder') || '', ready: false };
    fields.push(f);
    input.__flField = f;
    if (ro) ro.observe(input);

    ['input','change'].forEach(function (ev) {
      input.addEventListener(ev, function () { render(f); });
    });
    input.addEventListener('focus', function () { f.focus = true; place(f); render(f); });
    input.addEventListener('blur',  function () { f.focus = false; render(f); });
    input.addEventListener('animationstart', function (e) {
      if (e.animationName === 'flAutofill') render(f);
    });

    place(f); render(f);
    watch();
  }

  function activate(f) {
    if (f.active) return;
    f.active = true;
    var label = f.label;

    if (getComputedStyle(f.wrap).position === 'static') imp(f.wrap, 'position', 'relative');

    imp(label, 'position', 'absolute');
    imp(label, 'margin', '0');
    imp(label, 'line-height', '1');
    imp(label, 'white-space', 'nowrap');
    imp(label, 'pointer-events', 'none');
    imp(label, 'transform-origin', 'left center');
    imp(label, 'padding', '0 ' + CFG.pad + 'px');
    imp(label, 'background', bg(f.input));
    imp(label, 'color', CFG.rest);
    imp(label, 'transition', 'top ' + CFG.ms + 'ms ease, transform ' + CFG.ms +
        'ms ease, color ' + CFG.ms + 'ms ease');
  }

  function place(f) {
    var i = f.input;
    if (!i.offsetHeight || !f.wrap.offsetHeight) { f.ready = false; return; }

    activate(f);

    var cs = getComputedStyle(i);
    var o = offsetIn(i, f.wrap);
    if (!o) {
      var ri = i.getBoundingClientRect(), rw = f.wrap.getBoundingClientRect();
      o = { top: ri.top - rw.top, left: ri.left - rw.left };
    }
    var isArea = i.tagName === 'TEXTAREA';

    f.left = o.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth) - CFG.pad;
    f.restTop = isArea
      ? o.top + parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop) + CFG.restOffset + 6
      : o.top + i.offsetHeight / 2 + CFG.restOffset;
    f.upTop = o.top + CFG.riseGap;
    f.ready = true;

    imp(f.label, 'left', f.left + 'px');
  }

  function render(f) {
    if (!f.active) return;
    var on = !!f.input.value || f.focus || autofilled(f.input);
    imp(f.label, 'color', on ? CFG.active : CFG.rest);
    imp(f.label, 'transform', on
      ? 'translateY(-50%) scale(' + CFG.scale + ')'
      : 'translateY(-50%)');
    if (f.ready) imp(f.label, 'top', (on ? f.upTop : f.restTop) + 'px');
    if (f.ph) f.input.setAttribute('placeholder', f.focus ? f.ph : '');
  }

  var timer = null, ticks = 0;
  function watch() {
    if (timer) return;
    ticks = 0;
    timer = setInterval(function () {
      ticks++;
      var pending = 0;
      fields.forEach(function (f) {
        if (!f.ready) { place(f); render(f); if (!f.ready) pending++; }
      });
      if (!pending || ticks > 600) { clearInterval(timer); timer = null; }
    }, 200);
  }

  function scan(root) {
    (root || document).querySelectorAll('input, textarea, select').forEach(setup);
  }
  function refreshAll() { fields.forEach(function (f) { place(f); render(f); }); watch(); }
  function rescan() { scan(); refreshAll(); }

  function boot() {
    rescan();
    setTimeout(refreshAll, 250);
    setTimeout(refreshAll, 900);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.addEventListener('load', refreshAll);
  window.addEventListener('resize', function () {
    clearTimeout(window.__flR);
    window.__flR = setTimeout(refreshAll, 120);
  });

  new MutationObserver(function (muts) {
    var found = false;
    muts.forEach(function (m) {
      if (m.type === 'attributes') { found = true; return; }
      m.addedNodes.forEach(function (n) {
        if (n.nodeType !== 1) return;
        if (n.matches && (n.matches('input,textarea,select') ||
            n.querySelector('input,textarea,select'))) found = true;
      });
    });
    if (found) rescan();
  }).observe(document.body, {
    childList: true, subtree: true,
    attributes: true, attributeFilter: ['style','class']
  });

  document.addEventListener('click', function () {
    setTimeout(refreshAll, 60);
    setTimeout(refreshAll, 400);
  }, true);

  ['transitionend','animationend'].forEach(function (ev) {
    document.addEventListener(ev, function () {
      clearTimeout(window.__flT);
      window.__flT = setTimeout(refreshAll, 30);
    }, true);
  });

  window.floatLabels = {
    refresh: refreshAll, rescan: rescan, cfg: CFG,
    debug: function () {
      console.log('champs :', fields.length);
      fields.forEach(function (f) {
        console.log((f.input.name || '(sans nom)'), '| form:', !!f.input.closest('form'),
          '| h:', f.input.offsetHeight, '| ready:', !!f.ready);
      });
    }
  };
})();
