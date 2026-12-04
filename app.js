/* ==================================================================
 * SketchCheck AI — scored drawing critiques and ranking.
 * BYOK: an OpenAI-compatible vision endpoint configured in AI settings.
 * Drawings are resized on-device and sent only to that endpoint.
 * ================================================================== */

import { t, applyStaticI18n } from './i18n.js';


const LS_KEY = 'sketchcheck-ai';
const IMG_MAX = 1100;
const MAX_SLOTS = 6;
const MIN_SLOTS = 2;
const CRITERIA = [
  { key:'proportions', label:t('crit.proportions') },
  { key:'perspective', label:t('crit.perspective') },
  { key:'lineQuality', label:t('crit.lineQuality') },
  { key:'shading',     label:t('crit.shading') },
  { key:'composition', label:t('crit.composition') }
];

const DEFAULT_CFG = { baseUrl:'', apiKey:'', model:'', temperature:0.3 };
const MEDIA = { pencil:'Pencil', ink:'Ink', digital:'Digital', paint:'Paint' };
const LEVELS = { beginner:'Beginner', intermediate:'Intermediate', advanced:'Advanced' };

const S = {
  cfg: Object.assign({}, DEFAULT_CFG),
  theme: 'light',
  view: 'critique',
  brief: { subject:'', medium:'', level:'' },
  shot: '',
  result: null,
  overlays: { pins:true, score:true },
  compare: { slots:[{ id:'A', img:'' }, { id:'B', img:'' }], result:null },
  busy: false,
  comparing: false,
  abort: null,
  scanTimer: 0,
  scanStep: 0,
  pendingSlot: ''
};

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */
const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => (
  { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]
));
const clamp = (n, a, b) => Math.min(Math.max(n, a), b);

let toastEl;
/**
 * S
 * @param h
 * @returns o
 */
function toast(msg){
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { toastEl.hidden = true; }, 3400);
}

/**
 * P
 * @param e
 * @returns r
 */
function save(){
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ cfg:S.cfg, theme:S.theme }));
  } catch(e){ /* private mode */ }
}

/**
 * R
 * @param e
 * @returns s
 */
function load(){
  let d = null;
  try { d = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch(e){ d = null; }
  if(!d) return;
  if(d.cfg) S.cfg = Object.assign({}, DEFAULT_CFG, d.cfg);
  if(d.theme === 'dark' || d.theme === 'light') S.theme = d.theme;
}

/**
 * A
 * @param p
 * @returns p
 */
function applyTheme(){
  if(S.theme === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
  const meta = $('#themeColor');
  if(meta) meta.setAttribute('content', S.theme === 'dark' ? '#111214' : '#f6f2e9');
}

/* ------------------------------------------------------------------ *
 * Photo intake — white matte, resized, JPEG out.
 * ------------------------------------------------------------------ */
/**
 * Load an image file, downscale to max px and return a JPEG data URL.
 * @param file: image File; max: longest side px; quality: JPEG quality
 * @returns Promise<dataURL>
 */
function readImage(file){
  return new Promise((resolve, reject) => {
    if(!file) return reject(new Error(t('err.noFile')));
    if(file.type && !/^image\//.test(file.type)) return reject(new Error(t('err.notImage')));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, IMG_MAX / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.9));
      } catch(err){
        reject(new Error(t('err.badProcess')));
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('err.badRead'))); };
    img.src = url;
  });
}

/**
 * Handle a new drawing file for the critique view.
 * @param file: image File or null
 * @returns Promise<void>
 */
async function setShot(file){
  try {
    S.shot = await readImage(file);
    S.result = null;
    renderStage();
    renderFeedback();
  } catch(err){
    toast(err.message || t('err.imageUse'));
  }
}

/**
 * Handle a new drawing file for a compare slot.
 * @param slotId: slot key; file: image File
 * @returns Promise<void>
 */
async function setSlotImage(slotId, file){
  const slot = S.compare.slots.find(s => s.id === slotId);
  if(!slot) return;
  try {
    slot.img = await readImage(file);
    S.compare.result = null;
    renderSlots();
    renderCompareResult();
  } catch(err){
    toast(err.message || t('err.imageUse'));
  }
}

/* ------------------------------------------------------------------ *
 * Comparison slots
 * ------------------------------------------------------------------ */
/**
 * Return the first free compare slot id (a..f).
 * @param filled: array of used ids
 * @returns string slot id
 */
function nextSlotId(){
  const used = S.compare.slots.map(s => s.id);
  return ['A','B','C','D','E','F'].find(id => !used.includes(id)) || '';
}

/**
 * Append a new empty compare slot (up to MAX_SLOTS).
 */
function addSlot(){
  if(S.compare.slots.length >= MAX_SLOTS){ toast(t('toast.sixLimit')); return; }
  const id = nextSlotId();
  if(!id) return;
  S.compare.slots.push({ id, img:'' });
  S.compare.result = null;
  renderSlots();
  renderCompareResult();
  const el = $('[data-slot="' + id + '"]');
  if(el) el.scrollIntoView({ block:'nearest', behavior:'smooth' });
}

/**
 * Remove a compare slot and its image, keeping at least two.
 * @param slotId: slot key
 */
function removeSlot(id){
  if(S.compare.slots.length <= MIN_SLOTS){ toast(t('toast.twoMin')); return; }
  S.compare.slots = S.compare.slots.filter(s => s.id !== id);
  S.compare.result = null;
  renderSlots();
  renderCompareResult();
}

/**
 * Compare slots that have an image, in order.
 * @returns object[]
 */
function filledSlots(){
  return S.compare.slots.filter(s => s.img);
}

/**
 * Open the file picker for a given compare slot.
 * @param slotId: slot key or null for critique
 */
function openPicker(slot){
  S.pendingSlot = slot || '';
  const input = $('#uploadInput');
  input.value = '';
  input.click();
}

/**
 * Open the camera capture input.
 * @param slotId: optional slot key
 */
function openCamera(){
  S.pendingSlot = '';
  const input = $('#cameraInput');
  input.value = '';
  input.click();
}

/* ------------------------------------------------------------------ *
 * Brief
 * ------------------------------------------------------------------ */
/**
 * Toggle a brief medium chip (tap again to deselect).
 * @param key: medium key
 */
function setMedium(name){
  if(!MEDIA[name] && name !== '') return;
  S.brief.medium = S.brief.medium === name ? '' : name;
  renderBrief();
}
/**
 * Toggle a brief level chip (tap again to deselect).
 * @param key: level key
 */
function setLevel(name){
  if(!LEVELS[name] && name !== '') return;
  S.brief.level = S.brief.level === name ? '' : name;
  renderBrief();
}

/**
 * Localized label for a medium key.
 * @param key: medium key
 * @returns string
 */
function medLabel(key){ return MEDIA[key] ? t('med.' + key) : ''; }
/**
 * Localized label for a level key.
 * @param key: level key
 * @returns string
 */
function lvlLabel(key){ return LEVELS[key] ? t('lvl.' + key) : ''; }

/**
 * One-line summary of the brief for the collapsed header.
 * @returns string
 */
function briefLine(){
  const bits = [];
  if(S.brief.subject.trim()) bits.push(t('brief.subjectShort') + ' ' + S.brief.subject.trim());
  if(medLabel(S.brief.medium)) bits.push(medLabel(S.brief.medium));
  if(lvlLabel(S.brief.level)) bits.push(t('brief.levelFmt', { name: lvlLabel(S.brief.level) }));
  return bits.join(' · ');
}

/**
 * Re-render the brief accordion: chips, summary, optional hint.
 */
function renderBrief(){
  const line = briefLine();
  const sum = $('#briefSummary');
  if(sum) sum.textContent = line;
  const hint = $('#briefHint');
  if(hint) hint.hidden = !!line;
  $$('#mediumRow [data-medium]').forEach(b => {
    b.setAttribute('aria-checked', b.dataset.medium === S.brief.medium ? 'true' : 'false');
  });
  $$('#levelRow [data-level]').forEach(b => {
    b.setAttribute('aria-checked', b.dataset.level === S.brief.level ? 'true' : 'false');
  });
}

/**
 * Move the brief card into the active view's right column.
 * @param view: current view
 */
function placeBrief(){
  const view = S.view === 'compare' ? '#viewCompare' : '#viewCritique';
  const cols = $$(view + ' .col');
  const host = cols[cols.length - 1];
  const bar = $('#briefBar');
  if(host && bar && bar.parentNode !== host) host.prepend(bar);
}

/**
 * Switch between critique and compare views.
 * @param view: view key
 */
function setView(view){
  S.view = view;
  ['critique','compare'].forEach(v => {
    const el = $('#view' + v.charAt(0).toUpperCase() + v.slice(1));
    if(el) el.hidden = v !== view;
    const tab = $('[data-view="' + v + '"]');
    if(tab) tab.setAttribute('aria-selected', v === view ? 'true' : 'false');
  });
  if(view === 'compare'){ renderSlots(); renderCompareResult(); }
  placeBrief();
  window.scrollTo({ top:0, behavior:'smooth' });
}

/* ------------------------------------------------------------------ *
 * Endpoint helpers
 * ------------------------------------------------------------------ */
/**
 * Normalize a user-pasted base URL into a .../chat/completions endpoint.
 * @param raw: configured baseUrl
 * @returns string URL (empty when unset)
 */
function resolveEndpoint(raw){
  let u = String(raw || '').trim().replace(/\s+/g, '');
  if(!u) return '';
  u = u.replace(/\/+$/, '');
  if(/\/chat\/completions$/i.test(u)) return u;
  if(/\/v\d+[a-z0-9]*$/i.test(u)) return u + '/chat/completions';
  return u + '/v1/chat/completions';
}
/**
 * Derive the /models URL from a base URL.
 * @param base: raw baseUrl
 * @returns string URL
 */
function modelsEndpoint(base){
  return resolveEndpoint(base).replace(/\/chat\/completions$/i, '') + '/models';
}
/**
 * Build JSON + optional Bearer auth headers.
 * @param cfg: settings record
 * @returns object headers
 */
function authHeaders(cfg){
  const h = { 'Content-Type':'application/json' };
  if(cfg.apiKey && cfg.apiKey.trim()) h.Authorization = 'Bearer ' + cfg.apiKey.trim();
  return h;
}
/**
 * Map an API error to a localized user-facing message.
 * @param err: thrown error (may carry .status)
 * @returns string message
 */
function describeFetchError(err){
  if(err && err.status === 401) return t('err.e401');
  if(err && err.status === 403) return t('err.e403');
  if(err && err.status === 404) return t('err.e404');
  if(err && err.status === 413) return t('err.e413');
  if(err && err.status === 429) return t('err.e429');
  if(err instanceof TypeError) return t('err.eNet');
  return (err && err.message) || t('err.generic');
}

/**
 * POST a chat-completions request and return the assistant text.
 * @param messages: OpenAI message array; opts: {cfg,signal,maxTokens}
 * @returns Promise<string> raw reply
 */
async function chat(messages, opts){
  opts = opts || {};
  const cfg = opts.cfg || S.cfg;
  const url = resolveEndpoint(cfg.baseUrl);
  if(!url) throw new Error(t('err.needEndpoint'));
  if(!cfg.model) throw new Error(t('err.needModel'));

  let res;
  try {
    res = await fetch(url, {
      method:'POST',
      headers:authHeaders(cfg),
      body:JSON.stringify({
        model: cfg.model,
        messages,
        temperature: Number(cfg.temperature),
        max_tokens: opts.maxTokens || 2000,
        stream: false
      }),
      signal: opts.signal
    });
  } catch(err){
    throw new Error(describeFetchError(err));
  }

  if(!res.ok){
    let detail = '';
    try {
      const txt = await res.text();
      try {
        const j = JSON.parse(txt);
        detail = (j && j.error && (j.error.message || j.error)) || j.message || '';
      } catch(e){ detail = txt; }
    } catch(e){ /* no body */ }
    const err = new Error(t('err.requestFailed', { status: res.status }) + (detail ? ': ' + String(detail).slice(0, 220) : ''));
    err.status = res.status;
    throw err;
  }

  let data;
  try { data = await res.json(); } catch(e){ throw new Error(t('err.noJson')); }
  const msg = data && data.choices && data.choices[0] && data.choices[0].message;
  let content = msg ? msg.content : '';
  if(Array.isArray(content)) content = content.map(c => (c && (c.text || c.content)) || '').join('');
  content = String(content || '');
  if(!content.trim()) throw new Error(t('err.emptyReply'));
  return content;
}

/**
 * Extract and parse a JSON object from a model reply, tolerating fences and trailing commas.
 * @param raw: model reply text
 * @returns object|null
 */
function parseJsonLoose(raw){
  let t = String(raw || '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if(fence) t = fence[1].trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if(a >= 0 && b > a) t = t.slice(a, b + 1);
  try { return JSON.parse(t); } catch(e){ /* repair below */ }
  try { return JSON.parse(t.replace(/,\s*([}\]])/g, '$1')); } catch(e){ /* give up */ }
  return null;
}

/* ------------------------------------------------------------------ *
 * Prompts
 * ------------------------------------------------------------------ */
const LEVEL_GUIDE = {
  beginner: 'Expect shaky construction and stiff marks. Reward clear intent and shape reading, and keep every note to one fixable idea at a time.',
  intermediate: 'Expect reasonable shapes but uneven control. Focus on accuracy, consistent values and deliberate mark-making.',
  advanced: 'Expect control and finish. Focus on refinement, economy of line, design choices and edge control rather than basics.'
};

/**
 * System prompt for single-drawing critique (scores JSON contract).
 * @returns string
 */
function critiqueSystemPrompt(){
  return [
    'You are SketchCheck, an experienced drawing teacher giving a studio critique of one drawing.',
    'You judge the drawing, not the person. Never comment on identity, age, gender, race or appearance.',
    'Be specific and constructive: name the exact area, what you see, what it costs the drawing, and what to do instead. No empty praise and no insults.',
    '',
    'WHAT TO JUDGE (score each 1-10):',
    '- proportions: comparative size, placement and alignment of forms; landmark accuracy.',
    '- perspective: convergence, eye level, foreshortening, believable depth.',
    '- lineQuality: confidence, weight variation, edge control, cleanliness of construction.',
    '- shading: value structure, light direction consistency, contrast, control of the medium.',
    '- composition: placement in frame, focal point, balance, negative space, cropping.',
    '- overall: a fair aggregate for the level stated, not an average of the five.',
    '',
    'ANNOTATIONS:',
    '- Return 2 or 3 markers that point at the most instructive areas.',
    '- x and y are 0-1 fractions of the image from the top-left corner. Place them on the feature you are describing.',
    '- Each marker note is one sentence, at most 18 words.',
    '',
    'OUTPUT: return ONLY a JSON object, no markdown fences, exactly this shape:',
    '{"read":{"subject":"what is drawn","medium":"pencil|ink|digital|paint","stage":"sketch|study|finished","confidence":"high|medium|low"},"scores":{"overall":7.4,"proportions":7,"perspective":6,"lineQuality":8,"shading":7,"composition":8},"strengths":["three or four short, specific notes"],"critique":[{"area":"perspective","priority":"high","issue":"what is wrong, one clause","fix":"exactly what to do next time, one clause"}],"markers":[{"x":0.42,"y":0.66,"area":"shading","priority":"medium","note":"one sentence"}],"nextSteps":["three concrete exercises or changes"],"drill":{"title":"short drill name","minutes":15,"instructions":"two sentences on exactly how to run it"}}'
  ].join('\n');
}

/**
 * Prompt lines describing whichever brief fields are set.
 * @returns string
 */
function briefBlock(){
  const lines = [];
  if(MEDIA[S.brief.medium]) lines.push('MEDIUM: ' + MEDIA[S.brief.medium] + '.');
  if(S.brief.level && LEVELS[S.brief.level]) lines.push('SELF-DESCRIBED LEVEL: ' + LEVELS[S.brief.level] + ' — ' + LEVEL_GUIDE[S.brief.level]);
  if(S.brief.subject.trim()) lines.push('SUBJECT AS DESCRIBED BY THE ARTIST: ' + S.brief.subject.trim());
  else lines.push('SUBJECT: infer it from the drawing and say what you see.');
  return lines.join('\n');
}

/**
 * User prompt for critique (brief block + instruction).
 * @returns string
 */
function critiqueUserPrompt(){
  return [
    briefBlock(),
    '',
    'Critique the attached drawing. ' + (LEVELS[S.brief.level] ? 'Score it against what a ' + LEVELS[S.brief.level].toLowerCase() + ' artist should manage, not against professional work.' : 'Score it against the apparent skill level of the work, not against professional work.'),
    'If the image is unreadable, cropped or not a drawing, say so in read and keep scores low with confidence "low".',
    'Return the JSON object only.'
  ].join('\n');
}

/**
 * System prompt for multi-drawing ranking.
 * @returns string
 */
function compareSystemPrompt(){
  return [
    'You are SketchCheck, ranking several drawings by the same artist against each other.',
    'Always return one entry per attached image, using the option letter given in the request.',
    'Score each drawing on proportions, perspective, lineQuality, shading and composition (1-10), plus an overall score. Judge against the stated level when one is given.',
    'The ranking must follow the overall scores, but explain the deciding difference in one or two sentences.',
    'Give each entry exactly one strength and one improvement, specific to that drawing.',
    'You judge the work, not the person: never comment on identity, age, gender, race or appearance. No insults.',
    'Return ONLY a JSON object, no markdown fences, exactly this shape:',
    '{"winner":"B","reason":"the deciding difference in one or two sentences","entries":[{"id":"A","score":7.2,"proportions":7,"perspective":6,"lineQuality":7,"shading":6,"composition":8,"strength":"one specific strength","improvement":"one specific change"}],"advice":"one next step that would lift the weaker pieces"}'
  ].join('\n');
}

/**
 * User prompt for comparison.
 * @returns string
 */
function compareUserPrompt(slots){
  const letters = slots.map(s => s.id).join(', ');
  return [
    briefBlock(),
    '',
    'The attached images are, in order: ' + letters + '.',
    'Rank them for the same brief. Return one entry per image and return the JSON object only.'
  ].join('\n');
}

/**
 * Build a user message carrying text plus base64 image parts.
 * @param text: prompt; images: dataURL array
 * @returns object message
 */
function visionMessage(text, images){
  const parts = [{ type:'text', text }];
  images.forEach(url => parts.push({ type:'image_url', image_url:{ url } }));
  return { role:'user', content: parts };
}

/* ------------------------------------------------------------------ *
 * Normalise model output
 * ------------------------------------------------------------------ */
/**
 * Coerce a value to a trimmed string capped at max chars.
 * @param v: any; max: char cap
 * @returns string
 */
function str(v, max){
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 240);
}
/**
 * Coerce an array-ish value into a clean string list.
 * @param v: any; n: cap
 * @returns string[]
 */
function strList(v, n){
  if(!Array.isArray(v)) return [];
  return v.map(x => str(x, 200)).filter(Boolean).slice(0, n);
}
/**
 * Coerce a value to a finite number clamped into [lo,hi].
 * @param v: any; lo: min; hi: max; dflt: fallback
 * @returns number
 */
function num(v, fallback){
  const n = Number(v);
  return isFinite(n) ? clamp(Math.round(n * 10) / 10, 0, 10) : (fallback || 0);
}
/**
 * Normalize the six criterion scores into numbers 0-10.
 * @param raw: scores object
 * @returns object
 */
function normScores(src){
  const out = { overall: num(src && src.overall) };
  CRITERIA.forEach(c => { out[c.key] = num(src && src[c.key]); });
  if(!out.overall){
    const vals = CRITERIA.map(c => out[c.key]).filter(v => v > 0);
    out.overall = vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : 0;
  }
  return out;
}

/**
 * Normalize raw critique JSON into the shape the UI renders.
 * @param d: parsed model JSON
 * @returns object
 */
function normResult(raw){
  const src = raw && typeof raw === 'object' ? raw : {};
  const read = src.read && typeof src.read === 'object' ? src.read : {};
  const scores = normScores(src.scores || src);
  const markers = (Array.isArray(src.markers) ? src.markers : []).slice(0, 4).map(m => {
    if(!m || typeof m !== 'object') return null;
    const x = Number(m.x), y = Number(m.y);
    if(!isFinite(x) || !isFinite(y)) return null;
    const p = String(m.priority || '').toLowerCase();
    return {
      x: clamp(x, 0.04, 0.96),
      y: clamp(y, 0.04, 0.96),
      area: str(m.area, 30) || 'detail',
      priority: /^(high|medium|low)$/.test(p) ? p : 'medium',
      note: str(m.note, 200)
    };
  }).filter(Boolean);

  const critique = (Array.isArray(src.critique) ? src.critique : []).slice(0, 5).map(c => {
    if(!c || typeof c !== 'object') return null;
    const p = String(c.priority || '').toLowerCase();
    return {
      area: str(c.area, 30) || 'drawing',
      priority: /^(high|medium|low)$/.test(p) ? p : 'medium',
      issue: str(c.issue, 220),
      fix: str(c.fix, 260)
    };
  }).filter(c => c && (c.issue || c.fix));

  const drill = src.drill && typeof src.drill === 'object' ? src.drill : {};
  const medium = String(read.medium || '').toLowerCase();
  return {
    read: {
      subject: str(read.subject, 120),
      medium: MEDIA[medium] ? medium : S.brief.medium,
      stage: str(read.stage, 24),
      confidence: str(read.confidence, 12)
    },
    scores,
    strengths: strList(src.strengths, 5),
    critique,
    markers,
    nextSteps: strList(src.nextSteps, 5),
    drill: {
      title: str(drill.title, 80),
      minutes: Math.max(0, Math.min(180, Math.round(Number(drill.minutes) || 0))),
      instructions: str(drill.instructions, 320)
    }
  };
}

/**
 * Normalize raw comparison JSON into ranked results.
 * @param d: parsed model JSON
 * @returns object
 */
function normCompare(raw, slots){
  const src = raw && typeof raw === 'object' ? raw : {};
  const ids = slots.map(s => s.id);
  const entries = (Array.isArray(src.entries) ? src.entries : []).map(e => {
    if(!e || typeof e !== 'object') return null;
    const id = String(e.id || '').toUpperCase().trim();
    if(!ids.includes(id)) return null;
    return {
      id,
      score: num(e.score) || normScores(e).overall,
      scores: normScores(e),
      strength: str(e.strength, 200),
      improvement: str(e.improvement, 220)
    };
  }).filter(Boolean);

  // one entry per slot, filling gaps so the table stays aligned
  const byId = {};
  entries.forEach(e => { if(!byId[e.id]) byId[e.id] = e; });
  const full = ids.map(id => byId[id]).filter(Boolean);

  let winner = String(src.winner || '').toUpperCase().trim();
  if(!full.some(e => e.id === winner)){
    const top = full.slice().sort((a, b) => b.score - a.score)[0];
    winner = top ? top.id : '';
  }
  return {
    winner,
    reason: str(src.reason, 400),
    entries: full.sort((a, b) => b.score - a.score),
    advice: str(src.advice, 320)
  };
}

/* ------------------------------------------------------------------ *
 * Critique rendering
 * ------------------------------------------------------------------ */
/**
 * Map an overall score to a verdict label.
 * @param score: 0-10
 * @returns string
 */
function verdictWord(score){
  if(score >= 9) return t('verdict.outstanding');
  if(score >= 8) return t('verdict.strong');
  if(score >= 7) return t('verdict.solid');
  if(score >= 6) return t('verdict.promising');
  if(score >= 5) return t('verdict.uneven');
  return t('verdict.fundamentals');
}

/**
 * Re-render the drawing stage: image, pins, score badge.
 */
function renderStage(){
  const stage = $('#stage');
  const has = !!S.shot;
  stage.classList.toggle('hasShot', has);
  if(has){
    const img = $('#art');
    if(img.getAttribute('src') !== S.shot) img.setAttribute('src', S.shot);
  } else {
    $('#art').removeAttribute('src');
  }
  $('#replaceBtn').hidden = !has;
  $('#removeShotBtn').hidden = !has;
  $('#overlayBar').hidden = !(has && S.result);
  $('#scoreBadge').hidden = !(has && S.result && S.overlays.score);
  if(S.result && S.overlays.score) $('#scoreBadgeVal').textContent = S.result.scores.overall.toFixed(1);
  renderPins();
  $$('#overlayBar .ovChip').forEach(chip => {
    chip.setAttribute('aria-pressed', S.overlays[chip.dataset.ov] ? 'true' : 'false');
  });
}

/**
 * Hide the pin tooltip.
 */
function hidePinTip(){
  const tip = $('#pinTip');
  if(tip){ tip.hidden = true; tip.textContent = ''; }
  $$('.pin.active', $('#pinLayer')).forEach(p => p.classList.remove('active'));
}

/**
 * Draw annotation pins on the drawing from the critique result.
 */
function renderPins(){
  const layer = $('#pinLayer');
  if(!layer) return;
  hidePinTip();
  layer.innerHTML = '';
  if(!S.result || !S.shot || !S.overlays.pins) return;
  S.result.markers.forEach((m, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pin p-' + m.priority;
    btn.style.left = (m.x * 100).toFixed(1) + '%';
    btn.style.top = (m.y * 100).toFixed(1) + '%';
    btn.textContent = String(i + 1);
    btn.dataset.pin = String(i);
    btn.title = m.area + ' — ' + m.note;
    btn.setAttribute('aria-label', t('pin.aria', { n: i + 1, area: m.area, note: m.note }));
    layer.appendChild(btn);
  });
}

/**
 * Show the pin tooltip for a given annotation.
 * @param pin: annotation object
 */
function showPinTip(btn){
  const idx = Number(btn.dataset.pin);
  const m = S.result && S.result.markers[idx];
  const tip = $('#pinTip');
  if(!m || !tip) return;
  $$('.pin', $('#pinLayer')).forEach(p => p.classList.toggle('active', p === btn));
  tip.innerHTML = '<b>' + esc(m.area) + '</b>' + esc(m.note);
  tip.hidden = false;
  const stage = $('#stage');
  const sr = stage.getBoundingClientRect();
  const tr = tip.getBoundingClientRect();
  const safeMin = tr.width / 2 + 8;
  const safeMax = Math.max(safeMin, sr.width - tr.width / 2 - 8);
  const leftPx = clamp(m.x * sr.width, safeMin, safeMax);
  tip.style.left = leftPx + 'px';
  tip.style.top = (m.y * 100).toFixed(1) + '%';
  tip.style.transform = 'translate(-50%, ' + (m.y > 0.72 ? 'calc(-100% - 16px)' : '16px') + ')';
}

/**
 * Render the critique card: score ring, criteria bars, lists, pins.
 */
function renderFeedback(){
  const r = S.result;
  const has = !!r;
  $('#fbEmpty').hidden = has;
  $('#fbBody').hidden = !has;

  const badge = $('#fbBadge');
  badge.className = 'badge';
  if(S.busy){ badge.textContent = t('fb.busy'); badge.classList.add('live'); }
  else if(!has){ badge.textContent = t('fb.badgeNone'); }
  else {
    badge.textContent = r.scores.overall.toFixed(1) + '/10';
    badge.classList.add(r.scores.overall >= 7 ? 'live' : 'bad');
  }
  if(!has) return;

  const s = r.scores.overall;
  $('#ringFill').style.strokeDashoffset = String(263.9 * (1 - s / 10));
  $('#overallScore').textContent = s.toFixed(1);
  $('#verdict').textContent = verdictWord(s);

  const readBits = [];
  if(r.read.subject) readBits.push(r.read.subject);
  const readMedium = MEDIA[r.read.medium] || MEDIA[S.brief.medium];
  if(readMedium) readBits.push(medLabel(r.read.medium) || readMedium);
  if(r.read.stage) readBits.push(r.read.stage);
  if(r.read.confidence) readBits.push(t('fb.conf', { v: r.read.confidence }));
  $('#readLine').textContent = readBits.join(' · ');

  $('#scoreList').innerHTML = CRITERIA.map(c => {
    const v = r.scores[c.key];
    const weak = v > 0 && v < 6;
    return '<div class="scoreRow' + (weak ? ' weak' : '') + '">' +
      '<span>' + esc(c.label) + '</span>' +
      '<div class="scoreTrack"><i style="width:' + (v * 10) + '%"></i></div>' +
      '<span>' + (v ? v.toFixed(1) : '—') + '</span>' +
    '</div>';
  }).join('');

  $('#posList').innerHTML = r.strengths.length
    ? r.strengths.map(p => '<li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4.5 12.5 5 5 10-11"/></svg><span>' + esc(p) + '</span></li>').join('')
    : '<li><span>' + esc(t('fb.noStrengths')) + '</span></li>';

  $('#critList').innerHTML = r.critique.length
    ? r.critique.map(c =>
      '<div class="crit ' + esc(c.priority) + '">' +
        '<div class="critTop">' +
          '<span class="areaChip">' + esc(c.area) + '</span>' +
          '<span class="pri ' + esc(c.priority) + '">' + esc(c.priority) + '</span>' +
          '<b>' + esc(c.issue) + '</b>' +
        '</div>' +
        '<div class="critFix"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>' + esc(c.fix) + '</span></div>' +
      '</div>'
    ).join('')
    : '<p style="font-size:12px;color:var(--muted);margin:0">' + esc(t('fb.noFix')) + '</p>';

  $('#stepsList').innerHTML = r.nextSteps.length
    ? r.nextSteps.map(x => '<li><span>' + esc(x) + '</span></li>').join('')
    : '<li><span>' + esc(t('fb.noSteps')) + '</span></li>';

  const hasDrill = !!(r.drill.title || r.drill.instructions);
  $('#drillSection').hidden = !hasDrill;
  if(hasDrill){
    $('#drillTitle').textContent = r.drill.title || t('fb.drillFallback');
    $('#drillText').textContent = r.drill.instructions || '';
    $('#drillTime').textContent = r.drill.minutes ? t('fb.minutes', { n: r.drill.minutes }) : t('fb.oneSitting');
  }
}

/* ------------------------------------------------------------------ *
 * Compare rendering
 * ------------------------------------------------------------------ */
/**
 * Re-render compare slot cards (empty states, ribbons, scores).
 */
function renderSlots(){
  const grid = $('#cmpGrid');
  if(!grid) return;
  const canRemove = S.compare.slots.length > MIN_SLOTS;
  grid.innerHTML = S.compare.slots.map(slot =>
    '<article class="card cmpSlot' + (slot.img ? ' hasShot' : '') + '" data-slot="' + slot.id + '">' +
      '<div class="cmpStage">' +
        '<span class="slotTag">' + esc(t('cmp.option', { id: slot.id })) + '</span>' +
        (slot.img ? '<span class="slotScore" data-slot-score="' + slot.id + '" hidden>—</span>' : '') +
        (slot.img ? '<img src="' + esc(slot.img) + '" alt="' + esc(t('cmp.drawingAlt', { id: slot.id })) + '" loading="lazy">' : '') +
        '<div class="cmpEmpty">' +
          '<div class="shotIcon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 20.5 5.4 15 16.6 3.8a2 2 0 0 1 2.8 0l.8.8a2 2 0 0 1 0 2.8L9 18.6z"/><path d="M4 20.5 9 18.6"/></svg></div>' +
          '<b>' + esc(t('cmp.option', { id: slot.id })) + '</b>' +
          '<span>' + esc(t('cmp.slotEmpty')) + '</span>' +
          '<button class="btn ghost" type="button" data-add="' + slot.id + '">' + esc(t('cmp.addPhoto')) + '</button>' +
        '</div>' +
        '<span class="winnerRibbon" data-ribbon="' + slot.id + '" hidden>' + esc(t('cmp.topPick')) + '</span>' +
        (canRemove ? '<button class="slotRemove" type="button" data-remove="' + slot.id + '" aria-label="' + esc(t('cmp.removeAria', { id: slot.id })) + '">✕</button>' : '') +
      '</div>' +
    '</article>'
  ).join('');
  $('#cmpCount').textContent = t('cmp.count', { n: S.compare.slots.length, max: MAX_SLOTS });
  const addBtn = $('#addSlotBtn');
  addBtn.disabled = S.compare.slots.length >= MAX_SLOTS;
  addBtn.innerHTML = S.compare.slots.length >= MAX_SLOTS
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>' + esc(t('cmp.maxReached'))
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>' + esc(t('cmp.addAnother'));
  applyCompareToSlots();
}

/**
 * Copy compare results onto slot cards (winner ribbon, scores).
 */
function applyCompareToSlots(){
  const res = S.compare.result;
  ['A','B','C','D','E','F'].forEach(id => {
    const scoreEl = document.querySelector('[data-slot-score="' + id + '"]');
    const ribbon = document.querySelector('[data-ribbon="' + id + '"]');
    if(scoreEl){
      const entry = res && res.entries.find(e => e.id === id);
      scoreEl.hidden = !entry;
      scoreEl.textContent = entry ? entry.score.toFixed(1) : '—';
    }
    if(ribbon) ribbon.hidden = !(res && res.winner === id);
  });
}

/**
 * Render the ranking table and verdict card.
 */
function renderCompareResult(){
  const res = S.compare.result;
  const badge = $('#cmpBadge');
  $('#cmpEmpty').hidden = !!res;
  $('#cmpResult').hidden = !res;
  badge.className = 'badge';
  if(!res){
    badge.textContent = S.comparing ? t('cmp.scoring') : t('cmp.notScored');
    if(S.comparing) badge.classList.add('live');
    $('#compareBtn').disabled = filledSlots().length < 2;
    applyCompareToSlots();
    return;
  }
  badge.textContent = t('cmp.ranked', { n: res.entries.length });
  badge.classList.add('live');
  $('#compareBtn').disabled = filledSlots().length < 2;

  $('#cmpWinner').textContent = t('cmp.takesIt', { id: res.winner });
  $('#cmpReason').textContent = res.reason || t('cmp.reasonFallback');

  $('#rankList').innerHTML = res.entries.map((e, i) =>
    '<div class="rankItem">' +
      '<span class="rankNum">' + (i + 1) + '</span>' +
      '<div class="rankBody">' +
        '<div class="rankTop"><b>' + esc(t('cmp.option', { id: e.id })) + '</b>' +
          (e.id === res.winner ? '<span>' + esc(t('cmp.topPickShort')) + '</span>' : '<span>' + esc(t('cmp.rankN', { n: i + 1 })) + '</span>') +
        '</div>' +
        '<div class="rankBar"><i style="width:' + (e.score * 10) + '%"></i></div>' +
        (e.improvement ? '<p class="rankNote">' + esc(e.improvement) + '</p>' : '') +
      '</div>' +
      '<span class="rankScore">' + e.score.toFixed(1) + '</span>' +
    '</div>'
  ).join('');

  const slotOrder = S.compare.slots.map(s => s.id)
    .filter(id => res.entries.some(e => e.id === id));
  const head = '<thead><tr><th>' + esc(t('cmp.criteria')) + '</th>' + slotOrder.map(id => '<th>Option ' + id + '</th>').join('') + '</tr></thead>';
  const rows = CRITERIA.map(c => {
    const vals = slotOrder.map(id => {
      const e = res.entries.find(x => x.id === id);
      return e ? e.scores[c.key] : null;
    });
    const valid = vals.filter(v => typeof v === 'number' && v > 0);
    const best = valid.length ? Math.max.apply(null, valid) : null;
    const worst = valid.length > 1 ? Math.min.apply(null, valid) : null;
    return '<tr><td>' + esc(c.label) + '</td>' + vals.map(v => {
      if(v === null) return '<td>—</td>';
      const cls = v === best ? 'best' : (worst !== null && v === worst ? 'low' : '');
      return '<td class="' + cls + '">' + v.toFixed(1) + '</td>';
    }).join('') + '</tr>';
  }).join('');
  const totals = '<tr><td>' + esc(t('cmp.overallRow')) + '</td>' + slotOrder.map(id => {
    const e = res.entries.find(x => x.id === id);
    const best = Math.max.apply(null, res.entries.map(x => x.score));
    return '<td class="' + (e && e.score === best ? 'best' : '') + '">' + (e ? e.score.toFixed(1) : '—') + '</td>';
  }).join('') + '</tr>';
  $('#critTable').innerHTML = head + '<tbody>' + rows + totals + '</tbody>';

  $('#cmpAdvice').textContent = res.advice || t('cmp.adviceFallback');
  applyCompareToSlots();
}

/* ------------------------------------------------------------------ *
 * Critique run
 * ------------------------------------------------------------------ */
const SCAN_STEPS = [
  t('scan.step1'), t('scan.step2'), t('scan.step3'), t('scan.step4'), t('scan.step5')
];

/**
 * Toggle busy state: spinner, disabled buttons.
 * @param on: boolean
 */
function setBusy(on){
  S.busy = on;
  $('#analyzing').hidden = !on;
  $('#analyzeBtn').disabled = on;
  $('#cameraBtn').disabled = on;
  $('#uploadBtn').disabled = on;
  clearInterval(S.scanTimer);
  if(on){
    S.scanStep = 0;
    $('#scanText').textContent = SCAN_STEPS[0];
    S.scanTimer = setInterval(() => {
      S.scanStep = Math.min(S.scanStep + 1, SCAN_STEPS.length - 1);
      $('#scanText').textContent = SCAN_STEPS[S.scanStep];
    }, 2300);
  }
  renderFeedback();
}

/**
 * Show an error message inside the feedback card.
 * @param msg: error text
 */
function showFbError(msg){
  const el = $('#fbError');
  el.textContent = msg;
  el.hidden = false;
}
/**
 * Hide the feedback error line.
 */
function clearFbError(){
  const el = $('#fbError');
  if(el){ el.hidden = true; el.textContent = ''; }
}

/**
 * Run the single-drawing critique end to end.
 * @returns Promise<void>
 */
async function runCritique(){
  if(S.busy) return;
  if(!S.shot){ toast(t('toast.addFirst')); return; }
  if(!resolveEndpoint(S.cfg.baseUrl) || !S.cfg.model){ openSettings(); toast(t('toast.connectFirst')); return; }

  const briefBody = $('#briefBody');
  if(briefBody && !briefBody.hidden){
    briefBody.hidden = true;
    $('#briefToggle').setAttribute('aria-expanded', 'false');
  }
  clearFbError();
  S.result = null;
  hidePinTip();
  renderStage();
  renderFeedback();
  S.abort = new AbortController();
  setBusy(true);

  try {
    const raw = await chat([
      { role:'system', content: critiqueSystemPrompt() },
      visionMessage(critiqueUserPrompt(), [S.shot])
    ], { signal:S.abort.signal, maxTokens:2000 });

    const data = parseJsonLoose(raw);
    if(!data) throw new Error(t('err.badJson'));
    S.result = normResult(data);
    renderStage();
    renderFeedback();
    toast(t('toast.scored', { score: S.result.scores.overall.toFixed(1), n: S.result.markers.length }));
  } catch(err){
    S.result = null;
    showFbError(describeFetchError(err));
    renderStage();
    renderFeedback();
  } finally {
    setBusy(false);
    S.abort = null;
  }
}

/**
 * Reset for a fresh critique (clear drawing, result, pins).
 */
function newWork(){
  S.shot = '';
  S.result = null;
  clearFbError();
  renderStage();
  renderFeedback();
  $('#stage').scrollIntoView({ block:'center', behavior:'smooth' });
}

/**
 * Move the current drawing into a free compare slot and switch view.
 */
function sendToCompare(){
  if(!S.shot){ setView('compare'); return; }
  let slot = S.compare.slots.find(s => !s.img);
  if(!slot) slot = S.compare.slots[0];
  slot.img = S.shot;
  S.compare.result = null;
  renderSlots();
  renderCompareResult();
  setView('compare');
  toast(t('toast.addedOption', { id: slot.id }));
}

/* ------------------------------------------------------------------ *
 * Compare run
 * ------------------------------------------------------------------ */
/**
 * Run the multi-drawing comparison end to end.
 * @returns Promise<void>
 */
async function runCompare(){
  if(S.comparing) return;
  const slots = filledSlots();
  if(slots.length < 2){ toast(t('toast.twoMinCmp')); return; }
  if(!resolveEndpoint(S.cfg.baseUrl) || !S.cfg.model){ openSettings(); toast(t('toast.connectFirst')); return; }

  S.comparing = true;
  S.compare.result = null;
  $('#cmpBadge').className = 'badge live';
  $('#cmpBadge').textContent = t('cmp.scoring');
  renderCompareResult();
  const btn = $('#compareBtn');
  const previous = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = esc(t('cmp.scoringN', { n: slots.length }));

  try {
    const raw = await chat([
      { role:'system', content: compareSystemPrompt() },
      visionMessage(compareUserPrompt(slots), slots.map(s => s.img))
    ], { maxTokens:2600 });
    const data = parseJsonLoose(raw);
    if(!data) throw new Error(t('err.badJson'));
    S.compare.result = normCompare(data, slots);
    if(!S.compare.result.entries.length) throw new Error(t('err.noScores'));
    renderSlots();
    renderCompareResult();
    toast(t('toast.ranked', { n: S.compare.result.entries.length, id: S.compare.result.winner }));
  } catch(err){
    S.compare.result = null;
    renderCompareResult();
    $('#cmpBadge').className = 'badge bad';
    $('#cmpBadge').textContent = t('cmp.failed');
    toast(describeFetchError(err));
  } finally {
    S.comparing = false;
    btn.disabled = filledSlots().length < 2;
    btn.innerHTML = previous;
    if(!S.compare.result) renderCompareResult();
  }
}

/* ------------------------------------------------------------------ *
 * Settings
 * ------------------------------------------------------------------ */
/**
 * Populate the settings form from S.cfg.
 */
function fillSettingsForm(){
  $('#cfgUrl').value = S.cfg.baseUrl || '';
  $('#cfgKey').value = S.cfg.apiKey || '';
  $('#cfgModel').value = S.cfg.model || '';
  $('#cfgTemp').value = String(S.cfg.temperature == null ? 0.3 : S.cfg.temperature);
  $('#cfgResolved').textContent = resolveEndpoint(S.cfg.baseUrl) || '—';
  setTest('', '');
}
/**
 * Open the AI settings sheet.
 */
function openSettings(){
  fillSettingsForm();
  $('#settingsSheet').hidden = false;
  setTimeout(() => $('#cfgUrl').focus(), 60);
}
/**
 * Close the AI settings sheet.
 */
function closeSettings(){ $('#settingsSheet').hidden = true; }
/**
 * Read the settings form into a cfg object.
 * @returns object cfg
 */
function readSettingsForm(){
  return {
    baseUrl: $('#cfgUrl').value.trim(),
    apiKey: $('#cfgKey').value.trim(),
    model: $('#cfgModel').value.trim(),
    temperature: Number($('#cfgTemp').value)
  };
}
/**
 * Show a test-connection result line.
 * @param msg: text; kind: ok|bad|""
 */
function setTest(msg, kind){
  const el = $('#testResult');
  el.textContent = msg;
  el.className = 'testResult' + (kind ? ' ' + kind : '');
}
/**
 * Update the status pill / connect button from cfg state.
 */
function updateStatus(){
  const pill = $('#statusPill');
  const ready = !!resolveEndpoint(S.cfg.baseUrl) && !!S.cfg.model;
  pill.classList.toggle('on', ready);
  $('#statusPill').hidden = !ready;
  $('#settingsBtn').hidden = !ready;
  $('#connectBtn').hidden = ready;
  $('#statusText').textContent = ready ? S.cfg.model : t(S.cfg.baseUrl ? 'status.noModel' : 'status.noEndpoint');
  pill.title = ready ? t('status.usingTitle', { model: S.cfg.model }) : t('status.openSettings');
}
/**
 * Send a one-word ping to verify endpoint+key+model.
 * @returns Promise<void>
 */
async function testConnection(){
  const cfg = readSettingsForm();
  if(!resolveEndpoint(cfg.baseUrl) || !cfg.model){ setTest(t('set.errNeedBoth'), 'bad'); return; }
  setTest(t('set.testing', { model: cfg.model }));
  try {
    const out = await chat([{ role:'user', content:'Reply with exactly one word: ready' }], { cfg, maxTokens:12 });
    setTest(t('set.connected', { out: String(out).trim().slice(0, 40) }), 'ok');
  } catch(err){
    setTest(describeFetchError(err), 'bad');
  }
}
/**
 * List available models from the endpoint into chips.
 * @returns Promise<void>
 */
async function fetchModels(){
  const cfg = readSettingsForm();
  if(!resolveEndpoint(cfg.baseUrl)){ setTest(t('set.errNeedUrl'), 'bad'); return; }
  setTest(t('set.listing'));
  try {
    const res = await fetch(modelsEndpoint(cfg.baseUrl), { headers: authHeaders(cfg) });
    if(!res.ok){ setTest(t('set.errModels', { status: res.status }), 'bad'); return; }
    const data = await res.json();
    const list = ((data && (data.data || data.models)) || [])
      .map(m => (m && (m.id || m.name)) || '')
      .filter(Boolean)
      .slice(0, 120);
    if(!list.length){ setTest(t('set.noModels'), 'bad'); return; }
    const box = $('#modelChips');
    box.hidden = false;
    box.innerHTML = list.map(id => '<button type="button" data-model="' + esc(id) + '">' + esc(id) + '</button>').join('');
    setTest(t('set.modelsFound', { n: list.length }), 'ok');
  } catch(err){
    setTest(describeFetchError(err), 'bad');
  }
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */
/**
 * Attach drag-drop image handling to an element.
 * @param el: drop target; handler: fn(File)
 */
function wireDrop(el, handler){
  if(!el) return;
  ['dragenter','dragover'].forEach(evt => el.addEventListener(evt, (e) => {
    e.preventDefault();
    el.classList.add('drag');
  }));
  el.addEventListener('dragleave', () => el.classList.remove('drag'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    el.classList.remove('drag');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if(file) handler(file);
  });
}


/* ------------------------------------------------------------------ *
 * Share + contact
 * ------------------------------------------------------------------ */

/**
 * Copy text to the clipboard, falling back to execCommand when the
 * async Clipboard API is unavailable or rejects (non-secure context).
 * @param {string} text - text to copy
 * @returns {Promise<boolean>} true when the copy succeeded
 */
/**
 * Copy text to clipboard with execCommand fallback.
 * @param text: string
 * @returns Promise<boolean>
 */
function copyText(text){
  function legacy(){
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch(e){}
    ta.remove();
    return ok;
  }
  if(navigator.clipboard && navigator.clipboard.writeText){
    return navigator.clipboard.writeText(text).catch(() => legacy());
  }
  return Promise.resolve(legacy());
}

/**
 * Share this page: native share sheet when available, else copy the URL.
 * @param {HTMLElement} [btn] - optional button whose label flashes feedback
 */
/**
 * Share the page via navigator.share or clipboard fallback.
 * @param btn: button to flash feedback on
 * @returns Promise<void>
 */
function sharePage(btn){
  if(navigator.share){
    navigator.share({ title: document.title, url: location.href }).catch(() => {});
    return;
  }
  copyText(location.href).then((ok) => {
    toast(ok ? t('share.copied') : t('share.fail'));
  });
}

const contactSheet = $('#contactSheet');
const contactForm = $('#contactForm');
const contactStatus = $('#contactStatus');

/** Open the contact dialog and focus its first field. */
/**
 * Open the contact sheet.
 */
function openContact(){
  if(!contactSheet) return;
  contactStatus.hidden = true;
  contactStatus.textContent = '';
  contactStatus.className = 'cStatus';
  contactSheet.hidden = false;
  const n = $('#cfName');
  if(n) n.focus();
}

/** Hide the contact dialog. */
/**
 * Close the contact sheet.
 */
function closeContact(){ if(contactSheet) contactSheet.hidden = true; }

/**
 * Validate and POST the contact form to the alwaysdata relay.
 * @param {Event} ev - submit event
 */
/**
 * Validate and POST the contact form to the contact endpoint.
 * @param ev: submit event
 * @returns Promise<void>
 */
function submitContact(ev){
  ev.preventDefault();
  const btn = $('#cfSend');
  if(btn.disabled) return;
  const status = (msg, ok) => {
    contactStatus.hidden = false;
    contactStatus.textContent = msg;
    contactStatus.className = 'cStatus ' + (ok ? 'ok' : 'err');
  };
  const name = $('#cfName').value.trim();
  const email = $('#cfEmail').value.trim();
  const message = $('#cfMessage').value.trim();
  if(!name){ status(t('contact.errName'), false); return; }
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ status(t('contact.errEmail'), false); return; }
  if(message.length < 10){ status(t('contact.errShort'), false); return; }

  btn.disabled = true;
  const span = btn.querySelector('span');
  const oldLabel = span ? span.textContent : '';
  if(span) span.textContent = t('contact.sending');
  const body = new URLSearchParams({
    name: name,
    email: email,
    message: message,
    /* honeypot: bots fill hidden fields, humans never see this input */
    website: contactForm.querySelector('[name="website"]').value || ''
  });
  fetch('https://jctansg.alwaysdata.net/contact/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: body
  }).then((res) => res.json().catch(() => ({})).then((data) => ({ ok: res.ok && data.ok })))
    .then((r) => {
      if(r.ok){ contactForm.reset(); status(t('contact.ok'), true); }
      else status(t('contact.fail'), false);
    })
    .catch(() => status(t('contact.fail'), false))
    .finally(() => { btn.disabled = false; if(span) span.textContent = oldLabel; });
}

/**
 * Attach all UI event listeners.
 */
function wire(){
  /* tabs */
  $('#modeTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-view]');
    if(tab) setView(tab.dataset.view === 'compare' ? 'compare' : 'critique');
  });

  /* brief */
  $('#briefToggle').addEventListener('click', () => {
    const body = $('#briefBody');
    const open = body.hidden;
    body.hidden = !open;
    $('#briefToggle').setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  $('#subjectInput').addEventListener('input', (e) => {
    S.brief.subject = e.target.value.slice(0, 120);
    renderBrief();
    clearTimeout(wire._t);
    wire._t = setTimeout(save, 400);
  });
  $('#mediumRow').addEventListener('click', (e) => {
    const b = e.target.closest('[data-medium]');
    if(b) setMedium(b.dataset.medium);
  });
  $('#levelRow').addEventListener('click', (e) => {
    const b = e.target.closest('[data-level]');
    if(b) setLevel(b.dataset.level);
  });

  /* photos */
  $('#cameraBtn').addEventListener('click', openCamera);
  $('#uploadBtn').addEventListener('click', () => openPicker(''));
  $('#replaceBtn').addEventListener('click', () => openPicker(''));
  $('#removeShotBtn').addEventListener('click', newWork);

  $('#cameraInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if(file) setShot(file);
    e.target.value = '';
  });
  $('#uploadInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    const slot = S.pendingSlot;
    S.pendingSlot = '';
    if(file){
      if(slot) setSlotImage(slot, file);
      else setShot(file);
    }
    e.target.value = '';
  });

  wireDrop($('#stage'), setShot);

  /* pins + overlays */
  $('#pinLayer').addEventListener('click', (e) => {
    const pin = e.target.closest('[data-pin]');
    if(pin) showPinTip(pin);
  });
  $('#stage').addEventListener('click', (e) => {
    if(!e.target.closest('[data-pin]')) hidePinTip();
  });
  $('#overlayBar').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-ov]');
    if(!chip) return;
    S.overlays[chip.dataset.ov] = !S.overlays[chip.dataset.ov];
    renderStage();
  });

  /* critique */
  $('#analyzeBtn').addEventListener('click', runCritique);
  $('#scanStop').addEventListener('click', () => { if(S.abort) S.abort.abort(); });
  $('#newWorkBtn').addEventListener('click', newWork);
  $('#goCompareBtn').addEventListener('click', sendToCompare);

  /* compare */
  $('#addSlotBtn').addEventListener('click', addSlot);
  $('#cmpGrid').addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]');
    if(add){ openPicker(add.dataset.add); return; }
    const rm = e.target.closest('[data-remove]');
    if(rm){ removeSlot(rm.dataset.remove); return; }
    const art = e.target.closest('[data-slot]');
    if(art && art.classList.contains('hasShot')) openPicker(art.dataset.slot);
  });
  $('#cmpGrid').addEventListener('dragover', (e) => {
    const st = e.target.closest('.cmpStage');
    if(!st) return;
    e.preventDefault();
    st.classList.add('drag');
  });
  $('#cmpGrid').addEventListener('dragleave', (e) => {
    const st = e.target.closest('.cmpStage');
    if(st) st.classList.remove('drag');
  });
  $('#cmpGrid').addEventListener('drop', (e) => {
    const st = e.target.closest('.cmpStage');
    if(!st) return;
    e.preventDefault();
    st.classList.remove('drag');
    const art = st.closest('[data-slot]');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if(art && file) setSlotImage(art.dataset.slot, file);
  });
  $('#compareBtn').addEventListener('click', runCompare);
  $('#rescoreBtn').addEventListener('click', runCompare);

  /* theme + settings */
  $('#themeBtn').addEventListener('click', () => {
    S.theme = S.theme === 'dark' ? 'light' : 'dark';
    applyTheme();
    save();
  });
  $('#settingsBtn').addEventListener('click', openSettings);
  $('#statusPill').addEventListener('click', openSettings);
  $$('[data-close-settings]').forEach(el => el.addEventListener('click', closeSettings));
  $('#toggleKey').addEventListener('click', () => {
    const input = $('#cfgKey');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('#toggleKey').textContent = show ? t('set.hide') : t('set.show');
  });
  $('#cfgUrl').addEventListener('input', () => { $('#cfgResolved').textContent = resolveEndpoint($('#cfgUrl').value) || '—'; });
  $('#testConn').addEventListener('click', testConnection);
  $('#fetchModels').addEventListener('click', fetchModels);
  $('#modelChips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-model]');
    if(!btn) return;
    $('#cfgModel').value = btn.dataset.model;
    setTest(t('set.modelSet', { model: btn.dataset.model }), 'ok');
  });
  $('#settingsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    S.cfg = readSettingsForm();
    save();
    updateStatus();
    closeSettings();
    toast(t('toast.saved'));
  });

  /* share + contact */
  $('#connectBtn').addEventListener('click', openSettings);
  $('#shareBtn').addEventListener('click', () => sharePage($('#shareBtn')));
  $('#footShare').addEventListener('click', () => sharePage($('#footShare')));
  $$('[data-contact-open]').forEach(el => el.addEventListener('click', openContact));
  $$('[data-close-contact]').forEach(el => el.addEventListener('click', closeContact));
  $('#contactForm').addEventListener('submit', submitContact);
  document.addEventListener('keydown', (e) => {
    if(e.key === 'Escape' && contactSheet && !contactSheet.hidden) closeContact();
  });

  /* global */
  document.addEventListener('keydown', (e) => {
    if(e.key === 'Escape'){
      if(!$('#settingsSheet').hidden) closeSettings();
      else hidePinTip();
    }
  });
  $('#brandHome').addEventListener('click', () => {
    setView('critique');
    window.scrollTo({ top:0, behavior:'smooth' });
  });
}

/* ------------------------------------------------------------------ *
 * Language selector — chrome shared by every localized page.
 * ------------------------------------------------------------------ */
/**
 * Attach listeners for the #langSelect dropdown: open/close,
 * mark the current page's language, navigate on option click.
 */
/**
 * Wire the language-picker dropdown.
 */
function wireChrome(){
  const langSelect = $('#langSelect');
  if(!langSelect) return;
  const langBtn = langSelect.querySelector('.lang-btn');
  const langMenu = langSelect.querySelector('.lang-menu');
  const langItems = Array.from(langMenu.querySelectorAll('li'));
  const langFull = langBtn.querySelector('.lang-full');
  const langCode = langBtn.querySelector('.lang-code');
  const curFile = location.pathname.split('/').pop() || 'index.html';
  /** Mark the current page's language in the menu and sync the button label. */
  const markLang = () => {
    langItems.forEach(li => {
      const on = li.dataset.value === curFile;
      li.setAttribute('aria-selected', on ? 'true' : 'false');
      if(on){ langFull.textContent = li.dataset.full; langCode.textContent = li.dataset.code; }
    });
  };
  /** Close the language dropdown. */
  const closeLang = () => { langMenu.hidden = true; langBtn.setAttribute('aria-expanded', 'false'); };
  markLang();
  langBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = langMenu.hidden;
    langMenu.hidden = !open;
    langBtn.setAttribute('aria-expanded', String(open));
  });
  langItems.forEach(li => li.addEventListener('click', () => { location.href = li.dataset.value; }));
  document.addEventListener('click', (e) => { if(!langSelect.contains(e.target)) closeLang(); });
  document.addEventListener('keydown', (e) => { if(e.key === 'Escape') closeLang(); });
}

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */
/**
 * Boot: load state, render everything, wire events.
 */
function init(){
  toastEl = $('#toast');
  load();
  applyTheme();
  $('#subjectInput').value = S.brief.subject;
  renderBrief();
  renderSlots();
  renderStage();
  renderFeedback();
  renderCompareResult();
  updateStatus();
  setView('critique');
  wire();
  wireChrome();
}

/* Static i18n runs before init() so JS-rendered values (status pill,
 * badges, toasts) always win over the data-i18n fallbacks. */
applyStaticI18n();
init();
