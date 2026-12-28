// Сопоставление по файлу сохраняет состав образа при перестановке кадров в фотобанке.
export function collectionData({ photos, summerLooks, winterLooks, models, colors }) {
  const seasons = [
    { id: "ss27", title: "Весна — лето 2027", label: "SS27" },
    { id: "fw26", title: "Осень — зима 2026/27", label: "FW 26/27" },
    { id: "ss26", title: "Весна — лето 2026", label: "SS26" },
  ];
  const byArticle = new Map();
  const colorId = new Map(Object.entries(colors).map(([id, c]) => [c.de, id]));

  for (const season of seasons) {
    season.url = `/collections/${season.id}/`;
    season.catalogUrl = `/catalog/?season=${season.id}`;
    const frames = season.id === "fw26" ? winterLooks : photos[season.id].map(({ file }, i) => ({
      id: `${season.id}-${i + 1}`, image: file, items: summerLooks[season.id][file],
    }));
    if (!frames.length) throw new Error(`Нет кадров для ${season.title}`);
    season.frames = frames.map((frame, i) => {
      if (!frame.items?.length) throw new Error(`Не указан состав образа ${frame.image}`);
      // В парном кадре комплекты слева и справа можно выбрать независимо.
      const outfits = Array.isArray(frame.items[0]) ? frame.items : [frame.items];
      if (outfits.some((group) => !group.length)) throw new Error(`Пустой образ ${frame.image}`);
      for (const ref of outfits.flat()) {
        const split = ref.lastIndexOf(" ");
        const article = ref.slice(0, split);
        const color = colorId.get(ref.slice(split + 1));
        const info = models[article];
        if (!info?.title || !info.desc || !color) throw new Error(`Проверьте модель и цвет ${ref} в ${frame.image}`);
        if (!byArticle.has(article)) {
          const code = article.match(/^SS\d\d-\d\d-([A-Z]{2})$/);
          const parts = article.match(/^([A-Z]{2}) (\d{4})\/(\d{2})$/);
          if (!parts && !code) throw new Error(`Неизвестный формат кода ${article}`);
          byArticle.set(article, {
            type: (code || parts)[1], model: parts?.[2], fabric: parts?.[3],
            photoCode: code ? article : null, title: info.title, desc: info.desc, features: [],
            collections: [season.id], season, variants: [],
          });
        }
        const p = byArticle.get(article);
        if (p.season !== season) throw new Error(`Проверьте повтор артикула ${article} в разных сезонах`);
        if (!p.variants.some((v) => v.color === color)) {
          p.variants.push({ color, alt: [], pack: info.pack });
        }
      }
      return { ...frame, n: i + 1, season, outfits };
    });
  }
  return { seasons, byArticle };
}
