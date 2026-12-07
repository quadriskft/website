import { existsSync } from 'node:fs';
import catalog from '../data/catalog.json';
import extra from '../data/termekadatok.json';
import extended from '../data/bovitett.json';
import deleted from '../../data/torolt_termekek.json';
import fixes from '../../data/termek_javitasok.json';
import families from '../../data/termek_csaladok.json';
import cartons from '../../data/kedergumi_kiszereles.json';
import manual from '../../data/kezi_termekek.json';

// FONTOS: a termékadatokban lévő beszállító (supplier, supplierCode, source…) belső adat,
// a weboldalon soha nem jelenik meg.

// Az Excelből jövő alapadatok kiegészítése a beszállítói oldalakról letöltött
// képekkel és műszaki adatokkal (scripts/termekadatok/).
const excelProducts = catalog.products.map((p) => {
  const e = extra[p.slug];
  // áthelyezés: kézi javítás („move”: {group, category}) vagy a bővített kínálat átsorolása
  const move = fixes[p.slug]?.move ?? extended.moves?.[p.slug];
  const out = move ? { ...p, group: move.group, category: move.category } : p;
  const merged = !e ? out : {
    ...out,
    images: e.images?.length ? e.images : p.images,
    specs: { ...(e.specs ?? {}), ...p.specs },
    description: p.description || e.description || '',
    ...(e.documents?.length ? { documents: [...(p.documents ?? []), ...e.documents] } : {}),
    ...(e.videos?.length ? { videos: e.videos } : {}),
  };
  // kézi javítások (data/termek_javitasok.json): név, (gyártói) cikkszám, műszaki adat
  const f = fixes[p.slug];
  return f ? { ...merged, ...(f.name ? { name: f.name } : {}), ...(f.code ? { code: f.code } : {}), ...(f.codeLabel ? { codeLabel: f.codeLabel } : {}),
    ...(f.orderNote ? { orderNote: f.orderNote } : {}), ...(f.description ? { description: f.description } : {}),
    specs: withoutNull({ ...merged.specs, ...(f.specs ?? {}) }) } : merged;
});

// A beszállítók teljes kínálatából felvett további termékek (scripts/termekadatok/teljes_kinalat.py)
// a kézzel felvett termékek (data/kezi_termekek.json) ugyanúgy, mint a bővített kínálat termékei
const extendedProducts = [...(extended.products ?? []), ...(manual.products ?? [])].map((p) => {
  const move = fixes[p.slug]?.move;  // kézi áthelyezés, mint az Excel-termékeknél
  const out = {
    slug: p.slug, code: p.code, name: p.name, group: move?.group ?? p.group, category: move?.category ?? p.category,
    specs: p.specs ?? {}, images: p.images ?? [], description: p.description ?? '', documents: [], supplier: p.source,
    // a G&C teljes kínálatából felvett termékek kódja a gyártói cikkszám, a színe a névből / kódból (ZW = fekete)
    ...(p.source === 'G&C termékek' ? { codeLabel: 'Gyártói cikkszám', specs: { ...(gncColor(p) ? { Szín: gncColor(p) } : {}), ...(p.specs ?? {}) } } : {}),
  };
  // ha egy letöltő szkript képeket / adatokat adott hozzá (termekadatok.json), és a kézi javítások
  const e = extra[p.slug];
  const merged = e ? { ...out, images: e.images?.length ? e.images : out.images, specs: { ...out.specs, ...(e.specs ?? {}) },
    ...(e.description ? { description: e.description } : {}), ...(e.documents?.length ? { documents: e.documents } : {}),
    ...(e.videos?.length ? { videos: e.videos } : {}) } : out;
  const f = fixes[p.slug];
  return f ? { ...merged, ...(f.name ? { name: f.name } : {}), ...(f.code ? { code: f.code } : {}),
    ...(f.orderNote ? { orderNote: f.orderNote } : {}), ...(f.description ? { description: f.description } : {}),
    specs: withoutNull({ ...merged.specs, ...(f.specs ?? {}) }) } : merged;
});

// kézi javításban a null értékű műszaki adat törlendő (pl. a darabra adott termék gyári szálhossza)
function withoutNull(specs) {
  return Object.fromEntries(Object.entries(specs).filter(([, v]) => v !== null));
}

function gncColor(p) {
  const s = `${p.name} ${p.code ?? ''}`.toLowerCase();
  if (/fekete|-zw\b|\bzw\b/.test(s)) return 'fekete';
  if (/fehér/.test(s)) return 'fehér';
  if (/szürke/.test(s)) return 'szürke';
  return null;
}

// Egy cikkszám több kivitelben (pl. bal / jobb), a családban „clone”: a hiányzó tagok az első tag másolatai,
// saját képekkel / adatokkal (termekadatok.json a tag slugjával)
const cloneProducts = Object.entries(families).filter(([id, f]) => !id.startsWith('_') && f.clone).flatMap(([, f]) => {
  const [baseSlug, ...rest] = Object.keys(f.members);
  const base = [...excelProducts, ...extendedProducts].find((p) => p.slug === baseSlug);
  if (!base) return [];
  return rest.map((slug) => {
    const f = fixes[slug];  // a másolat saját kézi javításai (pl. név: „… jobbos”)
    return { ...base, slug, images: extra[slug]?.images ?? base.images, specs: { ...base.specs, ...(extra[slug]?.specs ?? {}), ...(f?.specs ?? {}) },
      ...(f?.name ? { name: f.name } : {}), ...(f?.description ? { description: f.description } : {}),
      ...(f && 'code' in f ? { code: f.code } : {}) };  // a másolatnak saját (akár üres) cikkszáma lehet
  });
});

// A beszállító / gyártó saját cikk- vagy profilszáma a műszaki adatok között sem jelenik meg (a Quadris kérése)
const SUPPLIER_CODE_SPEC = /^(cikkszám|profilszám) \((gyártói|gyári)\)$/i;
const withoutSupplierCodes = (p) =>
  Object.keys(p.specs ?? {}).some((k) => SUPPLIER_CODE_SPEC.test(k))
    ? { ...p, specs: Object.fromEntries(Object.entries(p.specs).filter(([k]) => !SUPPLIER_CODE_SPEC.test(k))) }
    : p;

// Sárvédők műszaki adatai (a Quadris kérése): a méretek egy tömbben elöl, utánuk az egyéb adatok (kerék, anyag, szín …),
// a végén a tömeg „Súly” néven
const MUDGUARD_SIZE = /^(belső szélesség|külső szélesség|szélesség|tetőhossz|ívhossz|hossz|fesztáv|húr|magasság|ívsugár|sugár|méret)\b/i;
const withMudguardWeight = (p) => {
  if (p.group !== 'sarvedok-szerszamosladak' || !['sarvedok', 'ives-sarvedok'].includes(p.category)) return p;
  const entries = Object.entries(p.specs ?? {});
  const isWeight = ([k]) => /^tömeg/i.test(k);
  const isSize = ([k]) => MUDGUARD_SIZE.test(k);
  return { ...p, specs: Object.fromEntries([
    ...entries.filter(isSize),
    ...entries.filter((e) => !isSize(e) && !isWeight(e)),
    ...entries.filter(isWeight).map(([k, v]) => [k.replace(/^tömeg/i, 'Súly'), v]),
  ]) };
};

// Profiloknál nem jelenik meg a látható felület, a kerület, a keresztmetszet és a profil típusa (a Quadris kérése);
// a kédergumiknál a keresztmetszet marad, ott az a termék jellemzője
const HIDDEN_PROFILE_SPEC = /^(látható felület|kerület|keresztmetszet|profil típusa)$/i;
const withoutProfileGeometry = (p) =>
  p.group !== 'kedergumik' && Object.keys(p.specs ?? {}).some((k) => HIDDEN_PROFILE_SPEC.test(k))
    ? { ...p, specs: Object.fromEntries(Object.entries(p.specs).filter(([k]) => !HIDDEN_PROFILE_SPEC.test(k))) }
    : p;

// A bővített katalógus angolul maradt színmegnevezései magyarul
function withHuColor(p) {
  const HU = { 'Black': 'fekete', 'Grey': 'szürke', 'Blue Transparent': 'kék, átlátszó', 'Black with blue dots': 'fekete, kék pöttyökkel',
    'Black with grey dots': 'fekete, szürke pöttyökkel', 'Black interspersed with colours': 'fekete, színes szemcsékkel', 'Ochreous': 'okkersárga' };
  const c = p.specs?.['Szín'];
  if (c) return HU[c] ? { ...p, specs: { ...p.specs, 'Szín': HU[c] } } : p;
  // a saját (Quadris) gumiszőnyegeknél a szín nem volt megadva: a gumi fekete, a víztiszta PVC átlátszó
  if (p.group !== 'gumiszonyegek') return p;
  const mat = String(p.specs?.['Anyag'] ?? '');
  const szin = /víztiszta/i.test(mat) ? 'átlátszó (víztiszta)' : /gumi|EPDM/i.test(mat) ? 'fekete' : '';
  return szin ? { ...p, specs: { ...p.specs, 'Szín': szin } } : p;
}

// Lemezeknél (alumínium, rétegelt, üvegszálas) sehol nem jelenik meg az elérhetőség („rendelésre” stb. – a Quadris kérése)
function withoutAvailability(p) {
  const SHEET_GROUPS = ['aluminium-lemezek', 'csuszasmentes-retegelt-padlo', 'uvegszalas-polieszter'];
  if (!SHEET_GROUPS.includes(p.group) || !Object.keys(p.specs ?? {}).some((k) => /^elérhetőség$/i.test(k))) return p;
  return { ...p, specs: Object.fromEntries(Object.entries(p.specs).filter(([k]) => !/^elérhetőség$/i.test(k))) };
}

// A tömeg minden terméknél „Súly” néven jelenik meg (a Quadris kérése)
const withWeightLabel = (p) => {
  if (!Object.keys(p.specs ?? {}).some((k) => /tömeg/i.test(k))) return p;
  return { ...p, specs: Object.fromEntries(Object.entries(p.specs).map(([k, v]) =>
    [k.replace(/^Tömeg/, 'Súly').replace(/tömege$/, 'súlya').replace(/tömeg/g, 'súly'), v])) };
};

// Gumi- és kéderprofilok: kartonra rendelhetők, a kartont nem bontjuk meg (data/kedergumi_kiszereles.json,
// scripts/termekadatok/sandprofile_kiszereles.py); a gyártói 1000 m feletti minimum is feltüntetve
const huNum = (n) => n.toLocaleString('hu-HU', { maximumFractionDigits: 2 });
function withCarton(p) {
  const c = cartons[p.slug];
  if (!c || typeof c !== 'object') return p;
  const parts = c.karton.split('x');
  const unitText = parts.length === 2 ? `${parts[0]} × ${parts[1]} m = ${huNum(c.karton_m)} m` : `${huNum(c.karton_m)} m`;
  const specs = Object.fromEntries(Object.entries(p.specs ?? {}).filter(([k]) => !/^(kiszerelés|minimális rendelés)/i.test(k)));
  specs['Kiszerelés (1 karton)'] = unitText;
  specs['Minimális rendelés'] = `1 karton (${huNum(c.karton_m)} m)`;
  let note = `Kartonra rendelhető: 1 karton = ${unitText}. A kartont nem bontjuk meg – a mennyiség kartonban értendő.`;
  if (c.gyartoi_min_m) {
    const n = Math.ceil(c.gyartoi_min_m / c.karton_m);
    specs['Gyártói minimális rendelés'] = `${huNum(c.gyartoi_min_m)} m (${n} karton)`;
    note += ` A gyártó minimális rendelési mennyisége ${huNum(c.gyartoi_min_m)} m (${n} karton).`;
  }
  return { ...p, specs, orderNote: note, unit: 'karton', cartonM: c.karton_m };
}

// Raktárról rendelhető: a Quadris saját (Excel) táblázatában szereplő tételek ezekben a csoportokban – a listákban elöl
// állnak és jelölést kapnak (a beszállítók teljes kínálatából felvett tételek rendelésre)
const STOCK_GROUPS = new Set(['kedergumik', 'szellozes-tetoablakok-vilagitas']);
const STOCK_FIRST = new Set(['kedergumik']);  // ezekben a raktári tételek elöl is állnak
const excelSlugs = new Set(catalog.products.map((p) => p.slug));
const withStock = (p) => (STOCK_GROUPS.has(p.group) && (excelSlugs.has(p.slug) || fixes[p.slug]?.stock) && !fixes[p.slug]?.noStock ? { ...p, stock: true } : p);  // stock: kézzel raktárinak jelölve  // noStock: a Quadris kérésére nem raktári

// Egyesített főcsoportok (a Quadris kérése): a forrás csoport termékei és alkategóriái a cél csoportba kerülnek
const GROUP_MERGES = { 'ponyvarendszer-kiegeszitok': 'elhuzhato-roloponyvas-rendszer' };
// A Quadris által törlésre jelölt termékek (data/torolt_termekek.json) sehol nem jelennek meg
export const products = [...excelProducts, ...extendedProducts, ...cloneProducts].filter((p) => !deleted[p.slug])
  .map(withoutSupplierCodes).map(withoutProfileGeometry).map(withMudguardWeight).map(withHuColor).map(withoutAvailability).map(withWeightLabel).map(withCarton).map(withRoll).map(withSheet).map(withMatSqm).map(withSqm).map(withStock)
  .map((p) => (GROUP_MERGES[p.group] ? { ...p, group: GROUP_MERGES[p.group] } : p));

// Alkategóriák átnevezése (a Quadris kérésére a gyártó saját írásmódja szerint)
const CATEGORY_RENAMES = { sarvedok: 'Csapott tetejű sárvédők / Flat Top', versus: 'Versus-Omega', 'egyeb-keder-es-tomitogumik': 'Kéder- és tömítőgumik', 'elvedo-profilok': 'Élvédő profilok – PVC', 'sima-lemez': 'Natúr alumínium lemezek', 'cseppmintas-lemez': 'Cseppmintás és bordás lemezek', 'festett-lemez': 'Védőfóliás festett lemezek', 'padlo-profilok': 'Padló és padló keret profilok', 'adaico-rakoncak': 'Ada rakoncák', 'dg': 'DG rakoncák', '25-mm-mono-profilok': '25 mm mono profilok', 'aluminium-billencs-oldalfalak': 'Alumínium billencs oldalfalak – 30 mm', 'spitzprofilok': 'Spitzprofilok – építhető oldalfal', 'adaico-c-sin-acel': 'Fix tető alkatrészek', 'dobozok-tarto-konzolok': 'Szerszámosládák + tartó konzolok', 'rakomanyrogzites': 'Zárt dobozos/doppelstock rakományrögzítés', 'soft-gumi': 'Puha gumi', 'rampa-szonyeg': 'Rámpaszőnyegek' };
// Gyártói alkategóriák logója (a gyártó honlapjáról): a címben a név elé / helyett jelenik meg
export const CATEGORY_LOGOS = {
  versus: { src: '/logok/versus-omega.svg', alt: 'Versus-Omega', text: true },
  edscha: { src: '/logok/edscha.png', alt: 'Edscha Trailer Systems', text: false },
};

// Főcsoporthoz tartozó dokumentumok (pl. online kitölthető megrendelőlap vagy letölthető PDF): a csoportoldal tetején jelennek meg
export const GROUP_DOCS = {
  'redonyok': [
    { title: 'Redőny-konfigurátor / ajánlatkérő lap', url: '/redony-konfigurator', online: true,
      text: 'Töltse ki online a kívánt redőnyök méreteivel és kivitelével, majd töltse le a kitöltött lapot PDF-ben, és küldje el nekünk. A lap méretrajzokat és profilkatalógust is tartalmaz.' },
  ],
};

// Főcsoport logója (a gyártó weboldaláról): a csoport oldalának fejlécében és a katalógus csoportkártyáján
export const GROUP_LOGOS = {
  'szellozes-tetoablakok-vilagitas': { src: '/logok/gnc-systems.png', alt: 'G&C Systems' },
};

// Csoportok és kategóriák: Excel + új csoportok/kategóriák, darabszámok újraszámolva, üresek elhagyva
const groupList = catalog.groups.map((g) => ({
  slug: g.slug,
  name: extended.renameGroups?.[g.slug] ?? g.name,
  categories: g.categories.map((c) => ({ slug: c.slug, name: CATEGORY_RENAMES[c.slug] ?? c.name })),
}));
for (const g of extended.groups ?? []) {
  groupList.push({ slug: g.slug, name: g.name, categories: [] });
}
for (const c of extended.categories ?? []) {
  const g = groupList.find((x) => x.slug === c.group);
  if (g && !g.categories.some((x) => x.slug === c.slug)) g.categories.push({ slug: c.slug, name: CATEGORY_RENAMES[c.slug] ?? c.name });
}
for (const [from, to] of Object.entries(GROUP_MERGES)) {
  const i = groupList.findIndex((x) => x.slug === from);
  const g = groupList.find((x) => x.slug === to);
  if (i < 0 || !g) continue;
  for (const cat of groupList[i].categories) if (!g.categories.some((x) => x.slug === cat.slug)) g.categories.push(cat);
  groupList.splice(i, 1);
}
// A Quadris által kért saját alkategóriák: [csoport, slug, név, amely alkategória után kerüljön]
const QUADRIS_CATEGORIES = [
  ['kedergumik', 'elvedo-profilok-epdm', 'Élvédő profilok – EPDM', 'elvedo-profilok'],
  ['hatso-ajtok-es-athajto-rampak', '4-szarnyu', '4 szárnyú', '2-szarnyu'],
  ['rakomanyrogzites', 'altalanos-platos-rakomanyrogzites', 'Általános platós rakományrögzítés', 'rakomanyrogzites'],
  ['sarvedok-szerszamosladak', 'ives-sarvedok', 'Íves sárvédők', 'sarvedok'],
  ['gumiszonyegek', 'design-szonyeg', 'Design szőnyeg', 'altalanos-gumi-szonyeg'],
  ['sarvedok-szerszamosladak', 'potkerek-tartok', 'Pótkerék tartók', 'ives-sarvedok'],  // a Platós alkatrészekből áthelyezve (a Quadris kérése)
];
for (const [gs, slug, name, after] of QUADRIS_CATEGORIES) {
  const g = groupList.find((x) => x.slug === gs);
  if (!g || g.categories.some((c) => c.slug === slug)) continue;
  const j = g.categories.findIndex((c) => c.slug === after);
  g.categories.splice(after === '^' ? 0 : j < 0 ? g.categories.length : j + 1, 0, { slug, name });
}
// Egész alkategória megjelenítése egy másik csoportban is (a termékek a helyükön maradnak):
// [forrás "csoport/alkategória", cél "csoport/alkategória", amely alkategória után kerüljön]
const CATEGORY_COPIES = [
  ['platos-alkatreszek-es-kiegeszitok/kotoelemek', 'aluminium-alvaz-profilok/kotoelemek', 'kereszttartok'],
  // a ponyvarendszer-profilok a platós és ponyvás oldalfal profilok között is, a billencs oldalfalak előtt
  ['elhuzhato-roloponyvas-rendszer/ponyvacsovek', 'ponyvas-oldalfal-profilok-es-szegok/ponyvacsovek', 'szego-profilok'],
  ['elhuzhato-roloponyvas-rendszer/spitzprofilok', 'ponyvas-oldalfal-profilok-es-szegok/spitzprofilok', 'ponyvacsovek'],
  ['elhuzhato-roloponyvas-rendszer/ponyvatarto-zartszelvenyek', 'ponyvas-oldalfal-profilok-es-szegok/ponyvatarto-zartszelvenyek', 'spitzprofilok'],
  ['elhuzhato-roloponyvas-rendszer/spanner-profil', 'ponyvas-oldalfal-profilok-es-szegok/spanner-profil', 'ponyvatarto-zartszelvenyek'],
];
for (const [from, to, after] of CATEGORY_COPIES) {
  const [fg, fc] = from.split('/'), [tg, tc] = to.split('/');
  const src = groupList.find((x) => x.slug === fg)?.categories.find((c) => c.slug === fc);
  const g = groupList.find((x) => x.slug === tg);
  if (!src || !g || g.categories.some((c) => c.slug === tc)) continue;
  const j = g.categories.findIndex((c) => c.slug === after);
  g.categories.splice(j < 0 ? g.categories.length : j + 1, 0, { slug: tc, name: src.name });
}
// Alkategóriák kézi sorrendje (a Quadris kérése szerint): [alkategória, amely után kerüljön]; a többi marad
const CATEGORY_MOVES = {
  'platos-alkatreszek-es-kiegeszitok': [['fellepo', 'z-zarak']],
  'acel-es-alu-rakoncak-es-szegok': [['dg', null]],  // null = a végére
  // puha gumi, rámpaszőnyegek, istálló szőnyegek, általános, design, noppos, majd a többi (a Quadris kérése)
  'gumiszonyegek': [['istallo-szonyeg', 'rampa-szonyeg']],
};
for (const g of groupList) {
  for (const [slug, after] of CATEGORY_MOVES[g.slug] ?? []) {
    const i = g.categories.findIndex((c) => c.slug === slug);
    if (i < 0) continue;
    const [c] = g.categories.splice(i, 1);
    const j = after ? g.categories.findIndex((x) => x.slug === after) : -1;
    g.categories.splice(j < 0 ? g.categories.length : j + 1, 0, c);
  }
}
// Termékcsaládok (data/termek_csaladok.json): azonos profil több gyári hosszban – a listákban egy kártya
// (az első tag, a család nevével), a termékoldalon hosszválasztó; darabra rendelhető, nem méretre vágva
const familyBySlug = new Map();
for (const [id, f] of Object.entries(families)) {
  if (id.startsWith('_')) continue;
  if (f.separate) continue;  // csak másolat (clone), nem család: a tagok önálló termékként jelennek meg
  const members = Object.entries(f.members).map(([slug, value]) => ({ slug, value })).filter((m) => !deleted[m.slug]);
  const fam = { id, name: f.name, label: f.label ?? 'Méret', title: f.title, note: f.note, table: f.table, rows: f.rows, list: !!f.list, input: f.input, lengths: f.lengths, clone: !!f.clone, navigate: !!(f.clone || f.navigate), members, leader: (f.leader && members.some((m) => m.slug === f.leader) ? f.leader : members[0]?.slug) };
  for (const m of members) familyBySlug.set(m.slug, fam);
}
export function familyOf(slug) {
  return familyBySlug.get(slug) ?? null;
}
const hiddenMember = (p) => { const f = familyBySlug.get(p.slug); return f && f.leader !== p.slug; };

// kézi javításban („alsoIn”: ["csoport/alkategória", …]) a termék a saját helye mellett ezekben is megjelenik
const alsoIn = (p) => [
  ...(fixes[p.slug]?.alsoIn ?? []),
  ...CATEGORY_COPIES.filter(([from]) => from === `${p.group}/${p.category}`).map(([, to]) => to),
];
const inPlace = (p, groupSlug, categorySlug) =>
  (p.group === groupSlug && (!categorySlug || p.category === categorySlug)) ||
  alsoIn(p).some((k) => (categorySlug ? k === `${groupSlug}/${categorySlug}` : k.startsWith(`${groupSlug}/`)));

// a darabszámok a termékcsaládok tagjait is számolják (a Quadris kérése: pl. eloxált lemezek 2 kártya, 6 termék)
const counts = new Map();
for (const p of products) {
  for (const k of [`${p.group}/${p.category}`, ...alsoIn(p)]) counts.set(k, (counts.get(k) ?? 0) + 1);
}

// Termék nélkül is megjelenő (egyelőre üres) főcsoportok: a kártyán „Hamarosan” felirattal (a Quadris kérése)
export const EMPTY_GROUPS = new Set(['redonyok']);

// A termékcsoportok sorrendje (a Quadris kérése szerint); a listában nem szereplők utánuk, ABC sorrendben
const GROUP_ORDER = [
  'aluminium-lemezek', 'ipari-felgyartmanyok', 'aluminium-alvaz-profilok', 'aluminium-padlo-profilok',
  'ponyvas-oldalfal-profilok-es-szegok', 'elhuzhato-roloponyvas-rendszer', 'hatso-ajtok-es-athajto-rampak', 'italszallito-kit',
  'zart-dobozos-es-hutos-profilok', 'redonyok', 'acel-profilok', 'platos-alkatreszek-es-kiegeszitok', 'ponyvarendszer-kiegeszitok',
  'acel-es-alu-rakoncak-es-szegok', 'dobozos-felepitmeny-alkatreszek', 'rakomanyrogzites', 'sarvedok-szerszamosladak',
  'kedergumik', 'csuszasmentes-retegelt-padlo', 'gumiszonyegek', 'szellozes-tetoablakok-vilagitas', 'specialis-felepitmeny-alkatreszek',
  'uvegszalas-polieszter',
  'billencs-alkatreszek',
];
const groupRank = (slug) => (GROUP_ORDER.includes(slug) ? GROUP_ORDER.indexOf(slug) : GROUP_ORDER.length);

// Üresen is megjelenő alkategóriák (a Quadris később tölti fel)
const KEEP_EMPTY = new Set(['rakomanyrogzites/altalanos-platos-rakomanyrogzites', 'redonyok/redonyok']);
export const groups = groupList
  .map((g) => {
    const categories = g.categories
      .map((c) => ({ ...c, count: counts.get(`${g.slug}/${c.slug}`) ?? 0 }))
      .filter((c) => c.count > 0 || KEEP_EMPTY.has(`${g.slug}/${c.slug}`));
    return { ...g, categories, count: categories.reduce((n, c) => n + c.count, 0) };
  })
  .filter((g) => g.count > 0 || EMPTY_GROUPS.has(g.slug))
  .sort((a, b) => groupRank(a.slug) - groupRank(b.slug) || a.name.localeCompare(b.name, 'hu'));

const groupsBySlug = new Map(groups.map((g) => [g.slug, g]));
const productsBySlug = new Map(products.map((p) => [p.slug, p]));

// Csoportonkénti ikon (Lucide) és rövid leírás
export const GROUP_META = {
  'aluminium-alvaz-profilok': { icon: 'Frame', text: 'Méretre vágást vállalunk.' },
  'acel-profilok': { icon: 'Construction', text: 'Acél hossztartók, keretek, lézerhegesztett és Heavy Duty acél oldalfalak nagy terhelésű felépítményekhez.' },
  'aluminium-padlo-profilok': { icon: 'Rows3', text: 'Méretre vágást vállalunk.' },
  'ponyvas-oldalfal-profilok-es-szegok': { icon: 'Columns3', text: 'Oldalfal rendszerek, mono profilok, szegők és billencs oldalfalak.' },
  'platos-alkatreszek-es-kiegeszitok': { icon: 'Truck', text: 'Alváz konzolok, TIR zsanérok, Z-zárak, fellépők és pótkerék tartók.' },
  'acel-es-alu-rakoncak-es-szegok': { icon: 'PanelsTopLeft', text: 'Köztes, első és hátsó rakoncák acélból és alumíniumból.' },
  'elhuzhato-roloponyvas-rendszer': { icon: 'Blinds', text: 'Elhúzható tető- és oldalponyva rendszerek, sarokoszlopok, C-sínek, ponyvacsövek, ponyvatartók és ponyvafeszítők.' },
  'ponyvarendszer-kiegeszitok': { icon: 'Tent', text: 'Ponyvacsövek, spitzprofilok, ponyvatartók és ponyvafeszítők.' },
  'hatso-ajtok-es-athajto-rampak': { icon: 'DoorOpen', text: 'Alumínium hátsó ajtók és áthajtó rámpák.' },
  'zart-dobozos-es-hutos-profilok': { icon: 'Snowflake', text: 'Profilok zárt dobozos és hűtős felépítményekhez, komplett készletek.' },
  'dobozos-felepitmeny-alkatreszek': { icon: 'Lock', text: 'Zsanérok, zárak, tömítések, létrák, ütközők, ajtórögzítők, húspálya.' },
  'rakomanyrogzites': { icon: 'Anchor', text: 'Rakományrögzítő sínek, rudak, hevederek és tartozékok.' },
  'sarvedok-szerszamosladak': { icon: 'Package', text: 'Sárvédők, szerszámosládák, sárfogók, poroltó- és víztartályok.' },
  'ipari-felgyartmanyok': { icon: 'Ruler', text: 'Méretre vágást vállalunk.' },
  'aluminium-lemezek': { icon: 'SquareStack', text: 'Elérhetők extra méretben is.' },
  'csuszasmentes-retegelt-padlo': { icon: 'Layers', text: 'Felhasználás: felépítménygyártás, valamint járófelületek, színpad, pódium.' },
  'gumiszonyegek': { icon: 'Grid3x3', text: 'Istálló-, utánfutó-, rámpa- és munkahelyi gumiszőnyegek, gumi-, PU- és PVC lemezek, moosgumi.' },
  'kedergumik': { icon: 'Spline', text: 'Élvédő, tömítő-, kéder-, üvegvezető és moosgumi profilok felépítményekhez.' },
  'uvegszalas-polieszter': { icon: 'Sheet', text: 'Üvegszálas poliészter (GFK) lemezek és panelek.' },
  'specialis-felepitmeny-alkatreszek': { icon: 'Cog', text: 'Speciális zárak, szerelvények és egyedi felépítmény alkatrészek.' },
  'italszallito-kit': { icon: 'Wine', text: 'Komplett alkatrészkészlet italszállító felépítményekhez.' },
  'billencs-alkatreszek': { icon: 'Forklift', text: 'Munkahengerek, bölcsők, kardánok, billencs rakoncák és vezérlés.' },
};

// Lószállító felépítmény gyártóknak kiemelt kategóriák: [csoport, kategória, felirat]
for (const g of extended.groups ?? []) {
  if (!GROUP_META[g.slug]) GROUP_META[g.slug] = { icon: g.icon ?? 'Package', text: g.text ?? '' };
}

export const HORSE_SECTIONS = [
  ['gumiszonyegek', 'istallo-szonyeg', 'Istálló- és utánfutó szőnyegek'],
  ['gumiszonyegek', 'rampa-szonyeg', 'Rámpaszőnyegek'],
  ['gumiszonyegek', 'soft-gumi', 'Puha gumi lapok'],
  ['aluminium-padlo-profilok', 'rampa-profilok', 'Rámpa profilok'],
  ['hatso-ajtok-es-athajto-rampak', 'athajtorampa', 'Áthajtó rámpák'],
  ['szellozes-tetoablakok-vilagitas', 'tetoventilatorok', 'Tetőventilátorok'],
  ['szellozes-tetoablakok-vilagitas', 'tetoablakok', 'Tetőablakok'],
  ['szellozes-tetoablakok-vilagitas', 'vilagitas', 'Belső világítás'],
  ['csuszasmentes-retegelt-padlo', 'lowipan', 'Csúszásmentes padlólemezek'],
  ['dobozos-felepitmeny-alkatreszek', 'zsanerok', 'Zsanérok'],
  ['dobozos-felepitmeny-alkatreszek', 'zarak', 'Zárak'],
  ['dobozos-felepitmeny-alkatreszek', 'ajtorogzitok', 'Ajtórögzítők'],
  ['dobozos-felepitmeny-alkatreszek', 'gumiutkozok', 'Gumiütközők'],
  ['dobozos-felepitmeny-alkatreszek', 'tomitesek', 'Tömítések'],
  ['uvegszalas-polieszter', 'uvegszalas-polyester', 'Üvegszálas poliészter lemezek'],
];

export function getGroup(slug) {
  return groupsBySlug.get(slug);
}

export function getProduct(slug) {
  return productsBySlug.get(slug);
}

// A termék további megjelenési helyei (más csoport / alkategória, ahol szintén szerepel) – a termékoldal ebből
// tudja, hová vezessen vissza, ha a terméket onnan nyitották meg
export function otherPlaces(p) {
  return alsoIn(p).map((k) => {
    const [g, c] = k.split('/');
    const group = getGroup(g);
    const cat = group?.categories.find((x) => x.slug === c);
    return group && cat ? { g, c, gn: group.name, cn: cat.name, single: cat.name === group.name } : null;
  }).filter(Boolean);
}

export function getCategory(groupSlug, categorySlug) {
  return getGroup(groupSlug)?.categories.find((c) => c.slug === categorySlug);
}

export function productsIn(groupSlug, categorySlug) {
  const list = products
    .filter((p) => inPlace(p, groupSlug, categorySlug) && !hiddenMember(p))
    .map((p) => (familyBySlug.has(p.slug) ? { ...p, name: familyBySlug.get(p.slug).name, family: true } : p));
  // kézi sorrend (data/termek_javitasok.json „order”): ezek elöl, a megadott sorrendben; a többi az eredeti sorrendben
  const rank = (p) => fixes[p.slug]?.order ?? Infinity;
  const bySize = SIZE_SORTED.has(groupSlug) || SIZE_SORTED.has(`${groupSlug}/${categorySlug}`);
  const sorted = list
    .map((p, i) => [p, i])
    .sort((a, b) => rank(a[0]) - rank(b[0]) || (bySize && compareSizes(a[0].name, b[0].name)) || a[1] - b[1])
    .map(([p]) => p);
  // kézi javításban „after”: a termék a megadott termék (slug) után áll (több ilyen: a javítások sorrendjében)
  for (const [slug, f] of Object.entries(fixes)) {
    if (!f.after) continue;
    const i = sorted.findIndex((p) => p.slug === slug);
    if (i < 0 || !sorted.some((p) => p.slug === f.after)) continue;
    const [item] = sorted.splice(i, 1);
    let j = sorted.findIndex((p) => p.slug === f.after);
    while (j + 1 < sorted.length && fixes[sorted[j + 1].slug]?.after === f.after) j++;  // a már odatettek mögé
    sorted.splice(j + 1, 0, item);
  }
  // a raktárról rendelhető tételek elöl (a sorrendjük egyébként megmarad)
  if (STOCK_FIRST.has(groupSlug)) return [...sorted.filter((p) => p.stock), ...sorted.filter((p) => !p.stock)];
  return sorted;
}

// Ezekben a főkategóriákban / alkategóriákban a termékek a névben szereplő méret szerint növekvő sorrendben állnak
// (első méret, egyezésnél a második, harmadik …; pl. 20x20x3 < 25x25x2 < 30x20x1,5 < 30x20x2).
const SIZE_SORTED = new Set(['ipari-felgyartmanyok', 'elhuzhato-roloponyvas-rendszer/ponyvacsovek', 'csuszasmentes-retegelt-padlo/retegelt-lemezek']);

function sizesOf(name) {
  const m = name.match(/\d+(?:[.,]\d+)?(?:\s*x\s*\d+(?:[.,]\d+)?)*/i);
  return m ? m[0].split(/\s*x\s*/i).map((n) => parseFloat(n.replace(',', '.'))) : [];
}

function compareSizes(a, b) {
  const x = sizesOf(a);
  const y = sizesOf(b);
  if (!x.length || !y.length) return y.length - x.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1);
    if (d) return d;
  }
  return 0;
}

// Főkategória kép (scripts/csoportkepek.py állítja elő); ha nincs (a Quadris újat küld), null -> ikonos helykitöltő
export function groupImage(slug) {
  return existsSync(`${process.cwd()}/public/csoportkepek/${slug}.webp`) ? `/csoportkepek/${slug}.webp` : null;
}

// A kategóriaoldal bal oldalsávjának alján álló kép (public/csoportkepek/oldalsav/<csoport>.webp), ha van
export function sidebarImage(slug) {
  return existsSync(`${process.cwd()}/public/csoportkepek/oldalsav/${slug}.webp`) ? `/csoportkepek/oldalsav/${slug}.webp` : null;
}

// A csoportoldal oldalsávjában, a kategórialista alatt megjelenő kép (a Quadris küldi): public/csoportkepek/oldalsav/<csoport>.webp
export function groupIcon(slug) {
  return GROUP_META[slug]?.icon ?? 'Package';
}

export function productTitle(p) {
  return p.code ? `${p.code} ${p.name}` : p.name;
}

// Hosszra rendelhető (szálas) termékek: profilok, csövek, sínek, gumiprofilok.
// Ezeknél a termékoldalon hossz × darab méretsorokat lehet megadni az ajánlatkéréshez.
const PROFILE_GROUPS = new Set([
  'aluminium-alvaz-profilok', 'acel-profilok', 'aluminium-padlo-profilok', 'ponyvas-oldalfal-profilok-es-szegok',
  'zart-dobozos-es-hutos-profilok', 'ipari-felgyartmanyok', 'kedergumik',
]);
const NO_PROFILE_GROUPS = new Set(['rakomanyrogzites', 'sarvedok-szerszamosladak', 'gumiszonyegek', 'szellozes-tetoablakok-vilagitas']);
const HARD_NO = /dugó|végz[aá]r|kupak|(^|\s)csavar(\s|ok|$)|bilincs|adapter|készlet|(^|\s)kit(\s|$)|szett|garnitúra|kurbli|kulcs/i;
const PROFILE_NAME = /profil|hossztartó|kereszttartó|szelvény|laposrúd|(^|\s)sín(\s|$)|sínek|tetősín|"c" sín|(^|\s)cső(\s|$)|csövek|kéder|(^|[\s-])léc(\s|$)|oszlop|tömítés|takarógumi|zsanér \d{4}/i;
const SOFT_NO = /(^|[\s"(])(tartó|konzol|kengyel|lapka|sarokelem|összekötő|elem|zár|zsanér|görgő|kocsi|rúd|szegő)(\s|$)/i;
// darabra (gyári hosszban) adott termékek: nem kapnak méretre vágós rendelőlapot (a Quadris kérése)
// – az alumínium sarokoszlopok is, kivéve a méretre vágva adott profilokat (a slug eleje = a Quadris-cikkszám)
// Üvegszálas poliészter lemezek: négyzetméterre adjuk, de folyóméterre rendelhetők (min. 1 m);
// a szélességből a rendelt hossz négyzetmétere is látszik, pl. 1900 mm széles: 1 m = 1,9 m² (a Quadris kérése)
function withSqm(p) {
  if (p.group !== 'uvegszalas-polieszter' || p.unit) return p;
  const w = Number(String(p.specs?.['Szélesség'] ?? '').replace(/\s/g, '').match(/^(\d+)mm$/)?.[1]);
  if (!w) return p;
  const sqm = w / 1000;
  const specs = { ...p.specs, 'Minimális rendelés': `1 m (${huNum(sqm)} m²)` };
  return { ...p, specs, unit: 'm', sqmPerM: sqm,
    orderNote: `Méterre rendelhető – tört mennyiség is megadható (pl. 2,5 m) –, a legkisebb mennyiség 1 m. Az elszámolás négyzetméterre történik: 1 m = ${huNum(sqm)} m² (${w} mm szélesség).` };
}

// Tekercsben árult, meg nem bontott lemezáru: tekercsre rendelhető, négyzetméterre számlázva (a Quadris kérése)
function withRoll(p) {
  const ROLLS = { 'g-10x1000-soft-gumi': { m: 20 } };  // tekercshossz (m)
  const r = ROLLS[p.slug];
  const w = Number(String(p.specs?.['Szélesség'] ?? '').replace(/\s/g, '').match(/^(\d+)mm$/)?.[1]);
  if (!r || !w || p.unit) return p;
  const sqm = r.m * w / 1000;
  const specs = { ...p.specs, 'Tekercs hossz': `${huNum(r.m)} m`, 'Kiszerelés (1 tekercs)': `${huNum(r.m)} m = ${huNum(sqm)} m²`, 'Minimális rendelés': `1 tekercs (${huNum(r.m)} m)` };
  return { ...p, specs, unit: 'tekercs', cartonM: r.m, sqmPerM: sqm,
    orderNote: `Tekercsre rendelhető: 1 tekercs = ${huNum(r.m)} m (${huNum(sqm)} m²). A tekercset nem vágjuk meg – a mennyiség tekercsben értendő, a számlázás négyzetméterre történik.` };
}

// Gumiszőnyegek, amelyeket négyzetméterre adunk (a Quadris kérése): a tekercses áru méterre rendelhető (min. 1 m,
// tört mennyiség is), a táblás áru darabra; a rendelt mennyiség négyzetmétere mindig látszik
function withMatSqm(p) {
  // egész tekercsre rendelhető kategóriák (min. 1 tekercs) és a méterre / darabra rendelhetők
  const ROLL_CATS = ['design-szonyeg', 'altalanos-gumi-szonyeg', 'noppos-gumi', 'bordas-es-mintas-gumiszonyegek'];
  const CUT_CATS = ['istallo-szonyeg', 'cobra-szonyeg'];
  if (p.group !== 'gumiszonyegek' || ![...ROLL_CATS, ...CUT_CATS].includes(p.category) || p.unit) return p;
  const mm = (v) => Number(String(v ?? '').replace(/\s/g, '').match(/^(\d+)mm$/)?.[1]);
  const size = String(p.specs?.['Méret'] ?? '').replace(/\s/g, '').match(/^(\d+)×(\d+)mm$/);
  // a bővített katalógus termékeinél a méret „Szélesség [mm]” / „Hossz [mm]” adatként szerepel
  const num = (k) => Number(String(p.specs?.[k] ?? '').replace(/\s/g, '')) || 0;
  const [a, b] = size ? [Number(size[1]), Number(size[2])]
    : num('Szélesség [mm]') ? [num('Szélesség [mm]'), num('Hossz [mm]')] : [mm(p.specs?.['Szélesség']), 0];
  if (!a) return p;
  if (b && Math.max(a, b) < 5000) {  // táblás áru
    const sqm = a * b / 1e6;
    return { ...p, specs: { ...p.specs, 'Minimális rendelés': `1 db (${huNum(sqm)} m²)` }, unit: 'db', sqmPerM: sqm,
      orderNote: `Darabra rendelhető, a legkisebb mennyiség 1 db. A számlázás négyzetméterre történik: 1 db = ${huNum(sqm)} m² (${a} × ${b} mm).` };
  }
  const w = b ? Math.min(a, b) : a;
  if (ROLL_CATS.includes(p.category) || p.specs?.['Tekercshossz']) {  // a megadott tekercshosszú („L: 10 m”) áru is egész tekercs  // egész tekercs: a hossz a méretből vagy a tekercshosszból, egyébként 10 m
    const len = b ? Math.max(a, b) / 1000 : Number(String(p.specs?.['Tekercshossz'] ?? '').replace(',', '.').match(/^([\d.]+)\s*m$/)?.[1]) || 10;
    const sqm = len * w / 1000;
    return { ...p, specs: { ...p.specs, 'Tekercs hossz': `${huNum(len)} m`, 'Minimális rendelés': `1 tekercs (${huNum(len)} m = ${huNum(sqm)} m²)` },
      unit: 'tekercs', cartonM: len, sqmPerM: sqm,
      orderNote: `Tekercsre rendelhető, a legkisebb mennyiség 1 tekercs: 1 tekercs = ${huNum(len)} m (${huNum(sqm)} m²). A számlázás négyzetméterre történik.` };
  }
  const sqm = w / 1000;
  return { ...p, specs: { ...p.specs, 'Minimális rendelés': `1 m (${huNum(sqm)} m²)` }, unit: 'm', sqmPerM: sqm,
    orderNote: `Méterre rendelhető – tört mennyiség is megadható (pl. 2,5 m) –, a legkisebb mennyiség 1 m. A számlázás négyzetméterre történik: 1 m = ${huNum(sqm)} m² (${w} mm szélesség).` };
}

// Puha gumi lapok (táblás áru): darabra rendelhetők (min. 1 db), négyzetméterre számlázva – a lap méretéből számolva
function withSheet(p) {
  if (p.group !== 'gumiszonyegek' || p.category !== 'soft-gumi' || p.unit) return p;
  const m = String(p.specs?.['Méret'] ?? '').replace(/\s/g, '').match(/^(\d+)×(\d+)mm$/);
  if (!m) return p;
  const sqm = Number(m[1]) * Number(m[2]) / 1e6;
  const specs = { ...p.specs, 'Minimális rendelés': `1 db (${huNum(sqm)} m²)` };
  return { ...p, specs, unit: 'db', sqmPerM: sqm,
    orderNote: `Darabra rendelhető, a legkisebb mennyiség 1 db. A számlázás négyzetméterre történik: 1 db = ${huNum(sqm)} m² (${m[1]} × ${m[2]} mm).` };
}

const CORNER_POST_CUT = ['6612225-', '6612226-', '66k0800-', '6639604-', '6639692-'];
const PIECE_ONLY = (p) => (['edscha', 'versus'].includes(p.category) && /kereszt?tartó/i.test(p.name))
  || (p.category === 'aluminium-sarok-oszlopok' && !CORNER_POST_CUT.some((c) => p.slug.startsWith(c)))
  || (p.group === 'acel-profilok' && ['acel-keret', 'hossztartok'].includes(p.category));  // acél keretek és hossztartók: gyári hosszban, darabra (a Quadris kérése)
export function isProfile(p) {
  if (p.unit) return false;  // kartonra rendelhető (gumi- és kéderprofilok): nem méretre vágott
  if (NO_PROFILE_GROUPS.has(p.group) || HARD_NO.test(p.name) || PIECE_ONLY(p)) return false;
  if (PROFILE_GROUPS.has(p.group) || /profil|hossztartó|kereszttartó|szelvény/i.test(p.name)) return true;
  if (SOFT_NO.test(p.name)) return false;
  return PROFILE_NAME.test(p.name);
}

// A kártyákon sehol nem jelenik meg a cikkszám (a Quadris kérése); a termékoldalon igen
export const codeShown = () => false;
// Teljes szálban rendelhető profilok: a méretre vágott darabokat egész (gyári hosszú) szálakból számoljuk
const WHOLE_BAR_GROUPS = new Set(['ipari-felgyartmanyok']);
export const DEFAULT_STOCK_LENGTH = 6000;
// a csoport saját termékei és az ide is besorolt (alsoIn) termékek, pl. ponyvacsövek a „Cső, rúd” alatt
export const isWholeBar = (p) => WHOLE_BAR_GROUPS.has(p.group) || alsoIn(p).some((k) => [...WHOLE_BAR_GROUPS].some((g) => k.startsWith(`${g}/`)));
export const codeHiddenInGroup = () => true;

// Böngészőnek küldhető termékadat (belső mezők nélkül)
export function publicProduct(p) {
  return { slug: p.slug, code: p.code, name: p.name, group: p.group, image: p.images?.[0] ?? '', ...(p.codeLabel ? { codeLabel: p.codeLabel } : {}),
    ...(p.unit ? { unit: p.unit, cartonM: p.cartonM, ...(p.sqmPerM ? { sqmPerM: p.sqmPerM } : {}) } : {}),
    ...(p.family ? { variants: true } : isProfile(p) ? { profile: true } : {}) };
}

export const stats = {
  products: products.length,
  groups: groups.length,
  categories: groups.reduce((n, g) => n + g.categories.length, 0),
  suppliers: new Set(products.map((p) => p.supplier).filter(Boolean)).size,
};

// "1293" -> "1 250+" jellegű kerekített kijelzés
export function roundedCount(n, step = 50) {
  return `${(Math.floor(n / step) * step).toLocaleString('hu-HU')}+`;
}
