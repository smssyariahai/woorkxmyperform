// Embed script live chat widget (Inbox Fase 5) — JS mandiri tanpa
// framework, dimuat async, terisolasi Shadow DOM agar tidak merusak
// CSS/JS situs host. Semua teks pengunjung/agen dirender lewat
// textContent (tidak pernah innerHTML dari data) — anti-XSS.
// Token sesi disimpan localStorage per situs; riwayat berlanjut
// setelah reload selama token belum kedaluwarsa/diakhiri.
// Lampiran pengunjung TIDAK disediakan fase ini (tidak ada tombol palsu).
//
// Snippet: <script async src="https://woork.id/api/public/widget/embed.js"
//   data-site="<slug>"></script>
// API base diturunkan dari origin src script itu sendiri.

export const WIDGET_EMBED_JS = `(function () {
  'use strict';
  if (window.__woorkWidgetLoaded) return;
  var script = document.currentScript;
  if (!script) return;
  var site = script.getAttribute('data-site') || '';
  if (!/^[a-z0-9][a-z0-9-]{0,61}$/.test(site)) return;
  var apiBase = '';
  try { apiBase = new URL(script.src).origin; } catch (e) { return; }
  window.__woorkWidgetLoaded = site;

  var TOKEN_KEY = 'woork-widget-token:' + site;
  var state = {
    config: null,
    token: null,
    open: false,
    started: false,
    sending: false,
    lastId: null,
    seen: {},
    pollTimer: null,
    pollDelay: 4000
  };
  try { state.token = window.localStorage.getItem(TOKEN_KEY); } catch (e) { state.token = null; }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  var host = document.createElement('div');
  host.setAttribute('data-woork-widget', site);
  var shadow = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  var style = document.createElement('style');
  style.textContent = [
    ':host{all:initial}',
    '.wrap{position:fixed;bottom:20px;z-index:2147483000;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}',
    '.wrap.right{right:20px}.wrap.left{left:20px}',
    '.fab{width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.25);font-size:24px;line-height:1}',
    '.panel{display:none;flex-direction:column;width:min(360px,calc(100vw - 24px));height:min(540px,calc(100dvh - 110px));background:#fff;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.28);overflow:hidden;margin-bottom:12px}',
    '.panel.open{display:flex}',
    '.head{color:#fff;padding:14px 16px;display:flex;align-items:flex-start;gap:8px}',
    '.head .t{font-weight:700;font-size:15px;flex:1}',
    '.head .s{font-size:12px;opacity:.85;margin-top:2px}',
    '.head button{background:transparent;border:0;color:#fff;cursor:pointer;font-size:13px;padding:2px 4px}',
    '.body{flex:1;overflow-y:auto;padding:14px;background:#f6f7f9;display:flex;flex-direction:column;gap:8px}',
    '.msg{max-width:82%;padding:8px 11px;border-radius:14px;font-size:14px;line-height:1.45;white-space:pre-wrap;word-break:break-word}',
    '.msg.agent{background:#fff;color:#16233a;align-self:flex-start;border-bottom-left-radius:4px;box-shadow:0 1px 2px rgba(0,0,0,.06)}',
    '.msg.visitor{color:#fff;align-self:flex-end;border-bottom-right-radius:4px}',
    '.msg .st{display:block;font-size:10.5px;opacity:.75;margin-top:3px;text-align:right}',
    '.msg.failed{opacity:.75}',
    '.retry{background:none;border:0;color:inherit;text-decoration:underline;cursor:pointer;font-size:11px;padding:0}',
    '.form{display:flex;flex-direction:column;gap:10px}',
    '.form label{font-size:12.5px;color:#33415c;font-weight:600;display:flex;flex-direction:column;gap:4px}',
    '.form input{padding:9px 11px;border:1px solid #d4dae3;border-radius:10px;font-size:14px;font-weight:400}',
    '.consent{flex-direction:row !important;align-items:flex-start;gap:8px !important;font-weight:400 !important}',
    '.consent input{margin-top:2px}',
    '.err{color:#b3261e;font-size:12.5px;min-height:16px}',
    '.primary{border:0;color:#fff;padding:11px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer}',
    '.primary:disabled{opacity:.6;cursor:default}',
    '.foot{display:none;gap:8px;padding:10px;border-top:1px solid #e6eaf0;background:#fff}',
    '.foot.open{display:flex}',
    '.foot textarea{flex:1;resize:none;border:1px solid #d4dae3;border-radius:10px;padding:9px 11px;font-size:14px;font-family:inherit;max-height:96px}',
    '.foot button{border:0;color:#fff;border-radius:10px;padding:0 16px;font-weight:700;cursor:pointer}',
    '.hp{position:absolute;left:-9999px;top:-9999px;height:1px;width:1px;opacity:0}',
    '@media (max-width:480px){.wrap{bottom:12px}.wrap.right{right:12px}.wrap.left{left:12px}}'
  ].join('\\n');
  shadow.appendChild(style);

  var wrap = el('div', 'wrap right');
  var panel = el('div', 'panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Live chat');
  var head = el('div', 'head');
  var headText = el('div');
  headText.style.flex = '1';
  var headTitle = el('div', 't', 'Chat');
  var headSub = el('div', 's', '');
  headText.appendChild(headTitle);
  headText.appendChild(headSub);
  var endBtn = el('button', null, 'Akhiri');
  endBtn.type = 'button';
  endBtn.title = 'Akhiri sesi chat';
  endBtn.style.display = 'none';
  var closeBtn = el('button', null, '\\u2715');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Tutup chat');
  head.appendChild(headText);
  head.appendChild(endBtn);
  head.appendChild(closeBtn);
  var body = el('div', 'body');
  var foot = el('div', 'foot');
  var input = document.createElement('textarea');
  input.rows = 1;
  input.maxLength = 2000;
  input.placeholder = 'Tulis pesan…';
  input.setAttribute('aria-label', 'Tulis pesan');
  var sendBtn = el('button', null, 'Kirim');
  sendBtn.type = 'button';
  foot.appendChild(input);
  foot.appendChild(sendBtn);
  panel.appendChild(head);
  panel.appendChild(body);
  panel.appendChild(foot);
  var fab = el('button', 'fab', '\\uD83D\\uDCAC');
  fab.type = 'button';
  fab.setAttribute('aria-label', 'Buka live chat');
  wrap.appendChild(panel);
  wrap.appendChild(fab);
  shadow.appendChild(wrap);

  function color() { return (state.config && state.config.color) || '#0F2A4A'; }
  function paint() {
    fab.style.background = color();
    head.style.background = color();
    sendBtn.style.background = color();
    wrap.className = 'wrap ' + ((state.config && state.config.position) || 'right');
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = { 'Content-Type': 'application/json' };
    if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
    return fetch(apiBase + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'omit'
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        return { status: r.status, json: j };
      });
    });
  }

  function scrollDown() { body.scrollTop = body.scrollHeight; }

  function addMessage(m, statusText) {
    if (m.id && state.seen[m.id]) return null;
    if (m.id) { state.seen[m.id] = true; state.lastId = m.id; }
    var bubble = el('div', 'msg ' + (m.from === 'visitor' ? 'visitor' : 'agent'));
    if (m.from === 'visitor') bubble.style.background = color();
    bubble.appendChild(document.createTextNode(m.body || ''));
    if (statusText) bubble.appendChild(el('span', 'st', statusText));
    body.appendChild(bubble);
    scrollDown();
    return bubble;
  }

  function showGreeting() {
    body.textContent = '';
    state.seen = {};
    state.lastId = null;
    if (state.config && state.config.greeting) {
      addMessage({ from: 'agent', body: state.config.greeting });
    }
    if (state.config && !state.config.online && state.config.offlineMessage) {
      addMessage({ from: 'agent', body: state.config.offlineMessage });
    }
  }

  function fieldRow(label, name, type, mode) {
    if (mode === 'OFF') return null;
    var lab = el('label', null, label + (mode === 'REQUIRED' ? ' *' : ''));
    var inp = document.createElement('input');
    inp.type = type;
    inp.name = name;
    inp.autocomplete = name === 'name' ? 'name' : name === 'phone' ? 'tel' : 'email';
    if (mode === 'REQUIRED') inp.required = true;
    lab.appendChild(inp);
    return { row: lab, input: inp };
  }

  function showPrechat() {
    showGreeting();
    foot.className = 'foot';
    endBtn.style.display = 'none';
    var form = el('div', 'form');
    var cfg = state.config;
    var nameF = fieldRow('Nama', 'name', 'text', cfg.nameMode);
    var phoneF = fieldRow('Nomor telepon / WhatsApp', 'phone', 'tel', cfg.phoneMode);
    var emailF = fieldRow('Email', 'email', 'email', cfg.emailMode);
    if (nameF) form.appendChild(nameF.row);
    if (phoneF) form.appendChild(phoneF.row);
    if (emailF) form.appendChild(emailF.row);
    var hp = document.createElement('input');
    hp.type = 'text';
    hp.name = 'website';
    hp.className = 'hp';
    hp.tabIndex = -1;
    hp.autocomplete = 'off';
    hp.setAttribute('aria-hidden', 'true');
    form.appendChild(hp);
    var consentLab = el('label', 'consent');
    var consent = document.createElement('input');
    consent.type = 'checkbox';
    var consentText = cfg.privacyText ||
      'Saya setuju data yang saya isi digunakan untuk keperluan layanan chat ini.';
    consentLab.appendChild(consent);
    consentLab.appendChild(el('span', null, consentText));
    form.appendChild(consentLab);
    var err = el('div', 'err', '');
    form.appendChild(err);
    var startBtn = el('button', 'primary', 'Mulai chat');
    startBtn.type = 'button';
    startBtn.style.background = color();
    form.appendChild(startBtn);
    body.appendChild(form);
    scrollDown();

    startBtn.addEventListener('click', function () {
      err.textContent = '';
      if (!consent.checked) { err.textContent = 'Centang persetujuan dulu ya.'; return; }
      startBtn.disabled = true;
      startBtn.textContent = 'Memulai…';
      api('/api/public/widget/session?site=' + encodeURIComponent(site), {
        method: 'POST',
        body: {
          site: site,
          name: nameF ? nameF.input.value : undefined,
          phone: phoneF ? phoneF.input.value : undefined,
          email: emailF ? emailF.input.value : undefined,
          consent: true,
          website: hp.value
        }
      }).then(function (res) {
        if (res.status === 201 && res.json && res.json.data && res.json.data.token) {
          state.token = res.json.data.token;
          try { window.localStorage.setItem(TOKEN_KEY, state.token); } catch (e) {}
          startChat();
        } else {
          startBtn.disabled = false;
          startBtn.textContent = 'Mulai chat';
          err.textContent = (res.json && res.json.message) ||
            'Gagal memulai chat. Coba lagi sebentar lagi.';
        }
      }).catch(function () {
        startBtn.disabled = false;
        startBtn.textContent = 'Mulai chat';
        err.textContent = 'Koneksi bermasalah. Coba lagi.';
      });
    });
  }

  function startChat() {
    state.started = true;
    showGreeting();
    foot.className = 'foot open';
    endBtn.style.display = '';
    poll(true);
    schedulePoll();
    input.focus();
  }

  function schedulePoll() {
    if (state.pollTimer) clearTimeout(state.pollTimer);
    if (!state.open || !state.token) return;
    state.pollTimer = setTimeout(function () { poll(false); schedulePoll(); }, state.pollDelay);
  }

  function poll(initial) {
    if (!state.token) return;
    var q = '/api/public/widget/messages?site=' + encodeURIComponent(site) +
      (state.lastId && !initial ? '&after=' + encodeURIComponent(state.lastId) : '');
    api(q).then(function (res) {
      if (res.status === 200 && res.json && res.json.data) {
        state.pollDelay = 4000;
        var msgs = res.json.data.messages || [];
        for (var i = 0; i < msgs.length; i++) addMessage(msgs[i]);
      } else if (res.status === 401 || res.status === 404) {
        // Sesi kedaluwarsa/diakhiri/widget dimatikan: mulai bersih.
        clearSession();
        if (state.config) showPrechat();
      } else {
        state.pollDelay = Math.min(state.pollDelay * 2, 30000);
      }
    }).catch(function () {
      state.pollDelay = Math.min(state.pollDelay * 2, 30000);
    });
  }

  function clearSession() {
    state.token = null;
    state.started = false;
    try { window.localStorage.removeItem(TOKEN_KEY); } catch (e) {}
    if (state.pollTimer) clearTimeout(state.pollTimer);
  }

  function send() {
    var text = input.value.trim();
    if (!text || state.sending || !state.token) return;
    state.sending = true;
    sendBtn.disabled = true;
    var clientMessageId = 'c' + Date.now().toString(36) +
      Math.random().toString(36).slice(2, 10);
    var bubble = addMessage({ from: 'visitor', body: text }, 'Mengirim…');
    input.value = '';
    api('/api/public/widget/messages?site=' + encodeURIComponent(site), {
      method: 'POST',
      body: { site: site, body: text, clientMessageId: clientMessageId }
    }).then(function (res) {
      state.sending = false;
      sendBtn.disabled = false;
      if ((res.status === 200 || res.status === 201) && res.json && res.json.data) {
        var saved = res.json.data.message;
        if (bubble && saved) {
          state.seen[saved.id] = true;
          state.lastId = saved.id;
          var st = bubble.querySelector('.st');
          if (st) st.textContent = 'Terkirim';
        }
        setTimeout(function () { poll(false); }, 600);
      } else {
        markFailed(bubble, text, clientMessageId);
      }
    }).catch(function () {
      state.sending = false;
      sendBtn.disabled = false;
      markFailed(bubble, text, clientMessageId);
    });
  }

  function markFailed(bubble, text, clientMessageId) {
    if (!bubble) return;
    bubble.className += ' failed';
    var st = bubble.querySelector('.st');
    if (st) {
      st.textContent = 'Gagal terkirim. ';
      var retry = el('button', 'retry', 'Coba lagi');
      retry.type = 'button';
      retry.addEventListener('click', function () {
        input.value = text;
        bubble.remove();
        send();
      });
      st.appendChild(retry);
    }
  }

  sendBtn.addEventListener('click', send);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });
  closeBtn.addEventListener('click', function () { toggle(false); });
  endBtn.addEventListener('click', function () {
    api('/api/public/widget/session/end?site=' + encodeURIComponent(site), { method: 'POST', body: { site: site } })
      .catch(function () {})
      .then(function () {
        clearSession();
        showPrechat();
      });
  });
  fab.addEventListener('click', function () { toggle(!state.open); });

  function toggle(open) {
    state.open = open;
    panel.className = 'panel' + (open ? ' open' : '');
    fab.textContent = open ? '\\u2715' : '\\uD83D\\uDCAC';
    if (open) {
      if (state.token && !state.started) startChat();
      else if (state.token) { poll(false); schedulePoll(); }
    } else if (state.pollTimer) {
      clearTimeout(state.pollTimer);
    }
  }

  function boot() {
    api('/api/public/widget/config?site=' + encodeURIComponent(site)).then(function (res) {
      if (res.status !== 200 || !res.json || !res.json.data) return; // widget mati/origin ditolak: diam
      state.config = res.json.data;
      headTitle.textContent = state.config.title || 'Chat';
      headSub.textContent = state.config.online ? 'Online — kami siap membantu' : 'Di luar jam layanan';
      paint();
      document.body.appendChild(host);
      if (!state.token) showPrechat();
    }).catch(function () { /* diam: jangan ganggu situs host */ });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
`;
