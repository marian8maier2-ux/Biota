'use strict';
/*
 * Biota — versiunea 1: biblioteca de specii.
 *
 * Datele stau local, în IndexedDB (baza de date a browserului), sub numele "biota-db".
 * Numele e diferit de cel al herbarului, pentru că ambele aplicații stau pe aceeași
 * adresă GitHub Pages și împart stocarea browserului.
 *
 * Baza de date are de la început toate "rafturile" (object stores) din plan,
 * chiar dacă versiunea 1 folosește doar speciile și pozele:
 *   species       — fișele speciilor (biblioteca)
 *   observations  — observațiile de teren (versiunea 2)
 *   history       — istoricul schimbărilor de nivel/certitudine (versiunea 2)
 *   photos        — pozele, separat de fișe, legate prin ownerId
 * Așa, când adăugăm observațiile, nu trebuie mutate datele deja salvate.
 *
 * Forma unei observații (pentru versiunea 2, ca referință):
 * { id, speciesId | null, speciesBanuita, status: 'de-terminat' | 'complet',
 *   data, ora, vreme, loc, lat, lon, altitudine,
 *   ceS_aObservat: ['animal','urme','sunet',...], nrExemplare,
 *   sursaTip: 'direct' | 'relatat' | 'literatura' | 'online',
 *   persoana: { experienta, frecventa, unde, cand }, interviu,
 *   certitudine: 'verificare' | 'controversat' | 'sigur',
 *   opinii: [{ cine, ce, argumente, data }], parereaMeaInitiala,
 *   nivelConfirmare: 'neverificat' | 'coroborat' | 'confirmat', photoIds: [] }
 * Intrare de istoric: { id, targetType, targetId, data, camp, deLa, la, motiv, dovezi }
 */

/* ---------- Baza de date ---------- */

const DB_NAME = 'biota-db';
const DB_VERSION = 1;
const EXPORT_VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('species')) {
        const s = db.createObjectStore('species', { keyPath: 'id' });
        s.createIndex('numeStiintific', 'numeStiintific');
      }
      if (!db.objectStoreNames.contains('observations')) {
        const o = db.createObjectStore('observations', { keyPath: 'id' });
        o.createIndex('speciesId', 'speciesId');
        o.createIndex('status', 'status');
      }
      if (!db.objectStoreNames.contains('history')) {
        const h = db.createObjectStore('history', { keyPath: 'id' });
        h.createIndex('targetId', 'targetId');
      }
      if (!db.objectStoreNames.contains('photos')) {
        const p = db.createObjectStore('photos', { keyPath: 'id' });
        p.createIndex('ownerId', 'ownerId');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const dbReady = openDB();

const asPromise = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const txDone = (t) => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });

const db = {
  async all(store) { const d = await dbReady; return asPromise(d.transaction(store).objectStore(store).getAll()); },
  async get(store, id) { const d = await dbReady; return asPromise(d.transaction(store).objectStore(store).get(id)); },
  async byIndex(store, index, value) { const d = await dbReady; return asPromise(d.transaction(store).objectStore(store).index(index).getAll(value)); },
  async put(store, value) { const d = await dbReady; const t = d.transaction(store, 'readwrite'); t.objectStore(store).put(value); return txDone(t); },
  async del(store, id) { const d = await dbReady; const t = d.transaction(store, 'readwrite'); t.objectStore(store).delete(id); return txDone(t); },
};

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

/* ---------- Câmpurile fișei ---------- */

const OPT = {
  medii: [['terestru', 'Terestru'], ['acvatic', 'Acvatic'], ['aerian', 'Aerian']],
  clasa: ['Mamifere', 'Păsări', 'Reptile', 'Amfibieni', 'Pești', 'Insecte', 'Arahnide', 'Crustacee', 'Moluște', 'Altele'],
  regim: ['Erbivor', 'Carnivor', 'Omnivor', 'Insectivor', 'Piscivor', 'Detritivor', 'Altul'],
  iucn: [['NE', 'NE — neevaluat'], ['DD', 'DD — date insuficiente'], ['LC', 'LC — risc scăzut'], ['NT', 'NT — aproape amenințat'],
         ['VU', 'VU — vulnerabil'], ['EN', 'EN — periclitat'], ['CR', 'CR — critic periclitat'], ['EW', 'EW — dispărut din sălbăticie'], ['EX', 'EX — dispărut']],
  pericol: [['inofensiv', 'Inofensiv'], ['veninos', 'Veninos'], ['pradator', 'Prădător periculos']],
  indirect: ['Boli transmisibile la om', 'Paraziți (căpușe etc.)'],
  ritm: ['Diurn', 'Nocturn', 'Crepuscular', 'Variabil'],
  deplasare: ['Biped', 'Patruped', 'Târâtor', 'Zburător', 'Planator', 'Înotător', 'Săritor', 'Cățărător'],
  adaptari: ['Hibernează', 'Migrează', 'Blană groasă', 'Strat de grăsime', 'Năpârlire sezonieră'],
  tipApe: ['Dulci', 'Sărate', 'Salmastre', 'Curgătoare', 'Stătătoare'],
  respiratie: ['Branhii', 'Plămâni', 'Cutanată'],
};

// Grupurile de câmpuri. "showIf" = grupul apare doar dacă specia are eticheta respectivă.
const GROUPS = [
  { id: 'id', title: 'Identificare' },
  { id: 'gen', title: 'Informații generale' },
  { id: 'cons', title: 'Conservare și protecție' },
  { id: 'per', title: 'Pericol pentru om', note: 'Informație verificată: completează întotdeauna și sursa.' },
  { id: 'ter', title: 'Specific terestru', showIf: 'terestru' },
  { id: 'acv', title: 'Specific acvatic', showIf: 'acvatic' },
  { id: 'extra', title: 'Extra' },
];

// Toate câmpurile sunt "plate" (direct pe fișă), deci un câmp se poate muta
// dintr-un grup în altul doar schimbând "group" aici, fără să atingi datele salvate.
const FIELDS = [
  { g: 'id', k: 'numeStiintific', l: 'Nume științific', t: 'text', required: true, ph: 'ex. Canis lupus' },
  { g: 'id', k: 'numeComun', l: 'Nume comun', t: 'text', ph: 'ex. lup' },
  { g: 'id', k: 'clasa', l: 'Clasă', t: 'select', o: OPT.clasa },
  { g: 'id', k: 'ordin', l: 'Ordin', t: 'text', ph: 'ex. Carnivora' },
  { g: 'id', k: 'familie', l: 'Familie', t: 'text', ph: 'ex. Canidae' },
  { g: 'id', k: 'medii', l: 'Mediu', t: 'multi', o: OPT.medii, hint: 'poți bifa mai multe' },

  { g: 'gen', k: 'regimAlimentar', l: 'Regim alimentar', t: 'select', o: OPT.regim },
  { g: 'gen', k: 'hrana', l: 'Hrana specifică', t: 'textarea' },
  { g: 'gen', k: 'dimensiuni', l: 'Dimensiuni și greutate', t: 'dims' },
  { g: 'gen', k: 'sperantaViata', l: 'Speranța de viață', t: 'text', ph: 'ex. 8–13 ani în sălbăticie' },
  { g: 'gen', k: 'reproducere', l: 'Mod de reproducere', t: 'textarea' },
  { g: 'gen', k: 'ritm', l: 'Perioada de activitate', t: 'multi', o: OPT.ritm },
  { g: 'gen', k: 'sezonImperechere', l: 'Sezonul de împerechere', t: 'text' },
  { g: 'gen', k: 'semnePrezenta', l: 'Semne de prezență', t: 'textarea', hint: 'urme, excremente, roaderi' },
  { g: 'gen', k: 'distributie', l: 'Distribuție', t: 'textarea', hint: 'în România și în Maramureș' },

  { g: 'cons', k: 'statutIUCN', l: 'Statut IUCN (global)', t: 'select', o: OPT.iucn },
  { g: 'cons', k: 'cartaRosie', l: 'Cartea Roșie a României', t: 'text' },
  { g: 'cons', k: 'protectieLegala', l: 'Protecție prin lege', t: 'textarea', ph: 'ex. Directiva Habitate, anexa IV; Natura 2000' },

  { g: 'per', k: 'pericolNivel', l: 'Nivel de pericol', t: 'select', o: OPT.pericol },
  { g: 'per', k: 'pericolIndirect', l: 'Pericole indirecte', t: 'multi', o: OPT.indirect },
  { g: 'per', k: 'pericolDetalii', l: 'Detalii', t: 'textarea' },
  { g: 'per', k: 'pericolSursa', l: 'Sursa', t: 'text', ph: 'articol, carte, site oficial' },

  { g: 'ter', k: 'deplasare', l: 'Mod de deplasare', t: 'multi', o: OPT.deplasare },
  { g: 'ter', k: 'habitat', l: 'Habitat', t: 'textarea', ph: 'ex. păduri de fag și conifere, peșteri' },
  { g: 'ter', k: 'adaptari', l: 'Adaptări la climat', t: 'multi', o: OPT.adaptari },

  { g: 'acv', k: 'tipApe', l: 'Tipul de ape', t: 'multi', o: OPT.tipApe },
  { g: 'acv', k: 'adancime', l: 'Adâncimea la care trăiește', t: 'text' },
  { g: 'acv', k: 'respiratie', l: 'Mod de respirație', t: 'multi', o: OPT.respiratie },
  { g: 'acv', k: 'temperaturaApa', l: 'Temperatura apei preferată', t: 'text' },

  { g: 'extra', k: 'curiozitati', l: 'Curiozități', t: 'textarea', disclaimer: true },
  { g: 'extra', k: 'note', l: 'Notițele mele', t: 'textarea' },
];

const MEDII_FIELD = FIELDS.find((f) => f.k === 'medii');

const DIM_ROWS = [['general', 'General'], ['m', 'Mascul'], ['f', 'Femelă']];
const DIM_COLS = [['lmin', 'Lungime min (cm)'], ['lmax', 'Lungime max (cm)'], ['gmin', 'Greutate min (kg)'], ['gmax', 'Greutate max (kg)']];

/* ---------- Utilitare ---------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const optValue = (o) => (Array.isArray(o) ? o[0] : o);
const optLabel = (o) => (Array.isArray(o) ? o[1] : o);
const labelFor = (field, value) => { const o = (field.o || []).find((x) => optValue(x) === value); return o ? optLabel(o) : value; };

function isEmpty(v) {
  if (v == null) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.values(v).every(isEmpty);
  return false;
}

function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, ms);
}

const ICON_PAW = '<svg viewBox="0 0 24 24" fill="currentColor"><ellipse cx="12" cy="16" rx="4.5" ry="3.8"/><circle cx="6" cy="10" r="2"/><circle cx="9.5" cy="6.5" r="2"/><circle cx="14.5" cy="6.5" r="2"/><circle cx="18" cy="10" r="2"/></svg>';

function dangerChip(s) {
  if (s.pericolNivel === 'veninos') return '<span class="chip danger">Veninos</span>';
  if (s.pericolNivel === 'pradator') return '<span class="chip danger">Prădător periculos</span>';
  if (s.pericolIndirect && s.pericolIndirect.length) return '<span class="chip warn">Pericol indirect</span>';
  return '';
}

/* ---------- Poze ---------- */

// Micșorăm pozele înainte să le salvăm (max 1600 px, JPEG), ca să nu umplem telefonul.
function compressImage(file, maxSide = 1600, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Poza nu a putut fi citită.')); };
    img.src = url;
  });
}

async function photosOf(ownerId) {
  const list = await db.byIndex('photos', 'ownerId', ownerId);
  return list.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
}

function openLightbox(src) {
  const lb = document.createElement('div');
  lb.className = 'lightbox';
  lb.innerHTML = `<img src="${src}" alt="">`;
  lb.addEventListener('click', () => lb.remove());
  document.body.appendChild(lb);
}

/* ---------- Router ---------- */

const app = $('#app');
const listState = { q: '', medii: [], clasa: '' };

async function route() {
  const parts = (location.hash.slice(1) || '/').split('/').filter(Boolean);
  window.scrollTo(0, 0);
  try {
    if (parts[0] === 'specie' && parts[1]) return await viewSpecies(parts[1]);
    if (parts[0] === 'nou') return await viewForm(null);
    if (parts[0] === 'editare' && parts[1]) return await viewForm(parts[1]);
    if (parts[0] === 'compara') return await viewCompare();
    if (parts[0] === 'date') return await viewData();
    return await viewList();
  } catch (err) {
    console.error(err);
    app.innerHTML = `<div class="empty"><p>A apărut o eroare: ${esc(err.message)}</p><a class="btn" href="#/">Înapoi la listă</a></div>`;
  }
}
window.addEventListener('hashchange', route);

/* ---------- Lista de specii ---------- */

async function viewList() {
  const all = await db.all('species');
  all.sort((a, b) => (a.numeStiintific || '').localeCompare(b.numeStiintific || ''));
  const thumbs = new Map();
  for (const s of all) {
    if (s.photoIds && s.photoIds[0]) {
      const p = await db.get('photos', s.photoIds[0]);
      if (p) thumbs.set(s.id, p.dataUrl);
    }
  }

  app.innerHTML = `
    <input class="search" type="search" placeholder="Caută după nume științific, nume comun, familie…" value="${esc(listState.q)}" aria-label="Caută">
    <div class="filters">
      ${OPT.medii.map(([v, l]) => `<button type="button" class="chip" data-mediu="${v}" aria-pressed="${listState.medii.includes(v)}">${l}</button>`).join('')}
      <select class="inline" aria-label="Filtru clasă">
        <option value="">Toate clasele</option>
        ${OPT.clasa.map((c) => `<option ${listState.clasa === c ? 'selected' : ''}>${c}</option>`).join('')}
      </select>
    </div>
    <div class="count"></div>
    <div class="list"></div>`;

  const listEl = $('.list', app);
  const countEl = $('.count', app);

  function render() {
    const q = norm(listState.q);
    const shown = all.filter((s) => {
      if (q && ![s.numeStiintific, s.numeComun, s.familie, s.ordin].some((x) => norm(x).includes(q))) return false;
      if (listState.medii.length && !listState.medii.every((m) => (s.medii || []).includes(m))) return false;
      if (listState.clasa && s.clasa !== listState.clasa) return false;
      return true;
    });
    countEl.textContent = all.length ? `${shown.length} din ${all.length} specii` : '';
    if (!all.length) {
      listEl.innerHTML = `<div class="empty"><p>Biblioteca e goală.</p><a class="btn primary" href="#/nou">Adaugă prima specie</a></div>`;
      return;
    }
    if (!shown.length) { listEl.innerHTML = `<div class="empty">Nicio specie nu corespunde filtrelor.</div>`; return; }
    listEl.innerHTML = shown.map((s) => `
      <a class="card" href="#/specie/${s.id}">
        ${thumbs.has(s.id) ? `<img class="thumb" src="${thumbs.get(s.id)}" alt="">` : `<div class="thumb">${ICON_PAW}</div>`}
        <div>
          <div class="t1 sci">${esc(s.numeStiintific)}</div>
          <div class="t2">${esc(s.numeComun || '')}${s.clasa ? ' · ' + esc(s.clasa) : ''}</div>
          <div class="chips">
            ${(s.medii || []).map((m) => `<span class="chip static">${esc(labelFor(MEDII_FIELD, m))}</span>`).join('')}
            ${dangerChip(s)}
          </div>
        </div>
      </a>`).join('');
  }

  $('.search', app).addEventListener('input', (e) => { listState.q = e.target.value; render(); });
  $$('[data-mediu]', app).forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.mediu;
    listState.medii = listState.medii.includes(v) ? listState.medii.filter((x) => x !== v) : [...listState.medii, v];
    b.setAttribute('aria-pressed', listState.medii.includes(v));
    render();
  }));
  $('select.inline', app).addEventListener('change', (e) => { listState.clasa = e.target.value; render(); });
  render();
}

/* ---------- Fișa speciei (citire) ---------- */

function renderValue(f, v) {
  if (f.t === 'multi') return (v || []).map((x) => `<span class="chip static">${esc(labelFor(f, x))}</span>`).join(' ');
  if (f.t === 'select') return esc(labelFor(f, v));
  if (f.t === 'dims') {
    const range = (a, b) => (isEmpty(a) ? esc(b) : isEmpty(b) || a === b ? esc(a) : `${esc(a)}–${esc(b)}`);
    return DIM_ROWS.filter(([r]) => !isEmpty(v[r])).map(([r, label]) => {
      const d = v[r] || {};
      const parts = [];
      if (!isEmpty(d.lmin) || !isEmpty(d.lmax)) parts.push(`lungime ${range(d.lmin, d.lmax)} cm`);
      if (!isEmpty(d.gmin) || !isEmpty(d.gmax)) parts.push(`greutate ${range(d.gmin, d.gmax)} kg`);
      return `<div><strong>${label}:</strong> ${parts.join(' · ')}</div>`;
    }).join('');
  }
  return `<span class="pre">${esc(v)}</span>`;
}

function groupVisible(group, s) {
  return !group.showIf || (s.medii || []).includes(group.showIf);
}

async function viewSpecies(id) {
  const s = await db.get('species', id);
  if (!s) { app.innerHTML = `<div class="empty"><p>Specia nu există.</p><a class="btn" href="#/">Înapoi</a></div>`; return; }
  const photos = await photosOf(id);

  let html = `<a class="back" href="#/">← Lista</a>
    <article class="sheet">
      <header class="row spread">
        <div>
          <h1 class="sci">${esc(s.numeStiintific)}</h1>
          <div class="sub">${esc(s.numeComun || '')}</div>
        </div>
        <div class="row">
          <a class="btn small" href="#/editare/${s.id}">Editează</a>
        </div>
      </header>`;

  if (photos.length) html += `<div class="gallery">${photos.map((p) => `<img src="${p.dataUrl}" alt="Poză ${esc(s.numeStiintific)}" loading="lazy">`).join('')}</div>`;

  for (const g of GROUPS) {
    if (!groupVisible(g, s)) continue;
    // Câmpurile goale se ascund automat la citire.
    const fields = FIELDS.filter((f) => f.g === g.id && !isEmpty(s[f.k]) && !(g.id === 'id' && ['numeStiintific', 'numeComun'].includes(f.k)));
    if (!fields.length) continue;
    html += `<section class="section"><h2>${g.title}</h2>`;
    if (g.id === 'per' && isEmpty(s.pericolSursa)) html += `<div class="disclaimer">Lipsește sursa pentru informația de pericol.</div>`;
    html += `<dl class="fields">`;
    for (const f of fields) {
      if (f.disclaimer) html += `</dl><div class="disclaimer">Curiozitățile pot să nu fie verificate.</div><dl class="fields">`;
      html += `<dt>${f.l}</dt><dd>${renderValue(f, s[f.k])}</dd>`;
    }
    html += `</dl></section>`;
  }

  const stages = (s.cicluViata || []).filter((st) => !isEmpty(st));
  if (stages.length) {
    html += `<section class="section"><h2>Ciclu de viață</h2>${stages.map((st, i) => `
      <div class="stage">
        <strong>${i + 1}. ${esc(st.nume || 'Etapă')}</strong>
        <div class="meta">${[st.durata && esc(st.durata), (st.medii || []).map((m) => esc(labelFor(MEDII_FIELD, m))).join(', ')].filter(Boolean).join(' · ')}</div>
        ${st.rezumat ? `<div>${esc(st.rezumat)}</div>` : ''}
      </div>`).join('')}</section>`;
  }

  const hidden = FIELDS.filter((f) => isEmpty(s[f.k])).length;
  html += `<p class="muted">${hidden ? `${hidden} câmpuri goale sunt ascunse. ` : ''}Ultima modificare: ${new Date(s.updatedAt).toLocaleString('ro-RO')}</p>
    </article>`;

  app.innerHTML = html;
  $$('.gallery img', app).forEach((img) => img.addEventListener('click', () => openLightbox(img.src)));
}

/* ---------- Formular (adăugare/editare) ---------- */

function inputFor(f, v) {
  const name = `f_${f.k}`;
  const hint = f.hint ? ` <span class="hint">(${f.hint})</span>` : '';
  if (f.t === 'text') return `<div class="field"><label for="${name}">${f.l}${f.required ? ' *' : ''}${hint}</label><input type="text" id="${name}" name="${f.k}" value="${esc(v)}" placeholder="${esc(f.ph || '')}" ${f.required ? 'required' : ''}></div>`;
  if (f.t === 'textarea') return `<div class="field"><label for="${name}">${f.l}${hint}</label>${f.disclaimer ? '<div class="disclaimer">Curiozitățile pot să nu fie verificate; vor fi marcate ca atare.</div>' : ''}<textarea id="${name}" name="${f.k}" placeholder="${esc(f.ph || '')}">${esc(v)}</textarea></div>`;
  if (f.t === 'select') return `<div class="field"><label for="${name}">${f.l}${hint}</label><select id="${name}" name="${f.k}"><option value="">—</option>${f.o.map((o) => `<option value="${esc(optValue(o))}" ${optValue(o) === v ? 'selected' : ''}>${esc(optLabel(o))}</option>`).join('')}</select></div>`;
  if (f.t === 'multi') return `<div class="field"><span class="label">${f.l}${hint}</span><div class="checks" data-multi="${f.k}">${f.o.map((o) => `<label><input type="checkbox" value="${esc(optValue(o))}" ${(v || []).includes(optValue(o)) ? 'checked' : ''}> ${esc(optLabel(o))}</label>`).join('')}</div></div>`;
  if (f.t === 'dims') {
    const d = v || {};
    return `<div class="field"><span class="label">${f.l} <span class="hint">(completează doar ce știi; rândurile Mascul/Femelă pentru specii cu diferențe între sexe)</span></span>
      <div class="dimsgrid" data-dims="${f.k}"><span></span>${DIM_COLS.map(([, l]) => `<span class="h">${l}</span>`).join('')}
      ${DIM_ROWS.map(([r, rl]) => `<span>${rl}</span>${DIM_COLS.map(([c, cl]) => `<input type="number" step="any" min="0" inputmode="decimal" data-r="${r}" data-c="${c}" value="${esc((d[r] || {})[c] ?? '')}" aria-label="${rl} — ${cl}">`).join('')}`).join('')}
      </div></div>`;
  }
  return '';
}

function stageBox(st = {}) {
  return `<div class="stagebox" data-stage>
    <div class="field"><label>Numele etapei</label><input type="text" data-s="nume" value="${esc(st.nume)}" placeholder="ex. mormoloc"></div>
    <div class="field"><label>Durată</label><input type="text" data-s="durata" value="${esc(st.durata)}" placeholder="ex. 6–9 săptămâni"></div>
    <div class="field"><span class="label">Mediu</span><div class="checks" data-s-medii>${OPT.medii.map(([v, l]) => `<label><input type="checkbox" value="${v}" ${(st.medii || []).includes(v) ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
    <div class="field"><label>Rezumat</label><textarea data-s="rezumat" placeholder="ce se schimbă în această etapă">${esc(st.rezumat)}</textarea></div>
    <button type="button" class="btn small danger" data-remove-stage>Șterge etapa</button>
  </div>`;
}

async function viewForm(id) {
  const existing = id ? await db.get('species', id) : null;
  if (id && !existing) { app.innerHTML = `<div class="empty"><p>Specia nu există.</p><a class="btn" href="#/">Înapoi</a></div>`; return; }
  const s = existing || { medii: [], cicluViata: [] };
  const photos = id ? await photosOf(id) : [];
  const removedPhotos = new Set();
  const newPhotos = []; // { id, dataUrl }

  app.innerHTML = `
    <a class="back" href="${id ? '#/specie/' + id : '#/'}">← Renunță</a>
    <h1>${id ? 'Editează specia' : 'Specie nouă'}</h1>
    <form novalidate>
      <section class="section"><h2>Poze</h2>
        <div class="photoedit"></div>
        <label class="btn small"><input type="file" accept="image/*" multiple hidden id="photoInput"> + Adaugă poze</label>
      </section>
      ${GROUPS.map((g) => `
        <section class="section" data-group="${g.id}" ${g.showIf ? `data-showif="${g.showIf}"` : ''}>
          <h2>${g.title}</h2>${g.note ? `<p class="note">${g.note}</p>` : ''}
          ${FIELDS.filter((f) => f.g === g.id).map((f) => inputFor(f, s[f.k])).join('')}
        </section>`).join('')}
      <section class="section"><h2>Ciclu de viață</h2>
        <p class="note">Opțional. Pentru speciile care trec prin etape diferite (larvă, mormoloc, adult). Oricâte etape.</p>
        <div id="stages">${(s.cicluViata || []).map(stageBox).join('')}</div>
        <button type="button" class="btn small" id="addStage">+ Adaugă etapă</button>
      </section>
      <div class="sticky-actions">
        ${id ? '<button type="button" class="btn danger" id="deleteBtn">Șterge specia</button>' : ''}
        <button type="submit" class="btn primary">Salvează</button>
      </div>
    </form>`;

  const form = $('form', app);

  // Grupurile "Specific terestru/acvatic" apar doar dacă e bifat mediul respectiv.
  function syncGroups() {
    const medii = $$('[data-multi="medii"] input:checked', form).map((i) => i.value);
    $$('[data-showif]', form).forEach((sec) => { sec.hidden = !medii.includes(sec.dataset.showif); });
  }
  $$('[data-multi="medii"] input', form).forEach((i) => i.addEventListener('change', syncGroups));
  syncGroups();

  // Poze
  const photoWrap = $('.photoedit', form);
  function renderPhotos() {
    const items = [
      ...photos.map((p) => ({ id: p.id, src: p.dataUrl, removed: removedPhotos.has(p.id), old: true })),
      ...newPhotos.map((p) => ({ id: p.id, src: p.dataUrl, removed: false, old: false })),
    ];
    photoWrap.innerHTML = items.map((p) => `<div class="ph ${p.removed ? 'removed' : ''}"><img src="${p.src}" alt=""><button type="button" data-ph="${p.id}" title="${p.removed ? 'Păstrează' : 'Scoate'}">${p.removed ? '↺' : '×'}</button></div>`).join('');
    $$('[data-ph]', photoWrap).forEach((b) => b.addEventListener('click', () => {
      const pid = b.dataset.ph;
      const ni = newPhotos.findIndex((p) => p.id === pid);
      if (ni >= 0) newPhotos.splice(ni, 1);
      else if (removedPhotos.has(pid)) removedPhotos.delete(pid);
      else removedPhotos.add(pid);
      renderPhotos();
    }));
  }
  renderPhotos();
  $('#photoInput', form).addEventListener('change', async (e) => {
    for (const file of e.target.files) {
      try { newPhotos.push({ id: uid(), dataUrl: await compressImage(file) }); } catch (err) { toast(err.message); }
    }
    e.target.value = '';
    renderPhotos();
  });

  // Etape
  const stagesEl = $('#stages', form);
  const bindStage = (box) => $('[data-remove-stage]', box).addEventListener('click', () => box.remove());
  $$('[data-stage]', stagesEl).forEach(bindStage);
  $('#addStage', form).addEventListener('click', () => {
    stagesEl.insertAdjacentHTML('beforeend', stageBox());
    bindStage(stagesEl.lastElementChild);
  });

  if (id) $('#deleteBtn', form).addEventListener('click', async () => {
    if (!confirm(`Ștergi definitiv specia „${s.numeStiintific}” și pozele ei? Acțiunea nu poate fi anulată.`)) return;
    for (const p of photos) await db.del('photos', p.id);
    await db.del('species', id);
    toast('Specia a fost ștearsă.');
    location.hash = '#/';
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    $$('.error', form).forEach((el) => el.remove());
    const data = { ...s };

    for (const f of FIELDS) {
      if (f.t === 'multi') data[f.k] = $$(`[data-multi="${f.k}"] input:checked`, form).map((i) => i.value);
      else if (f.t === 'dims') {
        const d = {};
        $$(`[data-dims="${f.k}"] input`, form).forEach((i) => {
          if (i.value !== '') { d[i.dataset.r] = d[i.dataset.r] || {}; d[i.dataset.r][i.dataset.c] = i.value; }
        });
        data[f.k] = d;
      } else data[f.k] = form.elements[f.k].value.trim();
    }
    data.cicluViata = $$('[data-stage]', stagesEl).map((box) => ({
      nume: $('[data-s="nume"]', box).value.trim(),
      durata: $('[data-s="durata"]', box).value.trim(),
      medii: $$('[data-s-medii] input:checked', box).map((i) => i.value),
      rezumat: $('[data-s="rezumat"]', box).value.trim(),
    })).filter((st) => !isEmpty(st));

    // Verificări
    const errors = [];
    if (!data.numeStiintific) errors.push(['numeStiintific', 'Numele științific e obligatoriu.']);
    const hasDanger = !isEmpty(data.pericolNivel) || !isEmpty(data.pericolIndirect) || !isEmpty(data.pericolDetalii);
    if (hasDanger && !data.pericolSursa) errors.push(['pericolSursa', 'Informația de pericol trebuie să aibă o sursă.']);
    if (errors.length) {
      for (const [k, msg] of errors) form.elements[k].insertAdjacentHTML('afterend', `<div class="error">${msg}</div>`);
      form.elements[errors[0][0]].focus();
      toast('Verifică câmpurile marcate.');
      return;
    }

    const others = (await db.all('species')).filter((x) => x.id !== s.id && norm(x.numeStiintific) === norm(data.numeStiintific));
    if (others.length && !confirm(`Există deja o fișă pentru „${data.numeStiintific}”. Salvezi totuși una nouă?`)) return;

    const now = new Date().toISOString();
    data.id = s.id || uid();
    data.createdAt = s.createdAt || now;
    data.updatedAt = now;

    for (const pid of removedPhotos) await db.del('photos', pid);
    for (const p of newPhotos) await db.put('photos', { id: p.id, ownerId: data.id, ownerType: 'species', dataUrl: p.dataUrl, createdAt: now });
    data.photoIds = [...photos.filter((p) => !removedPhotos.has(p.id)).map((p) => p.id), ...newPhotos.map((p) => p.id)];

    await db.put('species', data);
    toast('Salvat.');
    location.hash = `#/specie/${data.id}`;
  });
}

/* ---------- Mod de studiu / comparație ---------- */

const cmpState = { ids: [], fields: null };

async function viewCompare() {
  const all = (await db.all('species')).sort((a, b) => (a.numeStiintific || '').localeCompare(b.numeStiintific || ''));
  const comparable = FIELDS.filter((f) => !['numeStiintific'].includes(f.k));
  if (!cmpState.fields) cmpState.fields = comparable.filter((f) => ['id', 'gen'].includes(f.g)).map((f) => f.k);
  cmpState.ids = cmpState.ids.filter((id) => all.some((s) => s.id === id));

  if (all.length < 2) {
    app.innerHTML = `<h1>Mod de studiu</h1><div class="empty">Ai nevoie de cel puțin două specii în bibliotecă ca să compari.</div>`;
    return;
  }

  app.innerHTML = `
    <h1>Mod de studiu</h1>
    <p class="muted">Alege speciile și câmpurile pe care vrei să le vezi. Fișele nu se modifică.</p>
    <details class="picker" ${cmpState.ids.length < 2 ? 'open' : ''}>
      <summary>Specii (<span id="nSp">${cmpState.ids.length}</span> alese)</summary>
      <input class="search" type="search" placeholder="Filtrează…" id="spFilter" style="margin-top:.6rem">
      <div class="pickgrid" id="spList">${all.map((s) => `<label data-name="${esc(norm(s.numeStiintific + ' ' + (s.numeComun || '')))}"><input type="checkbox" value="${s.id}" ${cmpState.ids.includes(s.id) ? 'checked' : ''}> <span class="sci">${esc(s.numeStiintific)}</span> <span class="muted">${esc(s.numeComun || '')}</span></label>`).join('')}</div>
    </details>
    <details class="picker">
      <summary>Câmpuri (<span id="nF">${cmpState.fields.length}</span> alese)</summary>
      ${GROUPS.map((g) => {
        const fs = comparable.filter((f) => f.g === g.id);
        if (!fs.length) return '';
        return `<div style="margin-top:.7rem"><div class="row spread"><strong>${g.title}</strong><button type="button" class="btn small" data-allgroup="${g.id}">Toate</button></div>
          <div class="checks" style="margin-top:.3rem">${fs.map((f) => `<label><input type="checkbox" data-field="${f.k}" data-g="${g.id}" ${cmpState.fields.includes(f.k) ? 'checked' : ''}> ${f.l}</label>`).join('')}</div></div>`;
      }).join('')}
      <div style="margin-top:.7rem"><label class="row"><input type="checkbox" id="cmpStages" ${cmpState.stages ? 'checked' : ''}> Ciclu de viață</label></div>
    </details>
    <div id="cmpOut"></div>`;

  const out = $('#cmpOut', app);
  function render() {
    $('#nSp', app).textContent = cmpState.ids.length;
    $('#nF', app).textContent = cmpState.fields.length + (cmpState.stages ? 1 : 0);
    const chosen = cmpState.ids.map((id) => all.find((s) => s.id === id)).filter(Boolean);
    if (chosen.length < 2) { out.innerHTML = `<div class="empty">Alege cel puțin două specii.</div>`; return; }
    let rows = '';
    for (const g of GROUPS) {
      // Arătăm un câmp dacă cel puțin o specie îl are completat; la celelalte apare „—”.
      const fs = comparable.filter((f) => f.g === g.id && cmpState.fields.includes(f.k) && chosen.some((s) => !isEmpty(s[f.k])));
      if (!fs.length) continue;
      rows += `<tr class="group"><th colspan="${chosen.length + 1}">${g.title}</th></tr>`;
      rows += fs.map((f) => `<tr><th>${f.l}</th>${chosen.map((s) => `<td>${isEmpty(s[f.k]) ? '<span class="none">—</span>' : renderValue(f, s[f.k])}</td>`).join('')}</tr>`).join('');
    }
    if (cmpState.stages && chosen.some((s) => (s.cicluViata || []).length)) {
      rows += `<tr class="group"><th colspan="${chosen.length + 1}">Ciclu de viață</th></tr><tr><th>Etape</th>${chosen.map((s) => `<td>${(s.cicluViata || []).length ? s.cicluViata.map((st, i) => `${i + 1}. ${esc(st.nume || 'Etapă')}${st.durata ? ' (' + esc(st.durata) + ')' : ''}`).join('<br>') : '<span class="none">—</span>'}</td>`).join('')}</tr>`;
    }
    if (!rows) { out.innerHTML = `<div class="empty">Niciuna dintre speciile alese nu are completate câmpurile selectate.</div>`; return; }
    out.innerHTML = `<div class="cmp-wrap"><table class="cmp" style="min-width:${96 + 130 * chosen.length}px"><thead><tr><th></th>${chosen.map((s) => `<th><a class="sci" href="#/specie/${s.id}">${esc(s.numeStiintific)}</a><div class="muted" style="font-weight:400">${esc(s.numeComun || '')}</div></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  $('#spFilter', app).addEventListener('input', (e) => {
    const q = norm(e.target.value);
    $$('#spList label', app).forEach((l) => { l.hidden = q && !l.dataset.name.includes(q); });
  });
  $$('#spList input', app).forEach((i) => i.addEventListener('change', () => {
    cmpState.ids = $$('#spList input:checked', app).map((x) => x.value);
    render();
  }));
  const syncFields = () => { cmpState.fields = $$('[data-field]:checked', app).map((x) => x.dataset.field); render(); };
  $$('[data-field]', app).forEach((i) => i.addEventListener('change', syncFields));
  $$('[data-allgroup]', app).forEach((b) => b.addEventListener('click', () => {
    const boxes = $$(`[data-g="${b.dataset.allgroup}"]`, app);
    const allOn = boxes.every((x) => x.checked);
    boxes.forEach((x) => { x.checked = !allOn; });
    syncFields();
  }));
  $('#cmpStages', app).addEventListener('change', (e) => { cmpState.stages = e.target.checked; render(); });
  render();
}

/* ---------- Backup și date ---------- */

async function viewData() {
  const [species, photos, observations] = await Promise.all([db.all('species'), db.all('photos'), db.all('observations')]);
  let storage = '';
  if (navigator.storage && navigator.storage.estimate) {
    const est = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    storage = `<p>Spațiu folosit: <strong>${(est.usage / 1048576).toFixed(1)} MB</strong> din aproximativ ${(est.quota / 1048576 / 1024).toFixed(1)} GB disponibili.</p>
      <p>${persisted ? 'Stocare protejată: browserul nu va șterge datele singur.' : 'Stocarea nu e încă protejată: browserul ar putea șterge datele dacă rămâne fără spațiu. Fă backup des.'}</p>`;
  }

  app.innerHTML = `
    <h1>Backup și date</h1>
    <section class="section"><h2>Ce ai salvat</h2>
      <p>${species.length} specii · ${photos.length} poze · ${observations.length} observații</p>
      ${storage}
    </section>
    <section class="section"><h2>Exportă</h2>
      <p class="note">Descarcă un fișier cu toate datele, inclusiv pozele. Păstrează-l în Google Drive sau mută-l pe celălalt dispozitiv.</p>
      <button class="btn primary" id="exportBtn">Descarcă backup</button>
    </section>
    <section class="section"><h2>Importă</h2>
      <p class="note">Adaugă datele dintr-un fișier de backup. Nu șterge nimic: dacă o fișă există în ambele locuri, se păstrează varianta modificată cel mai recent.</p>
      <label class="btn"><input type="file" accept="application/json,.json" hidden id="importInput"> Alege fișierul de backup</label>
    </section>`;

  $('#exportBtn', app).addEventListener('click', async () => {
    const payload = {
      app: 'biota', exportVersion: EXPORT_VERSION, exportedAt: new Date().toISOString(),
      species: await db.all('species'), observations: await db.all('observations'),
      history: await db.all('history'), photos: await db.all('photos'),
    };
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `biota-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });

  $('#importInput', app).addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { toast('Fișierul nu e un backup valid.'); return; }
    if (data.app !== 'biota') { toast('Fișierul nu e un backup Biota (poate e de la herbar?).'); return; }
    if (!confirm(`Importezi ${(data.species || []).length} specii și ${(data.photos || []).length} poze?`)) return;
    let added = 0, updated = 0;
    for (const store of ['species', 'observations', 'history', 'photos']) {
      for (const rec of data[store] || []) {
        if (!rec || !rec.id) continue;
        const cur = await db.get(store, rec.id);
        if (!cur) { await db.put(store, rec); if (store === 'species') added++; }
        else if ((rec.updatedAt || '') > (cur.updatedAt || '')) { await db.put(store, rec); if (store === 'species') updated++; }
      }
    }
    toast(`Import gata: ${added} specii noi, ${updated} actualizate.`, 4000);
    viewData();
  });
}

/* ---------- Pornire ---------- */

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker:', err)));
}
// Cerem browserului să nu șteargă datele singur (pe Android de obicei acceptă pentru aplicațiile instalate).
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

route();
