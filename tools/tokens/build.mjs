#!/usr/bin/env node
// Сборщик токенов: system/core/tokens/*.json + system/brands/*/brand.json
//   → packages/ui/src/tokens.css             (все бренды, для пакета)
//   → system/generated/tokens.json           (для витрины и агента)
//   → system/generated/brands/<id>/tokens.css и tokens.dtcg.json (пакет одного бренда)
//
// Заодно стережёт правило слоёв:
//   примитивы — ни на что не ссылаются;
//   бренд     — на примитивы, свою палитру и свои ряды; заполняет только места из brand-slots.json;
//   семантика — на места бренда {brand.*}, на его ряды {accent.N} и {neutral.N} и на примитивы.
// У каждой роли есть описание (semantic.docs.json); кто её берёт — считается из CSS компонентов.
// Нарушение — код 1, файл не пишется. Сбой самого сборщика — код 3.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { accentRamp, contrast, isHex, neutralRamp, over } from "../lib/colour.mjs";
import { varRefs } from "../lib/css.mjs";

process.on("uncaughtException", (e) => { console.error(`Токены не собраны — инструмент упал:\n${e?.stack ?? e}`); process.exit(3); });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const T = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, "system/core/tokens", f), "utf8"));
const prim = T("primitives.json");
const sem = T("semantic.json");
const { slots: SLOTS, contrast: PAIRS } = T("brand-slots.json");
const DOCS = T("semantic.docs.json");
const errors = [];

// бренды: каждая папка system/brands/<id> с brand.json; значения мест — поле tokens
const BRANDS_DIR = path.join(ROOT, "system/brands");
const brandIds = fs.readdirSync(BRANDS_DIR).filter((d) => fs.existsSync(path.join(BRANDS_DIR, d, "brand.json"))).sort();
const brands = Object.fromEntries(brandIds.map((d) => [d, JSON.parse(fs.readFileSync(path.join(BRANDS_DIR, d, "brand.json"), "utf8"))]));
const defaults = brandIds.filter((d) => brands[d].default);
if (defaults.length > 1) errors.push(`бренд по умолчанию должен быть один, а отмечены: ${defaults.join(", ")}`);
const DEFAULT = defaults[0] ?? brandIds.find((d) => brands[d].status === "active") ?? brandIds[0];

const RAMPS = Object.keys(prim.color).filter((k) => typeof prim.color[k] === "object");
const THEMES = ["light", "dark"];
// бренд может жить в одной теме: тогда она действует всегда, что бы ни стояло в data-theme
const themesOf = (b) => brands[b].themes ?? THEMES;
const effective = (b, t) => (themesOf(b).includes(t) ? t : themesOf(b)[0]);

// ---------- свои ряды и цвета бренда ----------
// ramps: { "violet": { "seed": "#4a47ea" } } — акцент из одного цвета
//        { "zinc": { "steps": { "light": { "1": "#…", "12": "#…" } } } } — серый по опорным ступеням
const ownRamps = {}; // id бренда → имя → { light: [12], dark: [12] }
for (const id of brandIds) {
  ownRamps[id] = {};
  for (const t of themesOf(id)) if (!THEMES.includes(t)) errors.push(`бренд ${id}: темы «${t}» нет`);
  for (const [k, v] of Object.entries(brands[id].palette ?? {})) if (!isHex(v)) errors.push(`бренд ${id}.palette.${k}: нужен цвет вида #rrggbb или #rrggbbaa, а стоит «${v}»`);
  for (const [name, def] of Object.entries(brands[id].ramps ?? {})) {
    if (RAMPS.includes(name)) errors.push(`бренд ${id}.ramps.${name}: такой ряд уже есть в системе, назовите свой иначе`);
    if (!def.seed && !def.steps) { errors.push(`бренд ${id}.ramps.${name}: нужен seed (один цвет) или steps (опорные ступени)`); continue; }
    ownRamps[id][name] = Object.fromEntries(THEMES.map((t) => {
      if (def.seed) return [t, accentRamp(def.seed, prim.color.blue[t], t)];
      const st = def.steps[t];
      if (!st) { if (themesOf(id).includes(t)) errors.push(`бренд ${id}.ramps.${name}: нет ступеней для темы ${t}`); return [t, prim.color.grey[t]]; }
      if (!st[1] || !st[12]) { errors.push(`бренд ${id}.ramps.${name} (${t}): нужны хотя бы ступени 1 и 12`); return [t, prim.color.grey[t]]; }
      return [t, neutralRamp(st, prim.color.grey[t])];
    }));
  }
}

// ---------- места бренда ----------
const own = (b, key) => brands[b].tokens?.[key];
const slotExpr = (b, key) => own(b, key) ?? SLOTS[key].default;
const at = (expr, t) => (expr && typeof expr === "object" ? expr[t] : expr);
// ряд бренда: { name, css(n), steps(theme) }
function rampOf(b, slot) {
  const m = /^\{(color|ramp)\.([a-z0-9-]+)\}$/.exec(slotExpr(b, slot) ?? "");
  if (m?.[1] === "color" && RAMPS.includes(m[2])) return { name: m[2], css: (n) => `var(--p-${m[2]}-${n})`, steps: (t) => prim.color[m[2]][t] };
  if (m?.[1] === "ramp" && ownRamps[b][m[2]]) return { name: m[2], css: (n) => `var(--r-${b}-${m[2]}-${n})`, steps: (t) => ownRamps[b][m[2]][t] };
  errors.push(`бренд ${b}.${slot}: нужен ряд — {color.<ряд системы>} или {ramp.<свой ряд>}, а стоит «${slotExpr(b, slot) ?? "пусто"}»`);
  return { name: "grey", css: (n) => `var(--p-grey-${n})`, steps: (t) => prim.color.grey[t] };
}

// ---------- разбор ссылок ----------
// Возвращает { css, layer, resolve(brand, theme) -> hex|string, chain(brand, theme) -> [шаги] }
// self — бренд, чьё значение разбираем: только там доступна {palette.*}
function ref(expr, where, allowed, self) {
  const m = /^\{([^}]+)\}$/.exec(expr);
  if (!m) {
    if (allowed && !allowed.includes("literal")) errors.push(`${where}: значение «${expr}» записано напрямую, а здесь нужна ссылка`);
    return { css: expr, layer: "literal", resolve: () => expr, chain: () => [expr] };
  }
  const p = m[1].split(".");
  const bad = (why) => { errors.push(`${where}: ${why} ${expr}`); return { css: "initial", layer: "?", resolve: () => "?", chain: () => ["?"] }; };
  const simple = (css, v, name) => ({ css, layer: "primitive", resolve: () => v, chain: () => [name, v] });
  let out;
  const n = +p[1];
  if ((RAMPS.includes(p[0]) || p[0] === "accent" || p[0] === "neutral") && p.length === 2) {
    if (!(n >= 1 && n <= 12)) return bad("нет такой ступени");
    if (RAMPS.includes(p[0])) out = { css: `var(--p-${p[0]}-${n})`, layer: "primitive", resolve: (_b, t) => prim.color[p[0]][t][n - 1], chain: (_b, t) => [`${p[0]}.${n}`, prim.color[p[0]][t][n - 1]] };
    else out = {
      css: `var(--b-${p[0]}-${n})`, layer: "brand",
      resolve: (b, t) => rampOf(b, p[0]).steps(t)[n - 1],
      // ряд, который бренд не выбирал сам, в цепочке — просто ряд системы
      chain: (b, t) => { const r = rampOf(b, p[0]); return [...(own(b, p[0]) ? [`${p[0]}.${n}`] : []), `${r.name}.${n}`, r.steps(t)[n - 1]]; },
    };
  } else if (p[0] === "color" && (p[1] === "white" || p[1] === "black")) out = simple(`var(--p-${p[1]})`, prim.color[p[1]], `color.${p[1]}`);
  else if (p[0] === "radius" && p[1] in prim.radius) out = simple(`var(--p-radius-${p[1]})`, `${prim.radius[p[1]]}px`, m[1]);
  else if (p[0] === "size" && p[1] in prim.size) out = simple(`var(--p-size-${p[1]})`, `${prim.size[p[1]]}px`, m[1]);
  else if (p[0] === "font" && p[1] === "size" && p[2] in prim.font.size) out = simple(`var(--font-size-${p[2]})`, `${prim.font.size[p[2]]}px`, m[1]);
  else if (p[0] === "font" && p[1] === "family" && prim.font.family[p[2]]) out = { ...simple(`var(--p-font-family-${p[2]})`, prim.font.family[p[2]], m[1]), chain: () => [m[1]] };
  else if (p[0] === "palette") {
    const v = self && brands[self].palette?.[p[1]];
    if (!v) return bad("в палитре бренда нет цвета");
    out = { ...simple(v, v, m[1]), layer: "palette" };
  } else if (p[0] === "brand") {
    const key = p.slice(1).join(".");
    if (!SLOTS[key] || SLOTS[key].type === "ramp") return bad("нет такого места бренда");
    const inner = (b, t) => ref(at(slotExpr(b, key), t), `бренд ${b}.${key}`, null, b);
    out = {
      css: `var(--b-${key.replace(/\./g, "-")})`, layer: "brand",
      resolve: (b, t) => inner(b, t).resolve(b, t),
      chain: (b, t) => [...(own(b, key) ? [m[1]] : []), ...inner(b, t).chain(b, t)],
    };
  } else return bad("неизвестная ссылка");
  if (allowed && !allowed.includes(out.layer)) errors.push(`${where}: ссылка ${expr} ведёт в слой «${out.layer}», а отсюда можно только в ${allowed.join(", ")}`);
  return out;
}

// ---------- проверка мест и брендов ----------
// какой примитив подходит месту: радиус в место для цвета не поставить
const FITS = {
  color: new RegExp(`^\\{(palette\\.[a-z0-9-]+|(accent|neutral|${RAMPS.join("|")})\\.\\d+|color\\.(white|black)|brand\\.[a-z.-]+)\\}$`),
  radius: /^\{(radius\.\w+|brand\.radius\.[a-z-]+)\}$/, size: /^\{size\.\d+\}$/, "font-size": /^\{font\.size\.\d+\}$/, font: /^\{font\.family\.[a-z-]+\}$/, shadow: /^[^{}]+$/,
};
for (const id of brandIds) {
  for (const key of Object.keys(brands[id].tokens ?? {})) if (!SLOTS[key]) errors.push(`бренд ${id}.${key}: такого места нет в brand-slots.json`);
  for (const [key, slot] of Object.entries(SLOTS)) {
    if (slot.type === "ramp") { rampOf(id, key); continue; }
    for (const t of THEMES) {
      const e = at(slotExpr(id, key), t), where = `бренд ${id}.${key}`;
      if (typeof e !== "string" || !FITS[slot.type].test(e)) { errors.push(`${where}: «${e}» не подходит — место для «${slot.type}»`); continue; }
      ref(e, where, ["primitive", "palette", "brand", ...(slot.type === "shadow" ? ["literal"] : [])], id);
    }
  }
}
const stop = () => {
  if (!errors.length) return;
  console.error("Токены не собраны — нарушено правило слоёв:\n  " + [...new Set(errors)].join("\n  "));
  process.exit(1);
};
stop();

// ---------- семантика: развернуть дерево в плоский список ----------
const flat = []; // { name, cssVar, group, light, dark, themed }
function walk(node, trail) {
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith("$")) continue;
    const t = [...trail, k];
    const isLeaf = typeof v === "string" || (v && typeof v === "object" && ("light" in v || "dark" in v));
    if (isLeaf) {
      const themed = typeof v === "object";
      const name = t.join(".");
      flat.push({
        name, group: t[0], cssVar: `--${t.join("-")}`,
        light: themed ? v.light : v, dark: themed ? v.dark : v, themed,
      });
    } else walk(v, t);
  }
}
walk(sem, []);
const SEM_ALLOWED = ["primitive", "brand", "literal"];
for (const f of flat) if (!DOCS[f.name]) errors.push(`роль ${f.name}: нет описания в semantic.docs.json`);
for (const k of Object.keys(DOCS)) if (!k.startsWith("$") && !flat.some((f) => f.name === k)) errors.push(`semantic.docs.json: описание «${k}» без роли`);

// ---------- кто берёт роль: из CSS компонентов ----------
const COMP = path.join(ROOT, "packages/ui/src/components");
const usedBy = {};
for (const d of fs.readdirSync(COMP).sort()) {
  const css = path.join(COMP, d, `${d}.css`), meta = path.join(COMP, d, "meta.json");
  if (!fs.existsSync(css) || !fs.existsSync(meta)) continue;
  const name = JSON.parse(fs.readFileSync(meta, "utf8")).name;
  const src = fs.readFileSync(css, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const v of new Set(varRefs(src).map((r) => r.name))) (usedBy[v] ??= []).push(name);
}
const describe = (f) => `${DOCS[f.name]}. ${usedBy[f.cssVar] ? `Где стоит: ${usedBy[f.cssVar].join(", ")}` : "В компонентах пока не используется"}`;

// ---------- CSS ----------
// ids — чьи бренды положить; root — чей бренд действует без data-brand
function css(ids, root) {
  const L = [];
  const line = (s = "") => L.push(s);
  const slotVar = (key) => key.replace(/\./g, "-");
  const themedSlots = Object.entries(SLOTS).filter(([, s]) => s.default && typeof s.default === "object");
  // 1. шкалы и константы — на :root, от темы не зависят
  line(":root {");
  line(`  --p-white: ${prim.color.white};`);
  line(`  --p-black: ${prim.color.black};`);
  for (const [k, v] of Object.entries(prim.space)) line(`  --space-${k}: ${v}px;`);
  for (const [k, v] of Object.entries(prim.radius)) line(`  --p-radius-${k}: ${v}px;`);
  for (const [k, v] of Object.entries(prim.size)) line(`  --p-size-${k}: ${v}px;`);
  for (const [k, v] of Object.entries(prim.font.family)) line(`  --p-font-family-${k}: ${v};`);
  for (const [k, v] of Object.entries(prim.font.size)) line(`  --font-size-${k}: ${v}px;`);
  for (const [k, v] of Object.entries(prim.font.weight)) line(`  --font-weight-${k}: ${v};`);
  line("}");
  line();
  // 2. темы: цветовые ряды, значения мест по умолчанию (--d-*) и темозависимая семантика (--t-*)
  const themeBlock = (theme) => {
    const out = [];
    for (const r of RAMPS) prim.color[r][theme].forEach((hex, i) => out.push(`  --p-${r}-${i + 1}: ${hex};`));
    for (const id of ids) for (const [r, v] of Object.entries(ownRamps[id])) v[theme].forEach((hex, i) => out.push(`  --r-${id}-${r}-${i + 1}: ${hex};`));
    for (const [k, s] of themedSlots) out.push(`  --d-${slotVar(k)}: ${ref(s.default[theme], k, null).css};`);
    for (const f of flat.filter((x) => x.themed)) out.push(`  --t-${f.cssVar.slice(2)}: ${ref(f[theme], `семантика ${f.name} (${theme})`, SEM_ALLOWED).css};`);
    out.push(`  color-scheme: ${theme};`);
    return out;
  };
  line(':root, [data-theme="light"] {');
  themeBlock("light").forEach(line);
  line("}");
  line('[data-theme="dark"] {');
  themeBlock("dark").forEach(line);
  line("}");
  line("@media (prefers-color-scheme: dark) {");
  line('  :root:not([data-theme="light"]) {');
  themeBlock("dark").forEach((s) => line("  " + s));
  line("  }");
  line("}");
  line();
  // 3. бренды с одной темой: она действует, даже если рядом стоит другая data-theme
  for (const theme of THEMES) {
    const only = ids.filter((id) => themesOf(id).length === 1 && themesOf(id)[0] === theme);
    if (!only.length) continue;
    line(only.map((id) => `${id === root ? ":root:root:root, " : ""}[data-brand="${id}"][data-brand][data-brand], [data-brand="${id}"] [data-theme]:not([data-brand])`).join(",\n") + " {");
    themeBlock(theme).forEach(line);
    line("}");
  }
  line();
  // 4. бренды: ряды и все места — свои значения или значения по умолчанию.
  //    Корневой бренд идёт первым: у :root и [data-brand] один вес, и бренд на <html> должен его перебить
  for (const id of [...ids].sort((x, y) => Number(y === root) - Number(x === root))) {
    line(`${id === root ? ":root, " : ""}[data-brand="${id}"] {`);
    for (const [key, slot] of Object.entries(SLOTS)) {
      if (slot.type === "ramp") { const r = rampOf(id, key); for (let n = 1; n <= 12; n++) line(`  --b-${key}-${n}: ${r.css(n)};`); continue; }
      const e = slotExpr(id, key);
      if (typeof e === "object" && own(id, key)) errors.push(`бренд ${id}.${key}: одно значение на место, а не по темам`);
      line(`  --b-${slotVar(key)}: ${typeof e === "object" ? `var(--d-${slotVar(key)})` : ref(e, key, null, id).css};`);
    }
    line("}");
  }
  line();
  // 5. семантика — переобъявляется на каждом элементе с брендом или темой,
  //    чтобы var() пересчитался в их области, а не застыл на :root
  line(":root, [data-brand], [data-theme] {");
  for (const f of flat) {
    const v = f.themed ? `var(--t-${f.cssVar.slice(2)})` : ref(f.light, `семантика ${f.name}`, SEM_ALLOWED).css;
    line(`  ${f.cssVar}: ${v};`);
  }
  line("}");
  return L.join("\n") + "\n";
}
const cssAll = css(brandIds, DEFAULT);
stop();
fs.writeFileSync(path.join(ROOT, "packages/ui/src/tokens.css"), "/* Сгенерировано tools/tokens/build.mjs из system/core/tokens и system/brands. Не править руками. */\n\n" + cssAll);

// ---------- контраст: считаем, не запрещаем — решает человек ----------
const value = (name, b, t) => { const f = flat.find((x) => x.name === name); if (!f) throw new Error(`brand-slots.json: в contrast нет роли ${name}`); return ref(f[t], "", null).resolve(b, t); };
const checkContrast = (id) => themesOf(id).flatMap((theme) => PAIRS.flatMap((p) => {
  const page = value("color.background.base", id, theme);
  const under = p.over ? over(value(p.over, id, theme), page) : page;
  const on = over(value(p.on, id, theme), under), text = over(value(p.text, id, theme), on);
  if (p.on.endsWith("primary-rest-end") && value("color.control.primary-rest", id, theme) === value(p.on, id, theme)) return [];
  const ratio = Math.floor(contrast(text, on) * 100) / 100;
  return [{ what: p.what, theme, text, on, ratio, ok: ratio >= 4.5 }];
}));

// ---------- resolved.json: для витрины и агента ----------
const resolved = {
  generated: new Date().toISOString().slice(0, 10),
  rule: "Компоненты используют только семантические токены (--color-*, --radius-*, --size-*, --font-*, --shadow-*) и шкалы --space-*, --font-size-*, --font-weight-*. Ссылки на --p-*, --r-*, --d-* и --b-* и литеральные цвета в компонентах запрещены.",
  brands: Object.fromEntries(brandIds.map((id) => [id, {
    label: brands[id].name, about: brands[id].tagline ?? "", accent: rampOf(id, "accent").name, neutral: rampOf(id, "neutral").name, themes: themesOf(id),
    ramps: { accent: Object.fromEntries(THEMES.map((t) => [t, rampOf(id, "accent").steps(t)])), neutral: Object.fromEntries(THEMES.map((t) => [t, rampOf(id, "neutral").steps(t)])) },
    overrides: brands[id].tokens ?? {},
    contrast: checkContrast(id),
  }])),
  defaultBrand: DEFAULT,
  slots: Object.entries(SLOTS).map(([key, s]) => ({
    key, ...s,
    values: Object.fromEntries(brandIds.map((b) => { const t = themesOf(b)[0]; return [b, s.type === "ramp" ? { own: Boolean(own(b, key)), value: rampOf(b, key).name } : { own: Boolean(own(b, key)), value: ref(at(slotExpr(b, key), t), "", null, b).resolve(b, t) }]; })),
  })),
  primitives: {
    ramps: Object.fromEntries(RAMPS.map((r) => [r, prim.color[r]])),
    space: prim.space, radius: prim.radius, size: prim.size, font: prim.font,
  },
  semantic: flat.map((f) => ({
    name: f.name, group: f.group, cssVar: f.cssVar, themed: f.themed,
    description: DOCS[f.name], usedBy: usedBy[f.cssVar] ?? [],
    source: f.themed ? { light: f.light, dark: f.dark } : f.light,
    layer: ref(f.light, "", null).layer,
    values: Object.fromEntries(brandIds.map((b) => [b, Object.fromEntries(THEMES.map((t) => { const e = effective(b, t); return [t, {
      value: ref(f[e], "", null).resolve(b, e),
      chain: ref(f[e], "", null).chain(b, e),
    }]; }))])),
  })),
};
const GEN = path.join(ROOT, "system/generated");
fs.mkdirSync(GEN, { recursive: true });
fs.writeFileSync(path.join(GEN, "tokens.json"), JSON.stringify(resolved, null, 2) + "\n");

// пакет одного бренда: CSS только с его блоком и DTCG-JSON для импорта в Figma
const DTCG = { color: "color", radius: "dimension", size: "dimension", font: "fontFamily", shadow: "shadow" };
for (const id of brandIds) {
  const dir = path.join(GEN, "brands", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "tokens.css"), `/* Токены бренда ${brands[id].name}. Сгенерировано tools/tokens/build.mjs. */\n` + css([id], id));
  const dtcg = {};
  const put = (pathArr, val) => { let o = dtcg; for (const k of pathArr.slice(0, -1)) o = o[k] ??= {}; o[pathArr[pathArr.length - 1]] = val; };
  const main = themesOf(id)[0];
  for (const f of flat) {
    const v = (t) => ref(f[t], "", null).resolve(id, t);
    put(f.name.split("."), { $type: DTCG[f.group], $value: v(main), $description: describe(f), $extensions: { "ds-proto": { ...(themesOf(id).length > 1 ? { dark: v("dark") } : { theme: main }), source: f.light } } });
  }
  const themeNote = themesOf(id).length > 1 ? "Значение — светлая тема, тёмная — в $extensions." : `У бренда одна тема: ${main === "dark" ? "тёмная" : "светлая"}.`;
  fs.writeFileSync(path.join(dir, "tokens.dtcg.json"), JSON.stringify({ $description: `Токены бренда ${brands[id].name} в формате DTCG. ${themeNote}`, ...dtcg }, null, 2) + "\n");
}
console.log(`Токены: ${flat.length} семантических, у каждого есть описание; мест бренда ${Object.keys(SLOTS).length}, брендов ${brandIds.length}, ${RAMPS.length} цветовых рядов. Правило слоёв соблюдено.`);
for (const id of brandIds) {
  const low = resolved.brands[id].contrast.filter((c) => !c.ok);
  if (low.length) console.log(`  ! контраст ниже 4.5 у бренда ${brands[id].name}: ${low.map((c) => `${c.what.toLowerCase()} (${c.theme === "dark" ? "тёмная" : "светлая"}) ${c.ratio}`).join("; ")}`);
}
