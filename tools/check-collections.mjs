// После сборки сверяем страницы и корзину с исходным составом каждого образа.
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (file) => fs.readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const { models, colors } = json("data/collection-models.json");
const stock = json("data/products.json");
const photos = json("data/new-collections.json");
const summer = json("data/summer-looks.json");
const catalog = JSON.parse(read("dist/assets/catalog.js").slice("window.CATALOG=".length, -1));
const base = JSON.parse(read("dist/index.html").match(/window\.SITE=(.+?);<\/script>/)[1]).base;
const page = (url) => {
  assert.ok(url.startsWith(base + "/"), url);
  return read("dist" + url.slice(base.length) + "index.html");
};
const sizes = ["34", "36", "38", "40", "42", "44", "46"];
const palette = { ...stock.colors, ...colors };
const items = new Map();
const seen = new Set();

for (const [id, p] of Object.entries(catalog)) {
  const html = page(p.u);
  assert.ok(html.includes(`data-product="${id}"`), p.a);
  assert.ok(html.includes("Наличие выбранного цвета и размера уточнит консультант"), p.a);
  assert.doesNotMatch(html, /schema\.org\/InStock|Представлено в бутике|в наличии в бутике/i);
  assert.ok(html.includes(`href="${base}/catalog/${p.category}/"`), p.a);
  if (!p.season) continue;
  assert.deepEqual(p.z, sizes, p.a);
  assert.deepEqual(Array.from(html.matchAll(/data-size="(\w+)"/g), (m) => m[1]), [...sizes, "help"], p.a);
  for (const attr of ["data-add>", 'data-modal-open="ask"', 'data-form="question"', 'data-modal-open="sizes"']) {
    assert.ok(html.includes(attr), p.a + " " + attr);
  }
  for (const [color, v] of Object.entries(p.v)) {
    assert.ok(html.includes(`data-gallery="${color}"`), p.a);
    assert.ok(v.i && fs.existsSync("dist" + v.i.slice(base.length)), v.i);
    items.set(`${p.a} ${palette[color].de}`, { id, url: p.u + "?c=" + color });
  }
}

const cards = (html) => Array.from(html.matchAll(/data-card="([^"]+)"/g), (m) => m[1]);
const grid = page(base + "/catalog/");
const all = cards(grid);
assert.equal(all.length, 183);
assert.equal(new Set(all).size, all.length, "Дубликаты в общем каталоге");
assert.deepEqual(all, Object.keys(catalog));
assert.deepEqual([...new Set(all.map((id) => catalog[id].season))], ["ss27", "fw26", "ss26", undefined]);
for (const key of ["category", "season", "size", "color"]) assert.ok(grid.includes(`data-filter="${key}"`));
const categories = new Set(all.map((id) => catalog[id].category));
assert.equal(categories.size, 10);
for (const category of categories) {
  const section = page(base + "/catalog/" + category + "/");
  assert.deepEqual(cards(section), all.filter((id) => catalog[id].category === category), category);
}

let outfits = 0;
for (const [season, count] of Object.entries({ ss27: 44, fw26: 29, ss26: 46 })) {
  const frames = season === "fw26" ? json("data/looks.json").looks.map((l) => l.items)
    : photos[season].map((p) => summer[season][p.file]);
  const gallery = page(base + "/collections/" + season + "/");
  assert.ok(gallery.includes(`href="${base}/catalog/?season=${season}"`));
  assert.equal(cards(gallery).length, 0, "Дублирование каталога в лукбуке");
  const links = Array.from(gallery.matchAll(/<article [^>]*class="collection-frame">([\s\S]*?)<\/article>/g));
  assert.equal(links.length, count, season);
  assert.equal(frames.length, count, season);
  const expected = new Set();
  frames.forEach((frame, i) => {
    const groups = Array.isArray(frame[0]) ? frame : [frame];
    const payloads = Array.from(links[i][1].matchAll(/data-add-look='([^']+)'/g), (m) => JSON.parse(m[1]));
    const targets = groups.map((group) => group.map((ref) => {
      const p = items.get(ref);
      assert.ok(p, ref);
      assert.equal(catalog[p.id].season, season);
      expected.add(p.id);
      seen.add(ref);
      return p;
    }));
    const actual = Array.from(links[i][1].matchAll(/class="frame-item" href="([^"]+)"/g), (m) => m[1]);
    assert.deepEqual(actual, targets.flat().map((p) => p.url), season + " " + (i + 1));
    assert.deepEqual(payloads, targets.map((group) => group.map(({ id, url }) => ({ id, color: url.split("?c=")[1] }))));
    outfits += groups.length;
  });
  assert.deepEqual(new Set(all.filter((id) => catalog[id].season === season)), expected);
  console.log(`${season} — ${expected.size} моделей, ${frames.length} кадров`);
}

assert.equal(items.size, seen.size);
assert.deepEqual(new Set(Object.values(catalog).filter((p) => p.season).map((p) => p.a)), new Set(Object.keys(models)));
const selected = stock.products.map((p) => `${p.type}-${p.model}-${p.fabric}`.toLowerCase());
for (const id of selected) assert.ok(all.includes(id), id);
assert.equal(selected.filter((id) => catalog[id].season).length, 10);
console.log(`Проверены каталог (${all.length}), категории (${categories.size}), варианты цвета коллекций (${seen.size}) и состав комплектов (${outfits})`);
