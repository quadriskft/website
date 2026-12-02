// Ajánlatkérő lista (kosár) – a böngészőben tárolva, szerver nélkül.
const KEY = 'quadris-ajanlatkero-v1';
const listeners = new Set();

function read() {
  try {
    const items = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

let memory = null; // ha a localStorage nem elérhető (pl. privát mód)

function load() {
  return memory ?? read();
}

function save(items) {
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
    memory = null;
  } catch {
    memory = items;
  }
  listeners.forEach((fn) => fn(items));
  window.dispatchEvent(new CustomEvent('quote:change', { detail: items }));
}

export const quote = {
  items: load,
  count: () => load().length,
  has: (slug) => load().some((i) => i.slug === slug),
  add(product, qty = 1, note = '') {
    const items = load();
    const existing = items.find((i) => i.slug === product.slug);
    const n = String(note ?? '').trim();
    if (existing) {
      existing.qty = clampQty(existing.qty + qty, existing.unit === 'm' && !!existing.sqmPerM);
      if (n) existing.note = (existing.note ? `${existing.note}; ${n}` : n).slice(0, 300);
    } else items.push({ ...product, qty: clampQty(qty, product.unit === 'm' && !!product.sqmPerM), note: n.slice(0, 300) });
    save(items);
  },
  // Profil: hossz × darab méretsorok (cuts) és megjegyzés; ugyanazon hossz darabszáma összeadódik
  // stock: gyári szálhossz (mm) – ha meg van adva, a tétel mennyisége a szükséges teljes szálak száma („szál”),
  // a méretsorok (cuts) pedig a kért vágási lista
  addCuts(product, cuts, note = '', stock = 0) {
    const clean = normalizeCuts(cuts);
    if (!clean.length) return;
    const items = load();
    let item = items.find((i) => i.slug === product.slug);
    if (!item) {
      item = { ...product, qty: 0, note: '', cuts: [] };
      items.push(item);
    }
    if (stock) {
      item.stock = stock;
      item.unit = 'szál';
    }
    item.cuts = normalizeCuts([...(item.cuts ?? []), ...clean]);
    item.qty = item.stock ? barsNeeded(item.cuts, item.stock) : totalPcs(item.cuts);
    const n = String(note ?? '').trim();
    if (n) item.note = (item.note ? `${item.note}; ${n}` : n).slice(0, 300);
    save(items);
  },
  addCustom(name, qty = 1, note = '') {
    const items = load();
    items.push({ slug: `egyedi-${Date.now()}`, custom: true, name, code: '', qty: clampQty(qty), note });
    save(items);
  },
  update(slug, changes) {
    const items = load();
    const item = items.find((i) => i.slug === slug);
    if (!item) return;
    Object.assign(item, changes);
    if ('cuts' in changes) {
      item.cuts = normalizeCuts(item.cuts);
      if (item.cuts.length) item.qty = item.stock ? barsNeeded(item.cuts, item.stock) : totalPcs(item.cuts);
      else delete item.cuts;
    }
    if ('qty' in changes) item.qty = clampQty(item.qty, item.unit === 'm' && !!item.sqmPerM);
    save(items);
  },
  remove(slug) {
    save(load().filter((i) => i.slug !== slug));
  },
  clear() {
    save([]);
  },
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

// frac: tört mennyiség is megadható (méterre rendelhető lemezek) – két tizedesre kerekítve, legalább 1
export function clampQty(value, frac = false) {
  const v = Number(String(value).replace(',', '.'));
  const n = frac ? Math.round(v * 100) / 100 : Math.round(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), 99999) : 1;
}

export function clampLen(value) {
  const n = Math.round(Number(String(value).replace(',', '.')));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 30000) : 0;
}

// Érvényes sorok; az azonos hosszúságú sorok darabszáma összevonva, hossz szerint csökkenő sorrendben
export function normalizeCuts(cuts) {
  const map = new Map();
  for (const c of Array.isArray(cuts) ? cuts : []) {
    const len = clampLen(c?.len);
    if (!len) continue;
    map.set(len, (map.get(len) ?? 0) + clampQty(c?.pcs));
  }
  return [...map].sort((a, b) => b[0] - a[0]).slice(0, 50).map(([len, pcs]) => ({ len, pcs: Math.min(pcs, 99999) }));
}

export const totalPcs = (cuts) => (cuts ?? []).reduce((n, c) => n + c.pcs, 0);

// Hány teljes (stock mm hosszú) szál kell a vágási listához: minden kért darabhoz külön teljes szál tartozik
// (vágás esetén is a teljes szál fizetendő, a maradékból nem számolunk másik darabot); a szálnál hosszabb darab több szálat foglal.
export function barsNeeded(cuts, stock) {
  let n = 0;
  for (const c of cuts ?? []) n += c.pcs * Math.max(1, Math.ceil(c.len / stock));
  return Math.min(n, 99999);
}
// a ténylegesen vágott darabok száma (a teljes szál hosszával megegyező tétel nem vágott)
export const cutPcs = (cuts, stock) => (cuts ?? []).reduce((n, c) => n + (c.len % stock ? c.pcs : 0), 0);
export const metersOf = (cuts) => (cuts ?? []).reduce((n, c) => n + c.len * c.pcs, 0) / 1000;

// "3 db × 6000 mm, 2 db × 2500 mm"
export const cutsText = (cuts) => (cuts ?? []).map((c) => `${c.pcs} db × ${c.len.toLocaleString('hu-HU')} mm`).join(', ');

// Más fülön történt változás átvétele
window.addEventListener('storage', (e) => {
  if (e.key === KEY) {
    const items = read();
    listeners.forEach((fn) => fn(items));
    window.dispatchEvent(new CustomEvent('quote:change', { detail: items }));
  }
});
