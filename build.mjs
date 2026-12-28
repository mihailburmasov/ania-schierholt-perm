// Сборка сайта: data/*.json + _source/raw (фото из каталогов) + src/ → dist/
// Запуск: npm run build. Готовую папку dist/ целиком выкладывать на хостинг с PHP.
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { collectionData } from "./tools/collection-data.mjs";

const ROOT = path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
const DIST = path.join(ROOT, "dist");
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const site = read("data/site.json");
const cat = read("data/products.json");
// логотип бренда из банка изображений Ania Schierholt; цвет берётся из CSS (currentColor)
const brandLogo = fs.readFileSync(path.join(ROOT, "src/brand/ania-schierholt-logo.svg"), "utf8").trim()
  .replace("<svg ", '<svg class="logo__mark" role="img" aria-hidden="true" focusable="false" ');
const { looks } = read("data/looks.json");
const ed = read("data/editorial.json"); // первый экран, философия бренда, материалы, капсулы
const collectionModels = read("data/collection-models.json");
Object.assign(cat.colors, collectionModels.colors);
const { seasons, byArticle: seasonModels } = collectionData({
  photos: read("data/new-collections.json"), summerLooks: read("data/summer-looks.json"),
  winterLooks: looks, models: collectionModels.models, colors: cat.colors,
});
const VERSION = Date.now().toString(36);
// BASE — подпапка, если сайт лежит не в корне домена (демо на GitHub Pages: BASE=/ania-schierholt-perm).
// На GitHub Pages нет PHP. Вопросы о товарах и запросы из корзины можно подготовить для почты.
const BASE = (process.env.BASE || "").replace(/\/$/, "");
const PREVIEW = !!BASE;

// ---------- утилиты ----------
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const write = (rel, html) => {
  const file = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
};
const plural = (n, one, few, many) => {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? few : many;
};
const rub = (n) => n.toLocaleString("ru-RU").replace(/ /g, " ") + " ₽";
const priceText = (p) => (p.price ? rub(p.price) : "Цена по запросу");
// Реквизиты продавца: ИНН/ОГРН выводятся, только когда заполнены (до этого — просто «ИП»/«ООО»)
const legalIds = [site.legal.inn && `ИНН ${site.legal.inn}`, site.legal.ogrnip && `${/^ООО/.test(site.legal.name) ? "ОГРН" : "ОГРНИП"} ${site.legal.ogrnip}`].filter(Boolean).join(", ");
const legalFull = site.legal.name + (legalIds ? `, ${legalIds}` : "");
const DOMAIN_STUB = "https://example.ru"; // условный домен, пока нет настоящего
const credit = `https://sitomika.ru/?utm_source=${site.creditSlug}&amp;utm_medium=footer&amp;utm_campaign=client-sites`;

// ---------- фото ----------
// Каждое исходное фото режется на несколько ширин WebP; уже готовые файлы не пересобираются.
const imgCache = new Map();
const usedImg = new Set(); // всё, что сгенерировано в этой сборке; остальное из dist/img удаляется
// crop — доли кадра [слева, сверху, ширина, высота]: крупные планы ткани для блока «Материалы»
async function img(srcRel, widths, crop) {
  const key = srcRel + widths.join() + (crop || "");
  if (imgCache.has(key)) return imgCache.get(key);
  const fromBank = srcRel.endsWith(".webp");
  const src = fromBank ? path.join(ROOT, "src/collection-img", srcRel) : path.join(ROOT, "_source/raw", srcRel + ".jpg");
  const full = await sharp(src).metadata();
  const box = crop && { left: Math.round(crop[0] * full.width), top: Math.round(crop[1] * full.height), width: Math.round(crop[2] * full.width), height: Math.round(crop[3] * full.height) };
  const meta = box || full;
  const base = srcRel.replace(/\.webp$/, "").replace(/\//g, "-") + (box ? `-c${box.left}x${box.top}` : "");
  const out = [];
  for (const w of widths) {
    const width = Math.min(w, meta.width);
    if (out.some((o) => o.w === width)) continue;
    if (fromBank && width === meta.width) {
      out.push({ url: "/collection-img/" + srcRel, w: width });
      continue;
    }
    const rel = `img/${base}-${width}.webp`;
    const dest = path.join(DIST, rel);
    if (!fs.existsSync(dest) || fs.statSync(dest).mtimeMs < fs.statSync(src).mtimeMs) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      await (box ? sharp(src).extract(box) : sharp(src)).resize({ width }).webp({ quality: 80 }).toFile(dest);
    }
    out.push({ url: "/" + rel, w: width });
    usedImg.add(rel);
  }
  const res = {
    src: out[out.length - 1].url,
    small: out[0].url,
    srcset: out.map((o) => `${o.url} ${o.w}w`).join(", "),
    ratio: meta.height / meta.width,
    w: meta.width,
    h: meta.height,
  };
  imgCache.set(key, res);
  return res;
}
const LOOK_W = [480, 880, 1320, 1748];
const PACK_W = [480, 960, 1536];
const picture = (im, alt, { sizes = "(max-width: 700px) 50vw, 25vw", eager = false, cls = "" } = {}) =>
  `<img class="${cls}" src="${im.small}" srcset="${im.srcset}" sizes="${sizes}" width="${im.w}" height="${im.h}" alt="${esc(alt)}"${eager ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async">`;

// ---------- модель каталога ----------
const typeCat = Object.fromEntries(cat.categories.map((c) => [c.type, c]));
const colorName = (c) => cat.colors[c]?.name || c;
const colorShort = (c) => cat.colors[c]?.short || cat.colors[c]?.name || c;

// Для общей модели подборка бутика и сезон открывают одну страницу с одним ключом корзины.
typeCat.SH = typeCat.TO;
typeCat.OV = { id: "kombinezony", name: "Комбинезоны", seoTitle: "Женские комбинезоны Ania Schierholt" };
const categories = ["JA", "BL", "MA", "WE", "KL", "RO", "TO", "PU", "OV", "HO"].map((type) => typeCat[type]);
const models = new Map(cat.products.map((p) => [`${p.type} ${p.model}/${p.fabric}`, p]));
for (const [article, p] of seasonModels) {
  const stock = models.get(article);
  if (stock) {
    for (const v of stock.variants) {
      if (!p.variants.some((x) => x.color === v.color)) throw new Error(`Нет цвета ${v.color} для ${article} в коллекции`);
    }
    p.collections.unshift("shop");
  }
  models.set(article, { ...stock, ...p });
}
const products = Array.from(models, ([article, p]) => {
  const id = (p.photoCode || `${p.type}-${p.model}-${p.fabric}`).toLowerCase();
  const category = typeCat[p.type];
  const slug = p.photoCode ? id : `${category.id}-${p.model}-${p.fabric}`;
  const sizesKnown = !p.season && !!p.sizesRu?.length;
  return {
    ...p, id, article, category, slug, url: `/product/${slug}/`,
    price: p.price ?? null, sizesKnown,
    sizesDe: sizesKnown ? site.sizes.filter((de) => p.sizesRu.some((ru) => Number(ru) === Number(site.sizeRu[de]))) : site.sizes,
    variants: p.variants.map((v) => ({ ...v, looks: [], images: [] })),
  };
});
if (new Set(products.map((p) => p.url)).size !== products.length) throw new Error("Повтор адреса карточки");
// Сначала новые сезоны. У моделей из прежней подборки в интерфейсе нет года.
const seasonOrder = (p) => p.season ? seasons.indexOf(p.season) : seasons.length;
products.sort((a, b) => seasonOrder(a) - seasonOrder(b) || categories.indexOf(a.category) - categories.indexOf(b.category));
const byArticle = new Map();
for (const p of products) for (const v of p.variants) byArticle.set(`${p.article} ${cat.colors[v.color].de}`, { p, v });

const resolveItems = (list) => list.map((a) => byArticle.get(a)).filter(Boolean);
for (const season of seasons) {
  season.products = products.filter((p) => p.season === season);
  for (const l of season.frames) {
    l.outfits = l.outfits.map((refs) => {
      const items = resolveItems(refs);
      if (items.length !== refs.length) throw new Error(`Не все вещи найдены для ${l.image}`);
      return items;
    });
    l.items = [...new Set(l.outfits.flat())];
    for (const it of l.items) it.v.looks.push(l);
  }
}
const lookList = seasons.find((s) => s.id === "fw26").frames;
const lookById = (id) => lookList.find((l) => l.id === id) || console.warn("! образ не найден:", id);
const capsules = ed.capsules.map((c) => ({ ...c, url: `/capsules/${c.id}/`, cover: lookById(c.cover), looks: c.looks.map(lookById).filter((l) => l?.items.length), items: resolveItems(c.items) })).filter((c) => c.items.length);
const materials = ed.materials.items.map((m) => ({ ...m, item: resolveItems([m.item])[0] }));

async function prepareImages() {
  for (const season of seasons) for (const l of season.frames) {
    l.img = await img(l.image, l.image.endsWith(".webp") ? [480, 880, Infinity] : LOOK_W);
  }
  ed.hero.img = await img(ed.hero.image, LOOK_W);
  for (const m of materials) m.img = await img(m.image, [480, 760], m.crop);
  for (const p of products)
    for (const v of p.variants) {
      // Сначала образы с меньшим числом вещей, если не выбрана обложка.
      v.looks.sort((x, y) => (y.id === v.cover) - (x.id === v.cover) || x.items.length - y.items.length || x.n - y.n);
      // pack — предметное фото или список ракурсов (первый — обложка карточки)
      for (const pk of [].concat(v.pack || [])) v.images.push(await img(pk, PACK_W));
      for (const l of v.looks) v.images.push(l.img);
      if (!v.images.length) console.warn("! нет фото:", p.article, v.color);
    }
}

// ---------- общий шаблон ----------
const shopNav = [
  ["/catalog/", "Каталог"],
  ["/collections/", "Коллекции"],
  ["/accessories/", "Аксессуары"],
  ["/shoes/", "Обувь"],
  ["/capsules/", "Капсулы"],
];
const infoNav = [
  ["/about/", "О бренде"],
  ["/boutique/", "Бутик"],
];
const messengerLinks = (cls = "") => [
  site.whatsapp && `<a class="${cls}" href="https://wa.me/${esc(site.whatsapp)}" target="_blank" rel="noopener" data-goal="messenger_click">WhatsApp</a>`,
  site.telegram && `<a class="${cls}" href="https://t.me/${esc(site.telegram)}" target="_blank" rel="noopener" data-goal="messenger_click">Telegram</a>`,
].filter(Boolean).join("");

const metrika = site.metrikaId
  ? `<script>window.dataLayer=window.dataLayer||[];(function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};m[i].l=1*new Date();for(var j=0;j<document.scripts.length;j++){if(document.scripts[j].src===r){return}}k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})(window,document,"script","https://mc.yandex.ru/metrika/tag.js","ym");ym(${Number(site.metrikaId)},"init",{clickmap:true,trackLinks:true,accurateTrackBounce:true,webvisor:true,ecommerce:"dataLayer"});</script><noscript><div><img src="https://mc.yandex.ru/watch/${Number(site.metrikaId)}" style="position:absolute;left:-9999px" alt=""></div></noscript>`
  : "";

function layout({ title, desc, path: pagePath, body, og, jsonld = [], main = "" , noindex = false}) {
  const navLinks = (links) => links.map(([href, label]) => {
    const active = pagePath.startsWith(href) || (href === "/catalog/" && pagePath.startsWith("/product/"));
    return `<a href="${href}"${active ? ' aria-current="page"' : ""}>${label}</a>`;
  }).join("");
  const canonical = site.domain + pagePath;
  const ogImg = site.domain + (og || "/img/og.jpg");
  const ld = jsonld.map((j) => `<script type="application/ld+json">${JSON.stringify(j)}</script>`).join("");
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${canonical}">
${noindex || PREVIEW ? '<meta name="robots" content="noindex">' : ""}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(site.shopName)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${ogImg}">
<meta property="og:locale" content="ru_RU">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#f5f1eb">
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/open-sans-cyrillic-300-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/style.css?v=${VERSION}">
${ld}
${metrika}
</head>
<body class="${main}">
<a class="skip" href="#main">Перейти к содержимому</a>
<header class="header" data-header><div class="wrap header__in">
  <button class="burger" type="button" aria-label="Меню" aria-expanded="false" data-burger><span></span><span></span></button>
  <nav class="nav" aria-label="Основное меню" data-nav>
    ${navLinks(shopNav)}
    <div class="nav__mobile-info">${navLinks(infoNav)}</div>
    <div class="nav__mobile-extra">
      <a href="/delivery/">Доставка и оплата</a>
      <a href="tel:${site.phoneHref}" data-goal="phone_click">${esc(site.phone)}</a>
      ${messengerLinks()}
      <span>${esc(site.addressShort)}</span>
    </div>
  </nav>
  <a class="logo logo--brand" href="/" aria-label="${esc(site.brand)} в Перми — на главную">
    ${brandLogo}
    <span class="logo__sub">Бутик в Перми</span>
  </a>
  <div class="header__actions">
    <nav class="nav nav--info" aria-label="О марке и бутике">${navLinks(infoNav)}</nav>
    <a class="header__phone" href="tel:${site.phoneHref}" data-goal="phone_click">${esc(site.phone)}</a>
    <button class="icon-btn search-btn" type="button" aria-label="Поиск" data-search-open>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>
    </button>
    <a class="cart-btn" href="/cart/" aria-label="Корзина" data-cart-open>
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M5 8h14l-1.2 12H6.2L5 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>
      <span class="cart-btn__count" data-cart-count hidden>0</span>
    </a>
  </div>
</div></header>
<main id="main">
${body}
</main>
<footer class="footer"><div class="wrap">
  <div class="footer__grid">
    <div>
      <div class="logo logo--brand logo--footer" role="img" aria-label="${esc(site.shopName)}">${brandLogo}<span class="logo__sub">Бутик в Перми</span></div>
      <p class="footer__text">Монобрендовый бутик немецкой женской одежды ${esc(site.brand)}. Перед примеркой уточните у консультанта наличие модели в вашем размере.</p>
    </div>
    <div>
      <h3 class="footer__h">Каталог</h3>
      ${categories.filter((c) => products.some((p) => p.category === c)).map((c) => `<a href="/catalog/${c.id}/">${esc(c.name)}</a>`).join("")}
      <a href="/accessories/">Аксессуары</a>
      <a href="/shoes/">Обувь</a>
      <a href="/collections/">Коллекции бренда</a>
    </div>
    <div>
      <h3 class="footer__h">Покупателям</h3>
      <a href="/about/">О бренде</a>
      <a href="/capsules/">Капсулы</a>
      <a href="/delivery/">Доставка, оплата, возврат</a>
      <a href="/delivery/#sizes">Таблица размеров</a>
      <a href="/boutique/">Бутик и контакты</a>
    </div>
    <div>
      <h3 class="footer__h">Бутик</h3>
      <p>${esc(site.address)}${site.addressFloor ? ", " + esc(site.addressFloor) : ""}</p>
      <p>${esc(site.hours)}</p>
      <p><a href="tel:${site.phoneHref}" data-goal="phone_click">${esc(site.phone)}</a></p>
      <p><a href="mailto:${esc(site.email)}">${esc(site.email)}</a></p>
      <div class="footer__msg">${messengerLinks("chip")}</div>
    </div>
  </div>
  <div class="footer__bottom">
    <span>© ${new Date().getFullYear()} ${esc(site.shopName)}</span>
    <div class="footer-bottom-links">
      <a href="/politika-konfidentsialnosti/">Политика конфиденциальности</a>
      <a href="/soglasie/">Согласие на обработку данных</a>
      <a class="footer-credit" href="${credit}" target="_blank" rel="noopener">Разработано в sitomika.ru</a>
    </div>
  </div>
  <p class="footer__note">${esc(site.brand)} — зарегистрированная торговая марка её правообладателя. Сайт принадлежит независимому продавцу. Информация на сайте не является публичной офертой; наличие, цену и размер подтверждает консультант.</p>
</div></footer>

<div class="search" data-search hidden>
  <div class="search__bg" data-search-close></div>
  <div class="search__panel" role="dialog" aria-modal="true" aria-label="Поиск по каталогу">
    <div class="wrap">
      <div class="search__bar">
        <input type="search" data-search-input placeholder="Жакет, брюки, антрацит, HO 3389…" aria-label="Поиск по каталогу" autocomplete="off">
        <button type="button" class="icon-btn" data-search-close aria-label="Закрыть поиск">✕</button>
      </div>
      <div class="search__hint" data-search-hint>
        <span>Часто ищут:</span>
        ${["Брюки", "Жакет", "Блуза", "Жилет", "Пальто", "Антрацит", "Ракушка", "Каперс"].map((q) => `<button type="button" class="link" data-search-q="${q}">${q}</button>`).join("")}
      </div>
      <div class="search__res" data-search-res></div>
    </div>
  </div>
</div>

<div class="drawer" data-drawer hidden>
  <div class="drawer__bg" data-drawer-close></div>
  <aside class="drawer__panel" role="dialog" aria-modal="true" aria-label="Корзина">
    <div class="drawer__head"><b>Ваш выбор</b><button type="button" class="icon-btn" data-drawer-close aria-label="Закрыть">✕</button></div>
    <div class="drawer__body" data-drawer-body></div>
    <div class="drawer__foot">
      <p class="note">Выберите размеры в корзине. Наличие и цену уточнит консультант.</p>
      <a class="btn btn--dark btn--block" href="/cart/">Оформить запрос</a>
      <button type="button" class="btn btn--ghost btn--block" data-drawer-close>Продолжить выбор</button>
      <button type="button" class="link link--sm drawer__clear" data-cart-clear>Очистить корзину</button>
    </div>
  </aside>
</div>

<div class="cookie" data-cookie hidden>
  <p>Мы используем cookie, чтобы сайт работал корректно${site.metrikaId ? ", и сервис Яндекс Метрика — чтобы понимать, как улучшить сайт" : ", и для работы встроенной карты"}. Продолжая пользоваться сайтом, вы соглашаетесь с этим. <a href="/politika-konfidentsialnosti/">Подробнее</a></p>
  <button type="button" class="btn btn--dark btn--sm" data-cookie-ok>Понятно</button>
</div>

<script>window.SITE=${JSON.stringify({ base: BASE, preview: PREVIEW, email: site.email, metrikaId: site.metrikaId ? Number(site.metrikaId) : null, phone: site.phone, phoneHref: site.phoneHref, sizes: site.sizes, sizeRu: site.sizeRu })};</script>
<script src="/assets/catalog.js?v=${VERSION}" defer></script>
<script src="/assets/app.js?v=${VERSION}" defer></script>
</body>
</html>`;
}

// ---------- компоненты ----------
const swatch = (c, extra = "") => `<span class="sw" style="--c:${cat.colors[c]?.hex || "#ccc"}" title="${esc(colorName(c))}"${extra}></span>`;

// Одна крупная фотография, как у бренда; opts.color — показать конкретный цвет (капсулы)
function card(p, opts = {}) {
  const v = p.variants.find((x) => x.color === opts.color) || p.variants[0];
  const href = opts.color ? `${p.url}?c=${v.color}` : p.url;
  const [a] = v.images;
  const colors = p.variants.map((x) => x.color);
  return `<article class="card" data-card="${p.id}">
  <a class="card__media" href="${href}">
    ${a ? picture(a, `${p.title} ${p.article}, ${colorName(v.color)}`, { sizes: opts.sizes || "(max-width: 900px) 50vw, 33vw" }) : ""}
  </a>
  <div class="card__body">
    <h3 class="card__title"><a href="${href}">${esc(p.title)}</a></h3>
    <div class="card__meta"><span class="card__price">${priceText(p)}</span><span class="card__sw">${colors.map((c) => swatch(c)).join("")}</span></div>
    ${p.season ? `<p class="card__opt">${p.season.title}</p>` : ""}
    ${p.short ? '<p class="card__opt">есть укороченные</p>' : ""}
  </div>
</article>`;
}

const crumbs = (items) => `<nav class="crumbs" aria-label="Хлебные крошки">${items.map(([h, t], i) => (i < items.length - 1 ? `<a href="${h}">${esc(t)}</a><span>/</span>` : `<span aria-current="page">${esc(t)}</span>`)).join("")}</nav>`;
const crumbsLd = (items) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: items.map(([h, t], i) => ({ "@type": "ListItem", position: i + 1, name: t, item: site.domain + h })),
});

const steps = `<ol class="steps">
  <li><b>Выберите вещи и размер</b><span>Добавьте их в корзину. Не уверены в размере — отметьте «помочь с размером».</span></li>
  <li><b>Отправьте запрос</b><span>Оплачивать на сайте ничего не нужно. Запрос придёт консультанту бутика.</span></li>
  <li><b>Консультант перезвонит</b><span>Подтвердит наличие, поможет с посадкой, расскажет про оплату и доставку или отложит вещи на примерку.</span></li>
</ol>`;

const trust = `<ul class="trust">
  <li><b>Бутик в Перми</b><span>Вещи можно посмотреть и примерить вживую</span></li>
  <li><b>Примерка в бутике</b><span>Отложим к вашему приходу</span></li>
  <li><b>Доставка по России</b><span>Отправим в любой город</span></li>
  <li><b>Оплата после звонка</b><span>Без предоплаты на сайте</span></li>
</ul>`;

function callbackForm(source, title = "Нужна консультация?", text = "Оставьте телефон — подскажем по размеру, сочетаниям и наличию, пришлём дополнительные фото.") {
  return `<section class="callback" id="consult"><div class="wrap callback__in">
  <div><h2 class="h2">${esc(title)}</h2><p class="lead">${esc(text)}</p></div>
  <form class="form form--inline" data-form="callback" data-source="${esc(source)}" novalidate>
    <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <label class="field"><span>Имя</span><input name="name" autocomplete="given-name" required></label>
    <label class="field"><span>Телефон</span><input name="phone" type="tel" autocomplete="tel" inputmode="tel" required placeholder="+7"></label>
    <button class="btn btn--dark" type="submit">Перезвоните мне</button>
    <label class="check"><input type="checkbox" name="consent" value="1" required><span>Даю <a href="/soglasie/" target="_blank">согласие на обработку персональных данных</a> в соответствии с <a href="/politika-konfidentsialnosti/" target="_blank">политикой</a></span></label>
    <p class="form__msg" data-form-msg role="status"></p>
  </form>
</div></section>`;
}

const mapEmbed = (address, title) => `<div class="map"><iframe title="${esc(title)}" src="https://yandex.ru/map-widget/v1/?text=${encodeURIComponent(address)}&amp;z=16" loading="lazy" allowfullscreen></iframe><a class="map__link" href="https://yandex.ru/maps/?text=${encodeURIComponent(address)}" target="_blank" rel="noopener noreferrer">Открыть в Яндекс Картах ↗</a></div>`;

const sizeTable = `<div class="table-wrap"><table class="sizes">
  <thead><tr><th>Размер бренда (DE)</th>${site.sizes.map((s) => `<th>${s}</th>`).join("")}</tr></thead>
  <tbody>
    <tr><th>Российский размер</th>${site.sizes.map((s) => `<td>${site.sizeRu[s]}</td>`).join("")}</tr>
    <tr><th>Обхват груди, см</th>${[80, 84, 88, 92, 96, 100, 104].map((x) => `<td>${x}</td>`).join("")}</tr>
    <tr><th>Обхват талии, см</th>${[64, 68, 72, 76, 80, 84, 88].map((x) => `<td>${x}</td>`).join("")}</tr>
    <tr><th>Обхват бёдер, см</th>${[90, 94, 97, 100, 103, 106, 110].map((x) => `<td>${x}</td>`).join("")}</tr>
  </tbody></table></div>
<p class="note">Таблица ориентировочная, по стандарту немецких размеров. Модели Ania Schierholt часто свободного кроя — консультант подскажет посадку конкретной вещи и при необходимости измерит изделие.</p>`;

// ---------- страницы ----------
const ldStore = {
  "@context": "https://schema.org",
  "@type": "ClothingStore",
  name: site.shopName,
  url: site.domain + "/",
  telephone: site.phone,
  email: site.email,
  image: site.domain + "/img/og.jpg",
  address: { "@type": "PostalAddress", streetAddress: `${site.street}, ${site.mall}`, addressLocality: site.city, addressCountry: "RU" },
  openingHours: site.hoursSchema,
  brand: { "@type": "Brand", name: site.brand },
};

const faq = [
  ["Как оплатить заказ?", "На сайте оплачивать ничего не нужно. После вашего запроса консультант перезвонит, подтвердит наличие и размер и предложит удобный способ оплаты. В бутике можно оплатить на месте после примерки."],
  ["Можно ли сначала примерить?", `Да. Отметьте в запросе «Примерка и самовывоз в бутике». Консультант проверит наличие и согласует с вами примерку в ${site.mall} (${site.addressShort}).`],
  ["Отправляете ли вы в другие города?", "Да, отправляем по всей России. Способ и стоимость доставки консультант рассчитает при звонке."],
  ["Как подобрать размер?", "В карточке первым указан размер бренда, под ним — российский. Например, 38 DE соответствует 44 RU. Наличие нужного размера уточнит консультант. Если сомневаетесь, выберите «Помочь с размером»."],
  ["Почему не указаны цены?", "Цены появятся на сайте в ближайшее время. Пока консультант сообщит актуальную стоимость при звонке — это займёт пару минут."],
  ["Можно ли вернуть вещь?", "Да, при покупке с доставкой вещь надлежащего качества можно вернуть в течение 7 дней после получения, если сохранены товарный вид и ярлыки. Подробности — на странице «Доставка и оплата»."],
];
const faqHtml = `<div class="faq">${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("")}</div>`;
const faqLd = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };

// ---------- блоки «тихой роскоши»: тексты и подборки — в data/editorial.json ----------
const nItems = (n) => `${n} ${plural(n, "вещь", "вещи", "вещей")}`;
const capsuleTile = (c, sizes = "(max-width: 700px) 80vw, 25vw") => `<a class="capsule" href="${c.url}">
  <span class="capsule__img">${picture(c.cover.img, `Капсула «${c.title}»`, { sizes })}</span>
  <span class="capsule__txt"><span class="kicker">Капсула · ${nItems(c.items.length)}</span><b>${esc(c.title)}</b><span>${esc(c.lead)}</span></span>
</a>`;
const [credoDe, credoRu] = ed.philosophy.credo.split(" — ");
const manifest = (h = "h2") => `<div class="manifest">
  <p class="kicker">${esc(ed.philosophy.kicker)}</p>
  <${h} class="quote">${esc(ed.philosophy.quote)}</${h}>
  <div class="manifest__text">${ed.philosophy.text.map((t) => `<p>${esc(t)}</p>`).join("")}</div>
  <p class="credo"><span lang="de">${esc(credoDe)}</span> — ${esc(credoRu)}<small>${esc(ed.philosophy.credoBy)}</small></p>
</div>`;
const materialsBlock = () => `<section class="section"><div class="wrap">
  <div class="section__head section__head--center"><div><p class="kicker">${esc(ed.materials.kicker)}</p><h2 class="h2">${esc(ed.materials.title)}</h2></div></div>
  <div class="materials">
    ${materials.map((m) => `<figure class="material">
      <a href="${m.item ? `${m.item.p.url}?c=${m.item.v.color}` : "/catalog/"}">${picture(m.img, `${m.title}: ${m.item ? m.item.p.title : ""}`, { sizes: "(max-width: 700px) 80vw, 25vw" })}</a>
      <figcaption><b>${esc(m.title)}</b><span>${esc(m.text)}</span></figcaption>
    </figure>`).join("")}
  </div>
</div></section>`;
const dnaList = `<ol class="dna">${ed.dna.map(([t, d]) => `<li><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join("")}</ol>`;

function pageHome() {
  const L = (n) => lookList.find((l) => l.n === n);
  const featured = ["JA", "BL", "WE", "KL", "RO", "HO"].map((type) => products.find((p) => p.type === type)).filter(Boolean);
  const editorial = [seasons[0].frames[2], seasons[1].frames[0]];
  const lookFeed = lookList.slice(0, 4);
  const body = `
<section class="hero">
  <div class="hero__media">${picture(ed.hero.img, "Образ Ania Schierholt в светлой блузе", { sizes: "100vw", eager: true })}</div>
  <div class="wrap hero__in">
    <p class="kicker">${esc(ed.hero.kicker)}</p>
    <h1 class="hero__title">${esc(site.brand)} <span>в Перми</span></h1>
    <p class="hero__tag">${esc(ed.hero.tagline)}</p>
    <a class="btn btn--light" href="/catalog/">Смотреть каталог</a>
  </div>
</section>

<section class="section section--manifest"><div class="wrap">
  ${manifest()}
  <p class="center"><a class="link" href="/about/">История бренда</a></p>
</div></section>

<section class="section section--feed"><div class="wrap">
  <div class="feed">${lookFeed.map((l) => `<figure class="feed__item">${picture(l.img, `Образ ${l.n}: ${l.items.map((it) => it.p.title).join(", ")}`, { sizes: "(max-width: 700px) 100vw, 50vw" })}</figure>`).join("")}</div>
</div></section>

<section class="section section--tint"><div class="wrap">
  <div class="section__head"><div><p class="kicker">Готовые гардеробы</p><h2 class="h2">Капсулы</h2></div><a class="link" href="/capsules/">Все капсулы</a></div>
  <div class="capsules">${capsules.map((c) => capsuleTile(c)).join("")}</div>
</div></section>

${materialsBlock()}

<section class="section section--tint"><div class="wrap">
  <div class="section__head"><div><p class="kicker">Каталог</p><h2 class="h2">Женская одежда</h2></div><a class="link" href="/catalog/">Все модели · ${products.length}</a></div>
  <div class="grid">${featured.map((p) => card(p)).join("")}</div>
</div></section>

<section class="section"><div class="wrap">
  <div class="editorial">
    ${editorial.map((l) => `<a class="editorial__img" href="${l.season.url}#${l.id}">${picture(l.img, `${l.season.title}, образ ${l.n}`, { sizes: "(max-width: 700px) 100vw, 50vw" })}</a>`).join("")}
  </div>
  <div class="editorial__txt">
    <p class="kicker">Коллекции</p>
    <h2 class="h2">Готовые образы</h2>
    <p class="lead">Посмотрите, как сочетаются вещи. Можно выбрать одну модель или добавить в корзину весь образ.</p>
    <a class="btn btn--ghost" href="/collections/">Смотреть коллекции</a>
  </div>
</div></section>

<section class="section section--tint"><div class="wrap visit">
  <div class="visit__img">${picture(L(10).img, "Ania Schierholt: белая рубашка и светлые брюки", { sizes: "(max-width: 900px) 100vw, 40vw" })}</div>
  <div class="visit__txt">
    <p class="kicker">Бутик в Перми</p>
    <h2 class="h2">Приходите на примерку</h2>
    <p class="lead">${esc(site.address)}${site.addressFloor ? ", " + esc(site.addressFloor) : ""}<br>${esc(site.hours)}</p>
    <p>Консультант проверит наличие вещей в вашем размере, подготовит их к примерке и поможет собрать капсулу.</p>
    <div class="btn-row"><a class="btn btn--dark" href="#consult">Записаться на примерку</a><a class="btn btn--ghost" href="/boutique/">Как добраться</a></div>
    <p class="note">Доставка по России · Оплата после разговора с консультантом</p>
  </div>
</div></section>
${callbackForm("Главная", "Персональная консультация", "Оставьте телефон — консультант бутика подберёт размер, соберёт капсулу и пришлёт фото вещей в мессенджер.")}`;
  write("index.html", layout({
    title: `${site.shopName} — женская одежда, бутик в ${site.mall}`,
    desc: `Бутик ${site.brand} в Перми, ${site.mall}. Костюмы, брюки, жакеты, блузы, пальто, стёганые жилеты. Примерка в бутике, доставка по России.`,
    path: "/",
    body,
    main: "page-home",
    jsonld: [ldStore],
  }));
}

function pageCapsules() {
  const cr = [["/", "Главная"], ["/capsules/", "Капсулы"]];
  const body = `<div class="wrap">
  ${crumbs(cr)}
  <div class="page-head page-head--center">
    <p class="kicker">Готовые гардеробы</p>
    <h1 class="h1 h1--page">Капсулы ${esc(site.brand)}</h1>
    <p class="lead">Вещи бренда задуманы так, чтобы складываться вместе. Мы собрали коллекцию в капсулы — готовые гардеробы, внутри которых всё сочетается.</p>
  </div>
  <div class="capsule-rows">
    ${capsules.map((c, i) => `<a class="capsule-row${i % 2 ? " capsule-row--rev" : ""}" href="${c.url}">
      <span class="capsule-row__img">${picture(c.cover.img, `Капсула «${c.title}»`, { sizes: "(max-width: 900px) 100vw, 50vw" })}</span>
      <span class="capsule-row__txt"><span class="kicker">${nItems(c.items.length)} · ${c.looks.length} ${plural(c.looks.length, "образ", "образа", "образов")}</span><b class="h2">${esc(c.title)}</b><span class="lead">${esc(c.lead)}</span><span class="link">Смотреть капсулу</span></span>
    </a>`).join("")}
  </div>
</div>
${callbackForm("Капсулы", "Соберём капсулу под вас", "Расскажите, для каких случаев нужен гардероб, — консультант подберёт вещи из наличия и пришлёт фото.")}`;
  write("capsules/index.html", layout({
    title: `Капсулы ${site.brand}: костюм, офисный гардероб, тёплые слои | ${site.shopName}`,
    desc: `Готовые капсулы ${site.brand}: идеальный костюм, офисный гардероб вне времени, тёплые слои, оттенки ракушки. Примерка в Перми, доставка по России.`,
    path: "/capsules/",
    body,
    main: "page-capsules",
    jsonld: [crumbsLd(cr)],
  }));
}

function pageCapsule(c) {
  const cr = [["/", "Главная"], ["/capsules/", "Капсулы"], [c.url, c.title]];
  const body = `<div class="wrap">
  ${crumbs(cr)}
  <div class="capsule-head">
    <div class="capsule-head__img">${picture(c.cover.img, `Капсула «${c.title}»`, { sizes: "(max-width: 900px) 100vw, 50vw", eager: true })}</div>
    <div class="capsule-head__txt">
      <p class="kicker">Капсула · ${nItems(c.items.length)}</p>
      <h1 class="h1 h1--page">${esc(c.title)}</h1>
      <p class="lead">${esc(c.lead)}</p>
      <p>${esc(c.text)}</p>
      <div class="btn-row"><a class="btn btn--dark" href="#consult">Подобрать с консультантом</a><a class="btn btn--ghost" href="#items">Вещи капсулы</a></div>
    </div>
  </div>
</div>
<section class="section" id="items"><div class="wrap">
  <div class="section__head"><h2 class="h2">Вещи капсулы</h2></div>
  <div class="grid">${c.items.map(({ p, v }) => card(p, { color: v.color })).join("")}</div>
</div></section>
<section class="section section--tint"><div class="wrap">
  <div class="section__head"><div><p class="kicker">Как носить</p><h2 class="h2">Образы капсулы</h2></div><a class="link" href="${c.cover.season.url}">Вся коллекция</a></div>
  <div class="strip">${c.looks.map((l) => `<a class="strip__item" href="${l.season.url}#${l.id}">${picture(l.img, `Образ ${l.n}`, { sizes: "(max-width: 700px) 45vw, 20vw" })}<span>Образ ${l.n} · ${nItems(l.items.length)}</span></a>`).join("")}</div>
</div></section>
<section class="section"><div class="wrap">
  <div class="section__head"><h2 class="h2">Другие капсулы</h2></div>
  <div class="capsules capsules--3">${capsules.filter((x) => x !== c).map((x) => capsuleTile(x, "(max-width: 700px) 80vw, 33vw")).join("")}</div>
</div></section>
${callbackForm("Капсула: " + c.title, "Соберём эту капсулу под вас", "Оставьте телефон — консультант подберёт размеры, предложит сочетания и отложит вещи на примерку.")}`;
  write(`capsules/${c.id}/index.html`, layout({
    title: `${c.title} — капсула ${site.brand} | ${site.shopName}`,
    desc: `${c.lead} ${nItems(c.items.length)} ${site.brand}. Примерка в Перми, доставка по России.`,
    path: c.url,
    og: c.cover.img.src,
    body,
    main: "page-capsule",
    jsonld: [crumbsLd(cr)],
  }));
}

function pageAbout() {
  const cr = [["/", "Главная"], ["/about/", "О бренде"]];
  const L = (n) => lookList.find((l) => l.n === n);
  const body = `<div class="wrap">
  ${crumbs(cr)}
  <div class="capsule-head">
    <div class="capsule-head__img">${picture(L(16).img, "Ania Schierholt: белая блуза с воротником-стойкой", { sizes: "(max-width: 900px) 100vw, 50vw", eager: true })}</div>
    <div class="capsule-head__txt">
      <p class="kicker">О бренде</p>
      <h1 class="h1 h1--page">${esc(site.brand)}</h1>
      <p class="lead">Немецкая марка женской одежды из Штутгарта. «Unaufgeregter Luxus» — спокойная, негромкая роскошь: точный крой, природные цвета, вещи, которые носят годами.</p>
      <p>Бренд представлен в бутиках Германии, Австрии, Швейцарии, Великобритании, Нидерландов, США и других стран. В Перми коллекция ${esc(site.brand)} — в бутике в ${site.mall}.</p>
    </div>
  </div>
</div>
<section class="section section--manifest"><div class="wrap">${manifest("p")}</div></section>
<section class="section section--tint"><div class="wrap">
  <div class="section__head"><div><p class="kicker">ДНК бренда</p><h2 class="h2">Откуда берётся стиль</h2></div></div>
  ${dnaList}
</div></section>
${materialsBlock()}
<section class="section section--tint"><div class="wrap">
  <div class="section__head"><div><p class="kicker">Готовые гардеробы</p><h2 class="h2">Капсулы</h2></div><a class="link" href="/capsules/">Все капсулы</a></div>
  <div class="capsules">${capsules.map((c) => capsuleTile(c)).join("")}</div>
</div></section>
${callbackForm("О бренде", "Персональная консультация", "Оставьте телефон — консультант бутика расскажет о коллекции, подберёт размер и отложит вещи на примерку.")}`;
  write("about/index.html", layout({
    title: `О бренде ${site.brand} — немецкая женская одежда из Штутгарта | ${site.shopName}`,
    desc: `${site.brand} — немецкий бренд женской одежды: спокойная роскошь, точный крой, производство в Польше и Португалии. Бутик в Перми, ${site.mall}.`,
    path: "/about/",
    body,
    main: "page-about",
    jsonld: [crumbsLd(cr)],
  }));
}

const categoryPath = (c) => c ? `/catalog/${c.id}/` : "/catalog/";
const catalogCategories = categories.filter((c) => products.some((p) => p.category === c));
const modelCount = (n) => `${n} ${plural(n, "модель", "модели", "моделей")}`;
const seasonLabel = (s) => s.title.replace(" — ", "–");

function catalogFilters(category) {
  const colors = [...new Set(products.flatMap((p) => p.variants.map((v) => v.color)))];
  colors.sort((a, b) => colorName(a).localeCompare(colorName(b), "ru"));
  const filter = (key, label, options) => `<label class="filter filter--${key}">
    <span>${label}</span>
    <select data-filter="${key}" aria-label="${label}">${options.map(([id, title]) =>
      `<option value="${id}"${key === "category" && id === category?.id ? " selected" : ""}>${esc(title)}</option>`).join("")}</select>
  </label>`;
  return `<nav class="catalog-categories" aria-label="Категории одежды">
    ${[null, ...catalogCategories].map((c) => `<a href="${categoryPath(c)}" data-category-link="${c?.id || ""}"${c === category ? ' aria-current="page"' : ""}>${c?.name || "Все модели"}</a>`).join("")}
  </nav>
  <div class="filters" data-filters>
    ${filter("category", "Категория", [["", "Все модели"], ...catalogCategories.map((c) => [c.id, c.name])])}
    ${filter("season", "Коллекция", [["", "Все коллекции"], ...seasons.map((s) => [s.id, seasonLabel(s)]), ["other", "Другие коллекции"]])}
    ${filter("size", "Размер DE / RU", [["", "Все размеры"], ...site.sizes.map((s) => [s, `${s} DE / ${site.sizeRu[s]} RU`])])}
    ${filter("color", "Цвет", [["", "Все цвета"], ...colors.map((c) => [c, colorShort(c)])])}
    <div class="filters__summary">
      <span data-count aria-live="polite"></span>
      <a class="filters__reset" href="/catalog/" data-reset hidden>Сбросить всё</a>
    </div>
  </div>`;
}

function pageCatalog(category) {
  const list = category ? products.filter((p) => p.category === category) : products;
  const title = category ? category.name : "Каталог";
  const pagePath = categoryPath(category);
  const cr = [["/", "Главная"], ["/catalog/", "Каталог"], ...(category ? [[pagePath, title]] : [])];
  const body = `
<div class="wrap">
  ${crumbs(cr)}
  <div class="page-head catalog-head">
    <h1 class="h1 h1--page">${esc(title)}</h1>
    <a class="link" data-season-looks href="/collections/">Смотреть образы</a>
    <p class="lead">Размеры указаны по сетке бренда. Наличие модели в выбранном цвете и размере уточнит консультант.</p>
  </div>
  ${catalogFilters(category)}
  <div class="grid" data-grid>${list.map((p) => card(p)).join("")}</div>
  <p class="empty" data-empty hidden>По вашему запросу моделей нет. <a class="link" href="/catalog/" data-reset>Сбросить фильтры</a></p>
</div>
<section class="section"><div class="wrap">${steps}</div></section>
${callbackForm("Каталог: " + title, "Не нашли нужное?", "Расскажите, что ищете. Консультант проверит наличие и пришлёт фото в мессенджер.")}`;
  write(pagePath.slice(1) + "index.html", layout({
    title: category ? `${category.seoTitle} — купить в Перми` : `Каталог ${site.brand} — женская одежда в Перми`,
    desc: `${category?.seoTitle || "Одежда " + site.brand}. ${modelCount(list.length)}. Наличие нужного размера уточнит консультант бутика в Перми. Примерка и доставка по России.`,
    path: pagePath, body, main: "page-catalog", jsonld: [crumbsLd(cr)],
  }));
}

function pageComingSoon(pathname, title, description) {
  const cr = [["/", "Главная"], [pathname, title]];
  const body = `<div class="wrap">
  ${crumbs(cr)}
  <div class="page-head"><p class="kicker">${esc(site.brand)} в Перми</p>
    <h1 class="h1 h1--page">${esc(title)}</h1>
    <p class="lead">${esc(description)}</p>
  </div>
  <div class="category-wait">
    <p>Фото и сведения о товарах готовятся к публикации. За наличием и подбором обратитесь в бутик — консультант расскажет, что можно посмотреть и примерить сейчас.</p>
    <div class="btn-row"><a class="btn btn--dark" href="tel:${site.phoneHref}" data-goal="phone_click">Позвонить в бутик</a><a class="btn btn--ghost" href="/catalog/">Смотреть одежду</a></div>
  </div>
</div>`;
  write(pathname.slice(1) + "index.html", layout({
    title: `${title} ${site.brand} в Перми | ${site.shopName}`,
    desc: `${title} в бутике ${site.brand} в Перми. Фото и сведения о товарах готовятся к публикации.`,
    path: pathname,
    body,
    main: "page-catalog",
    jsonld: [crumbsLd(cr)],
  }));
}

function addLook(items) {
  const payload = items.map(({ p, v }) => ({ id: p.id, color: v.color }));
  return `<button type="button" class="btn btn--dark" data-add-look='${JSON.stringify(payload)}'>${items.length > 1 ? "Добавить весь образ в корзину" : "Добавить в корзину"}</button>`;
}

function lookBlock(l, currentId) {
  const outfit = l.outfits.find((group) => group.some(({ p }) => p.id === currentId));
  return `<div class="look" id="${l.id}">
  <a class="look__img" href="${l.img.src}" data-zoom>${picture(l.img, `Образ ${l.n}: ${l.items.map((it) => it.p.title).join(", ")}`, { sizes: "(max-width: 700px) 100vw, 30vw" })}</a>
  <div class="look__body">
    <p class="kicker">Образ ${l.n} · ${esc(l.season.title)}</p>
    <ul class="look__items">
      ${outfit.map(({ p, v }) => `<li${p.id === currentId ? ' class="is-current"' : ""}>
        <a href="${p.url}?c=${v.color}" class="look__thumb">${picture(v.images[0], p.title, { sizes: "80px" })}</a>
        <div><a href="${p.url}?c=${v.color}">${esc(p.title)}</a><span>${esc(p.article)} · ${esc(colorShort(v.color))} · ${priceText(p)}</span></div>
      </li>`).join("")}
    </ul>
    ${addLook(outfit)}
    <p class="note">Размер для каждой вещи можно выбрать в корзине или уточнить с консультантом.</p>
  </div>
</div>`;
}

function requestButton(label) {
  return PREVIEW
    ? `<button class="btn btn--dark btn--block" type="submit">Подготовить письмо</button>
       <p class="note">Затем откройте письмо в почте и отправьте его в бутик.</p>`
    : `<button class="btn btn--dark btn--block" type="submit">${label}</button>`;
}

function pageProduct(p) {
  const season = p.season;
  const categoryUrl = categoryPath(p.category);
  const cr = [["/", "Главная"], ["/catalog/", "Каталог"], [categoryUrl, p.category.name], [p.url, p.title]];
  const siblings = products.filter((x) => p.model && x.model === p.model && x.type === p.type && x !== p);
  const sameCat = products.filter((x) => x.category === p.category && x !== p && !siblings.includes(x)).slice(0, 3);
  const v0 = p.variants[0];
  const galleries = p.variants.map((v, i) => `<div class="gallery" data-gallery="${v.color}"${i ? " hidden" : ""}>
      <div class="gallery__main" data-gallery-track>
        ${v.images.map((im, k) => `<a class="gallery__slide" href="${im.src}" data-zoom>${picture(im, `${p.title} ${p.article}, цвет ${colorName(v.color)}, фото ${k + 1}`, { sizes: "(max-width: 900px) 100vw, 50vw", eager: i === 0 && k === 0 })}</a>`).join("")}
      </div>
      ${v.images.length > 1 ? `<div class="gallery__thumbs">${v.images.map((im, k) => `<button type="button" data-thumb="${k}" aria-label="Фото ${k + 1}"${k === 0 ? ' class="is-on"' : ""}><img src="${im.small}" alt="" loading="lazy" width="${im.w}" height="${im.h}"></button>`).join("")}</div>` : ""}
    </div>`).join("");

  const altColors = (v) => v.alt.filter((c) => !p.variants.some((x) => x.color === c));
  const looksHtml = p.variants.map((v, i) => {
    const paired = v.looks.filter((l) => l.items.length > 1).slice(0, 2);
    const colorUrl = "/catalog/?color=" + v.color;
    const content = paired.length
      ? `<div class="looks-list">${paired.map((l) => lookBlock(l, p.id)).join("")}</div>`
      : `<a class="link" href="${colorUrl}">Все модели в цвете «${esc(colorShort(v.color))}»</a>`;
    return `<div data-variant-block="${v.color}"${i ? " hidden" : ""}>${content}</div>`;
  }).join("");

  const body = `
<div class="wrap">
  ${crumbs(cr)}
  <div class="product" data-product="${p.id}">
    <div class="product__media">${galleries}</div>
    <div class="product__info">
      <p class="kicker">${esc(site.brand)}${season ? ` · <a href="${season.url}">${esc(season.title)}</a>` : ""}</p>
      <h1 class="h1 h1--product">${esc(p.title)}</h1>
      <p class="product__art">${p.photoCode ? "Код по фото" : "Артикул"} ${esc(p.article)} <span data-color-name>· ${esc(colorName(v0.color))}</span></p>
      <p class="product__price">${priceText(p)}${p.price ? "" : '<span class="note">консультант сообщит стоимость при звонке</span>'}</p>

      <div class="opt">
        <div class="opt__label">Цвет: <b data-color-label>${esc(colorName(v0.color))}</b></div>
        <div class="opt__row">${p.variants.map((v, i) => `<button type="button" class="swb${i ? "" : " is-on"}" data-variant="${v.color}" aria-label="${esc(colorName(v.color))}" aria-pressed="${i ? "false" : "true"}">${swatch(v.color)}</button>`).join("")}</div>
        ${p.variants.map((v, i) => (altColors(v).length ? `<p class="note" data-variant-block="${v.color}"${i ? " hidden" : ""}>У бренда эта модель есть также в цветах: ${altColors(v).map(colorShort).join(", ").toLowerCase()} — наличие уточнит консультант.</p>` : "")).join("")}
        ${siblings.length ? `<p class="note">Та же модель в другой ткани: ${siblings.map((s) => `<a class="link" href="${s.url}">${esc(s.article)} · ${esc(colorShort(s.variants[0].color))}</a>`).join(", ")}</p>` : ""}
      </div>

      <div class="opt">
        <div class="opt__label">Размер <span class="note">DE / RU</span><button type="button" class="link link--sm" data-modal-open="sizes">Таблица размеров</button></div>
        <p class="note">Сверху указан размер бренда, снизу — российский. Наличие выбранного цвета и размера уточнит консультант.</p>
        ${p.sizesDe.length ? `<div class="opt__row sizes-row" role="radiogroup" aria-label="Размер">
          ${p.sizesDe.map((s) => `<button type="button" class="size" data-size="${s}" role="radio" aria-label="${s} DE, ${site.sizeRu[s]} RU" aria-checked="false">${s}<small>${site.sizeRu[s]}</small></button>`).join("")}
          <button type="button" class="size size--help" data-size="help" role="radio" aria-checked="false">Помочь с размером</button>
        </div>` : ''}
      </div>

      ${p.short ? `<div class="opt">
        <div class="opt__label">Длина</div>
        <div class="opt__row">
          <button type="button" class="pill is-on" data-length="стандартная">Стандартная</button>
          <button type="button" class="pill" data-length="укороченная">Укороченная</button>
        </div>
        <p class="note">Укороченная версия — по наличию, консультант уточнит.</p>
      </div>` : ""}

      <div class="product__cta">
        <button type="button" class="btn btn--dark btn--block" data-add>Добавить в корзину</button>
        <p class="form__msg" data-add-msg role="status"></p>
        <div class="btn-row">
          <button type="button" class="btn btn--ghost" data-modal-open="ask">Задать вопрос</button>
          <a class="btn btn--ghost" href="tel:${site.phoneHref}" data-goal="phone_click">Позвонить</a>
        </div>
      </div>

      <div class="product__desc">
        <p>${esc(p.desc)}</p>
        ${p.features.length ? `<ul class="ticks">${p.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
      </div>

      <div class="faq faq--compact">
        <details><summary>Как оформить и оплатить</summary><p>Добавьте вещь в корзину и отправьте запрос — это бесплатно и ни к чему не обязывает. Консультант перезвонит, подтвердит размер и предложит способ оплаты. Оплаты на сайте нет.</p></details>
        <details><summary>Доставка и примерка</summary><p>Самовывоз и примерка в бутике в ${site.mall} (${esc(site.addressShort)}), доставка по Перми и отправка в любой город России. <a class="link" href="/delivery/">Подробнее</a></p></details>
        <details><summary>Обмен и возврат</summary><p>Вещь надлежащего качества можно вернуть в течение 7 дней после получения при сохранении товарного вида и ярлыков. <a class="link" href="/delivery/#return">Условия</a></p></details>
      </div>
    </div>
  </div>
</div>

<section class="section section--tint"><div class="wrap">
  <div class="section__head"><div><p class="kicker">Как носить</p><h2 class="h2">С чем сочетать</h2></div><a class="link" href="${season?.url || "/collections/"}">${season ? "Образы коллекции" : "Все коллекции"}</a></div>
  ${looksHtml}
</div></section>

${sameCat.length ? `<section class="section"><div class="wrap">
  <div class="section__head"><h2 class="h2">Ещё ${esc(p.category.name.toLowerCase())}</h2><a class="link" href="${categoryUrl}">Смотреть все</a></div>
  <div class="grid">${sameCat.map((x) => card(x)).join("")}</div>
</div></section>` : ""}

<div class="sticky-buy" data-sticky-buy hidden>
  <div><b>${esc(p.title)}</b><span>${priceText(p)}</span></div>
  <button type="button" class="btn btn--dark" data-add-sticky>В корзину</button>
</div>

<div class="modal" data-modal="sizes" hidden><div class="modal__bg" data-modal-close></div><div class="modal__panel" role="dialog" aria-modal="true" aria-label="Таблица размеров">
  <button type="button" class="icon-btn modal__x" data-modal-close aria-label="Закрыть">✕</button>
  <h2 class="h2">Таблица размеров</h2>${sizeTable}
</div></div>

<div class="modal" data-modal="ask" hidden><div class="modal__bg" data-modal-close></div><div class="modal__panel" role="dialog" aria-modal="true" aria-label="Вопрос о товаре">
  <button type="button" class="icon-btn modal__x" data-modal-close aria-label="Закрыть">✕</button>
  <h2 class="h2">Вопрос о модели</h2>
  <p class="note" data-question-model>${esc(p.title)}, ${esc(p.article)}</p>
  <form class="form" data-form="question" data-source="Вопрос: ${esc(p.article)} ${esc(p.title)}" novalidate>
    <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <label class="field"><span>Имя</span><input name="name" autocomplete="given-name" required></label>
    <label class="field"><span>Телефон</span><input name="phone" type="tel" autocomplete="tel" inputmode="tel" required placeholder="+7"></label>
    <label class="field"><span>Вопрос</span><textarea name="comment" rows="3" placeholder="Подойдёт ли эта модель на рост 168 см? Можно посмотреть дополнительные фото?"></textarea></label>
    <label class="check"><input type="checkbox" name="consent" value="1" required><span>Даю <a href="/soglasie/" target="_blank">согласие на обработку персональных данных</a></span></label>
    ${requestButton("Отправить")}
    <p class="form__msg" data-form-msg role="status"></p>
  </form>
</div></div>`;

  const ldProduct = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: `${p.title} ${site.brand} ${p.article}`,
    sku: p.article,
    brand: { "@type": "Brand", name: site.brand },
    description: p.desc,
    image: p.variants.flatMap((v) => v.images.slice(0, 2).map((im) => site.domain + im.src)),
    color: p.variants.map((v) => colorName(v.color)).join(", "),
    category: p.category.name,
    ...(p.price ? { offers: { "@type": "Offer", price: p.price, priceCurrency: "RUB", url: site.domain + p.url } } : {}),
  };
  write(`product/${p.slug}/index.html`, layout({
    title: `${p.title} ${site.brand} ${p.article} — купить в Перми`,
    desc: `${p.title} ${site.brand}, ${p.article}. ${season ? season.title + ". " : ""}Наличие нужного размера уточнит консультант. Примерка в Перми, доставка по России.`,
    path: p.url,
    og: v0.images[0]?.src,
    body,
    main: "page-product",
    jsonld: [ldProduct, crumbsLd(cr)],
  }));
}

// В старых ссылках на образы сохраняем якорь и поддерживаем размещение в подпапке.
function redirectLooks(from, to) {
  write(from.slice(1) + "index.html", `<!doctype html><html lang="ru"><head>
<meta charset="utf-8"><meta name="robots" content="noindex"><title>Образы коллекции</title>
<link rel="canonical" href="${site.domain}${to}"></head>
<body><a href="${to}">Перейти к коллекции</a>
<script>location.replace(document.querySelector("a").href + location.hash);</script></body></html>`);
}

function collectionFrame(l) {
  const title = `Образ ${String(l.n).padStart(2, "0")}`;
  return `<article id="${l.id}" class="collection-frame">
    <a class="frame-photo" href="${l.img.src}" data-zoom aria-label="Увеличить фото · ${title}">
      ${picture(l.img, `${l.season.title}, ${title.toLowerCase()}`, { sizes: "(max-width: 700px) 100vw, 50vw", eager: l.n === 1 })}</a>
    <h2 class="h3">${title}</h2>
    ${l.outfits.map((items, i) => `<div class="frame-outfit">
      ${l.outfits.length > 1 ? `<h3 class="kicker">${i ? "Справа" : "Слева"}</h3>` : ""}
      ${items.map(({ p, v }) => `<a class="frame-item" href="${p.url}?c=${v.color}"><span>${esc(p.title)}</span><span aria-hidden="true">→</span></a>`).join("")}
      ${addLook(items)}
    </div>`).join("")}
  </article>`;
}

function pageCollections() {
  const cr = [["/", "Главная"], ["/collections/", "Коллекции"]];
  const covers = seasons.map((s) => `<a class="collection-card" href="${s.url}">
    ${picture(s.frames[0].img, s.title, { sizes: "(max-width: 600px) 100vw, 33vw" })}
    <span class="kicker">${s.label} · ${modelCount(s.products.length)}</span><h2 class="h2">${s.title}</h2></a>`).join("");
  write("collections/index.html", layout({
    title: `Коллекции ${site.brand} — лукбуки`, desc: `Сезонные образы ${site.brand} в Перми.`, path: "/collections/",
    body: `<div class="wrap">${crumbs(cr)}<div class="page-head"><h1 class="h1 h1--page">Коллекции Ania Schierholt</h1>
      <p class="lead">Откройте лукбук сезона, чтобы подобрать вещи по отдельности или добавить в корзину весь образ.</p>
      <a class="link" href="/catalog/">Все модели в каталоге</a></div><div class="collection-list">${covers}</div></div>`,
    main: "page-collections", jsonld: [crumbsLd(cr)],
  }));
  for (const s of seasons) {
    const trail = [...cr, [s.url, s.title]];
    const more = seasons.filter((other) => other !== s).map((other) => `<a class="link" href="${other.url}">${other.title}</a>`);
    write(s.url.slice(1) + "index.html", layout({
      title: `${s.title} ${site.brand} — образы коллекции`, path: s.url,
      desc: `Образы коллекции ${s.title} ${site.brand}. Выберите отдельную вещь или весь комплект.`, og: s.frames[0].img.src,
      body: `<div class="wrap season">${crumbs(trail)}
        <div class="page-head season-head">
          <div><p class="kicker">${s.label} · ${modelCount(s.products.length)}</p><h1 class="h1 h1--page">${s.title}</h1></div>
          <a class="btn btn--ghost" href="${s.catalogUrl}">Все товары коллекции</a>
          <p class="lead">Выберите вещь под фото или добавьте весь образ и укажите размеры в корзине. Наличие уточнит консультант.</p>
        </div>
        <div class="collection-gallery">${s.frames.map(collectionFrame).join("")}</div>
        <nav class="season-more" aria-label="Другие коллекции">${more.join("")}</nav>
      </div>`, main: "page-collections", jsonld: [crumbsLd(trail)],
    }));
    redirectLooks(s.url + "looks/", s.url);
  }
  redirectLooks("/looks/", "/collections/fw26/");
}

function pageBoutique() {
  const cr = [["/", "Главная"], ["/boutique/", "Бутик"]];
  const body = `<div class="wrap">
  ${crumbs(cr)}
  <div class="page-head"><h1 class="h1 h1--page">Бутик ${esc(site.brand)} в Перми</h1>
  <p class="lead">Примерьте вещи, почувствуйте ткани и соберите образ вместе с консультантом в магазине «Вектор Мода».</p></div>
  <div class="split split--top boutique-location">
    <div class="contacts">
      <p class="kicker">Действующий магазин</p>
      <h2 class="h2 boutique-location__name">Вектор Мода</h2>
      <address class="boutique-address">${esc(site.city)}, ${esc(site.street)}<br>${esc(site.mall)}<br>${esc(site.addressFloor)}</address>
      <dl>
        <dt>Часы работы</dt><dd>${esc(site.hours)}</dd>
        <dt>Телефон</dt><dd><a href="tel:${site.phoneHref}" data-goal="phone_click">${esc(site.phone)}</a></dd>
        <dt>Почта</dt><dd><a href="mailto:${esc(site.email)}">${esc(site.email)}</a></dd>
        ${messengerLinks() ? `<dt>Мессенджеры</dt><dd class="footer__msg">${messengerLinks("chip")}</dd>` : ""}
      </dl>
      <h2 class="h3">Примерка по записи</h2>
      <p>В запросе отметьте «Примерка и самовывоз в бутике». Консультант проверит наличие и согласует с вами время примерки. Можно прийти и без записи.</p>
      <a class="btn btn--dark" href="/catalog/">Выбрать вещи для примерки</a>
    </div>
    ${mapEmbed(`${site.city}, ${site.street}, ${site.mall}`, 'Вектор Мода на карте: Ленина, 60')}
  </div>
  <div class="split split--top boutique-location boutique-location--coming">
    <div class="contacts">
      <p class="kicker">Скоро открытие</p>
      <h2 class="h2 boutique-location__name">${esc(site.upcomingSalon.name)}</h2>
      <p class="lead">${esc(site.upcomingSalon.description)}</p>
      <address class="boutique-address">${esc(site.upcomingSalon.address)}</address>
      <a class="btn btn--ghost" href="${esc(site.upcomingSalon.website)}" target="_blank" rel="noopener noreferrer">Перейти на сайт салона</a>
    </div>
    ${mapEmbed(site.upcomingSalon.address, 'Будущий салон на карте: Горького, 45')}
  </div>
</div>
${callbackForm("Бутик", "Хотите прийти на примерку?", "Оставьте телефон — договоримся о времени и подготовим вещи в ваших размерах.")}`;
  write("boutique/index.html", layout({
    title: `Бутик ${site.brand} в Перми, ${site.mall} — адрес и контакты`,
    desc: `Бутик ${site.brand} в Перми: ${site.address}. ${site.hours}. Примерка, консультация, доставка по России.`,
    path: "/boutique/",
    body,
    jsonld: [ldStore, crumbsLd(cr)],
  }));
}

function pageDelivery() {
  const cr = [["/", "Главная"], ["/delivery/", "Доставка и оплата"]];
  const body = `<div class="wrap narrow">
  ${crumbs(cr)}
  <div class="page-head"><h1 class="h1 h1--page">Доставка, оплата и возврат</h1></div>
  <div class="prose">
  <h2 class="h3">Как проходит заказ</h2>
  ${steps}
  <h2 class="h3">Доставка</h2>
  <ul>
    <li><b>Самовывоз и примерка в бутике</b> — ${esc(site.address)}. После подтверждения наличия отложим вещи к вашему приходу.</li>
    <li><b>Доставка по Перми</b> — курьером в удобное время, условия уточнит консультант.</li>
    <li><b>Доставка по России</b> — отправляем транспортной компанией в любой город. Стоимость и сроки консультант рассчитает при звонке.</li>
  </ul>
  <h2 class="h3">Оплата</h2>
  <p>На сайте оплаты нет: вы отправляете запрос, консультант перезванивает, подтверждает наличие и размер и предлагает удобный способ оплаты. В бутике оплатить можно на месте после примерки.</p>
  <h2 class="h3" id="sizes">Таблица размеров</h2>
  ${sizeTable}
  <h2 class="h3" id="return">Обмен и возврат</h2>
  <p>При покупке с доставкой вы можете отказаться от вещи надлежащего качества в течение 7 дней после получения, если сохранены её товарный вид, потребительские свойства и фабричные ярлыки, а также документ о покупке (ст. 26.1 Закона «О защите прав потребителей»). Деньги возвращаются не позднее 10 дней с момента получения возврата; стоимость доставки не возвращается.</p>
  <p>При покупке в бутике обмен вещи надлежащего качества возможен в течение 14 дней, если она не была в употреблении и сохранены ярлыки (ст. 25 того же закона).</p>
  <p>Чтобы оформить возврат или обмен, позвоните по телефону <a href="tel:${site.phoneHref}">${esc(site.phone)}</a> или напишите на <a href="mailto:${esc(site.email)}">${esc(site.email)}</a>.</p>
  <h2 class="h3">Частые вопросы</h2>
  ${faqHtml}
  <h2 class="h3">Продавец</h2>
  <p>${esc(legalFull)}. Юридический адрес: ${esc(site.legal.address)}. Бутик: ${esc(site.address)}.</p>
  </div>
</div>`;
  write("delivery/index.html", layout({
    title: `Доставка, оплата и возврат | ${site.shopName}`,
    desc: `Как заказать ${site.brand} в Перми: примерка в ${site.mall}, доставка по Перми и России, оплата после звонка консультанта, таблица размеров, возврат.`,
    path: "/delivery/",
    body,
    jsonld: [crumbsLd(cr), faqLd],
  }));
}

function pageCart() {
  const body = `<div class="wrap">
  ${crumbs([["/", "Главная"], ["/cart/", "Корзина"]])}
  <div class="page-head"><h1 class="h1 h1--page">Запрос на покупку</h1>
  <p class="lead">Укажите желаемые размеры. Консультант проверит наличие каждой вещи в выбранном цвете и размере и сообщит цену. Оплачивать на сайте ничего не нужно.</p></div>
  <div class="checkout">
    <div>
      <div class="cart-lines" data-cart-lines></div>
      <div class="cart-actions" data-cart-actions><button type="button" class="link link--sm" data-cart-clear>Очистить корзину</button></div>
      <div class="cart-empty" data-cart-empty hidden>
        <p class="lead">В корзине пока пусто.</p>
        <a class="btn btn--dark" href="/catalog/">Перейти в каталог</a>
      </div>
    </div>
    <form class="form checkout__form" data-form="order" data-source="Корзина" novalidate>
      <h2 class="h3">Ваши контакты</h2>
      <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
      <label class="field"><span>Имя *</span><input name="name" autocomplete="name" required></label>
      <label class="field"><span>Телефон *</span><input name="phone" type="tel" autocomplete="tel" inputmode="tel" required placeholder="+7"></label>
      <label class="field"><span>Город</span><input name="city" autocomplete="address-level2" value="Пермь"></label>
      <fieldset class="field">
        <legend>Как получить</legend>
        <label class="radio"><input type="radio" name="delivery" value="Примерка и самовывоз в бутике" checked><span>Примерка и самовывоз в бутике<small>${esc(site.addressShort)}</small></span></label>
        <label class="radio"><input type="radio" name="delivery" value="Доставка по Перми"><span>Доставка по Перми</span></label>
        <label class="radio"><input type="radio" name="delivery" value="Доставка в другой город России"><span>Доставка в другой город России</span></label>
      </fieldset>
      <label class="field"><span>Комментарий</span><textarea name="comment" rows="3" placeholder="Рост, привычный размер, удобное время для звонка"></textarea></label>
      <label class="check"><input type="checkbox" name="consent" value="1" required><span>Даю <a href="/soglasie/" target="_blank">согласие на обработку персональных данных</a> в соответствии с <a href="/politika-konfidentsialnosti/" target="_blank">политикой конфиденциальности</a></span></label>
      <div class="checkout__total" data-cart-total></div>
      ${requestButton("Отправить запрос")}
      <p class="note">Это не оплата и не обязательство купить.</p>
      <p class="form__msg" data-form-msg role="status"></p>
    </form>
  </div>
</div>`;
  write("cart/index.html", layout({ title: `Корзина | ${site.shopName}`, desc: "Запрос на покупку", path: "/cart/", body, main: "page-cart", noindex: true }));
}

function pageThanks() {
  const body = `<div class="wrap narrow thanks">
  <p class="kicker">Запрос отправлен</p>
  <h1 class="h1 h1--page">Спасибо! Мы скоро перезвоним</h1>
  <p class="lead">Консультант бутика свяжется с вами в рабочее время (${esc(site.hours.toLowerCase())}), подтвердит наличие и размеры и расскажет про оплату и доставку.</p>
  <p data-order-id></p>
  <p>Если хотите быстрее — позвоните: <a class="link" href="tel:${site.phoneHref}" data-goal="phone_click">${esc(site.phone)}</a></p>
  <div class="btn-row"><a class="btn btn--dark" href="/collections/">Посмотреть образы</a><a class="btn btn--ghost" href="/catalog/">Вернуться в каталог</a></div>
</div>`;
  write("spasibo/index.html", layout({ title: `Спасибо за запрос | ${site.shopName}`, desc: "Запрос отправлен", path: "/spasibo/", body, noindex: true }));
}

function page404() {
  const body = `<div class="wrap narrow thanks"><p class="kicker">Ошибка 404</p><h1 class="h1 h1--page">Такой страницы нет</h1>
  <p class="lead">Возможно, ссылка устарела. В каталоге можно найти все модели по категории, сезону, размеру и цвету.</p>
  <div class="btn-row"><a class="btn btn--dark" href="/catalog/">Каталог</a><a class="btn btn--ghost" href="/">На главную</a></div></div>`;
  write("404.html", layout({ title: `Страница не найдена | ${site.shopName}`, desc: "Страница не найдена", path: "/404.html", body, noindex: true }));
}

function pageLegal() {
  const op = `${legalFull}, адрес для обращений: ${site.legal.address}, телефон: ${site.phone}`;
  const legalSite = PREVIEW ? 'mihailburmasov.github.io/ania-schierholt-perm' : site.domain.replace(/^https?:\/\//, '');
  const legalContact = `по почте: ${site.legal.address}`;
  const policy = `<div class="wrap narrow prose">
  ${crumbs([["/", "Главная"], ["/politika-konfidentsialnosti/", "Политика конфиденциальности"]])}
  <h1 class="h1 h1--page">Политика в отношении обработки персональных данных</h1>
  <p>Редакция от ${new Date().toLocaleDateString("ru-RU")}</p>
  <h2 class="h3">1. Общие положения</h2>
  <p>Настоящая политика разработана в соответствии с Федеральным законом от 27.07.2006 № 152-ФЗ «О персональных данных» и определяет порядок обработки персональных данных пользователей сайта ${esc(legalSite)} (далее — Сайт).</p>
  <p>Оператор персональных данных: ${esc(op)} (далее — Оператор).</p>
  <h2 class="h3">2. Какие данные мы обрабатываем</h2>
  <p>Через формы Сайта: имя, номер телефона, город, предпочтительный способ связи, текст комментария, а также состав выбранных товаров. Автоматически: данные cookie, IP-адрес, сведения о браузере и устройстве, источник перехода на Сайт (в том числе рекламные метки)${site.metrikaId ? ", данные сервиса Яндекс Метрика" : ""}.</p>
  <h2 class="h3">3. Цели обработки</h2>
  <ul><li>обработка запроса на покупку и обратная связь с пользователем;</li><li>консультация по товарам, наличию, размерам, оплате и доставке;</li><li>исполнение договора купли-продажи;</li><li>анализ работы Сайта и эффективности рекламы в обезличенном виде.</li></ul>
  <h2 class="h3">4. Правовые основания</h2>
  <p>Согласие субъекта персональных данных, выраженное путём проставления отметки в форме на Сайте; заключение и исполнение договора, стороной которого является субъект.</p>
  <h2 class="h3">5. Порядок и сроки обработки</h2>
  <p>Оператор осуществляет сбор, запись, систематизацию, хранение, уточнение, использование, удаление и уничтожение персональных данных с использованием средств автоматизации и без них. Данные хранятся до достижения целей обработки, но не дольше 3 лет с момента последнего обращения, либо до отзыва согласия. Данные не передаются третьим лицам, за исключением служб доставки — в объёме, необходимом для доставки заказа, и случаев, предусмотренных законом. Базы данных, содержащие персональные данные граждан РФ, находятся на территории РФ.</p>
  <h2 class="h3">6. Cookie</h2>
  <p>Сайт использует cookie и локальное хранилище браузера для работы корзины и запоминания настроек${site.metrikaId ? ", а также сервис веб-аналитики Яндекс Метрика (ООО «Яндекс»)" : ""}. Встроенная карта загружается с серверов Яндекса. Пользователь может отключить cookie в настройках браузера; часть функций Сайта при этом может работать некорректно.</p>
  <h2 class="h3">7. Права пользователя</h2>
  <p>Пользователь вправе получить сведения об обработке своих данных, потребовать их уточнения, блокирования или уничтожения, а также отозвать согласие, направив обращение ${esc(legalContact)}. Оператор рассматривает обращение в течение 10 рабочих дней.</p>
  <h2 class="h3">8. Защита данных</h2>
  <p>Оператор принимает необходимые правовые, организационные и технические меры для защиты персональных данных от неправомерного доступа, изменения, распространения и уничтожения.</p>
  </div>`;
  write("politika-konfidentsialnosti/index.html", layout({ title: `Политика конфиденциальности | ${site.shopName}`, desc: "Политика в отношении обработки персональных данных", path: "/politika-konfidentsialnosti/", body: policy }));

  const consent = `<div class="wrap narrow prose">
  ${crumbs([["/", "Главная"], ["/soglasie/", "Согласие на обработку данных"]])}
  <h1 class="h1 h1--page">Согласие на обработку персональных данных</h1>
  <p>Отправляя форму на сайте ${esc(legalSite)}, я свободно, своей волей и в своём интересе даю согласие ${esc(op)} на обработку моих персональных данных: имени, номера телефона, города, сведений о выбранных товарах, текста комментария, а также технических данных (cookie, IP-адрес, источник перехода).</p>
  <p>Цели обработки: обработка моего запроса, обратная связь, консультация по товарам, оформление и доставка покупки.</p>
  <p>Действия с данными: сбор, запись, систематизация, накопление, хранение, уточнение, использование, передача службам доставки в объёме, необходимом для доставки, обезличивание, блокирование, удаление, уничтожение — с использованием средств автоматизации и без них.</p>
  <p>Согласие действует 3 года или до его отзыва. Отозвать согласие можно, направив обращение ${esc(legalContact)}.</p>
  <p>Подробнее — в <a class="link" href="/politika-konfidentsialnosti/">политике конфиденциальности</a>.</p>
  </div>`;
  write("soglasie/index.html", layout({ title: `Согласие на обработку персональных данных | ${site.shopName}`, desc: "Согласие на обработку персональных данных", path: "/soglasie/", body: consent }));
}

// ---------- служебные файлы ----------
function catalogJs() {
  const data = {};
  for (const p of products)
    data[p.id] = {
      t: p.title, a: p.article, u: p.url, p: p.price, s: !!p.short, z: p.sizesDe,
      c: p.category.name, category: p.category.id, season: p.season?.id,
      v: Object.fromEntries(p.variants.map((v) => [v.color, { n: colorName(v.color), h: cat.colors[v.color].hex, i: v.images[0]?.small || "" }])),
    };
  write("assets/catalog.js", `window.CATALOG=${JSON.stringify(data)};`);
}

function seoFiles() {
  const urls = ["/", "/catalog/", "/collections/", ...seasons.map((s) => s.url), "/accessories/", "/shoes/",
    ...catalogCategories.map(categoryPath), ...products.map((p) => p.url), "/capsules/", ...capsules.map((c) => c.url),
    "/about/", "/boutique/", "/delivery/", "/politika-konfidentsialnosti/", "/soglasie/"];
  write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${site.domain}${u}</loc></url>`).join("\n")}\n</urlset>\n`);
  write("robots.txt", `User-agent: *\nDisallow: /cart/\nDisallow: /spasibo/\nDisallow: /send.php\nClean-param: utm_source&utm_medium&utm_campaign&utm_content&utm_term&yclid&c\n\nSitemap: ${site.domain}/sitemap.xml\n`);
  // Цена и размерная сетка сами по себе не подтверждают наличие товара.
  const priced = products.filter((p) => p.price);
  const offers = priced.flatMap((p) => p.variants.filter((v) => v.inStock === true).map((v) => `    <offer id="${p.id}-${v.color}" available="true">
      <url>${site.domain}${p.url}?c=${v.color}</url><price>${p.price}</price><currencyId>RUR</currencyId>
      <categoryId>${categories.indexOf(p.category) + 1}</categoryId>
      ${v.images.slice(0, 5).map((im) => `<picture>${site.domain}${im.src}</picture>`).join("")}
      <name>${esc(`${p.title} ${site.brand} ${p.article}, ${colorName(v.color).toLowerCase()}`)}</name>
      <vendor>${esc(site.brand)}</vendor><vendorCode>${esc(p.article)}</vendorCode>
      <description>${esc(p.desc)}</description>
      <param name="Цвет">${esc(colorName(v.color))}</param>
      <pickup>true</pickup><delivery>true</delivery>
    </offer>`));
  write("feed.yml", `<?xml version="1.0" encoding="UTF-8"?>
<yml_catalog date="${new Date().toISOString().slice(0, 19)}+05:00">
  <shop>
    <name>${esc(site.shopName)}</name><company>${esc(site.legal.name)}</company><url>${site.domain}/</url>
    <currencies><currency id="RUR" rate="1"/></currencies>
    <categories>${categories.map((c, i) => `<category id="${i + 1}">${esc(c.name)}</category>`).join("")}</categories>
    <offers>
${offers.join("\n")}
    </offers>
  </shop>
</yml_catalog>
`);
  if (!offers.length) console.log("· feed.yml пустой, нет вариантов с ценой и подтверждённым наличием");
}

// Превью ссылки (og:image) — та же монограмма «A», что в фавиконе, по центру белого поля.
// Квадратная обрезка в мессенджерах тоже оставляет букву целиком. У страниц товаров превью — фото товара.
async function ogImage() {
  const glyph = await sharp(path.join(ROOT, "src/brand/favicon-source.png")).trim({ threshold: 40 }).resize({ height: 400 }).toBuffer({ resolveWithObject: true });
  await sharp({ create: { width: 1200, height: 630, channels: 3, background: "#fff" } })
    .composite([{ input: glyph.data, left: Math.round((1200 - glyph.info.width) / 2), top: Math.round((630 - glyph.info.height) / 2) }])
    .jpeg({ quality: 90 }).toFile(path.join(DIST, "img/og.jpg"));
}

function staticFiles() {
  const copy = (from, to) => { fs.mkdirSync(path.dirname(path.join(DIST, to)), { recursive: true }); fs.copyFileSync(path.join(ROOT, from), path.join(DIST, to)); };
  const collectionRoot = path.join(ROOT, "src/collection-img");
  if (fs.existsSync(collectionRoot)) for (const season of fs.readdirSync(collectionRoot))
    for (const file of fs.readdirSync(path.join(collectionRoot, season))) copy(`src/collection-img/${season}/${file}`, `collection-img/${season}/${file}`);
  copy("src/css/style.css", "assets/style.css");
  copy("src/js/app.js", "assets/app.js");
  copy("src/.htaccess", ".htaccess");
  copy("server/send.php", "send.php");
  // config.php (пароли) в сборку не копируется — он лежит только на хостинге рядом с send.php
  // Open Sans Light — тот же гротеск, что на сайте бренда; Cormorant Garamond — заголовки и цитаты
  const F = "node_modules/@fontsource/open-sans/files/";
  const G = "node_modules/@fontsource/cormorant-garamond/files/";
  for (const w of ["300", "400", "600"]) for (const sub of ["cyrillic", "latin"])
    copy(`${F}open-sans-${sub}-${w}-normal.woff2`, `fonts/open-sans-${sub}-${w}-normal.woff2`);
  for (const w of ["300", "400", "500"]) for (const s of ["normal", "italic"]) for (const sub of ["cyrillic", "latin"])
    copy(`${G}cormorant-garamond-${sub}-${w}-${s}.woff2`, `fonts/cormorant-${sub}-${w}-${s}.woff2`);
}

// Фавикон — монограмма «A» из банка изображений бренда (src/brand/favicon-source.png, чёрная буква на белом).
// На мелких размерах тонкие линии бледнеют, поэтому для 16–48 px поднимаем контраст.
async function icons() {
  const glyph = await sharp(path.join(ROOT, "src/brand/favicon-source.png")).trim({ threshold: 40 }).toBuffer({ resolveWithObject: true });
  const side = Math.round(Math.max(glyph.info.width, glyph.info.height) * 1.22);
  const square = await sharp({ create: { width: side, height: side, channels: 3, background: "#fff" } })
    .composite([{ input: glyph.data, left: Math.round((side - glyph.info.width) / 2), top: Math.round((side - glyph.info.height) / 2) }])
    .png().toBuffer();
  const png = (s, k = 1) => { let im = sharp(square).resize(s, s, { kernel: "lanczos3" }); if (k !== 1) im = im.linear(k, -255 * (k - 1)); return im.png().toBuffer(); };
  // favicon.ico с PNG внутри (16, 32, 48)
  const icoSizes = [[16, 1.7], [32, 1.7], [48, 1.5]];
  const bufs = await Promise.all(icoSizes.map(([s, k]) => png(s, k)));
  const head = Buffer.alloc(6 + 16 * bufs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(bufs.length, 4);
  let offset = head.length;
  bufs.forEach((b, i) => {
    const o = 6 + 16 * i, s = icoSizes[i][0];
    head.writeUInt8(s, o); head.writeUInt8(s, o + 1); head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(offset, o + 12); offset += b.length;
  });
  fs.writeFileSync(path.join(DIST, "favicon.ico"), Buffer.concat([head, ...bufs]));
  fs.writeFileSync(path.join(DIST, "icon-192.png"), await png(192));
  fs.writeFileSync(path.join(DIST, "apple-touch-icon.png"), await png(180));
}

// ---------- подпапка: префикс ко всем корневым ссылкам ----------
function applyBase() {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(DIST)) {
    let s;
    if (f.endsWith(".html")) {
      s = fs.readFileSync(f, "utf8")
        .replace(/(\s(?:href|src|action)=")\/(?!\/)/g, `$1${BASE}/`)
        .replace(/srcset="([^"]*)"/g, (m, v) => `srcset="${v.replace(/(^|, )\//g, `$1${BASE}/`)}"`);
    } else if (f.endsWith(".css")) s = fs.readFileSync(f, "utf8").replace(/url\(\//g, `url(${BASE}/`);
    else if (f.endsWith("catalog.js")) s = fs.readFileSync(f, "utf8").replace(/":"\//g, `":"${BASE}/`);
    else continue;
    fs.writeFileSync(f, s);
  }
  write("robots.txt", "User-agent: *\nDisallow: /\n");
  console.log(`· демо-режим: ссылки с префиксом ${BASE}, индексация закрыта`);
}

// ---------- проверка заглушек перед запуском рекламы ----------
function todoReport() {
  const t = [];
  if (/000-00-00|0000000/.test(site.phone + site.phoneHref)) t.push("телефон — заглушка");
  if (!site.legal.inn || !site.legal.ogrnip || /^0+$/.test(site.legal.inn + site.legal.ogrnip)) t.push("реквизиты продавца (ИП, ИНН, ОГРНИП)");
  if (site.domain === DOMAIN_STUB) t.push("домен (сейчас условный example.ru)");
  if (!/@.+\./.test(site.email)) t.push("почта — заглушка info@");
  if (!site.metrikaId) t.push("счётчик Яндекс Метрики не подключён");
  if (!site.addressFloor) t.push("этаж/павильон в ТЦ");
  if (Object.keys(site).some((k) => k === "_hours_todo")) t.push("часы работы (проверить и убрать _hours_todo)");
  if (!products.some((p) => p.price)) t.push("цены не заполнены (feed.yml пустой)");
  const cfg = path.join(ROOT, "server/config.php");
  if (!fs.existsSync(cfg)) t.push("server/config.php не создан (почта для заявок)");
  else if (/example\.ru|'log_only' => true/.test(fs.readFileSync(cfg, "utf8"))) t.push("server/config.php — тестовый (example.ru / log_only); на хостинг нужен боевой");
  if (t.length) console.log("\n⚠ Не заполнено — до запуска рекламы:\n  - " + t.join("\n  - ") + "\n");
}

// ---------- запуск ----------
for (const f of fs.existsSync(DIST) ? fs.readdirSync(DIST) : []) if (f !== "img") fs.rmSync(path.join(DIST, f), { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
await prepareImages();
staticFiles();
await icons();
await ogImage();
usedImg.add("img/og.jpg");
for (const f of fs.readdirSync(path.join(DIST, "img"))) if (!usedImg.has("img/" + f)) fs.rmSync(path.join(DIST, "img", f));
catalogJs();
pageHome();
pageCatalog(null);
pageComingSoon("/accessories/", "Аксессуары", "Сумки и другие дополнения к образу скоро появятся в каталоге.");
pageComingSoon("/shoes/", "Обувь", "Готовим фотографии обуви и информацию о моделях.");
for (const c of catalogCategories) pageCatalog(c);
for (const p of products) pageProduct(p);
pageCapsules();
for (const c of capsules) pageCapsule(c);
pageAbout();
pageCollections();
pageBoutique();
pageDelivery();
pageCart();
pageThanks();
page404();
pageLegal();
seoFiles();
if (BASE) applyBase();
todoReport();
console.log(`✓ В каталоге ${modelCount(products.length)}, категорий — ${catalogCategories.length}. Коллекции (модели / кадры) — ${seasons.map((s) => `${s.label} ${s.products.length}/${s.frames.length}`).join(", ")} → dist/`);
