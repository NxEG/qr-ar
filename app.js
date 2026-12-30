/* مولّد أكواد QR — منطق التطبيق. التوليد من المكتبة المرفقة (vendor/qrcode.js)،
   والرسم والتصدير والواجهة من هنا. مفيش أي طلب شبكة. */
(function () {
  'use strict';

  /* المكتبة بتدعم UTF-8 كتحويل بايتات؛ بنختاره عشان العربي يطلع صح. */
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

  var KEY = 'qr-ar-v1';
  var AR = '٠١٢٣٤٥٦٧٨٩';
  var FIELDS = ['in-text', 'in-ssid', 'in-pass', 'in-wauth', 'in-whidden', 'in-name', 'in-ctel',
    'in-cemail', 'in-corg', 'in-tel', 'in-sms', 'in-to', 'in-subj', 'in-body'];
  var TABS = ['text', 'wifi', 'card', 'phone', 'mail'];

  var state = { tab: 'text', ecc: 'M', size: '512', fg: '#0b1220', bg: '#ffffff', margin: true, f: {} };
  var current = null;      /* آخر كود اتولد */
  var lastPayload = '';

  function $(id) { return document.getElementById(id); }
  function arNum(v) { return String(v).replace(/[0-9]/g, function (d) { return AR[+d]; }); }

  /* ---------- الحفظ المحلي ---------- */
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return;
      var s = JSON.parse(raw);
      if (s && typeof s === 'object') {
        if (TABS.indexOf(s.tab) >= 0) state.tab = s.tab;
        if (['L', 'M', 'Q', 'H'].indexOf(s.ecc) >= 0) state.ecc = s.ecc;
        if (['256', '512', '1024'].indexOf(String(s.size)) >= 0) state.size = String(s.size);
        if (typeof s.fg === 'string') state.fg = s.fg;
        if (typeof s.bg === 'string') state.bg = s.bg;
        if (typeof s.margin === 'boolean') state.margin = s.margin;
        if (s.f && typeof s.f === 'object') state.f = s.f;
      }
    } catch (e) { /* تجاهل: التخزين ممكن يكون مقفول */ }
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* تجاهل */ }
  }

  /* ---------- بناء المحتوى ---------- */
  function esc(v) {
    /* هروب الحقول في صيغ واي فاي وvCard: \ ; , : " وسطر جديد */
    return String(v == null ? '' : v).replace(/([\\;,:"])/g, '\\$1').replace(/\r?\n/g, '\\n');
  }

  /* الرابط أو أي محتوى فيه scheme لازم يترتب LTR عشان الشرطة الأخيرة ما تقفزش لأول السطر */
  var LTRISH = /(?:^|\s)(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:|sms:|smsto:|WIFI:|BEGIN:VCARD)/i;
  function dirFor(text) { return LTRISH.test(text) ? 'ltr' : 'auto'; }

  function val(id) { var el = $(id); return el ? String(el.value || '') : ''; }
  function trimmed(id) { return val(id).trim(); }

  function payloadFor(tab) {
    if (tab === 'text') return trimmed('in-text');

    if (tab === 'wifi') {
      var ssid = val('in-ssid');
      if (!ssid.trim()) return '';
      var auth = val('in-wauth') || 'WPA';
      var pass = auth === 'nopass' ? '' : val('in-pass');
      var out = 'WIFI:T:' + auth + ';S:' + esc(ssid) + ';';
      if (auth !== 'nopass') out += 'P:' + esc(pass) + ';';
      if ($('in-whidden').checked) out += 'H:true;';
      return out + ';';
    }

    if (tab === 'card') {
      var name = trimmed('in-name'), tel = trimmed('in-ctel'), mail = trimmed('in-cemail'), org = trimmed('in-corg');
      if (!name && !tel && !mail) return '';
      var lines = ['BEGIN:VCARD', 'VERSION:3.0', 'N:' + esc(name), 'FN:' + esc(name)];
      if (org) lines.push('ORG:' + esc(org));
      if (tel) lines.push('TEL;TYPE=CELL:' + tel);
      if (mail) lines.push('EMAIL;TYPE=INTERNET:' + mail);
      lines.push('END:VCARD');
      return lines.join('\n');
    }

    if (tab === 'phone') {
      var num = trimmed('in-tel');
      if (!num) return '';
      var sms = trimmed('in-sms');
      return sms ? 'SMSTO:' + num + ':' + sms : 'tel:' + num;
    }

    if (tab === 'mail') {
      var to = trimmed('in-to');
      if (!to) return '';
      var q = [];
      var subj = trimmed('in-subj'), body = val('in-body');
      if (subj) q.push('subject=' + encodeURIComponent(subj));
      if (body) q.push('body=' + encodeURIComponent(body));
      return 'mailto:' + to + (q.length ? '?' + q.join('&') : '');
    }
    return '';
  }

  /* ---------- الرسم ---------- */
  function drawTo(ctx, qr, px, fg, bg, withMargin) {
    var n = qr.getModuleCount();
    var quiet = withMargin ? 4 : 0;
    var total = n + quiet * 2;
    var cell = px / total;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = fg;
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (!qr.isDark(r, c)) continue;
        var x = Math.round((c + quiet) * cell);
        var y = Math.round((r + quiet) * cell);
        var w = Math.round((c + quiet + 1) * cell) - x;
        var h = Math.round((r + quiet + 1) * cell) - y;
        ctx.fillRect(x, y, w, h);
      }
    }
  }

  function drawPreview(qr) {
    var cv = $('qr');
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    var px = Math.round(320 * dpr);
    cv.width = px;
    cv.height = px;
    drawTo(cv.getContext('2d'), qr, px, state.fg, state.bg, state.margin);
  }

  /* ---------- الحالة ---------- */
  function setStatus(msg, isErr) {
    var el = $('status');
    el.textContent = msg;
    el.className = 'status' + (isErr ? ' err' : '');
  }

  function contrastWarn(fg, bg) {
    function lum(hex) {
      var h = hex.replace('#', '');
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var v = [0, 2, 4].map(function (i) {
        var c = parseInt(h.substr(i, 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    }
    var a = lum(fg), b = lum(bg);
    var ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    return ratio < 3 ? ratio : 0;
  }

  function render() {
    var payload = payloadFor(state.tab);
    lastPayload = payload;
    var cv = $('qr');
    var btns = [$('dl-png'), $('dl-svg'), $('print')];

    if (!payload) {
      current = null;
      cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
      setStatus('اكتب حاجة فوق عشان يظهر الكود.', false);
      btns.forEach(function (b) { b.disabled = true; });
      return;
    }

    var qr;
    try {
      qr = qrcode(0, state.ecc);
      qr.addData(payload, 'Byte');
      qr.make();
    } catch (e) {
      current = null;
      cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
      setStatus('المحتوى أطول من اللازم للكود. قصّر النص أو خفّض مستوى التصحيح.', true);
      btns.forEach(function (b) { b.disabled = true; });
      return;
    }

    current = qr;
    drawPreview(qr);
    var n = qr.getModuleCount();
    var msg = 'جاهز · ' + arNum(n) + '×' + arNum(n) + ' وحدة · تصحيح ' + state.ecc;
    /* الكود الكبير جدًا بيبقى وحداته أصغر من إنها تتقري من الشاشة أو من طباعة صغيرة */
    if (n > 97) msg += ' · الكود كبير: نزّله بـ١٠٢٤ بكسل للطباعة';
    var ratio = contrastWarn(state.fg, state.bg);
    if (ratio) {
      setStatus(msg + ' · تحذير: الألوان قريبة جدًا (' + arNum(ratio.toFixed(1)) + ':١)، الكود ممكن ما يتقريش.', true);
    } else {
      setStatus(msg, false);
    }
    btns.forEach(function (b) { b.disabled = false; });
  }

  /* ---------- التنزيل ---------- */
  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  function pngBlob(qr, px, cb) {
    var cv = document.createElement('canvas');
    cv.width = px;
    cv.height = px;
    drawTo(cv.getContext('2d'), qr, px, state.fg, state.bg, state.margin);
    if (cv.toBlob) cv.toBlob(cb, 'image/png');
    else {
      var bin = atob(cv.toDataURL('image/png').split(',')[1]);
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      cb(new Blob([arr], { type: 'image/png' }));
    }
  }

  function svgText(qr) {
    var n = qr.getModuleCount();
    var quiet = state.margin ? 4 : 0;
    var total = n + quiet * 2;
    var d = '';
    for (var r = 0; r < n; r++) {
      var c = 0;
      while (c < n) {
        if (!qr.isDark(r, c)) { c++; continue; }
        var start = c;
        while (c < n && qr.isDark(r, c)) c++;
        d += 'M' + (start + quiet) + ' ' + (r + quiet) + 'h' + (c - start) + 'v1h-' + (c - start) + 'z';
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total + '" width="' +
      state.size + '" height="' + state.size + '" shape-rendering="crispEdges" role="img" aria-label="QR">' +
      '<rect width="' + total + '" height="' + total + '" fill="' + state.bg + '"/>' +
      '<path fill="' + state.fg + '" d="' + d + '"/></svg>';
  }

  /* ---------- ربط الواجهة ---------- */
  function applyTab(tab) {
    state.tab = tab;
    TABS.forEach(function (t) {
      var btn = $('tab-' + t), panel = $('panel-' + t);
      var on = t === tab;
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      panel.hidden = !on;
    });
    render();
  }

  function wire() {
    TABS.forEach(function (t) {
      $('tab-' + t).addEventListener('click', function () { state.tab = t; applyTab(t); save(); });
    });

    FIELDS.forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('input', function () {
        state.f[id] = el.type === 'checkbox' ? el.checked : el.value;
        if (id === 'in-text' && el.tagName === 'TEXTAREA') el.dir = dirFor(el.value);
        save();
        render();
      });
      el.addEventListener('change', function () {
        state.f[id] = el.type === 'checkbox' ? el.checked : el.value;
        save();
        render();
      });
    });

    $('opt-ecc').addEventListener('change', function () { state.ecc = this.value; save(); render(); });
    $('opt-size').addEventListener('change', function () { state.size = this.value; save(); render(); });
    $('opt-fg').addEventListener('input', function () { state.fg = this.value; save(); render(); });
    $('opt-bg').addEventListener('input', function () { state.bg = this.value; save(); render(); });
    $('opt-margin').addEventListener('change', function () { state.margin = this.checked; save(); render(); });

    $('dl-png').addEventListener('click', function () {
      if (!current) return;
      var px = parseInt(state.size, 10) || 512;
      pngBlob(current, px, function (blob) { download(blob, 'qr-ar-' + px + '.png'); });
    });

    $('dl-svg').addEventListener('click', function () {
      if (!current) return;
      download(new Blob([svgText(current)], { type: 'image/svg+xml' }), 'qr-ar-' + state.size + '.svg');
    });

    $('print').addEventListener('click', function () { if (current) window.print(); });
  }

  function restoreUI() {
    FIELDS.forEach(function (id) {
      var el = $(id);
      if (!el || !(id in state.f)) return;
      if (el.type === 'checkbox') el.checked = !!state.f[id];
      else el.value = state.f[id];
      if (id === 'in-text' && el.tagName === 'TEXTAREA') el.dir = dirFor(el.value);
    });
    $('opt-ecc').value = state.ecc;
    $('opt-size').value = state.size;
    $('opt-fg').value = state.fg;
    $('opt-bg').value = state.bg;
    $('opt-margin').checked = state.margin;
    applyTab(state.tab);
  }

  /* ---------- عامل الخدمة (بدون إنترنت) ---------- */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    var hadController = !!navigator.serviceWorker.controller;
    var reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController || reloading) return;
      reloading = true;
      location.reload();
    });
    /* التسجيل نفسه فى index.html (بـ?v=) — هنا بس إعادة التحميل الواحدة */
  }

  load();
  wire();
  restoreUI();
  registerSW();
})();

/* الوضع الليلي: الاختيار بيتحفظ وبيتحترم بعد الـreload، ولو مفيش اختيار بنمشى ورا تفضيل النظام. */
(function () {
  var btn = document.getElementById('themeBtn');
  if (!btn) return;
  var root = document.documentElement;
  function isDark() {
    if (root.dataset.theme === 'dark') return true;
    if (root.dataset.theme === 'light') return false;
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function sync() {
    btn.textContent = isDark() ? 'نهاري' : 'ليلي';
    btn.setAttribute('aria-pressed', String(isDark()));
  }
  btn.addEventListener('click', function () {
    var next = isDark() ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('qr-ar-theme', next); } catch (e) {}
    /* لو ?theme= موجود، نحدّثه عشان الـreload مايرجعش للقيمة القديمة */
    try {
      if (new URLSearchParams(location.search).has('theme')) {
        var u = new URL(location.href); u.searchParams.set('theme', next); history.replaceState(null, '', u);
      }
    } catch (e) {}
    sync();
  });
  if (window.matchMedia) { try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', sync); } catch (e) {} }
  sync();
})();
