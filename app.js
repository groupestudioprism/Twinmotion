/* =====================================================================
   Twinmotion MCP Console — app.js
   Client léger (JavaScript vanilla, zéro dépendance) pour piloter
   Twinmotion 2027.1 via son serveur MCP local (JSON-RPC 2.0 sur
   Streamable HTTP, réponses JSON ou SSE, en-tête Mcp-Session-Id).
   ===================================================================== */
(function () {
  'use strict';

  /* =================================================================
     1. CONSTANTES
     ================================================================= */
  const APP_NAME = 'Twinmotion MCP Console';
  const APP_VERSION = '1.0.0';
  const DEFAULT_MCP_URL = 'http://localhost:8100/mcp';
  const MCP_PROTOCOL_VERSION = '2025-06-18';
  const MCP_KNOWN_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
  const STORAGE_PREFIX = 'tmcp.';
  const MAX_LOG_ENTRIES = 600;
  const MAX_TOOL_RESULT_CHARS = 60000;
  const MAX_IMAGE_BASE64_CHARS = 6800000; // ≈ 5 Mo binaires
  const LLM_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  const ATTACH_MAX_FILES = 10;
  const ATTACH_MAX_FILE_BYTES = 20 * 1024 * 1024;   // 20 Mo par fichier source
  const ATTACH_MAX_TOTAL_BYTES = 24 * 1024 * 1024;  // 24 Mo encodés par message (limites des API)
  const ATTACH_IMAGE_MAX_SIDE = 2000;               // px, au-delà l'image est réduite
  const ATTACH_IMAGE_MAX_B64 = 4500000;             // ≈ 3,4 Mo : sous la limite de 5 Mo par image
  const ATTACH_MAX_TEXT_CHARS = 150000;
  const TEXT_EXTENSIONS = ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'xml', 'html', 'htm', 'css', 'js', 'mjs', 'ts', 'py', 'ps1', 'bat', 'cmd', 'sh', 'log', 'ini', 'cfg', 'conf', 'yaml', 'yml', 'toml', 'sql', 'svg', 'ifc', 'gltf', 'obj', 'mtl', 'dxf', 'cs', 'cpp', 'h', 'java', 'kt', 'srt'];

  const PROVIDERS = {
    anthropic: {
      label: 'Anthropic (Claude)',
      keyPlaceholder: 'sk-ant-…',
      models: [
        ['claude-sonnet-5-5', 'Claude Sonnet 5.5'],
        ['claude-opus-5-5', 'Claude Opus 5.5'],
        ['claude-haiku-5-5', 'Claude Haiku 5.5'],
        ['claude-fable-5-2', 'Claude Fable 5.2']
      ]
    },
    openai: {
      label: 'OpenAI',
      keyPlaceholder: 'sk-…',
      models: [
        ['gpt-5', 'GPT-5'],
        ['gpt-5-mini', 'GPT-5 mini'],
        ['gpt-4.1', 'GPT-4.1'],
        ['gpt-4o', 'GPT-4o']
      ]
    },
    compatible: {
      label: 'API compatible OpenAI (Ollama, LM Studio…)',
      keyPlaceholder: 'Facultative',
      models: []
    }
  };

  const DEFAULT_SETTINGS = {
    mcpUrl: DEFAULT_MCP_URL,
    timeout: 300,
    autoConnect: false,
    provider: 'anthropic',
    models: { anthropic: 'claude-sonnet-5-5', openai: 'gpt-5' },
    customModels: { anthropic: '', openai: '', compatible: '' },
    compatibleBaseUrl: 'http://localhost:11434/v1',
    maxIterations: 15,
    maxTokens: 4096,
    confirmTools: false,
    rememberKey: true,
    favorites: [],
    lastManualTool: '',
    logsOpen: false,
    logsHeight: 260,
    sidebarCollapsed: false,
    activeView: 'chat',
    proxyPort: 8101,
    proxyTarget: DEFAULT_MCP_URL
  };

  const QUICK_COMMANDS = [
    { label: 'Infos scène', icon: 'i-info', terms: ['scene_info', 'scene', 'project', 'info', 'summary', 'stats', 'statistics', 'describe', 'overview'], prefer: /^(get|list|describe|query|read)/i },
    { label: 'Changer l’heure', icon: 'i-sun', terms: ['time_of_day', 'timeofday', 'time', 'hour', 'heure', 'sun', 'daylight'], prefer: /^set/i },
    { label: 'Météo', icon: 'i-cloud', terms: ['weather', 'meteo', 'météo', 'rain', 'cloud', 'season', 'sky'], prefer: /^set/i },
    { label: 'Lancer un rendu', icon: 'i-film', terms: ['render', 'export_image', 'export', 'image', 'media'], prefer: /render/i },
    { label: 'Capture viewport', icon: 'i-image', terms: ['screenshot', 'capture', 'viewport', 'snapshot', 'thumbnail'], prefer: null },
    { label: 'Caméras / vues', icon: 'i-camera', terms: ['camera', 'viewpoint', 'view', 'media', 'shot'], prefer: /^(get|list)/i }
  ];

  const SUGGESTIONS = [
    { icon: 'i-info', text: 'Fais un bilan complet de la scène ouverte dans Twinmotion.' },
    { icon: 'i-cloud', text: 'Mets la météo sur pluie légère à 18h et fais un bilan de la scène.' },
    { icon: 'i-camera', text: 'Liste les caméras, vues et médias disponibles.' },
    { icon: 'i-film', text: 'Lance un rendu image depuis la vue actuelle et dis-moi où il est enregistré.' }
  ];

  /* =================================================================
     2. UTILITAIRES
     ================================================================= */
  const dom = {};
  let fieldSeq = 0;

  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'html') node.innerHTML = v;
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (v === true) node.setAttribute(k, '');
        else node.setAttribute(k, String(v));
      }
    }
    for (const child of children.flat(Infinity)) {
      if (child === undefined || child === null || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function icon(id, extraClass) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ico' + (extraClass ? ' ' + extraClass : ''));
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(NS, 'use');
    use.setAttribute('href', '#' + id);
    svg.append(use);
    return svg;
  }

  function escapeHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function truncate(str, max) {
    const s = String(str ?? '');
    if (max <= 0) return '';
    return s.length > max ? s.slice(0, max) + `… [tronqué, ${s.length} caractères au total]` : s;
  }

  function clamp(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function fmtClock(date) {
    const p = (n, l = 2) => String(n).padStart(l, '0');
    return `${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}.${p(date.getMilliseconds(), 3)}`;
  }

  function fmtDuration(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(ms)) return '';
    if (ms < 1000) return `${Math.round(ms)} ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`;
    return `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`;
  }

  function fmtBytes(n) {
    if (!Number.isFinite(n)) return '';
    if (n < 1024) return `${n} o`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} Ko`;
    return `${(n / 1024 / 1024).toFixed(2)} Mo`;
  }

  function prettyJson(value) {
    if (value === undefined) return 'undefined';
    try { return JSON.stringify(value, null, 2); } catch { return String(value); }
  }

  /** JSON lisible avec les très longues chaînes (base64…) raccourcies pour l'affichage. */
  function displayJson(value) {
    if (typeof value === 'string') return value.length > 20000 ? truncate(value, 20000) : value;
    try {
      return JSON.stringify(value, (k, v) => (typeof v === 'string' && v.length > 3000 ? `${v.slice(0, 160)}… [${v.length} caractères]` : v), 2);
    } catch { return String(value); }
  }

  /** Coloration syntaxique JSON (tokenisation puis échappement de chaque morceau). */
  function highlightJson(json) {
    const src = String(json);
    const re = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      out += escapeHtml(src.slice(last, m.index));
      const [tok, str, colon, bool] = m;
      if (str) out += colon ? `<span class="j-key">${escapeHtml(str)}</span>${escapeHtml(colon)}` : `<span class="j-str">${escapeHtml(str)}</span>`;
      else if (bool) out += `<span class="j-bool">${tok}</span>`;
      else if (tok === 'null') out += `<span class="j-null">${tok}</span>`;
      else out += `<span class="j-num">${escapeHtml(tok)}</span>`;
      last = re.lastIndex;
    }
    out += escapeHtml(src.slice(last));
    return out;
  }

  /** Rendu Markdown minimal et sûr (texte échappé d'abord). */
  function renderMarkdown(source) {
    const codeBlocks = [];
    let text = String(source ?? '').replace(/\r\n?/g, '\n');
    text = text.replace(/```[\w+.-]*[ \t]*\n?([\s\S]*?)```/g, (_, code) => {
      codeBlocks.push(`<pre class="md-code"><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`);
      return `\u0000${codeBlocks.length - 1}\u0000`;
    });
    text = escapeHtml(text);

    const inlineCodes = [];
    const inline = (s) => {
      let r = s.replace(/`([^`\n]+)`/g, (_, c) => { inlineCodes.push(`<code>${c}</code>`); return `\u0001${inlineCodes.length - 1}\u0001`; });
      r = r.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
        .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\w)/g, '$1<em>$2</em>')
        .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      return r;
    };

    const lines = text.split('\n');
    let html = '';
    let para = [];
    let list = null;
    let table = [];

    const flushPara = () => { if (para.length) { html += `<p>${inline(para.join('<br>'))}</p>`; para = []; } };
    const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
    const splitRow = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    const flushTable = () => {
      if (!table.length) return;
      const rows = table.map(splitRow);
      const isSep = rows[1] && rows[1].every((c) => /^:?-{2,}:?$/.test(c));
      let t = '<table>';
      if (isSep) {
        t += '<thead><tr>' + rows[0].map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead>';
        rows.splice(0, 2);
      }
      t += '<tbody>' + rows.map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
      html += t;
      table = [];
    };

    for (const line of lines) {
      let m;
      if (/^\s*\|.*\|\s*$/.test(line)) { flushPara(); closeList(); table.push(line); continue; }
      flushTable();
      if ((m = line.match(/^\u0000(\d+)\u0000$/))) { flushPara(); closeList(); html += codeBlocks[Number(m[1])]; continue; }
      if ((m = line.match(/^(#{1,6})\s+(.*)$/))) { flushPara(); closeList(); const lvl = Math.min(m[1].length + 2, 6); html += `<h${lvl}>${inline(m[2])}</h${lvl}>`; continue; }
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flushPara(); closeList(); html += '<hr>'; continue; }
      if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) { flushPara(); if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; continue; }
      if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { flushPara(); if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; continue; }
      if (/^\s*$/.test(line)) { flushPara(); closeList(); continue; }
      closeList();
      para.push(line);
    }
    flushTable(); flushPara(); closeList();
    html = html.replace(/\u0000(\d+)\u0000/g, (_, i) => codeBlocks[Number(i)]);
    html = html.replace(/\u0001(\d+)\u0001/g, (_, i) => inlineCodes[Number(i)]);
    return html;
  }

  function timeoutSignal(ms) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
    const c = new AbortController();
    setTimeout(() => c.abort(), ms);
    return c.signal;
  }

  function isAbort(e) {
    return !!e && (e.name === 'AbortError' || (e instanceof TransportError && e.kind === 'abort'));
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = el('textarea', { style: 'position:fixed;left:-9999px;top:0' });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* ignoré */ }
      ta.remove();
    }
    toast('Copié dans le presse-papiers.', 'success', 2000);
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function downloadText(filename, text, mime) {
    downloadBlob(filename, new Blob([text], { type: mime || 'text/plain;charset=utf-8' }));
  }

  function toast(message, type = 'info', duration = 4500) {
    const iconId = { success: 'i-check', error: 'i-alert', warn: 'i-alert' }[type] || 'i-info';
    const node = el('div', { class: `toast ${type}`, role: type === 'error' ? 'alert' : 'status' }, icon(iconId), el('div', { text: message }));
    dom.toasts.append(node);
    const remove = () => { node.classList.add('leaving'); setTimeout(() => node.remove(), 220); };
    setTimeout(remove, duration);
    node.addEventListener('click', remove);
    while (dom.toasts.children.length > 5) dom.toasts.firstElementChild.remove();
  }

  function openLightbox(src) {
    const box = el('div', { class: 'lightbox', title: 'Cliquer pour fermer' }, el('img', { src, alt: 'Image renvoyée par Twinmotion' }));
    box.addEventListener('click', () => box.remove());
    document.body.append(box);
  }

  /* =================================================================
     3. STOCKAGE LOCAL ET PARAMÈTRES
     ================================================================= */
  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(STORAGE_PREFIX + key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value)); return true; } catch { return false; }
    },
    remove(key) {
      try { localStorage.removeItem(STORAGE_PREFIX + key); } catch { /* ignoré */ }
    }
  };

  function loadSettings() {
    const saved = store.get('settings', {}) || {};
    const s = { ...DEFAULT_SETTINGS, ...saved };
    s.models = { ...DEFAULT_SETTINGS.models, ...(saved.models || {}) };
    s.customModels = { ...DEFAULT_SETTINGS.customModels, ...(saved.customModels || {}) };
    if (!Array.isArray(s.favorites)) s.favorites = [];
    if (!PROVIDERS[s.provider]) s.provider = 'anthropic';
    return s;
  }

  function saveSettings() { store.set('settings', state.settings); }

  const memoryKeys = {};
  function getApiKey(provider) {
    if (Object.prototype.hasOwnProperty.call(memoryKeys, provider)) return memoryKeys[provider];
    const k = store.get('key.' + provider, '');
    return typeof k === 'string' ? k : '';
  }
  function setApiKey(provider, key) {
    memoryKeys[provider] = key;
    if (state.settings.rememberKey && key) store.set('key.' + provider, key);
    else store.remove('key.' + provider);
  }

  /* =================================================================
     4. ÉTAT GLOBAL
     ================================================================= */
  const state = {
    settings: null,
    mcp: null,
    connecting: false,
    status: 'disconnected',
    tools: [],
    toolByName: new Map(),
    selectedTool: null,
    formFields: [],
    openTools: new Set(),
    lastDiag: null
  };

  const chat = {
    history: [],
    provider: null,
    busy: false,
    controller: null
  };

  /* =================================================================
     5. CONSOLE DE LOGS JSON-RPC
     ================================================================= */
  const logs = { entries: [], byId: new Map(), errors: 0, seq: 0 };
  const DIR_LABEL = { out: 'OUT', in: 'IN', notif: 'NOTIF', info: 'INFO', warn: 'WARN', err: 'ERR' };

  function addLog(entry) {
    const e = Object.assign({ dir: 'info', method: '', id: null, payload: undefined, ms: null, note: '' }, entry);
    e.seq = ++logs.seq;
    e.ts = new Date();
    let compact = '';
    if (e.payload !== undefined) {
      try {
        compact = typeof e.payload === 'string' ? e.payload : JSON.stringify(e.payload, (k, v) => (k === 'jsonrpc' ? undefined : v));
      } catch { compact = String(e.payload); }
    }
    e.size = compact.length;
    e.preview = (e.note ? e.note + (compact ? ' — ' : '') : '') + compact.slice(0, 220);
    e.search = `${e.method} ${e.preview} ${e.id ?? ''}`.toLowerCase();
    logs.entries.push(e);
    logs.byId.set(e.seq, e);
    if (e.dir === 'err') logs.errors++;
    while (logs.entries.length > MAX_LOG_ENTRIES) {
      const old = logs.entries.shift();
      logs.byId.delete(old.seq);
      if (old.dir === 'err') logs.errors--;
      const node = dom.logsBody.querySelector(`.log-row[data-seq="${old.seq}"]`);
      if (node) node.remove();
    }
    renderLogRow(e);
    updateLogCounters();
  }

  function renderLogRow(e) {
    dom.logsEmpty.hidden = true;
    const meta = [e.ms !== null ? fmtDuration(e.ms) : '', e.size ? fmtBytes(e.size) : ''].filter(Boolean).join(' · ');
    const line = el('div', { class: 'log-line', title: 'Cliquer pour afficher le détail' },
      el('span', { class: 'log-time', text: fmtClock(e.ts) }),
      el('span', { class: 'log-dir', text: DIR_LABEL[e.dir] || e.dir }),
      el('span', { class: 'log-method', text: e.method || '—' }),
      el('span', { class: 'log-id', text: e.id !== null && e.id !== undefined ? `#${e.id}` : '' }),
      el('span', { class: 'log-preview', text: e.preview }),
      el('span', { class: 'log-meta', text: meta })
    );
    const row = el('div', { class: 'log-row', dataset: { dir: e.dir, seq: String(e.seq) } }, line);
    line.addEventListener('click', () => toggleLogDetail(row, e));
    const filter = dom.logFilter.value.trim().toLowerCase();
    if (filter && !e.search.includes(filter)) row.hidden = true;
    const nearBottom = dom.logsBody.scrollHeight - dom.logsBody.scrollTop - dom.logsBody.clientHeight < 40;
    dom.logsBody.append(row);
    if (dom.logAutoscroll.checked && (nearBottom || e.dir === 'out')) dom.logsBody.scrollTop = dom.logsBody.scrollHeight;
  }

  function toggleLogDetail(row, e) {
    const existing = row.querySelector('.log-detail');
    if (existing) { existing.remove(); return; }
    const full = e.payload === undefined ? (e.note || '(aucune donnée)') : displayJson(e.payload);
    const copyBtn = el('button', { class: 'icon-btn sm', type: 'button', title: 'Copier le JSON', 'aria-label': 'Copier le JSON' }, icon('i-copy'));
    copyBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      copyText(typeof e.payload === 'string' ? e.payload : prettyJson(e.payload));
    });
    const pre = el('pre', { class: 'log-detail' }, copyBtn);
    pre.insertAdjacentHTML('beforeend', (e.note ? escapeHtml(e.note) + '\n\n' : '') + highlightJson(full));
    row.append(pre);
  }

  function updateLogCounters() {
    const n = String(logs.entries.length);
    dom.logCount.textContent = n;
    dom.logCountTop.textContent = n;
    dom.logErrCount.textContent = String(logs.errors);
    dom.logErrCount.hidden = logs.errors === 0;
  }

  function applyLogFilter() {
    const q = dom.logFilter.value.trim().toLowerCase();
    for (const row of dom.logsBody.querySelectorAll('.log-row')) {
      const e = logs.byId.get(Number(row.dataset.seq));
      row.hidden = !!(q && e && !e.search.includes(q));
    }
  }

  function clearLogs() {
    logs.entries = [];
    logs.byId.clear();
    logs.errors = 0;
    dom.logsBody.querySelectorAll('.log-row').forEach((n) => n.remove());
    dom.logsEmpty.hidden = false;
    updateLogCounters();
  }

  function exportLogs() {
    const data = logs.entries.map((e) => ({ time: e.ts.toISOString(), dir: e.dir, method: e.method, id: e.id, durationMs: e.ms !== null ? Math.round(e.ms) : null, note: e.note || undefined, payload: e.payload }));
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    downloadText(`twinmotion-mcp-logs-${stamp}.json`, JSON.stringify({ app: APP_NAME, version: APP_VERSION, server: state.settings.mcpUrl, entries: data }, null, 2), 'application/json');
  }

  function setLogsOpen(open) {
    dom.logs.dataset.open = open ? 'true' : 'false';
    dom.btnLogsHead.setAttribute('aria-expanded', open ? 'true' : 'false');
    state.settings.logsOpen = !!open;
    saveSettings();
    if (open && dom.logAutoscroll.checked) dom.logsBody.scrollTop = dom.logsBody.scrollHeight;
  }

  function setLogsHeight(h) {
    const max = Math.max(160, window.innerHeight * 0.8);
    const height = clamp(h, 120, max, 260);
    document.documentElement.style.setProperty('--logs-h', `${height}px`);
    return height;
  }

  /* =================================================================
     6. CLIENT MCP (JSON-RPC 2.0 / STREAMABLE HTTP)
     ================================================================= */
  class McpError extends Error {
    constructor(message, code, data) {
      super(message);
      this.name = 'McpError';
      this.code = code;
      this.data = data;
    }
  }

  class TransportError extends Error {
    /** kind : network | http | timeout | abort | parse | session-expired | session-hidden */
    constructor(message, kind, status, body) {
      super(message);
      this.name = 'TransportError';
      this.kind = kind;
      this.status = status;
      this.body = body;
    }
  }

  class McpClient {
    constructor(url, options) {
      const o = options || {};
      this.url = url;
      this.timeoutMs = o.timeoutMs || 300000;
      this.onLog = o.onLog || (() => {});
      this.onNotification = o.onNotification || (() => {});
      this.sessionId = null;
      this.protocolVersion = null;
      this.sendVersionHeader = true;
      this.serverInfo = {};
      this.capabilities = {};
      this.instructions = '';
      this.initialized = false;
      this.nextId = 1;
      this.progressHandlers = new Map();
      this.lastEventId = null;
    }

    /* ---------- API publique ---------- */

    async connect() {
      this.initialized = false;
      const result = await this._rpc('initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'twinmotion-mcp-console', title: APP_NAME, version: APP_VERSION }
      }, { isInit: true, timeoutMs: Math.min(this.timeoutMs, 30000) });

      if (!result || typeof result !== 'object' || typeof result.protocolVersion !== 'string') {
        throw new McpError('Réponse « initialize » invalide : champ protocolVersion manquant.', -32603, result);
      }
      this.protocolVersion = result.protocolVersion;
      if (!MCP_KNOWN_VERSIONS.includes(result.protocolVersion)) {
        this.onLog({ dir: 'warn', method: 'initialize', note: `Version de protocole non reconnue par ce client : ${result.protocolVersion} (on continue quand même).` });
      }
      this.serverInfo = result.serverInfo || {};
      this.capabilities = result.capabilities || {};
      this.instructions = typeof result.instructions === 'string' ? result.instructions : '';
      if (this.sessionId) this.onLog({ dir: 'info', method: 'Session', note: `Mcp-Session-Id reçu : ${this.sessionId}` });
      else this.onLog({ dir: 'info', method: 'Session', note: 'Aucun en-tête Mcp-Session-Id lisible (serveur sans état, ou en-tête non exposé via CORS).' });

      await this.notify('notifications/initialized');
      this.initialized = true;
      return result;
    }

    async request(method, params, opts) {
      const options = opts || {};
      try {
        return await this._rpc(method, params, options);
      } catch (e) {
        if (e instanceof TransportError && e.kind === 'session-expired' && this.initialized && !options.noReinit) {
          this.onLog({ dir: 'warn', method, note: 'Session MCP expirée (HTTP 404) : nouvelle initialisation puis nouvel essai.' });
          this.sessionId = null;
          this.protocolVersion = null;
          await this.connect();
          return this._rpc(method, params, { ...options, noReinit: true });
        }
        throw e;
      }
    }

    async listTools(opts) {
      const tools = [];
      let cursor;
      let pages = 0;
      do {
        const result = await this.request('tools/list', cursor ? { cursor } : {}, opts);
        if (Array.isArray(result && result.tools)) tools.push(...result.tools);
        cursor = result && result.nextCursor ? result.nextCursor : undefined;
        pages++;
      } while (cursor && pages < 100);
      return tools;
    }

    async callTool(name, args, opts) {
      const options = opts || {};
      const params = { name, arguments: args && typeof args === 'object' ? args : {} };
      let token = null;
      if (typeof options.onProgress === 'function') {
        token = 'tmc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
        params._meta = { progressToken: token };
        this.progressHandlers.set(token, options.onProgress);
      }
      try {
        return await this.request('tools/call', params, options);
      } finally {
        if (token) this.progressHandlers.delete(token);
      }
    }

    async notify(method, params) {
      const msg = { jsonrpc: '2.0', method };
      if (params !== undefined) msg.params = params;
      await this._send(msg, { timeoutMs: 15000 });
    }

    async close() {
      const sid = this.sessionId;
      this.initialized = false;
      if (!sid) return;
      this.onLog({ dir: 'out', method: 'DELETE (fin de session)', payload: { 'Mcp-Session-Id': sid } });
      try {
        const res = await fetch(this.url, { method: 'DELETE', headers: this._headers(false, this.sendVersionHeader), cache: 'no-store', credentials: 'omit', signal: timeoutSignal(5000) });
        this.onLog({ dir: 'in', method: 'DELETE (fin de session)', note: `HTTP ${res.status}${res.status === 405 ? ' (le serveur ne gère pas la fermeture explicite)' : ''}` });
      } catch (e) {
        this.onLog({ dir: 'warn', method: 'DELETE (fin de session)', note: e.message });
      }
      this.sessionId = null;
    }

    /* ---------- Transport ---------- */

    _headers(withBody, withVersion) {
      const h = { Accept: 'application/json, text/event-stream' };
      if (withBody) h['Content-Type'] = 'application/json';
      if (this.sessionId) h['Mcp-Session-Id'] = this.sessionId;
      if (withVersion && this.protocolVersion) h['MCP-Protocol-Version'] = this.protocolVersion;
      return h;
    }

    _rpc(method, params, opts) {
      const msg = { jsonrpc: '2.0', id: this.nextId++, method };
      if (params !== undefined) msg.params = params;
      return this._send(msg, opts || {});
    }

    async _fetch(msg, signal) {
      const body = JSON.stringify(msg);
      const doFetch = (withVersion) => fetch(this.url, {
        method: 'POST',
        mode: 'cors',
        cache: 'no-store',
        credentials: 'omit',
        headers: this._headers(true, withVersion),
        body,
        signal
      });
      const useVersion = this.sendVersionHeader && !!this.protocolVersion;
      try {
        return await doFetch(useVersion);
      } catch (e) {
        if (signal.aborted || !useVersion) throw e;
        // Certains serveurs n'autorisent pas l'en-tête MCP-Protocol-Version dans leur configuration CORS :
        // on retente une fois sans lui avant de conclure à une erreur réseau.
        this.onLog({ dir: 'warn', method: msg.method, note: 'Échec réseau avec l’en-tête MCP-Protocol-Version : nouvel essai sans cet en-tête.' });
        try {
          const res = await doFetch(false);
          this.sendVersionHeader = false;
          return res;
        } catch (e2) {
          throw e2;
        }
      }
    }

    async _send(msg, opts) {
      const isRequest = Object.prototype.hasOwnProperty.call(msg, 'id');
      const label = msg.method;
      const timeoutMs = opts.timeoutMs || this.timeoutMs;
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
      const onExternalAbort = () => controller.abort();
      if (opts.signal) {
        if (opts.signal.aborted) controller.abort();
        else opts.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
      const t0 = performance.now();
      this.onLog({ dir: 'out', method: label, id: isRequest ? msg.id : null, payload: msg });

      try {
        const res = await this._fetch(msg, controller.signal);

        if (opts.isInit) {
          const sid = res.headers.get('Mcp-Session-Id');
          if (sid) this.sessionId = sid;
        }

        if (!isRequest) {
          const body = await res.text().catch(() => '');
          if (!res.ok) throw this._httpError(res.status, body, label, opts);
          this.onLog({ dir: 'in', method: label, ms: performance.now() - t0, note: `HTTP ${res.status}${res.status === 202 ? ' Accepted' : ''}` });
          return null;
        }

        if (!res.ok) {
          const body = await res.text().catch(() => '');
          throw this._httpError(res.status, body, label, opts);
        }

        const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
        let response = null;
        if (contentType.includes('text/event-stream')) {
          response = await this._readSse(res, msg.id, t0, label);
        } else {
          const text = await res.text();
          if (!text.trim()) throw new TransportError(`Réponse vide du serveur (HTTP ${res.status}) pour « ${label} ».`, 'parse', res.status);
          let parsed;
          try { parsed = JSON.parse(text); } catch {
            throw new TransportError(`Réponse non JSON du serveur pour « ${label} » : ${truncate(text, 200)}`, 'parse', res.status, text);
          }
          const list = Array.isArray(parsed) ? parsed : [parsed];
          for (const m of list) {
            if (m && typeof m === 'object' && m.id === msg.id && ('result' in m || 'error' in m)) response = m;
            else this._handleIncoming(m);
          }
          if (response) this.onLog({ dir: response.error ? 'err' : 'in', method: label, id: msg.id, ms: performance.now() - t0, payload: response });
        }

        if (!response) throw new TransportError(`Aucune réponse JSON-RPC (id ${msg.id}) reçue pour « ${label} ».`, 'parse', res.status);
        if (response.jsonrpc !== '2.0') this.onLog({ dir: 'warn', method: label, note: 'Le champ "jsonrpc" de la réponse n’est pas "2.0".' });
        if (response.error) {
          const er = response.error;
          const err = new McpError(er.message || 'Erreur JSON-RPC', er.code, er.data);
          err.logged = true;
          throw err;
        }
        return response.result;
      } catch (e) {
        let err = e;
        if (controller.signal.aborted && !(e instanceof McpError)) {
          if (isRequest && !opts.isInit) this._cancel(msg.id, timedOut ? 'Délai dépassé côté client' : 'Annulé par l’utilisateur');
          err = timedOut
            ? new TransportError(`Délai dépassé (${Math.round(timeoutMs / 1000)} s) pour « ${label} ».`, 'timeout')
            : new TransportError('Requête annulée.', 'abort');
        } else if (!(e instanceof McpError) && !(e instanceof TransportError)) {
          err = new TransportError((e && e.message) || String(e), 'network');
        }
        if (!err.logged) {
          err.logged = true;
          const note = err.kind === 'network' ? `Échec réseau : ${err.message}` : err.message;
          this.onLog({ dir: 'err', method: label, id: isRequest ? msg.id : null, ms: performance.now() - t0, note, payload: err.body !== undefined ? err.body : undefined });
        }
        throw err;
      } finally {
        clearTimeout(timer);
        if (opts.signal) opts.signal.removeEventListener('abort', onExternalAbort);
      }
    }

    _httpError(status, body, label, opts) {
      let rpc = null;
      try {
        const parsed = JSON.parse(body);
        rpc = Array.isArray(parsed) ? parsed[0] : parsed;
      } catch { /* corps non JSON */ }
      if (rpc && rpc.error && typeof rpc.error === 'object') {
        this.onLog({ dir: 'err', method: label, note: `HTTP ${status}`, payload: rpc });
        const err = new McpError(rpc.error.message || `Erreur HTTP ${status}`, rpc.error.code, rpc.error.data);
        err.httpStatus = status;
        err.logged = true;
        if (status === 404 && this.sessionId && !opts.isInit) return new TransportError('Session MCP expirée ou inconnue (HTTP 404).', 'session-expired', status, body);
        if (status === 400 && !this.sessionId && !opts.isInit && /session/i.test(body)) return this._sessionHiddenError(status, body);
        return err;
      }
      if (status === 404 && this.sessionId && !opts.isInit) return new TransportError('Session MCP expirée ou inconnue (HTTP 404).', 'session-expired', status, body);
      if (status === 400 && !this.sessionId && !opts.isInit && /session/i.test(body)) return this._sessionHiddenError(status, body);
      let message;
      if (status === 404) message = 'Point de terminaison introuvable (HTTP 404) : vérifiez l’URL (elle se termine généralement par /mcp).';
      else if (status === 405) message = 'Méthode refusée (HTTP 405) : l’URL ne pointe probablement pas vers le point de terminaison MCP.';
      else if (status === 401 || status === 403) message = `Accès refusé (HTTP ${status}) : le serveur MCP exige peut-être une authentification.`;
      else if (status === 502) message = `Passerelle en erreur (HTTP 502) : ${truncate(body, 240) || 'le proxy ne parvient pas à joindre Twinmotion.'}`;
      else message = `Erreur HTTP ${status}${body ? ' : ' + truncate(body, 300) : ''}`;
      return new TransportError(message, 'http', status, body || undefined);
    }

    _sessionHiddenError(status, body) {
      return new TransportError(
        'Le serveur exige un en-tête Mcp-Session-Id, mais il n’a pas pu être lu dans la réponse à « initialize » : le serveur ne l’expose pas via CORS (Access-Control-Expose-Headers). Utilisez le proxy PowerShell fourni dans l’aide.',
        'session-hidden', status, body
      );
    }

    async _readSse(res, id, t0, label) {
      if (!res.body || typeof res.body.getReader !== 'function') {
        const text = await res.text();
        return this._parseSseText(text, id, t0, label);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let dataLines = [];
      let eventType = '';
      let response = null;

      const dispatch = () => {
        if (!dataLines.length) { eventType = ''; return; }
        const data = dataLines.join('\n');
        const type = eventType || 'message';
        dataLines = [];
        eventType = '';
        if (type !== 'message') {
          this.onLog({ dir: 'notif', method: `SSE event: ${type}`, payload: data });
          return;
        }
        let parsed;
        try { parsed = JSON.parse(data); } catch {
          this.onLog({ dir: 'warn', method: 'SSE (données non JSON)', payload: data });
          return;
        }
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const m of list) {
          if (m && typeof m === 'object' && m.id === id && ('result' in m || 'error' in m)) {
            response = m;
            this.onLog({ dir: m.error ? 'err' : 'in', method: label, id, ms: performance.now() - t0, note: 'via SSE', payload: m });
          } else {
            this._handleIncoming(m);
          }
        }
      };

      const processLine = (line) => {
        if (line === '') { dispatch(); return; }
        if (line.charCodeAt(0) === 58) return; // ":" = commentaire / keep-alive
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        let value = colon === -1 ? '' : line.slice(colon + 1);
        if (value.charCodeAt(0) === 32) value = value.slice(1);
        if (field === 'data') dataLines.push(value);
        else if (field === 'event') eventType = value;
        else if (field === 'id') this.lastEventId = value;
      };

      try {
        outer:
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.search(/\r\n|\r|\n/)) !== -1) {
            if (buffer[idx] === '\r' && idx === buffer.length - 1) break; // \r\n coupé entre deux paquets
            const sepLen = buffer[idx] === '\r' && buffer[idx + 1] === '\n' ? 2 : 1;
            const line = buffer.slice(0, idx);
            buffer = buffer.slice(idx + sepLen);
            processLine(line);
            if (response) break outer;
          }
        }
        if (!response) {
          buffer += decoder.decode();
          if (buffer) buffer.split(/\r\n|\r|\n/).forEach(processLine);
          dispatch();
        }
      } finally {
        try { await reader.cancel(); } catch { /* flux déjà fermé */ }
      }
      return response;
    }

    _parseSseText(text, id, t0, label) {
      let response = null;
      for (const block of text.split(/\r?\n\r?\n/)) {
        const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
        if (!data) continue;
        try {
          const parsed = JSON.parse(data);
          for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
            if (m && m.id === id && ('result' in m || 'error' in m)) {
              response = m;
              this.onLog({ dir: m.error ? 'err' : 'in', method: label, id, ms: performance.now() - t0, note: 'via SSE', payload: m });
            } else this._handleIncoming(m);
          }
        } catch { /* ignoré */ }
      }
      return response;
    }

    _handleIncoming(m) {
      if (!m || typeof m !== 'object') return;
      const hasId = Object.prototype.hasOwnProperty.call(m, 'id');
      if (m.method && hasId) {
        // Requête initiée par le serveur (ping, sampling, roots…)
        this.onLog({ dir: 'notif', method: `requête serveur : ${m.method}`, id: m.id, payload: m });
        const reply = m.method === 'ping'
          ? { jsonrpc: '2.0', id: m.id, result: {} }
          : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Méthode non prise en charge par ce client : ${m.method}` } };
        this._postRaw(reply);
        return;
      }
      if (m.method) {
        this.onLog({ dir: 'notif', method: m.method, payload: m });
        if (m.method === 'notifications/progress' && m.params) {
          const handler = this.progressHandlers.get(m.params.progressToken);
          if (handler) { try { handler(m.params); } catch { /* ignoré */ } }
        }
        try { this.onNotification(m); } catch { /* ignoré */ }
        return;
      }
      this.onLog({ dir: 'in', method: '(réponse non sollicitée)', id: hasId ? m.id : null, payload: m });
    }

    _postRaw(msg) {
      this.onLog({ dir: 'out', method: msg.result ? 'réponse au serveur' : 'erreur au serveur', id: msg.id, payload: msg });
      fetch(this.url, {
        method: 'POST', mode: 'cors', cache: 'no-store', credentials: 'omit',
        headers: this._headers(true, this.sendVersionHeader), body: JSON.stringify(msg), signal: timeoutSignal(10000)
      }).then((r) => r.text()).catch(() => {});
    }

    _cancel(requestId, reason) {
      this.notify('notifications/cancelled', { requestId, reason }).catch(() => {});
    }
  }

  /* =================================================================
     7. CONNEXION / ÉTAT / DIAGNOSTIC
     ================================================================= */
  function setStatus(name, text, meta) {
    state.status = name;
    dom.statusPill.dataset.state = name;
    dom.statusText.textContent = text;
    dom.topbarMeta.textContent = meta || '';
    updateChatMeta();
  }

  function isLocalHost(hostname) {
    const h = String(hostname || '').toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost');
  }

  function isSafari() {
    const ua = navigator.userAgent;
    return /safari/i.test(ua) && !/chrome|chromium|crios|fxios|edg|android/i.test(ua);
  }

  async function diagnose(url) {
    const info = { url, kind: 'unreachable', reachable: false, mixed: false, local: false, pageProtocol: location.protocol, origin: location.origin, safari: isSafari() };
    try {
      const u = new URL(url);
      info.local = isLocalHost(u.hostname);
      info.mixed = location.protocol === 'https:' && u.protocol === 'http:' && !info.local;
    } catch { /* URL déjà validée */ }
    if (info.mixed) { info.kind = 'mixed'; return info; }
    const probe = new AbortController();
    const timer = setTimeout(() => probe.abort(), 4000);
    try {
      await fetch(url, { method: 'GET', mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: probe.signal });
      info.reachable = true;
    } catch {
      info.reachable = false;
    } finally {
      clearTimeout(timer);
      probe.abort(); // ferme un éventuel flux SSE ouvert par le GET
    }
    info.kind = info.reachable ? 'cors' : 'unreachable';
    addLog({ dir: 'info', method: 'Diagnostic', note: info.reachable ? 'Serveur joignable (requête opaque no-cors) : la réponse MCP est bloquée par la politique CORS.' : 'Serveur injoignable (même en mode no-cors).', payload: info });
    return info;
  }

  async function connect() {
    if (state.connecting) return;
    const url = dom.mcpUrl.value.trim() || DEFAULT_MCP_URL;
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocole');
    } catch {
      dom.mcpUrl.classList.add('invalid');
      toast('URL du serveur MCP invalide (ex. http://localhost:8100/mcp).', 'error');
      return;
    }
    dom.mcpUrl.value = url;
    dom.mcpUrl.classList.remove('invalid');
    state.settings.mcpUrl = url;
    state.settings.timeout = clamp(dom.mcpTimeout.value, 5, 3600, 300);
    rememberProxyTarget(url);
    saveSettings();

    state.connecting = true;
    dom.btnConnect.disabled = true;
    hideConnAlert();
    if (state.mcp) {
      const old = state.mcp;
      state.mcp = null;
      await old.close().catch(() => {});
    }
    setTools([]);
    renderServerInfo(null);
    dom.btnDisconnect.disabled = true;
    dom.btnRefreshTools.disabled = true;
    setStatus('connecting', 'Connexion…', url);
    addLog({ dir: 'info', method: 'Connexion', note: `Test de connexion à ${url} depuis ${location.origin || 'file://'}` });

    try {
      const u = new URL(url);
      if (location.protocol === 'https:' && u.protocol === 'http:' && !isLocalHost(u.hostname)) {
        const diag = { url, kind: 'mixed', mixed: true, pageProtocol: location.protocol, origin: location.origin, safari: isSafari() };
        state.lastDiag = diag;
        setStatus('cors', 'Bloqué (Mixed Content)', url);
        showConnAlert('cors', 'Requête HTTP bloquée depuis une page HTTPS', 'Le navigateur interdit à une page HTTPS d’appeler une adresse HTTP non locale. Utilisez une URL localhost, la version locale ou le proxy.', true);
        openHelp(diag);
        return;
      }

      const client = new McpClient(url, {
        timeoutMs: state.settings.timeout * 1000,
        onLog: addLog,
        onNotification: handleServerNotification
      });
      const init = await client.connect();
      state.mcp = client;

      let tools = [];
      try {
        tools = await client.listTools();
      } catch (e) {
        if (e instanceof McpError && e.code === -32601) {
          addLog({ dir: 'warn', method: 'tools/list', note: 'Le serveur n’implémente pas tools/list.' });
        } else throw e;
      }
      setTools(tools);
      const info = init.serverInfo || {};
      const name = info.title || info.name || 'Serveur MCP';
      setStatus('connected', 'Connecté', `${name}${info.version ? ' ' + info.version : ''} · ${url}`);
      renderServerInfo(client);
      dom.btnDisconnect.disabled = false;
      dom.btnRefreshTools.disabled = false;
      state.lastDiag = null;
      toast(`Connecté à ${name} — ${tools.length} outil(s) disponible(s).`, 'success');
    } catch (e) {
      state.mcp = null;
      await handleConnectError(e, url);
    } finally {
      state.connecting = false;
      dom.btnConnect.disabled = false;
    }
  }

  async function handleConnectError(e, url) {
    if (e instanceof TransportError && e.kind === 'network') {
      setStatus('connecting', 'Diagnostic…', url);
      const diag = await diagnose(url);
      state.lastDiag = diag;
      if (diag.kind === 'cors') {
        setStatus('cors', 'Erreur CORS', url);
        showConnAlert('cors', 'Twinmotion répond, mais le navigateur bloque la réponse (CORS)',
          'Le serveur MCP n’envoie pas les en-têtes Access-Control-Allow-Origin nécessaires. Lancez le mini-proxy PowerShell puis utilisez son URL.', true);
        openHelp(diag);
      } else {
        setStatus('error', 'Injoignable', url);
        const extra = location.protocol === 'https:'
          ? (diag.safari ? ' Safari bloque les appels HTTPS → http://localhost : utilisez Chrome/Edge/Firefox ou la version locale.' : ' Si le navigateur a demandé l’accès au réseau local, acceptez-le.')
          : '';
        showConnAlert('error', 'Aucune réponse du serveur MCP',
          `Vérifiez que Twinmotion 2027.1 est lancé, que son serveur MCP est activé et qu’il écoute sur ${url}.${extra}`, true);
      }
      return;
    }
    if (e instanceof TransportError && e.kind === 'session-hidden') {
      state.lastDiag = { url, kind: 'session-hidden', pageProtocol: location.protocol, origin: location.origin };
      setStatus('cors', 'Erreur CORS', url);
      showConnAlert('cors', 'En-tête Mcp-Session-Id illisible', e.message, true);
      openHelp(state.lastDiag);
      return;
    }
    if (e instanceof TransportError && e.kind === 'timeout') {
      setStatus('error', 'Délai dépassé', url);
      showConnAlert('error', 'Délai de connexion dépassé', `${e.message} Twinmotion est peut-être occupé (chargement de projet, rendu…).`, false);
      return;
    }
    if (e instanceof TransportError && e.kind === 'http') {
      setStatus('error', `HTTP ${e.status}`, url);
      showConnAlert('error', 'Réponse HTTP inattendue', e.message, false);
      return;
    }
    if (e instanceof McpError) {
      setStatus('error', 'Erreur MCP', url);
      showConnAlert('error', `Erreur JSON-RPC ${e.code ?? ''}`.trim(), e.message, false);
      return;
    }
    setStatus('error', 'Erreur', url);
    showConnAlert('error', 'Erreur de connexion', e && e.message ? e.message : String(e), false);
  }

  async function disconnect() {
    if (chat.busy && chat.controller) chat.controller.abort();
    const client = state.mcp;
    state.mcp = null;
    if (client) await client.close().catch(() => {});
    setTools([]);
    renderServerInfo(null);
    dom.btnDisconnect.disabled = true;
    dom.btnRefreshTools.disabled = true;
    hideConnAlert();
    setStatus('disconnected', 'Déconnecté');
    toast('Session MCP fermée.');
  }

  async function refreshTools(silent) {
    if (!state.mcp) return;
    dom.btnRefreshTools.disabled = true;
    try {
      const tools = await state.mcp.listTools();
      setTools(tools);
      renderServerInfo(state.mcp);
      if (!silent) toast(`${tools.length} outil(s) rechargé(s).`, 'success', 2500);
    } catch (e) {
      toast(`Impossible de recharger les outils : ${e.message}`, 'error');
      if (e instanceof TransportError && e.kind === 'network') setStatus('error', 'Connexion perdue', state.settings.mcpUrl);
    } finally {
      dom.btnRefreshTools.disabled = !state.mcp;
    }
  }

  function handleServerNotification(m) {
    if (m.method === 'notifications/tools/list_changed') {
      toast('Twinmotion a modifié la liste de ses outils : rechargement…', 'info', 3000);
      setTimeout(() => refreshTools(true), 50);
    } else if (m.method === 'notifications/message' && m.params) {
      const level = String(m.params.level || 'info');
      const data = typeof m.params.data === 'string' ? m.params.data : JSON.stringify(m.params.data);
      if (['error', 'critical', 'alert', 'emergency'].includes(level)) toast(`Twinmotion : ${truncate(data, 240)}`, 'error');
      else if (level === 'warning') toast(`Twinmotion : ${truncate(data, 240)}`, 'warn');
    }
  }

  function showConnAlert(kind, title, message, withHelp) {
    const box = dom.connAlert;
    box.className = 'conn-alert' + (kind === 'cors' ? ' cors' : '');
    box.textContent = '';
    box.append(el('strong', null, icon('i-alert'), title), el('p', { text: message }));
    if (withHelp) {
      const row = el('div', { class: 'btn-row' });
      const helpBtn = el('button', { class: 'btn sm', type: 'button' }, icon('i-help'), 'Aide connexion');
      helpBtn.addEventListener('click', () => openHelp());
      row.append(helpBtn);
      if (kind === 'cors') {
        const proxyBtn = el('button', { class: 'btn sm ghost', type: 'button' }, icon('i-plug'), 'Utiliser le proxy');
        proxyBtn.addEventListener('click', useProxy);
        row.append(proxyBtn);
      }
      box.append(row);
    }
    box.hidden = false;
  }

  function hideConnAlert() {
    dom.connAlert.hidden = true;
    dom.connAlert.textContent = '';
  }

  function renderServerInfo(client) {
    const box = dom.serverInfo;
    box.textContent = '';
    if (!client) { box.hidden = true; return; }
    const info = client.serverInfo || {};
    const add = (label, value) => box.append(el('dt', { text: label }), el('dd', { title: typeof value === 'string' ? value : undefined }, value));
    add('Serveur', `${info.title || info.name || '—'}${info.version ? ' ' + info.version : ''}`);
    add('Protocole', client.protocolVersion || '—');
    if (client.sessionId) {
      const copy = el('button', { class: 'icon-btn', type: 'button', title: 'Copier le Mcp-Session-Id', 'aria-label': 'Copier le Mcp-Session-Id' }, icon('i-copy'));
      copy.addEventListener('click', () => copyText(client.sessionId));
      add('Session', [el('span', { text: client.sessionId.length > 22 ? client.sessionId.slice(0, 22) + '…' : client.sessionId, title: client.sessionId }), copy]);
    } else {
      add('Session', el('span', { class: 'muted', text: 'aucune (sans état)' }));
    }
    const caps = Object.keys(client.capabilities || {});
    add('Capacités', caps.length ? el('span', { class: 'cap-list' }, caps.map((c) => el('span', { class: 'cap', text: c }))) : '—');
    add('Outils', String(state.tools.length));
    if (client.instructions) {
      const d = el('details', null, el('summary', { text: 'Instructions du serveur' }), el('pre', { text: client.instructions }));
      box.append(d);
    }
    box.hidden = false;
  }

  /* =================================================================
     8. LISTE DES OUTILS
     ================================================================= */
  function getSchemaProps(tool) {
    const s = (tool && tool.inputSchema) || {};
    const props = s.properties && typeof s.properties === 'object' ? s.properties : {};
    const req = Array.isArray(s.required) ? s.required.filter((k) => typeof k === 'string') : [];
    return { props, req };
  }

  function resolveType(schema) {
    let t = schema.type;
    if (Array.isArray(t)) t = t.find((x) => x !== 'null') || 'string';
    if (!t) {
      if (Array.isArray(schema.enum)) t = typeof schema.enum[0] === 'number' ? 'number' : typeof schema.enum[0] === 'boolean' ? 'boolean' : 'string';
      else if (schema.properties) t = 'object';
      else if (schema.items) t = 'array';
      else t = 'json';
    }
    return t;
  }

  function schemaTypeLabel(p) {
    if (!p || typeof p !== 'object') return 'any';
    let t = Array.isArray(p.type) ? p.type.join(' | ') : p.type;
    if (!t) {
      if (p.enum) t = 'enum';
      else if (p.anyOf || p.oneOf) t = 'union';
      else if (p.$ref) t = 'ref';
      else t = 'any';
    }
    if (t === 'array' && p.items && p.items.type) t = `${p.items.type}[]`;
    if (p.format) t += ` (${p.format})`;
    return t;
  }

  function setTools(tools) {
    state.tools = (Array.isArray(tools) ? tools : [])
      .filter((t) => t && typeof t.name === 'string')
      .sort((a, b) => a.name.localeCompare(b.name));
    state.toolByName = new Map(state.tools.map((t) => [t.name, t]));
    dom.toolCount.textContent = String(state.tools.length);
    renderToolList();
    renderManualToolSelect();
    renderQuickCommands();
    updateChatMeta();
  }

  function renderToolList() {
    const q = dom.toolSearch.value.trim().toLowerCase();
    const box = dom.toolList;
    box.textContent = '';
    if (!state.tools.length) {
      box.append(el('div', { class: 'empty', text: state.mcp ? 'Le serveur n’expose aucun outil.' : 'Connectez-vous pour lister les outils exposés par Twinmotion.' }));
      return;
    }
    const list = state.tools.filter((t) => !q || t.name.toLowerCase().includes(q) || String(t.title || '').toLowerCase().includes(q) || String(t.description || '').toLowerCase().includes(q));
    if (!list.length) {
      box.append(el('div', { class: 'empty', text: 'Aucun outil ne correspond au filtre.' }));
      return;
    }
    for (const tool of list) box.append(buildToolItem(tool));
  }

  function buildToolItem(tool) {
    const { props, req } = getSchemaProps(tool);
    const keys = Object.keys(props);
    const isFav = state.settings.favorites.includes(tool.name);
    const item = el('div', { class: 'tool-item' });

    const chips = keys.slice(0, 8).map((k) => el('span', { class: 'param-chip' + (req.includes(k) ? ' req' : ''), text: k + (req.includes(k) ? '*' : ''), title: schemaTypeLabel(props[k]) }));
    if (keys.length > 8) chips.push(el('span', { class: 'param-chip', text: `+${keys.length - 8}` }));

    const star = el('button', { class: 'icon-btn sm star-btn' + (isFav ? ' on' : ''), type: 'button', title: isFav ? 'Retirer des commandes rapides' : 'Épingler dans les commandes rapides', 'aria-label': 'Épingler dans les commandes rapides', 'aria-pressed': isFav ? 'true' : 'false' }, icon('i-star'));
    star.addEventListener('click', (ev) => { ev.stopPropagation(); toggleFavorite(tool.name); });

    const head = el('div', { class: 'tool-item-head', role: 'button', tabindex: '0', 'aria-expanded': 'false' },
      el('div', { class: 'tool-item-main' },
        el('div', { class: 'tool-name', text: tool.name }),
        tool.title && tool.title !== tool.name ? el('div', { class: 'tool-title', text: tool.title }) : null,
        tool.description ? el('div', { class: 'tool-short', text: tool.description }) : null,
        chips.length ? el('div', { class: 'tool-params' }, chips) : null
      ),
      star
    );
    item.append(head);

    const toggle = () => {
      const body = item.querySelector('.tool-item-body');
      if (body) {
        body.remove();
        item.classList.remove('open');
        head.setAttribute('aria-expanded', 'false');
        state.openTools.delete(tool.name);
        return;
      }
      item.append(buildToolBody(tool));
      item.classList.add('open');
      head.setAttribute('aria-expanded', 'true');
      state.openTools.add(tool.name);
    };
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', (ev) => {
      if (ev.target !== head) return;
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); }
    });
    if (state.openTools.has(tool.name)) {
      item.append(buildToolBody(tool));
      item.classList.add('open');
      head.setAttribute('aria-expanded', 'true');
    }
    return item;
  }

  function buildToolBody(tool) {
    const { props, req } = getSchemaProps(tool);
    const body = el('div', { class: 'tool-item-body' });
    if (tool.description) body.append(el('p', { text: tool.description }));
    const a = tool.annotations || {};
    const annots = [];
    if (a.readOnlyHint === true) annots.push(el('span', { class: 'annot safe', text: 'lecture seule' }));
    if (a.destructiveHint === true) annots.push(el('span', { class: 'annot', text: 'destructif' }));
    if (a.idempotentHint === true) annots.push(el('span', { class: 'annot safe', text: 'idempotent' }));
    if (a.openWorldHint === true) annots.push(el('span', { class: 'annot', text: 'monde ouvert' }));
    if (annots.length) body.append(el('div', { class: 'tool-annots' }, annots));
    const keys = Object.keys(props);
    if (keys.length) {
      const table = el('table', { class: 'param-table' },
        el('thead', null, el('tr', null, el('th', { text: 'Paramètre' }), el('th', { text: 'Type' }), el('th', { text: 'Description' }))),
        el('tbody', null, keys.map((k) => {
          const p = props[k] || {};
          let desc = p.description || '';
          if (Array.isArray(p.enum)) desc += (desc ? ' ' : '') + `Valeurs : ${p.enum.map((v) => JSON.stringify(v)).join(', ')}`;
          if (p.default !== undefined) desc += (desc ? ' ' : '') + `(défaut : ${JSON.stringify(p.default)})`;
          return el('tr', null, el('td', { text: k + (req.includes(k) ? ' *' : '') }), el('td', { text: schemaTypeLabel(p) }), el('td', { text: desc }));
        }))
      );
      body.append(table);
    } else {
      body.append(el('p', { class: 'muted', text: 'Aucun paramètre.' }));
    }
    const open = el('button', { class: 'btn sm', type: 'button' }, icon('i-sliders'), 'Ouvrir dans le mode manuel');
    open.addEventListener('click', (ev) => {
      ev.stopPropagation();
      selectManualTool(tool);
      switchView('manual');
      closeSidebarOnMobile();
    });
    const schemaBtn = el('button', { class: 'btn sm ghost', type: 'button', title: 'Copier le schéma JSON des paramètres' }, icon('i-code'), 'Schéma');
    schemaBtn.addEventListener('click', (ev) => { ev.stopPropagation(); copyText(prettyJson(tool.inputSchema || {})); });
    body.append(el('div', { class: 'btn-row' }, open, schemaBtn));
    return body;
  }

  function toggleFavorite(name) {
    const favs = state.settings.favorites;
    const i = favs.indexOf(name);
    if (i >= 0) favs.splice(i, 1);
    else favs.push(name);
    saveSettings();
    renderToolList();
    renderQuickCommands();
    toast(i >= 0 ? `« ${name} » retiré des commandes rapides.` : `« ${name} » épinglé dans les commandes rapides.`, 'success', 2200);
  }

  /* =================================================================
     9. MODE MANUEL : FORMULAIRES, RÉSULTATS, COMMANDES RAPIDES
     ================================================================= */
  function renderManualToolSelect() {
    const sel = dom.manualTool;
    const wanted = (state.selectedTool && state.selectedTool.name) || state.settings.lastManualTool;
    sel.textContent = '';
    if (!state.tools.length) {
      sel.append(el('option', { value: '', text: state.mcp ? '— Aucun outil exposé —' : '— Aucun outil (non connecté) —' }));
      sel.disabled = true;
      selectManualTool(null, true);
      return;
    }
    sel.disabled = false;
    sel.append(el('option', { value: '', text: '— Choisir un outil —' }));
    for (const t of state.tools) sel.append(el('option', { value: t.name, text: t.title && t.title !== t.name ? `${t.name} — ${t.title}` : t.name }));
    const keep = wanted && state.toolByName.has(wanted) ? state.toolByName.get(wanted) : null;
    selectManualTool(keep, true);
  }

  function selectManualTool(tool, silent) {
    state.selectedTool = tool || null;
    dom.manualTool.value = tool ? tool.name : '';
    if (tool && !silent) { state.settings.lastManualTool = tool.name; saveSettings(); }
    dom.manualToolDesc.textContent = tool ? (tool.description || '') : '';
    buildToolForm(tool);
    dom.btnExecute.disabled = !tool;
    dom.btnCopyRequest.disabled = !tool;
    if (dom.rawToggle.checked) dom.rawArgs.value = tool ? prettyJson(collectArgs(false)) : '';
  }

  function buildToolForm(tool) {
    state.formFields = [];
    dom.manualForm.textContent = '';
    if (!tool) return;
    const { props, req } = getSchemaProps(tool);
    const keys = Object.keys(props);
    if (!keys.length) {
      dom.manualForm.append(el('div', { class: 'muted small', text: 'Cet outil ne prend aucun paramètre : cliquez simplement sur « Exécuter ».' }));
      return;
    }
    keys.sort((a, b) => Number(req.includes(b)) - Number(req.includes(a)));
    for (const key of keys) {
      const field = createField(key, props[key] && typeof props[key] === 'object' ? props[key] : {}, req.includes(key));
      state.formFields.push(field);
      dom.manualForm.append(field.node);
    }
  }

  function createField(key, schema, required) {
    const type = resolveType(schema);
    const id = `fld-${++fieldSeq}`;
    const def = schema.default;
    const label = el('label', { class: 'field-label', for: id }, schema.title || key, required ? el('span', { class: 'req', text: '*' }) : null, el('span', { class: 'type', text: schemaTypeLabel(schema) }));
    const help = schema.description ? el('span', { class: 'field-help', text: schema.description }) : null;
    const error = el('span', { class: 'field-error', hidden: true });
    let input;
    let getValue;
    let setValue;
    let isCheck = false;

    if (Array.isArray(schema.enum) && schema.enum.length && type !== 'array' && type !== 'object') {
      input = el('select', { id });
      if (!required || def === undefined) input.append(el('option', { value: '', text: required ? '— Choisir —' : '(non défini)' }));
      schema.enum.forEach((v, i) => input.append(el('option', { value: String(i), text: typeof v === 'string' ? v : JSON.stringify(v) })));
      setValue = (v) => { const i = schema.enum.findIndex((x) => x === v); input.value = i >= 0 ? String(i) : ''; };
      if (def !== undefined) setValue(def);
      getValue = () => (input.value === '' ? undefined : schema.enum[Number(input.value)]);
    } else if (type === 'boolean') {
      if (required) {
        isCheck = true;
        input = el('input', { id, type: 'checkbox' });
        input.checked = def === true;
        getValue = () => input.checked;
        setValue = (v) => { input.checked = v === true; };
      } else {
        input = el('select', { id },
          el('option', { value: '', text: def === undefined ? '(non défini)' : `(défaut : ${def})` }),
          el('option', { value: 'true', text: 'true' }),
          el('option', { value: 'false', text: 'false' }));
        getValue = () => (input.value === '' ? undefined : input.value === 'true');
        setValue = (v) => { input.value = v === true ? 'true' : v === false ? 'false' : ''; };
      }
    } else if (type === 'number' || type === 'integer') {
      input = el('input', {
        id, type: 'number',
        step: type === 'integer' ? '1' : 'any',
        min: typeof schema.minimum === 'number' ? schema.minimum : undefined,
        max: typeof schema.maximum === 'number' ? schema.maximum : undefined,
        placeholder: def !== undefined ? `défaut : ${def}` : (typeof schema.minimum === 'number' && typeof schema.maximum === 'number' ? `${schema.minimum} → ${schema.maximum}` : '')
      });
      if (typeof def === 'number') input.value = String(def);
      getValue = () => {
        const raw = input.value.trim();
        if (raw === '') return undefined;
        const n = Number(raw.replace(',', '.'));
        if (!Number.isFinite(n)) throw new Error('Nombre invalide');
        if (type === 'integer' && !Number.isInteger(n)) throw new Error('Nombre entier attendu');
        if (typeof schema.minimum === 'number' && n < schema.minimum) throw new Error(`Minimum : ${schema.minimum}`);
        if (typeof schema.maximum === 'number' && n > schema.maximum) throw new Error(`Maximum : ${schema.maximum}`);
        return n;
      };
      setValue = (v) => { input.value = typeof v === 'number' ? String(v) : ''; };
    } else if (type === 'string') {
      const long = (typeof schema.maxLength === 'number' && schema.maxLength > 200) || /(prompt|description|text|content|message|script|code|query|instructions?)$/i.test(key);
      const placeholder = def !== undefined ? `défaut : ${def}` : (Array.isArray(schema.examples) && schema.examples.length ? `ex. ${schema.examples[0]}` : (schema.format || ''));
      input = long ? el('textarea', { id, rows: '3', placeholder }) : el('input', { id, type: 'text', placeholder, spellcheck: 'false' });
      if (typeof def === 'string') input.value = def;
      getValue = () => {
        const v = input.value;
        if (v === '') return undefined;
        if (typeof schema.pattern === 'string') {
          try { if (!new RegExp(schema.pattern).test(v)) throw new Error(`Format attendu : ${schema.pattern}`); } catch (err) { if (err.message.startsWith('Format')) throw err; }
        }
        return v;
      };
      setValue = (v) => { input.value = v === undefined || v === null ? '' : String(v); };
    } else {
      input = el('textarea', { id, rows: '4', class: 'mono', spellcheck: 'false', placeholder: type === 'array' ? '[ … ]  (JSON)' : '{ … }  (JSON)' });
      if (def !== undefined) input.value = JSON.stringify(def, null, 2);
      getValue = () => {
        const raw = input.value.trim();
        if (!raw) return undefined;
        try { return JSON.parse(raw); } catch (err) { throw new Error(`JSON invalide : ${err.message}`); }
      };
      setValue = (v) => { input.value = v === undefined ? '' : JSON.stringify(v, null, 2); };
    }

    let node;
    if (isCheck) {
      node = el('div', { class: 'field' }, el('label', { class: 'check', for: id }, input, el('span', null, schema.title || key, el('span', { class: 'req', text: ' *' }))), help, error);
    } else {
      node = el('div', { class: 'field' }, label, input, help, error);
    }
    input.addEventListener('input', () => { input.classList.remove('invalid'); error.hidden = true; });
    return { key, required, node, input, error, getValue, setValue };
  }

  /** strict = true : signale les erreurs ; false : collecte ce qui est valide sans rien marquer. */
  function collectArgs(strict) {
    const args = {};
    let ok = true;
    for (const f of state.formFields) {
      if (strict) { f.input.classList.remove('invalid'); f.error.hidden = true; }
      try {
        const v = f.getValue();
        if (v === undefined) {
          if (f.required && strict) throw new Error('Champ obligatoire');
          continue;
        }
        args[f.key] = v;
      } catch (err) {
        if (!strict) continue;
        ok = false;
        f.input.classList.add('invalid');
        f.error.textContent = err.message;
        f.error.hidden = false;
      }
    }
    if (strict && !ok) throw new Error('Formulaire incomplet ou invalide : corrigez les champs signalés.');
    return args;
  }

  function getManualArgs() {
    if (dom.rawToggle.checked) {
      const raw = dom.rawArgs.value.trim();
      if (!raw) return {};
      let v;
      try { v = JSON.parse(raw); } catch (err) { throw new Error(`JSON brut invalide : ${err.message}`); }
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Les arguments doivent être un objet JSON { … }.');
      return v;
    }
    return collectArgs(true);
  }

  function toggleRaw() {
    const on = dom.rawToggle.checked;
    if (on) {
      dom.rawArgs.value = prettyJson(collectArgs(false));
      dom.rawEditor.hidden = false;
      dom.manualForm.hidden = true;
    } else {
      try {
        const raw = dom.rawArgs.value.trim();
        const v = raw ? JSON.parse(raw) : {};
        if (v && typeof v === 'object') for (const f of state.formFields) f.setValue(v[f.key]);
      } catch {
        toast('JSON brut invalide : le formulaire n’a pas été mis à jour.', 'warn');
      }
      dom.rawEditor.hidden = true;
      dom.manualForm.hidden = false;
    }
  }

  function createProgressUI() {
    const bar = el('div', { class: 'progress indeterminate' }, el('span'));
    const msg = el('div', { class: 'progress-msg' });
    const node = el('div', null, bar, msg);
    return {
      node,
      update(p) {
        if (!p) return;
        const total = Number(p.total);
        const prog = Number(p.progress);
        if (Number.isFinite(total) && total > 0 && Number.isFinite(prog)) {
          bar.classList.remove('indeterminate');
          bar.firstChild.style.width = `${Math.max(0, Math.min(100, (prog / total) * 100))}%`;
        }
        msg.textContent = p.message || (Number.isFinite(prog) ? `${prog}${Number.isFinite(total) ? ' / ' + total : ''}` : '');
      }
    };
  }

  function setResultMeta(kind, text) {
    dom.resultMeta.className = 'result-meta' + (kind ? ' ' + kind : '');
    dom.resultMeta.textContent = text || '';
  }

  async function executeManual(toolArg, argsOverride) {
    const tool = toolArg || state.selectedTool;
    if (!tool) return;
    if (!state.mcp) {
      toast('Non connecté à Twinmotion : cliquez d’abord sur « Tester la connexion ».', 'warn');
      return;
    }
    let args;
    try { args = argsOverride !== undefined ? argsOverride : getManualArgs(); } catch (err) { toast(err.message, 'error'); return; }

    dom.btnExecute.disabled = true;
    const progress = createProgressUI();
    dom.manualResult.replaceChildren(el('div', { class: 'muted small', text: `Appel de « ${tool.name} »…` }), progress.node);
    setResultMeta('', 'Exécution…');
    const t0 = performance.now();
    try {
      const result = await state.mcp.callTool(tool.name, args, { onProgress: (p) => progress.update(p) });
      const ms = performance.now() - t0;
      dom.manualResult.replaceChildren(...buildResultNodes(result));
      setResultMeta(result && result.isError ? 'err' : 'ok', `${result && result.isError ? 'Erreur signalée par l’outil' : 'Succès'} · ${fmtDuration(ms)}`);
    } catch (err) {
      const ms = performance.now() - t0;
      dom.manualResult.replaceChildren(buildErrorNode(err));
      setResultMeta('err', `Échec · ${fmtDuration(ms)}`);
      if (err instanceof TransportError && err.kind === 'network') {
        setStatus('error', 'Connexion perdue', state.settings.mcpUrl);
        toast('La connexion au serveur MCP semble perdue. Relancez « Tester la connexion ».', 'error');
      }
    } finally {
      dom.btnExecute.disabled = !state.selectedTool;
    }
  }

  function buildErrorNode(err) {
    const box = el('div', { class: 'result-banner' }, icon('i-alert'), el('div', { text: err && err.message ? err.message : String(err) }));
    const wrap = el('div', { style: 'display:flex;flex-direction:column;gap:8px' }, box);
    if (err instanceof McpError && (err.code !== undefined || err.data !== undefined)) {
      wrap.append(el('pre', { class: 'result-text', html: highlightJson(prettyJson({ code: err.code, message: err.message, data: err.data })) }));
    }
    return wrap;
  }

  function buildResultNodes(result) {
    const nodes = [];
    if (!result || typeof result !== 'object') {
      nodes.push(el('pre', { class: 'result-text', html: highlightJson(prettyJson(result)) }));
      return nodes;
    }
    if (result.isError) nodes.push(el('div', { class: 'result-banner' }, icon('i-alert'), 'L’outil a signalé une erreur (isError: true).'));
    const content = Array.isArray(result.content) ? result.content : [];
    for (const item of content) nodes.push(renderContentItem(item));
    if (result.structuredContent !== undefined) {
      const d = el('details', { class: 'structured' }, el('summary', { text: 'Données structurées (structuredContent)' }), el('pre', { class: 'result-text', html: highlightJson(displayJson(result.structuredContent)) }));
      if (!content.length) d.open = true;
      nodes.push(d);
    }
    if (!content.length && result.structuredContent === undefined) nodes.push(el('div', { class: 'muted small', text: '(Aucun contenu renvoyé par l’outil)' }));
    return nodes;
  }

  function renderContentItem(item) {
    if (!item || typeof item !== 'object') return el('pre', { class: 'result-text', text: String(item) });
    switch (item.type) {
      case 'text': {
        const text = String(item.text ?? '');
        const trimmed = text.trim();
        if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
          try { return el('pre', { class: 'result-text', html: highlightJson(displayJson(JSON.parse(trimmed))) }); } catch { /* texte brut */ }
        }
        return el('pre', { class: 'result-text', text: text || '(texte vide)' });
      }
      case 'image': {
        const mime = String(item.mimeType || 'image/png');
        if (!item.data || !/^image\//.test(mime)) return el('pre', { class: 'result-text', html: highlightJson(displayJson(item)) });
        const src = `data:${mime};base64,${item.data}`;
        const img = el('img', { src, alt: 'Image renvoyée par Twinmotion', loading: 'lazy' });
        img.addEventListener('click', () => openLightbox(src));
        const dl = el('button', { class: 'btn sm ghost', type: 'button' }, icon('i-download'), 'Télécharger');
        const ext = (mime.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '');
        dl.addEventListener('click', () => {
          const a = el('a', { href: src, download: `twinmotion-${Date.now()}.${ext}` });
          document.body.append(a); a.click(); a.remove();
        });
        return el('div', { class: 'result-image' }, img, el('div', { class: 'meta' }, el('span', { text: `${mime} · ${fmtBytes(Math.round(item.data.length * 0.75))}` }), dl));
      }
      case 'audio': {
        if (!item.data) break;
        return el('audio', { controls: true, src: `data:${item.mimeType || 'audio/wav'};base64,${item.data}` });
      }
      case 'resource': {
        const r = item.resource || {};
        const box = el('div', { class: 'result-resource' }, el('div', { class: 'uri', text: r.uri || '(ressource sans URI)' }), r.mimeType ? el('div', { class: 'muted', text: r.mimeType }) : null);
        if (typeof r.text === 'string') box.append(el('pre', { class: 'result-text', text: r.text }));
        else if (typeof r.blob === 'string') {
          box.append(el('div', { class: 'muted', text: `Données binaires : ${fmtBytes(Math.round(r.blob.length * 0.75))}` }));
          const dl = el('button', { class: 'btn sm ghost', type: 'button' }, icon('i-download'), 'Télécharger');
          dl.addEventListener('click', () => {
            const a = el('a', { href: `data:${r.mimeType || 'application/octet-stream'};base64,${r.blob}`, download: (r.uri || 'ressource').split('/').pop() || 'ressource' });
            document.body.append(a); a.click(); a.remove();
          });
          box.append(dl);
        }
        return box;
      }
      case 'resource_link': {
        return el('div', { class: 'result-resource' },
          el('div', { text: item.title || item.name || 'Lien de ressource' }),
          el('div', { class: 'uri', text: item.uri || '' }),
          item.description ? el('div', { class: 'muted', text: item.description }) : null);
      }
      default: break;
    }
    return el('pre', { class: 'result-text', html: highlightJson(displayJson(item)) });
  }

  function findToolForCommand(cmd, used) {
    let best = null;
    let bestScore = 0;
    for (const tool of state.tools) {
      if (used && used.has(tool.name)) continue;
      const name = tool.name.toLowerCase();
      const text = `${String(tool.title || '').toLowerCase()} ${String(tool.description || '').toLowerCase()}`;
      let score = 0;
      let nameHits = 0;
      let descHits = 0;
      cmd.terms.forEach((term, i) => {
        const w = cmd.terms.length - i;
        if (name.includes(term)) { score += 3 * w; nameHits++; } else if (text.includes(term)) { score += w; descHits++; }
      });
      if (!nameHits && descHits < 2) continue;
      if (cmd.prefer && cmd.prefer.test(tool.name)) score += 6;
      if (score > bestScore) { best = tool; bestScore = score; }
    }
    return best;
  }

  function renderQuickCommands() {
    const grid = dom.quickCommands;
    grid.textContent = '';
    if (!state.tools.length) {
      grid.append(el('div', { class: 'empty', text: state.mcp ? 'Aucun outil exposé par le serveur.' : 'Les commandes rapides apparaîtront après la connexion à Twinmotion.' }));
      return;
    }
    const used = new Set();
    for (const cmd of QUICK_COMMANDS) {
      const tool = findToolForCommand(cmd, used);
      if (tool) used.add(tool.name);
      grid.append(quickButton(cmd.label, cmd.icon, tool, false));
    }
    for (const name of state.settings.favorites) {
      const tool = state.toolByName.get(name);
      if (tool) grid.append(quickButton(tool.title || tool.name, 'i-star', tool, true));
    }
  }

  function quickButton(label, iconId, tool, fav) {
    const btn = el('button', { class: 'quick-btn' + (fav ? ' fav' : ''), type: 'button', disabled: !tool, title: tool ? `${tool.name}${tool.description ? ' — ' + tool.description : ''}` : 'Aucun outil correspondant détecté sur ce serveur' },
      el('span', { class: 'qi' }, icon(iconId)),
      el('span', { class: 'qt' }, el('span', { class: 'ql', text: label }), el('span', { class: 'qs', text: tool ? tool.name : 'aucun outil détecté' })));
    if (tool) btn.addEventListener('click', () => runQuick(tool, btn));
    return btn;
  }

  async function runQuick(tool, btn) {
    const { req } = getSchemaProps(tool);
    if (dom.rawToggle.checked) { dom.rawToggle.checked = false; toggleRaw(); }
    selectManualTool(tool);
    switchView('manual');
    if (!req.length) {
      btn.classList.add('busy');
      try { await executeManual(tool, collectArgs(false)); } finally { btn.classList.remove('busy'); }
    } else {
      toast(`« ${tool.name} » nécessite des paramètres : complétez le formulaire puis cliquez sur « Exécuter ».`, 'info', 4000);
      const first = state.formFields.find((f) => f.required);
      if (first) setTimeout(() => first.input.focus(), 50);
    }
  }

  /* =================================================================
     10. MODE CHAT IA (ANTHROPIC / OPENAI / COMPATIBLE)
     ================================================================= */
  function currentModel() {
    const s = state.settings;
    if (s.provider === 'compatible') return String(s.customModels.compatible || '').trim();
    const m = s.models[s.provider];
    if (m === '__custom__') return String(s.customModels[s.provider] || '').trim();
    return m || '';
  }

  function sanitizeSchema(schema) {
    let s;
    try { s = schema && typeof schema === 'object' ? JSON.parse(JSON.stringify(schema)) : {}; } catch { s = {}; }
    delete s.$schema;
    if (s.type !== 'object') s.type = 'object';
    if (!s.properties || typeof s.properties !== 'object') s.properties = {};
    if (s.required !== undefined && !Array.isArray(s.required)) delete s.required;
    return s;
  }

  function buildToolCatalog(tools) {
    const map = new Map();
    const list = [];
    for (const t of tools) {
      let base = String(t.name).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'tool';
      let name = base;
      let n = 2;
      while (map.has(name)) {
        const suffix = `_${n++}`;
        name = base.slice(0, 64 - suffix.length) + suffix;
      }
      map.set(name, t.name);
      let description = t.description || t.title || `Outil MCP Twinmotion « ${t.name} »`;
      if (name !== t.name) description = `[Nom MCP d’origine : ${t.name}] ${description}`;
      list.push({ name, original: t.name, description: description.slice(0, 8000), schema: sanitizeSchema(t.inputSchema) });
    }
    return { list, map };
  }

  function buildSystemPrompt() {
    const info = (state.mcp && state.mcp.serverInfo) || {};
    let s = `Tu es l'assistant de pilotage de Twinmotion 2027.1 intégré à « ${APP_NAME} ». Tu agis sur le projet ouvert dans Twinmotion uniquement au moyen des outils MCP fournis (serveur « ${info.title || info.name || 'Twinmotion'} »${info.version ? ' v' + info.version : ''}).

Règles :
- Réponds en français, de façon concise et professionnelle (vocabulaire architecture, BIM et visualisation 3D).
- Pour toute information ou action sur la scène, appelle les outils : n'invente jamais un état, une valeur ou un résultat.
- Décompose les demandes complexes et enchaîne plusieurs appels si nécessaire (lire l'état avant de modifier, vérifier après).
- Respecte strictement les schémas de paramètres des outils (unités, énumérations, formats).
- Si un outil échoue ou si la demande n'est pas réalisable avec les outils disponibles, explique-le clairement et propose une alternative.
- Termine par un court récapitulatif des actions effectuées et de leur résultat (Markdown simple : listes, gras, tableaux si utile).

Pièces jointes : l'utilisateur peut joindre des images, des PDF ou des fichiers texte. Tu les reçois directement pour les analyser, mais les outils Twinmotion ne les reçoivent pas : si une action Twinmotion a besoin d'un fichier (import, texture…), demande son chemin sur le PC ou utilise un outil qui accepte un chemin.

Date et heure locales de l'utilisateur : ${new Date().toLocaleString('fr-FR')}.`;
    if (state.mcp && state.mcp.instructions) s += `\n\nInstructions fournies par le serveur MCP :\n${state.mcp.instructions}`;
    return s;
  }

  function normalizeContent(result) {
    const content = Array.isArray(result && result.content) ? result.content.slice() : [];
    const hasText = content.some((c) => c && c.type === 'text' && String(c.text || '').trim());
    if (result && result.structuredContent !== undefined && !hasText) {
      content.push({ type: 'text', text: JSON.stringify(result.structuredContent) });
    }
    return content;
  }

  function describeContent(c) {
    if (!c || typeof c !== 'object') return String(c);
    if (c.type === 'image') return `[Image ${c.mimeType || ''} renvoyée par l’outil (${fmtBytes(Math.round(String(c.data || '').length * 0.75))}), affichée à l’utilisateur]`;
    if (c.type === 'audio') return `[Audio ${c.mimeType || ''} renvoyé par l’outil]`;
    if (c.type === 'resource') {
      const r = c.resource || {};
      if (typeof r.text === 'string') return `[Ressource ${r.uri || ''}]\n${r.text}`;
      return `[Ressource binaire ${r.uri || ''} (${r.mimeType || 'type inconnu'})]`;
    }
    if (c.type === 'resource_link') return `[Lien de ressource] ${c.name || ''} ${c.uri || ''} ${c.description || ''}`.trim();
    try { return JSON.stringify(c); } catch { return String(c); }
  }

  function contentToText(content) {
    const parts = [];
    let budget = MAX_TOOL_RESULT_CHARS;
    for (const c of content) {
      const t = c && c.type === 'text' ? String(c.text ?? '') : describeContent(c);
      parts.push(truncate(t, budget));
      budget -= t.length;
      if (budget <= 0) break;
    }
    const out = parts.join('\n\n').trim();
    return out || '(aucun contenu)';
  }

  function toAnthropicBlocks(content) {
    const blocks = [];
    let budget = MAX_TOOL_RESULT_CHARS;
    let images = 0;
    for (const c of content) {
      if (c && c.type === 'text') {
        if (budget <= 0) continue;
        const t = String(c.text ?? '');
        blocks.push({ type: 'text', text: truncate(t, budget) || '(texte vide)' });
        budget -= t.length;
      } else if (c && c.type === 'image' && c.data && LLM_IMAGE_TYPES.includes(c.mimeType) && c.data.length <= MAX_IMAGE_BASE64_CHARS && images < 4) {
        blocks.push({ type: 'image', source: { type: 'base64', media_type: c.mimeType, data: c.data } });
        images++;
      } else {
        blocks.push({ type: 'text', text: truncate(describeContent(c), 20000) || '(contenu vide)' });
      }
    }
    if (!blocks.length) blocks.push({ type: 'text', text: '(aucun contenu)' });
    return blocks;
  }

  async function llmFetch(url, init, label) {
    let res;
    try {
      res = await fetch(url, Object.assign({ cache: 'no-store', credentials: 'omit' }, init));
    } catch (err) {
      if (isAbort(err)) throw err;
      const extra = label.includes('compatible') ? ' Vérifiez l’URL de base et que le serveur autorise CORS (ex. variable OLLAMA_ORIGINS=* pour Ollama).' : ' Vérifiez votre connexion internet.';
      throw new Error(`${label} : impossible de joindre l’API (${err.message}).${extra}`);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* non JSON */ }
    if (!res.ok) {
      const msg = (data && data.error && (data.error.message || data.error.type)) || (data && data.message) || truncate(text, 400) || res.statusText;
      let hint = '';
      if (res.status === 401) hint = ' → Clé API invalide ou expirée.';
      else if (res.status === 403) hint = ' → Accès refusé (droits du compte ou de l’organisation).';
      else if (res.status === 404) hint = ' → Modèle ou URL introuvable : vérifiez l’identifiant du modèle.';
      else if (res.status === 429) hint = ' → Limite de débit ou de crédit atteinte : réessayez plus tard.';
      else if (res.status >= 500) hint = ' → Erreur temporaire du fournisseur.';
      addLog({ dir: 'err', method: `LLM ← ${label}`, note: `HTTP ${res.status}`, payload: data || text });
      throw new Error(`${label} — HTTP ${res.status} : ${msg}${hint}`);
    }
    if (!data) throw new Error(`${label} : réponse illisible.`);
    return data;
  }

  async function anthropicTurn(ctx) {
    const body = { model: ctx.model, max_tokens: ctx.maxTokens, system: ctx.system, messages: chat.history };
    if (ctx.catalog.list.length) body.tools = ctx.catalog.list.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }));
    addLog({ dir: 'info', method: 'LLM → Anthropic', note: ctx.model, payload: { model: ctx.model, messages: chat.history.length, tools: ctx.catalog.list.length } });
    const t0 = performance.now();
    const data = await llmFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': ctx.key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify(body),
      signal: ctx.signal
    }, 'Anthropic');
    const content = Array.isArray(data.content) ? data.content : [];
    addLog({ dir: 'info', method: 'LLM ← Anthropic', ms: performance.now() - t0, payload: { stop_reason: data.stop_reason, usage: data.usage, content: content.map((b) => (b.type === 'text' ? { type: 'text', chars: b.text.length } : b)) } });
    chat.history.push({ role: 'assistant', content: content.length ? content : [{ type: 'text', text: '(réponse vide)' }] });
    const text = content.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n').trim();
    const toolCalls = content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input && typeof b.input === 'object' ? b.input : {} }));
    if (data.stop_reason === 'max_tokens' && !toolCalls.length) appendNotice('Réponse tronquée : limite de tokens atteinte (augmentez « Tokens max. »).');
    return { text, toolCalls, usage: { input: data.usage && data.usage.input_tokens, output: data.usage && data.usage.output_tokens } };
  }

  async function openaiTurn(ctx) {
    const isOpenAI = ctx.provider === 'openai';
    const base = isOpenAI ? 'https://api.openai.com/v1' : String(state.settings.compatibleBaseUrl || '').trim().replace(/\/+$/, '');
    if (!base) throw new Error('Renseignez l’URL de base de l’API compatible OpenAI.');
    const label = isOpenAI ? 'OpenAI' : 'API compatible OpenAI';
    const body = { model: ctx.model, messages: [{ role: 'system', content: ctx.system }, ...chat.history] };
    if (ctx.catalog.list.length) body.tools = ctx.catalog.list.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
    if (isOpenAI) body.max_completion_tokens = ctx.maxTokens;
    else body.max_tokens = ctx.maxTokens;
    const headers = { 'Content-Type': 'application/json' };
    if (ctx.key) headers.Authorization = `Bearer ${ctx.key}`;
    addLog({ dir: 'info', method: `LLM → ${label}`, note: ctx.model, payload: { model: ctx.model, messages: body.messages.length, tools: ctx.catalog.list.length, endpoint: `${base}/chat/completions` } });
    const t0 = performance.now();
    const data = await llmFetch(`${base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body), signal: ctx.signal }, label);
    const choice = (data.choices && data.choices[0]) || {};
    const msg = choice.message || {};
    addLog({ dir: 'info', method: `LLM ← ${label}`, ms: performance.now() - t0, payload: { finish_reason: choice.finish_reason, usage: data.usage, tool_calls: msg.tool_calls } });

    const rawCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    const calls = rawCalls.map((tc, i) => {
      const fn = tc.function || {};
      const id = tc.id || `call_${Date.now().toString(36)}_${i}`;
      let args = {};
      let parseError = null;
      if (typeof fn.arguments === 'string' && fn.arguments.trim()) {
        try { args = JSON.parse(fn.arguments); } catch (err) { parseError = err.message; }
      } else if (fn.arguments && typeof fn.arguments === 'object') args = fn.arguments;
      if (!parseError && (!args || typeof args !== 'object' || Array.isArray(args))) { args = {}; }
      return { id, name: fn.name, args, parseError, rawArgs: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments || {}) };
    });
    const text = typeof msg.content === 'string' ? msg.content.trim() : Array.isArray(msg.content) ? msg.content.map((p) => p.text || '').join('').trim() : '';
    const assistant = { role: 'assistant', content: text || (calls.length ? null : '') };
    if (calls.length) assistant.tool_calls = calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.rawArgs || '{}' } }));
    chat.history.push(assistant);
    if (choice.finish_reason === 'length' && !calls.length) appendNotice('Réponse tronquée : limite de tokens atteinte (augmentez « Tokens max. »).');
    return { text, toolCalls: calls, usage: { input: data.usage && data.usage.prompt_tokens, output: data.usage && data.usage.completion_tokens } };
  }

  function pushToolResults(provider, results) {
    if (!results.length) return;
    if (provider === 'anthropic') {
      chat.history.push({
        role: 'user',
        content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.call.id, content: toAnthropicBlocks(r.content), is_error: !!r.isError }))
      });
      return;
    }
    const images = [];
    for (const r of results) {
      chat.history.push({ role: 'tool', tool_call_id: r.call.id, content: (r.isError ? '[ERREUR] ' : '') + contentToText(r.content) });
      if (provider === 'openai') {
        for (const c of r.content) {
          if (c && c.type === 'image' && c.data && LLM_IMAGE_TYPES.includes(c.mimeType) && c.data.length <= MAX_IMAGE_BASE64_CHARS) images.push({ tool: r.call.name, url: `data:${c.mimeType};base64,${c.data}` });
        }
      }
    }
    if (images.length) {
      const names = Array.from(new Set(images.map((i) => i.tool))).join(', ');
      chat.history.push({ role: 'user', content: [{ type: 'text', text: `Image(s) renvoyée(s) par l’outil ${names} (transmises automatiquement par le client) :` }, ...images.slice(0, 4).map((i) => ({ type: 'image_url', image_url: { url: i.url } }))] });
    }
  }

  async function executeChatTool(call, catalog, signal) {
    const original = catalog.map.get(call.name);
    const card = createToolCard(call, original);
    if (!original) {
      card.finishError(new Error(`Outil inconnu « ${call.name} »`), 0);
      return { call, isError: true, content: [{ type: 'text', text: `Outil inconnu : ${call.name}. Outils disponibles : ${catalog.list.map((t) => t.name).join(', ')}` }] };
    }
    if (call.parseError) {
      card.finishError(new Error(`Arguments JSON invalides : ${call.parseError}`), 0);
      return { call, isError: true, content: [{ type: 'text', text: `Arguments JSON invalides (${call.parseError}). Renvoie des arguments JSON valides.` }] };
    }
    if (state.settings.confirmTools) {
      const ok = await card.askConfirm(signal);
      if (signal.aborted) {
        card.finishError(new Error('Annulé par l’utilisateur'), 0);
        throw new DOMException('Annulé', 'AbortError');
      }
      if (!ok) {
        card.finishRefused();
        return { call, isError: true, content: [{ type: 'text', text: 'L’utilisateur a refusé l’exécution de cet appel d’outil.' }] };
      }
    }
    card.running();
    const t0 = performance.now();
    try {
      if (!state.mcp) throw new Error('La connexion MCP est fermée.');
      const result = await state.mcp.callTool(original, call.args, { signal, onProgress: (p) => card.progress(p) });
      card.finish(result, performance.now() - t0);
      return { call, isError: !!(result && result.isError), content: normalizeContent(result) };
    } catch (err) {
      if (isAbort(err)) { card.finishError(new Error('Annulé'), performance.now() - t0); throw err; }
      card.finishError(err, performance.now() - t0);
      return { call, isError: true, content: [{ type: 'text', text: `Échec de l’appel MCP « ${original} » : ${err.message}` }] };
    }
  }

  function createToolCard(call, original) {
    const spinnerSlot = el('span', { class: 'spinner' });
    const status = el('span', { class: 'tc-status', text: 'En attente' });
    const time = el('span', { class: 'tc-time' });
    const summary = el('summary', null, spinnerSlot, icon('i-wrench'), el('span', { class: 'tc-name', text: original || call.name }), status, time, icon('i-chevron', 'chevron'));
    const resultBox = el('div', { class: 'tc-result' });
    const body = el('div', { class: 'tc-body' },
      el('div', { class: 'tc-section-title', text: 'Arguments' }),
      el('pre', { class: 'result-text', html: highlightJson(displayJson(call.args)) }),
      resultBox);
    const details = el('details', { class: 'tool-call wait' }, summary, body);
    const progressSlot = el('div');
    const wrapper = el('div', { class: 'msg tool' }, details, progressSlot);
    appendChatNode(wrapper);

    const setIcon = (id) => {
      const svg = icon(id);
      svg.style.color = 'var(--c)';
      spinnerSlot.replaceWith(svg);
    };
    let progressUI = null;

    return {
      running() {
        details.className = 'tool-call';
        status.textContent = 'En cours…';
      },
      progress(p) {
        if (!progressUI) { progressUI = createProgressUI(); progressSlot.append(progressUI.node); }
        progressUI.update(p);
        scrollChatToBottom();
      },
      finish(result, ms) {
        const isErr = !!(result && result.isError);
        details.className = 'tool-call ' + (isErr ? 'err' : 'ok');
        status.textContent = isErr ? 'Erreur outil' : 'Terminé';
        time.textContent = fmtDuration(ms);
        setIcon(isErr ? 'i-alert' : 'i-check');
        progressSlot.textContent = '';
        resultBox.append(el('div', { class: 'tc-section-title', text: 'Résultat' }), ...buildResultNodes(result));
        const hasImage = Array.isArray(result && result.content) && result.content.some((c) => c && c.type === 'image');
        if (hasImage || isErr) details.open = true;
        scrollChatToBottom();
      },
      finishError(err, ms) {
        details.className = 'tool-call err';
        status.textContent = 'Échec';
        time.textContent = ms ? fmtDuration(ms) : '';
        if (spinnerSlot.isConnected) setIcon('i-alert');
        progressSlot.textContent = '';
        resultBox.append(el('div', { class: 'tc-section-title', text: 'Erreur' }), buildErrorNode(err));
        details.open = true;
        scrollChatToBottom();
      },
      finishRefused() {
        details.className = 'tool-call err';
        status.textContent = 'Refusé';
        if (spinnerSlot.isConnected) setIcon('i-x');
      },
      askConfirm(signal) {
        details.open = true;
        status.textContent = 'Confirmation requise';
        return new Promise((resolve) => {
          const yes = el('button', { class: 'btn sm ok', type: 'button' }, icon('i-play'), 'Exécuter');
          const no = el('button', { class: 'btn sm danger', type: 'button' }, icon('i-x'), 'Refuser');
          const bar = el('div', { class: 'tc-confirm' }, el('span', { text: 'Exécuter cet outil sur Twinmotion ?' }), yes, no);
          details.append(bar);
          const done = (v) => { bar.remove(); signal.removeEventListener('abort', onAbort); resolve(v); };
          const onAbort = () => done(false);
          signal.addEventListener('abort', onAbort, { once: true });
          yes.addEventListener('click', () => done(true));
          no.addEventListener('click', () => done(false));
          scrollChatToBottom();
          yes.focus();
        });
      }
    };
  }

  /* ---------- Pièces jointes (images, PDF, fichiers texte) ---------- */
  const attachments = [];
  let attachSeq = 0;
  let attachPending = 0;

  function fileExtension(name) {
    const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  }

  function readAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('lecture du fichier impossible'));
      r.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('format d’image non pris en charge par le navigateur'));
      img.src = src;
    });
  }

  async function prepareImage(file) {
    const original = await readAsDataURL(file);
    const img = await loadImage(original);
    let mime = LLM_IMAGE_TYPES.includes(file.type) ? file.type : '';
    let dataUrl = original;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const tooLarge = Math.max(w, h) > ATTACH_IMAGE_MAX_SIDE || original.length > ATTACH_IMAGE_MAX_B64;
    let note = '';
    if (!mime || tooLarge) {
      // Conversion / réduction via canvas : PNG conservé si possible, sinon JPEG, puis réduction progressive.
      let scale = Math.min(1, ATTACH_IMAGE_MAX_SIDE / Math.max(w, h));
      let usePng = mime === 'image/png';
      let outW = w;
      let outH = h;
      for (let attempt = 0; attempt < 8; attempt++) {
        const canvas = document.createElement('canvas');
        canvas.width = outW = Math.max(1, Math.round(w * scale));
        canvas.height = outH = Math.max(1, Math.round(h * scale));
        const g = canvas.getContext('2d');
        const outMime = usePng ? 'image/png' : 'image/jpeg';
        if (!usePng) { g.fillStyle = '#ffffff'; g.fillRect(0, 0, canvas.width, canvas.height); }
        g.drawImage(img, 0, 0, canvas.width, canvas.height);
        dataUrl = canvas.toDataURL(outMime, 0.88);
        mime = outMime;
        if (dataUrl.length <= ATTACH_IMAGE_MAX_B64) break;
        if (usePng) usePng = false; else scale *= 0.8;
      }
      note = outW !== w ? `réduite ${outW}×${outH}` : (mime !== file.type ? `convertie ${mime.split('/')[1].toUpperCase()}` : `${w}×${h}`);
      if (dataUrl.length > ATTACH_IMAGE_MAX_B64) throw new Error('image trop lourde même après réduction');
    }
    const data = dataUrl.slice(dataUrl.indexOf(',') + 1);
    return { kind: 'image', mime, data, preview: dataUrl, bytes: Math.round(data.length * 0.75), note: note || `${w}×${h}` };
  }

  async function prepareAttachment(file) {
    if (file.size > ATTACH_MAX_FILE_BYTES) throw new Error(`fichier trop volumineux (${fmtBytes(file.size)}, 20 Mo max.)`);
    const ext = fileExtension(file.name);
    const type = String(file.type || '').toLowerCase();
    const base = { id: ++attachSeq, name: file.name || 'fichier', ext };
    if (type.startsWith('image/') && type !== 'image/svg+xml') {
      return Object.assign(base, await prepareImage(file));
    }
    if (type === 'application/pdf' || ext === 'pdf') {
      const dataUrl = await readAsDataURL(file);
      const data = dataUrl.slice(dataUrl.indexOf(',') + 1);
      return Object.assign(base, { kind: 'pdf', mime: 'application/pdf', data, bytes: Math.round(data.length * 0.75), note: 'PDF' });
    }
    const looksText = type.startsWith('text/') || /json|xml|javascript|yaml|csv|x-sh|sql/.test(type) || TEXT_EXTENSIONS.includes(ext);
    if (looksText) {
      let text = await file.text();
      if (/\u0000/.test(text.slice(0, 4000))) throw new Error('fichier binaire non pris en charge');
      let note = `${text.split('\n').length} lignes`;
      if (text.length > ATTACH_MAX_TEXT_CHARS) {
        note = `tronqué à ${ATTACH_MAX_TEXT_CHARS.toLocaleString('fr-FR')} caractères`;
        text = text.slice(0, ATTACH_MAX_TEXT_CHARS) + `\n… [fichier tronqué : ${text.length} caractères au total]`;
      }
      return Object.assign(base, { kind: 'text', mime: type || 'text/plain', text, bytes: text.length, note });
    }
    throw new Error('type non pris en charge (images, PDF ou fichiers texte uniquement)');
  }

  async function addAttachments(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    for (const file of files) {
      if (attachments.length + attachPending >= ATTACH_MAX_FILES) {
        toast(`${ATTACH_MAX_FILES} pièces jointes maximum par message.`, 'warn');
        break;
      }
      attachPending++;
      renderAttachments();
      try {
        const att = await prepareAttachment(file);
        if (att.kind === 'image' && /^image\.(png|jpe?g|gif|webp)$/i.test(att.name)) {
          att.name = `capture-${fmtClock(new Date()).slice(0, 8).replace(/:/g, '')}.${att.mime.split('/')[1].replace('jpeg', 'jpg')}`;
        }
        const total = attachments.reduce((n, a) => n + (a.kind === 'text' ? a.bytes : a.data.length), 0) + (att.kind === 'text' ? att.bytes : att.data.length);
        if (total > ATTACH_MAX_TOTAL_BYTES) throw new Error('taille totale des pièces jointes trop importante pour un seul message');
        attachments.push(att);
      } catch (err) {
        toast(`${file.name || 'Fichier'} : ${err.message}`, 'error', 6000);
      } finally {
        attachPending--;
        renderAttachments();
      }
    }
    dom.chatInput.focus();
  }

  function removeAttachment(id) {
    const i = attachments.findIndex((a) => a.id === id);
    if (i >= 0) attachments.splice(i, 1);
    renderAttachments();
  }

  function clearAttachments() {
    attachments.length = 0;
    renderAttachments();
  }

  function attachmentChip(att, removable) {
    const visual = att.kind === 'image'
      ? el('img', { class: 'attach-thumb', src: att.preview, alt: '' })
      : el('span', { class: 'attach-icon' + (att.kind === 'pdf' ? ' pdf' : ''), text: (att.ext || att.kind).slice(0, 4) });
    const chip = el('div', { class: 'attach-item', title: att.name },
      visual,
      el('span', { class: 'attach-meta' },
        el('span', { class: 'attach-name', text: att.name }),
        el('span', { class: 'attach-size', text: `${fmtBytes(att.bytes)} · ${att.note}` })));
    if (att.kind === 'image') visual.addEventListener('click', () => openLightbox(att.preview));
    if (removable) {
      const rm = el('button', { class: 'icon-btn attach-remove', type: 'button', title: 'Retirer', 'aria-label': `Retirer ${att.name}` }, icon('i-x'));
      rm.addEventListener('click', () => removeAttachment(att.id));
      chip.append(rm);
    }
    return chip;
  }

  function renderAttachments() {
    const box = dom.attachList;
    box.textContent = '';
    for (const att of attachments) box.append(attachmentChip(att, true));
    for (let i = 0; i < attachPending; i++) {
      box.append(el('div', { class: 'attach-item loading' }, el('span', { class: 'attach-icon' }, el('span', { class: 'spinner' })), el('span', { class: 'attach-meta' }, el('span', { class: 'attach-name', text: 'Préparation…' }))));
    }
    box.hidden = !box.children.length;
  }

  /** Construit le contenu « utilisateur » au format du fournisseur (texte + pièces jointes). */
  function buildUserContent(provider, text, files) {
    if (!files.length) return text;
    const prompt = text || (files.length > 1 ? 'Voici des fichiers joints.' : 'Voici un fichier joint.');
    const textFiles = files.filter((f) => f.kind === 'text').map((f) => `Contenu du fichier joint « ${f.name} » :\n\n${f.text}`);
    if (provider === 'anthropic') {
      const blocks = [];
      for (const f of files) {
        if (f.kind === 'image') blocks.push({ type: 'image', source: { type: 'base64', media_type: f.mime, data: f.data } });
        else if (f.kind === 'pdf') blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.data }, title: f.name });
      }
      for (const t of textFiles) blocks.push({ type: 'text', text: t });
      blocks.push({ type: 'text', text: prompt });
      return blocks;
    }
    const parts = [];
    for (const f of files) {
      if (f.kind === 'image') parts.push({ type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.data}` } });
      else if (f.kind === 'pdf') parts.push({ type: 'file', file: { filename: f.name, file_data: `data:application/pdf;base64,${f.data}` } });
    }
    for (const t of textFiles) parts.push({ type: 'text', text: t });
    parts.push({ type: 'text', text: prompt });
    return parts;
  }

  /* ---------- Rendu des messages ---------- */
  function scrollChatToBottom(force) {
    const box = dom.chatScroll;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
    if (force || near) box.scrollTop = box.scrollHeight;
  }

  function appendChatNode(node) {
    dom.chatEmpty.hidden = true;
    dom.chatMessages.append(node);
    if (typing.node && typing.node.isConnected) dom.chatMessages.append(typing.node);
    scrollChatToBottom(true);
  }

  function appendUserMessage(text, files) {
    const node = el('div', { class: 'msg user' }, el('div', { class: 'msg-label', text: 'Vous' }));
    if (files && files.length) {
      const row = el('div', { class: 'msg-attachments' });
      for (const f of files) {
        if (f.kind === 'image') {
          const img = el('img', { src: f.preview, alt: f.name, title: f.name });
          img.addEventListener('click', () => openLightbox(f.preview));
          row.append(img);
        } else row.append(attachmentChip(f, false));
      }
      node.append(row);
    }
    if (text) node.append(el('div', { class: 'bubble', text }));
    appendChatNode(node);
  }

  function appendAssistantMessage(text, usage, model) {
    const bubble = el('div', { class: 'bubble md', html: renderMarkdown(text) });
    bubble.querySelectorAll('a').forEach((a) => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
    const copy = el('button', { class: 'icon-btn', type: 'button', title: 'Copier la réponse', 'aria-label': 'Copier la réponse' }, icon('i-copy'));
    copy.addEventListener('click', () => copyText(text));
    const tokens = usage && (usage.input || usage.output) ? `${usage.input ?? '?'} → ${usage.output ?? '?'} tokens` : '';
    appendChatNode(el('div', { class: 'msg assistant' },
      el('div', { class: 'msg-label' }, icon('i-cube'), 'Assistant Twinmotion'),
      bubble,
      el('div', { class: 'msg-foot' }, el('span', { text: model }), tokens ? el('span', { text: tokens }) : null, copy)));
  }

  function appendNotice(text) {
    appendChatNode(el('div', { class: 'msg notice' }, el('span', { class: 'notice-line' }, icon('i-info'), text)));
  }

  function appendErrorMessage(text, action) {
    const bubble = el('div', { class: 'bubble' }, el('div', { text }));
    if (action) {
      const btn = el('button', { class: 'btn sm', type: 'button' }, action.label);
      btn.addEventListener('click', action.run);
      bubble.append(btn);
    }
    appendChatNode(el('div', { class: 'msg error' }, el('div', { class: 'msg-label' }, icon('i-alert'), 'Erreur'), bubble));
  }

  const typing = {
    node: null,
    show() {
      if (!this.node) this.node = el('div', { class: 'msg assistant' }, el('div', { class: 'msg-label' }, icon('i-cube'), 'Assistant Twinmotion'), el('div', { class: 'bubble' }, el('span', { class: 'typing' }, el('span'), el('span'), el('span'))));
      dom.chatMessages.append(this.node);
      scrollChatToBottom(true);
    },
    hide() { if (this.node) this.node.remove(); }
  };

  function setChatBusy(busy) {
    chat.busy = busy;
    dom.btnSend.hidden = busy;
    dom.btnStop.hidden = !busy;
    dom.chatInput.placeholder = busy ? 'L’assistant travaille… (vous pouvez préparer votre prochain message)' : 'Ex. : Mets la météo sur pluie légère à 18h et fais un bilan de la scène… (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)';
  }

  function focusKeyField() {
    openSidebar();
    dom.llmKey.focus();
  }

  async function sendChat(textArg) {
    const text = String(textArg !== undefined ? textArg : dom.chatInput.value).trim();
    if (chat.busy) return;
    if (attachPending) { toast('Pièces jointes en cours de préparation, patientez une seconde…', 'info', 2500); return; }
    const files = attachments.slice();
    if (!text && !files.length) return;
    const provider = state.settings.provider;
    const model = currentModel();
    const key = getApiKey(provider);

    if (!model) {
      toast('Indiquez l’identifiant du modèle dans le panneau « Assistant IA ».', 'warn');
      openSidebar();
      (dom.customModelField.hidden ? dom.llmModel : dom.llmCustomModel).focus();
      return;
    }
    if (!key && provider !== 'compatible') {
      appendErrorMessage(`Aucune clé API ${PROVIDERS[provider].label} enregistrée. Renseignez-la dans le panneau « Assistant IA » (elle reste dans ce navigateur). Sans clé, utilisez l’onglet « Manuel ».`, { label: 'Renseigner la clé', run: focusKeyField });
      return;
    }
    if (provider === 'compatible' && files.some((f) => f.kind === 'pdf')) {
      toast('Les PDF ne passent pas par une API compatible OpenAI : retirez-les ou utilisez Claude / OpenAI.', 'warn', 6000);
      return;
    }
    if (!state.mcp) {
      appendErrorMessage('Non connecté à Twinmotion : le mode chat a besoin de la liste des outils MCP. Cliquez sur « Tester la connexion ».', { label: 'Tester la connexion', run: () => connect() });
      return;
    }
    if (chat.provider && chat.provider !== provider && chat.history.length) {
      chat.history = [];
      appendNotice('Fournisseur changé : nouvelle conversation (historique non transférable entre fournisseurs).');
    }
    chat.provider = provider;
    if (textArg === undefined) { dom.chatInput.value = ''; autoResizeInput(); }

    appendUserMessage(text, files);
    chat.history.push({ role: 'user', content: buildUserContent(provider, text, files) });
    clearAttachments();
    const userIndex = chat.history.length - 1;
    let turnsDone = 0;

    setChatBusy(true);
    const controller = new AbortController();
    chat.controller = controller;
    const ctx = {
      provider, model, key,
      system: buildSystemPrompt(),
      catalog: buildToolCatalog(state.tools),
      signal: controller.signal,
      maxTokens: clamp(state.settings.maxTokens, 256, 64000, 4096)
    };
    const maxIter = clamp(state.settings.maxIterations, 1, 50, 15);
    let finished = false;

    try {
      for (let iter = 0; iter < maxIter; iter++) {
        typing.show();
        const turn = provider === 'anthropic' ? await anthropicTurn(ctx) : await openaiTurn(ctx);
        typing.hide();
        turnsDone++;
        if (turn.text) appendAssistantMessage(turn.text, turn.usage, model);
        if (!turn.toolCalls.length) {
          if (!turn.text) appendNotice('Le modèle n’a renvoyé aucun texte.');
          finished = true;
          break;
        }
        const results = [];
        try {
          for (const call of turn.toolCalls) {
            if (controller.signal.aborted) break;
            results.push(await executeChatTool(call, ctx.catalog, controller.signal));
          }
        } finally {
          for (let i = results.length; i < turn.toolCalls.length; i++) {
            results.push({ call: turn.toolCalls[i], isError: true, content: [{ type: 'text', text: 'Appel non exécuté : interrompu par l’utilisateur.' }] });
          }
          pushToolResults(provider, results);
        }
        if (controller.signal.aborted) throw new DOMException('Annulé', 'AbortError');
      }
      if (!finished) appendNotice(`Limite de ${maxIter} itérations atteinte : l’assistant a été arrêté. Augmentez « Itérations max. » si nécessaire.`);
    } catch (err) {
      typing.hide();
      if (isAbort(err)) appendNotice('Génération interrompue.');
      else appendErrorMessage(err && err.message ? err.message : String(err));
      // Si aucun tour n'a abouti, on retire la question de l'historique pour pouvoir la renvoyer proprement.
      if (turnsDone === 0 && chat.history.length === userIndex + 1) {
        chat.history.pop();
        // On remet la demande et ses pièces jointes dans la zone de saisie pour pouvoir la renvoyer.
        if (!dom.chatInput.value.trim() && textArg === undefined) { dom.chatInput.value = text; autoResizeInput(); }
        if (!attachments.length && files.length) { attachments.push(...files); renderAttachments(); }
      }
    } finally {
      typing.hide();
      setChatBusy(false);
      chat.controller = null;
      dom.chatInput.focus();
    }
  }

  function stopChat() {
    if (chat.controller) chat.controller.abort();
  }

  function newChat() {
    if (chat.busy) stopChat();
    chat.history = [];
    chat.provider = null;
    dom.chatMessages.textContent = '';
    dom.chatEmpty.hidden = false;
    dom.chatInput.focus();
  }

  function autoResizeInput() {
    const ta = dom.chatInput;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight + 2, 220)}px`;
  }

  function renderSuggestions() {
    dom.suggestions.textContent = '';
    for (const s of SUGGESTIONS) {
      const chip = el('button', { class: 'chip', type: 'button' }, icon(s.icon), el('span', { text: s.text }));
      chip.addEventListener('click', () => sendChat(s.text));
      dom.suggestions.append(chip);
    }
  }

  function updateChatMeta() {
    if (!dom.chatMeta) return;
    const p = state.settings.provider;
    const model = currentModel() || '(modèle non défini)';
    const hasKey = p === 'compatible' || !!getApiKey(p);
    dom.chatMeta.textContent = '';
    dom.chatMeta.append(
      el('span', { class: 'model', text: model }),
      el('span', { text: '·' }),
      el('span', { text: state.mcp ? `${state.tools.length} outil(s)` : 'non connecté' })
    );
    if (!hasKey) dom.chatMeta.append(el('span', { text: '·' }), el('span', { class: 'badge err', text: 'clé API manquante' }));
  }

  /* ---------- Panneau fournisseur IA ---------- */
  function renderProviderUI() {
    const s = state.settings;
    const p = s.provider;
    const def = PROVIDERS[p];
    dom.llmProvider.value = p;
    dom.baseUrlField.hidden = p !== 'compatible';
    dom.llmBaseUrl.value = s.compatibleBaseUrl || '';
    dom.llmKey.placeholder = def.keyPlaceholder;
    dom.llmKey.value = getApiKey(p);
    const modelField = dom.llmModel.closest('.field');
    dom.llmModel.textContent = '';
    if (p === 'compatible') {
      modelField.hidden = true;
      dom.customModelField.hidden = false;
      dom.llmCustomModel.value = s.customModels.compatible || '';
      dom.llmCustomModel.placeholder = 'ex. llama3.1, qwen2.5, mistral-small…';
    } else {
      modelField.hidden = false;
      for (const [id, label] of def.models) dom.llmModel.append(el('option', { value: id, text: `${label}  ·  ${id}` }));
      dom.llmModel.append(el('option', { value: '__custom__', text: 'Autre modèle…' }));
      let current = s.models[p];
      if (current !== '__custom__' && !def.models.some(([id]) => id === current)) {
        s.customModels[p] = current || '';
        current = '__custom__';
        s.models[p] = current;
      }
      dom.llmModel.value = current;
      dom.customModelField.hidden = current !== '__custom__';
      dom.llmCustomModel.value = s.customModels[p] || '';
      dom.llmCustomModel.placeholder = p === 'anthropic' ? 'ex. claude-sonnet-5-5' : 'ex. gpt-5';
    }
    updateChatMeta();
  }

  /* =================================================================
     11. AIDE CORS : DIAGNOSTIC, PROXY POWERSHELL, VERSION LOCALE
     ================================================================= */
  function rememberProxyTarget(url) {
    try {
      const u = new URL(url);
      const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
      if (isLocalHost(u.hostname) && port === Number(state.settings.proxyPort)) return; // c'est déjà l'URL du proxy
      state.settings.proxyTarget = url;
    } catch { /* ignoré */ }
  }

  function proxyInfo() {
    const port = clamp(state.settings.proxyPort, 1024, 65535, 8101);
    let target;
    try { target = new URL(state.settings.proxyTarget || DEFAULT_MCP_URL); } catch { target = new URL(DEFAULT_MCP_URL); }
    return {
      port,
      targetOrigin: target.origin,
      targetUrl: target.href,
      proxyUrl: `http://localhost:${port}${target.pathname}${target.search}`
    };
  }

  function buildPowerShellScript(port, targetOrigin) {
    return `# =====================================================================
#  Mini-proxy CORS local pour le serveur MCP de Twinmotion
#  Genere par ${APP_NAME} ${APP_VERSION} - natif Windows, rien a installer.
#
#  Navigateur  ->  http://localhost:${port}  ->  ${targetOrigin}
#  Ajoute : Access-Control-Allow-Origin: *, Access-Control-Expose-Headers
#           (Mcp-Session-Id), Access-Control-Allow-Private-Network: true
#  Gere les reponses JSON et les flux SSE (text/event-stream).
#  Arret : Ctrl+C (ou fermez la fenetre).
# =====================================================================
$ListenPort = ${port}
$Target     = '${targetOrigin}'

function Start-TwinmotionMcpProxy {
  param([int]$Port, [string]$TargetBase)
  $TargetBase = $TargetBase.TrimEnd('/')
  $listener = New-Object System.Net.HttpListener
  $listener.Prefixes.Add("http://localhost:$Port/")
  try { $listener.Start() } catch {
    Write-Host "Impossible d'ecouter sur le port $Port : $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Essayez un autre port, ou relancez PowerShell en administrateur." -ForegroundColor Yellow
    return
  }
  Write-Host ""
  Write-Host "  Proxy MCP actif : http://localhost:$Port  ->  $TargetBase" -ForegroundColor Green
  Write-Host "  URL a utiliser dans l'application : http://localhost:$Port/mcp" -ForegroundColor Cyan
  Write-Host "  Ctrl+C pour arreter." -ForegroundColor DarkGray
  Write-Host ""
  $forwarded = @('Accept', 'Mcp-Session-Id', 'MCP-Protocol-Version', 'Last-Event-ID', 'Authorization')
  try {
    while ($listener.IsListening) {
      $pending = $listener.GetContextAsync()
      while (-not $pending.AsyncWaitHandle.WaitOne(250)) { }
      $ctx = $pending.GetAwaiter().GetResult()
      $req = $ctx.Request
      $res = $ctx.Response
      try {
        $allowHeaders = $req.Headers['Access-Control-Request-Headers']
        if (-not $allowHeaders) { $allowHeaders = 'Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID' }
        $res.AddHeader('Access-Control-Allow-Origin', '*')
        $res.AddHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
        $res.AddHeader('Access-Control-Allow-Headers', $allowHeaders)
        $res.AddHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version')
        $res.AddHeader('Access-Control-Allow-Private-Network', 'true')
        $res.AddHeader('Access-Control-Max-Age', '600')
        if ($req.HttpMethod -eq 'OPTIONS') {
          $res.StatusCode = 204
          continue
        }
        $fwd = [System.Net.HttpWebRequest]::Create($TargetBase + $req.RawUrl)
        $fwd.Method = $req.HttpMethod
        $fwd.Proxy = $null
        $fwd.AllowAutoRedirect = $false
        $fwd.Timeout = 3600000
        $fwd.ReadWriteTimeout = 3600000
        foreach ($h in $forwarded) {
          $v = $req.Headers[$h]
          if ($v) { if ($h -eq 'Accept') { $fwd.Accept = $v } else { $fwd.Headers[$h] = $v } }
        }
        if ($req.HasEntityBody) {
          $buffer = New-Object System.IO.MemoryStream
          $req.InputStream.CopyTo($buffer)
          $bytes = $buffer.ToArray()
          if ($req.ContentType) { $fwd.ContentType = $req.ContentType }
          $fwd.ContentLength = $bytes.Length
          $upload = $fwd.GetRequestStream()
          $upload.Write($bytes, 0, $bytes.Length)
          $upload.Close()
        }
        $up = $null
        try { $up = $fwd.GetResponse() } catch {
          $ex = $_.Exception
          while ($ex -and -not ($ex -is [System.Net.WebException])) { $ex = $ex.InnerException }
          if ($ex -and $ex.Response) { $up = $ex.Response } else { throw }
        }
        $res.StatusCode = [int]$up.StatusCode
        if ($up.ContentType) { $res.ContentType = $up.ContentType }
        foreach ($h in @('Mcp-Session-Id', 'MCP-Protocol-Version')) {
          $v = $up.Headers[$h]
          if ($v) { $res.AddHeader($h, $v) }
        }
        $res.SendChunked = $true
        $stream = $up.GetResponseStream()
        $chunk = New-Object byte[] 16384
        while (($n = $stream.Read($chunk, 0, $chunk.Length)) -gt 0) {
          $res.OutputStream.Write($chunk, 0, $n)
          $res.OutputStream.Flush()
        }
        $stream.Close()
        $up.Close()
        Write-Host ("{0}  {1,-7} {2}  ->  {3}" -f (Get-Date -Format 'HH:mm:ss'), $req.HttpMethod, $req.RawUrl, $res.StatusCode)
      } catch {
        Write-Host ("{0}  ERREUR {1} : {2}" -f (Get-Date -Format 'HH:mm:ss'), $req.RawUrl, $_.Exception.Message) -ForegroundColor Red
        try {
          $res.StatusCode = 502
          $res.ContentType = 'text/plain; charset=utf-8'
          $msg = [System.Text.Encoding]::UTF8.GetBytes("Proxy : Twinmotion injoignable sur $TargetBase ($($_.Exception.Message))")
          $res.OutputStream.Write($msg, 0, $msg.Length)
        } catch { }
      } finally {
        try { $res.Close() } catch { }
      }
    }
  } finally {
    $listener.Stop()
    $listener.Close()
    Write-Host "Proxy arrete." -ForegroundColor Yellow
  }
}

Start-TwinmotionMcpProxy -Port $ListenPort -TargetBase $Target
`;
  }

  function updateProxyScript() {
    const info = proxyInfo();
    dom.proxyPort.value = String(info.port);
    dom.proxyTarget.value = info.targetUrl;
    dom.proxyUrlLabel.textContent = info.proxyUrl;
    dom.psScript.textContent = buildPowerShellScript(info.port, info.targetOrigin);
  }

  function useProxy() {
    const info = proxyInfo();
    dom.mcpUrl.value = info.proxyUrl;
    state.settings.mcpUrl = info.proxyUrl;
    saveSettings();
    closeHelp();
    openSidebar();
    toast(`URL remplacée par ${info.proxyUrl}. Lancez le script PowerShell puis cliquez sur « Tester la connexion ».`, 'info', 6000);
    dom.btnConnect.focus();
  }

  function renderDiag(diag) {
    const box = dom.diagBox;
    box.textContent = '';
    box.className = 'diag';
    const where = location.protocol === 'file:'
      ? 'Cette page est ouverte en local (file://, origine « null »).'
      : location.protocol === 'https:'
        ? `Cette page est servie en HTTPS (${location.host}) : les appels vers http://localhost dépendent des règles de votre navigateur.`
        : `Cette page est servie en HTTP (${location.host}).`;
    let iconId = 'i-info';
    let title = 'Contexte';
    const paras = [where];
    if (diag && diag.kind === 'cors') {
      box.classList.add('cors'); iconId = 'i-alert';
      title = 'Diagnostic : Twinmotion répond, mais sans en-têtes CORS';
      paras.push(`Le serveur ${diag.url} est joignable (requête opaque réussie), mais le navigateur bloque la lecture de ses réponses : il n’envoie pas « Access-Control-Allow-Origin ».`);
      paras.push('Solution la plus fiable : le mini-proxy PowerShell (étape 2), qui fonctionne depuis GitHub Pages comme depuis la version locale.');
    } else if (diag && diag.kind === 'mixed') {
      box.classList.add('error'); iconId = 'i-alert';
      title = 'Diagnostic : contenu mixte bloqué (HTTPS → HTTP)';
      paras.push(`L’URL ${diag.url} est en HTTP sur une machine non locale : une page HTTPS n’a pas le droit de l’appeler. Utilisez « localhost », la version locale (étape 1) ou le proxy (étape 2).`);
    } else if (diag && diag.kind === 'unreachable') {
      box.classList.add('error'); iconId = 'i-alert';
      title = 'Diagnostic : serveur injoignable';
      paras.push(`Aucune réponse de ${diag.url}, même en requête opaque. Twinmotion est-il lancé avec son serveur MCP activé, sur ce port ?`);
      if (location.protocol === 'https:') paras.push(diag.safari ? 'Safari bloque les appels HTTPS → http://localhost : utilisez Chrome, Edge, Firefox ou la version locale (étape 1).' : 'Chrome / Edge peuvent demander l’autorisation d’accéder au réseau local : si vous l’avez refusée, réautorisez-la via l’icône à gauche de la barre d’adresse, ou utilisez la version locale (étape 1).');
    } else if (diag && diag.kind === 'session-hidden') {
      box.classList.add('cors'); iconId = 'i-alert';
      title = 'Diagnostic : en-tête Mcp-Session-Id non exposé';
      paras.push('Le serveur crée une session MCP mais n’autorise pas le navigateur à lire l’en-tête Mcp-Session-Id (Access-Control-Expose-Headers manquant). Le proxy PowerShell (étape 2) corrige ce point.');
    }
    const content = el('div', null, el('h4', { text: title }), paras.map((p) => el('p', { text: p })));
    box.append(icon(iconId), content);
  }

  function openHelp(diag) {
    renderDiag(diag !== undefined ? diag : state.lastDiag);
    updateProxyScript();
    dom.helpModal.hidden = false;
    const closeBtn = dom.helpModal.querySelector('.modal-head [data-close]');
    if (closeBtn) closeBtn.focus();
  }

  function closeHelp() {
    dom.helpModal.hidden = true;
  }

  async function downloadStandalone() {
    if (location.protocol === 'file:') {
      toast('Vous utilisez déjà la version locale : copiez simplement les fichiers index.html, style.css et app.js.', 'info', 6000);
      return;
    }
    try {
      const [html, css, js] = await Promise.all(['index.html', 'style.css', 'app.js'].map(async (f) => {
        const r = await fetch(f, { cache: 'no-store' });
        if (!r.ok) throw new Error(`${f} : HTTP ${r.status}`);
        return r.text();
      }));
      const scriptClose = '<' + '/script>';
      let out = html.replace(/<link\b[^>]*\bdata-inline\b[^>]*>/i, () => `<style>\n${css}\n</style>`);
      out = out.replace(/<script\b[^>]*\bdata-inline\b[^>]*>\s*<\/script>/i, () => `<script>\n${js.replace(/<\/script/gi, '<\\/script')}\n${scriptClose}`);
      downloadText('index.html', out, 'text/html;charset=utf-8');
      toast('index.html autonome téléchargé : enregistrez-le puis ouvrez-le par double-clic.', 'success', 6000);
    } catch (err) {
      toast(`Téléchargement impossible : ${err.message}`, 'error');
    }
  }

  /* =================================================================
     12. NAVIGATION, PANNEAUX, ÉVÉNEMENTS
     ================================================================= */
  function switchView(view) {
    for (const tab of document.querySelectorAll('.tab')) {
      const active = tab.dataset.view === view;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    dom.viewChat.classList.toggle('active', view === 'chat');
    dom.viewManual.classList.toggle('active', view === 'manual');
    state.settings.activeView = view;
    saveSettings();
    if (view === 'chat') setTimeout(() => dom.chatInput.focus(), 0);
  }

  const mobileQuery = window.matchMedia('(max-width: 900px)');

  function toggleSidebar() {
    if (mobileQuery.matches) {
      dom.app.classList.toggle('sidebar-open-mobile');
    } else {
      const collapsed = !dom.app.classList.contains('sidebar-collapsed');
      dom.app.classList.toggle('sidebar-collapsed', collapsed);
      state.settings.sidebarCollapsed = collapsed;
      saveSettings();
    }
  }

  function openSidebar() {
    if (mobileQuery.matches) dom.app.classList.add('sidebar-open-mobile');
    else if (dom.app.classList.contains('sidebar-collapsed')) {
      dom.app.classList.remove('sidebar-collapsed');
      state.settings.sidebarCollapsed = false;
      saveSettings();
    }
  }

  function closeSidebarOnMobile() {
    if (mobileQuery.matches) dom.app.classList.remove('sidebar-open-mobile');
  }

  function cacheDom() {
    const ids = [
      'app', 'btnSidebar', 'statusPill', 'statusText', 'topbarMeta', 'btnHelp', 'btnLogsToggle', 'logCountTop',
      'sidebar', 'mcpUrl', 'mcpTimeout', 'autoConnect', 'btnConnect', 'btnDisconnect', 'connAlert', 'serverInfo',
      'llmProvider', 'baseUrlField', 'llmBaseUrl', 'llmKey', 'btnKeyEye', 'btnKeyClear', 'rememberKey', 'llmModel',
      'customModelField', 'llmCustomModel', 'maxIterations', 'maxTokens', 'confirmTools',
      'toolCount', 'btnRefreshTools', 'toolSearch', 'toolList',
      'chatMeta', 'chatScroll', 'chatEmpty', 'suggestions', 'chatMessages', 'composer', 'chatInput', 'btnNewChat', 'btnStop', 'btnSend',
      'composerBox', 'attachList', 'fileInput', 'btnAttach', 'dropOverlay',
      'quickCommands', 'manualTool', 'manualToolDesc', 'manualForm', 'rawEditor', 'rawArgs', 'rawToggle', 'btnCopyRequest', 'btnExecute',
      'resultMeta', 'btnClearResult', 'manualResult',
      'logs', 'logsResize', 'btnLogsHead', 'logCount', 'logErrCount', 'logFilter', 'logAutoscroll', 'btnLogsExport', 'btnLogsClear', 'logsBody', 'logsEmpty',
      'helpModal', 'diagBox', 'btnDownloadStandalone', 'proxyPort', 'proxyTarget', 'proxyUrlLabel', 'psScript', 'btnCopyPs', 'btnDownloadPs', 'btnUseProxy',
      'toasts'
    ];
    for (const id of ids) dom[id] = document.getElementById(id);
    dom.viewChat = document.getElementById('view-chat');
    dom.viewManual = document.getElementById('view-manual');
  }

  function bindEvents() {
    // Barre supérieure
    dom.btnSidebar.addEventListener('click', toggleSidebar);
    dom.btnHelp.addEventListener('click', () => openHelp());
    dom.btnLogsToggle.addEventListener('click', () => setLogsOpen(dom.logs.dataset.open !== 'true'));

    // Connexion
    dom.btnConnect.addEventListener('click', () => connect());
    dom.btnDisconnect.addEventListener('click', () => disconnect());
    dom.mcpUrl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); connect(); } });
    dom.mcpUrl.addEventListener('change', () => {
      state.settings.mcpUrl = dom.mcpUrl.value.trim() || DEFAULT_MCP_URL;
      rememberProxyTarget(state.settings.mcpUrl);
      saveSettings();
    });
    dom.mcpTimeout.addEventListener('change', () => {
      state.settings.timeout = clamp(dom.mcpTimeout.value, 5, 3600, 300);
      dom.mcpTimeout.value = String(state.settings.timeout);
      if (state.mcp) state.mcp.timeoutMs = state.settings.timeout * 1000;
      saveSettings();
    });
    dom.autoConnect.addEventListener('change', () => { state.settings.autoConnect = dom.autoConnect.checked; saveSettings(); });

    // Assistant IA
    dom.llmProvider.addEventListener('change', () => { state.settings.provider = dom.llmProvider.value; saveSettings(); renderProviderUI(); });
    dom.llmModel.addEventListener('change', () => { state.settings.models[state.settings.provider] = dom.llmModel.value; saveSettings(); renderProviderUI(); });
    dom.llmCustomModel.addEventListener('input', () => { state.settings.customModels[state.settings.provider] = dom.llmCustomModel.value.trim(); saveSettings(); updateChatMeta(); });
    dom.llmBaseUrl.addEventListener('change', () => { state.settings.compatibleBaseUrl = dom.llmBaseUrl.value.trim(); saveSettings(); });
    dom.llmKey.addEventListener('input', () => { setApiKey(state.settings.provider, dom.llmKey.value.trim()); updateChatMeta(); });
    dom.btnKeyEye.addEventListener('click', () => { dom.llmKey.type = dom.llmKey.type === 'password' ? 'text' : 'password'; });
    dom.btnKeyClear.addEventListener('click', () => {
      setApiKey(state.settings.provider, '');
      dom.llmKey.value = '';
      updateChatMeta();
      toast('Clé API effacée de ce navigateur.', 'success', 2500);
    });
    dom.rememberKey.addEventListener('change', () => {
      state.settings.rememberKey = dom.rememberKey.checked;
      saveSettings();
      for (const p of Object.keys(PROVIDERS)) {
        const k = getApiKey(p);
        memoryKeys[p] = k;
        if (state.settings.rememberKey && k) store.set('key.' + p, k);
        else store.remove('key.' + p);
      }
      toast(state.settings.rememberKey ? 'Les clés seront mémorisées dans ce navigateur.' : 'Les clés ne seront conservées que pendant cette session (onglet ouvert).', 'info', 3500);
    });
    dom.maxIterations.addEventListener('change', () => { state.settings.maxIterations = clamp(dom.maxIterations.value, 1, 50, 15); dom.maxIterations.value = String(state.settings.maxIterations); saveSettings(); });
    dom.maxTokens.addEventListener('change', () => { state.settings.maxTokens = clamp(dom.maxTokens.value, 256, 64000, 4096); dom.maxTokens.value = String(state.settings.maxTokens); saveSettings(); });
    dom.confirmTools.addEventListener('change', () => { state.settings.confirmTools = dom.confirmTools.checked; saveSettings(); });

    // Outils
    dom.toolSearch.addEventListener('input', renderToolList);
    dom.btnRefreshTools.addEventListener('click', () => refreshTools(false));

    // Onglets
    for (const tab of document.querySelectorAll('.tab')) tab.addEventListener('click', () => switchView(tab.dataset.view));

    // Chat
    dom.composer.addEventListener('submit', (e) => { e.preventDefault(); sendChat(); });
    dom.chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChat(); }
    });
    dom.chatInput.addEventListener('input', autoResizeInput);
    dom.btnStop.addEventListener('click', stopChat);
    dom.btnAttach.addEventListener('click', () => dom.fileInput.click());
    dom.fileInput.addEventListener('change', () => {
      addAttachments(dom.fileInput.files);
      dom.fileInput.value = '';
    });
    dom.chatInput.addEventListener('paste', (e) => {
      const files = e.clipboardData ? Array.from(e.clipboardData.files || []) : [];
      if (files.length) { e.preventDefault(); addAttachments(files); }
    });
    let dragDepth = 0;
    const hasFiles = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    dom.viewChat.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; dom.dropOverlay.hidden = false; });
    dom.viewChat.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    dom.viewChat.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dom.dropOverlay.hidden = true; });
    dom.viewChat.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      dom.dropOverlay.hidden = true;
      addAttachments(e.dataTransfer.files);
    });
    // Évite que le navigateur ouvre un fichier lâché à côté de la zone de chat.
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });
    dom.btnNewChat.addEventListener('click', newChat);

    // Manuel
    dom.manualTool.addEventListener('change', () => selectManualTool(state.toolByName.get(dom.manualTool.value) || null));
    dom.btnExecute.addEventListener('click', () => executeManual());
    dom.manualForm.addEventListener('submit', (e) => { e.preventDefault(); executeManual(); });
    dom.manualForm.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); executeManual(); }
    });
    dom.rawToggle.addEventListener('change', toggleRaw);
    dom.btnCopyRequest.addEventListener('click', () => {
      if (!state.selectedTool) return;
      let args;
      try { args = getManualArgs(); } catch (err) { toast(err.message, 'error'); return; }
      copyText(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: state.selectedTool.name, arguments: args } }, null, 2));
    });
    dom.btnClearResult.addEventListener('click', () => {
      dom.manualResult.replaceChildren(el('div', { class: 'empty', text: 'Le résultat de l’outil exécuté s’affichera ici (texte, JSON, images…).' }));
      setResultMeta('', '');
    });

    // Logs
    dom.btnLogsHead.addEventListener('click', () => setLogsOpen(dom.logs.dataset.open !== 'true'));
    dom.logFilter.addEventListener('input', applyLogFilter);
    dom.btnLogsClear.addEventListener('click', clearLogs);
    dom.btnLogsExport.addEventListener('click', exportLogs);
    dom.logsResize.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dom.logsResize.classList.add('dragging');
      dom.logsResize.setPointerCapture(e.pointerId);
      const move = (ev) => { state.settings.logsHeight = setLogsHeight(window.innerHeight - ev.clientY); };
      const up = () => {
        dom.logsResize.classList.remove('dragging');
        dom.logsResize.removeEventListener('pointermove', move);
        dom.logsResize.removeEventListener('pointerup', up);
        dom.logsResize.removeEventListener('pointercancel', up);
        saveSettings();
      };
      dom.logsResize.addEventListener('pointermove', move);
      dom.logsResize.addEventListener('pointerup', up);
      dom.logsResize.addEventListener('pointercancel', up);
    });

    // Aide / proxy
    dom.helpModal.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeHelp(); });
    dom.btnDownloadStandalone.addEventListener('click', downloadStandalone);
    dom.proxyPort.addEventListener('change', () => {
      state.settings.proxyPort = clamp(dom.proxyPort.value, 1024, 65535, 8101);
      saveSettings();
      updateProxyScript();
    });
    dom.btnCopyPs.addEventListener('click', () => copyText(dom.psScript.textContent));
    dom.btnDownloadPs.addEventListener('click', () => {
      // BOM UTF-8 : Windows PowerShell 5.1 lit ainsi correctement le fichier.
      downloadBlob('twinmotion-mcp-proxy.ps1', new Blob(['﻿' + dom.psScript.textContent.replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }));
    });
    dom.btnUseProxy.addEventListener('click', useProxy);

    // Mobile : clic hors du panneau
    document.querySelector('.main').addEventListener('click', () => closeSidebarOnMobile());

    // Raccourcis clavier
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const lb = document.querySelector('.lightbox');
        if (lb) { lb.remove(); return; }
        if (!dom.helpModal.hidden) { closeHelp(); return; }
        closeSidebarOnMobile();
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'L' || e.key === 'l')) {
        e.preventDefault();
        setLogsOpen(dom.logs.dataset.open !== 'true');
      }
    });

    window.addEventListener('resize', () => setLogsHeight(state.settings.logsHeight));
    window.addEventListener('pagehide', () => {
      // Fermeture propre de la session MCP si possible (best effort).
      const c = state.mcp;
      if (c && c.sessionId) {
        try {
          fetch(c.url, { method: 'DELETE', headers: c._headers(false, c.sendVersionHeader), keepalive: true, credentials: 'omit' }).catch(() => {});
        } catch { /* ignoré */ }
      }
    });
  }

  function applySettingsToUI() {
    const s = state.settings;
    dom.mcpUrl.value = s.mcpUrl || DEFAULT_MCP_URL;
    dom.mcpTimeout.value = String(s.timeout);
    dom.autoConnect.checked = !!s.autoConnect;
    dom.llmProvider.textContent = '';
    for (const [id, def] of Object.entries(PROVIDERS)) dom.llmProvider.append(el('option', { value: id, text: def.label }));
    dom.rememberKey.checked = !!s.rememberKey;
    dom.maxIterations.value = String(s.maxIterations);
    dom.maxTokens.value = String(s.maxTokens);
    dom.confirmTools.checked = !!s.confirmTools;
    renderProviderUI();
    if (s.sidebarCollapsed && !mobileQuery.matches) dom.app.classList.add('sidebar-collapsed');
    s.logsHeight = setLogsHeight(s.logsHeight);
    dom.logs.dataset.open = s.logsOpen ? 'true' : 'false';
    dom.btnLogsHead.setAttribute('aria-expanded', s.logsOpen ? 'true' : 'false');
    switchView(s.activeView === 'manual' ? 'manual' : 'chat');
  }

  function init() {
    cacheDom();
    state.settings = loadSettings();
    applySettingsToUI();
    renderSuggestions();
    renderQuickCommands();
    renderManualToolSelect();
    renderToolList();
    bindEvents();
    updateLogCounters();
    addLog({
      dir: 'info',
      method: `${APP_NAME} ${APP_VERSION}`,
      note: location.protocol === 'file:' ? 'Mode local (file://) — origine « null ».' : `Servie depuis ${location.origin}`,
      payload: { protocolVersion: MCP_PROTOCOL_VERSION, userAgent: navigator.userAgent }
    });
    if (state.settings.autoConnect) connect();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
