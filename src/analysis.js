const Analysis = (() => {
  const normalize = text => String(text ?? "").toLowerCase().replace(/ё/g, "е").replace(/[‐‑–—]/g, "-").replace(/\s+/g, " ").trim();
  const clean = text => normalize(text).replace(/(?:здравствуйте|добрый день|подскажите,? пожалу[йи]?ста|подскажите,? куда обратиться|к кому можно обратиться|можно проверить|можно уточнить|проверьте,? пожалуйста|проблема пока сохраняется|нужна помощь)/gu, " ").replace(/wi[ -]?fi|вай[ -]?фай/gu, "вайфай").replace(/юкомплекс/gu, "ucomplex");
  // Share entity and symptom features across Russian inflections and common synonyms.
  const concepts = [/интернет|вайфай|сети|сеть|сетев|сетях/u, /проектор|презентаци|слайд/u, /отоплен|радиатор|батаре[яи]|холодно|мерзн/u, /освещен|светил|ламп|темно|свет[ауы ]/u, /справк|справок/u, /зач[её]т|аттестац/u, /стипенди/u, /душев|общежити/u, /протеч|течет|капает|протека/u, /сквозняк|рам[ауы]|окн[аоеу]/u, /поесть|пообеда|очеред|столов/u, /заявлени.{0,12}академ|академическ.{0,6} отпуск|за академом/u, /стул|стуль|мебел/u, /списан|расписани|две пары/u, /розетк/u, /рабочая станция|компьютер|ноутбук|на пк/u, /ucomplex/u, /\bide\b|среда разработки|редактор/u, /библиотек|лань|лани|эбс/u, /научн|конференци|семинар/u, /оплат|терминал|считывается карта/u, /зарядк|заряжа|зарядн/u, /личный кабинет|авторизаци|входа|войт[иь]|логин/u];
  function grams(text) {
    const set = new Set();
    const normalized = clean(text);
    concepts.forEach((pattern, i) => {
      if (pattern.test(normalized)) set.add("@" + i);
    });
    for (const word of normalized.match(/[a-zа-я]{2,}/gu) || []) {
      if (/^(?:как|или|что|уже|для|под|при|чем|это|на|по|из|от|во|со|за)$/u.test(word)) continue;
      const padded = "^" + word + "$";
      for (let i = 0; i <= padded.length - 3; i++) set.add(padded.slice(i, i + 3));
    }
    return set;
  }
  const samples = catalog.flatMap(topic => topic.phrases.map(phrase => ({
    topic,
    phrase,
    features: grams(phrase)
  })));
  const freq = new Map();
  for (const s of samples) for (const g of s.features) freq.set(g, (freq.get(g) || 0) + 1);
  const weight = new Map([...freq].map(([g, n]) => [g, Math.pow(1 + Math.log((samples.length + 1) / (n + 1)), 2) * (g.startsWith("@") ? 6 : 1)]));
  const postings = new Map();
  samples.forEach((s, i) => {
    let length = 0;
    for (const g of s.features) {
      if (!postings.has(g)) postings.set(g, []);
      postings.get(g).push(i);
      length += weight.get(g);
    }
    s.norm = Math.sqrt(length);
  });
  function classify(features, row) {
    const dots = new Float64Array(samples.length);
    let length = 0;
    for (const g of features) {
      const w = weight.get(g) || 24;
      length += w;
      for (const i of postings.get(g) || []) dots[i] += w;
    }
    const scores = new Map();
    const norm = Math.sqrt(length);
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i],
        value = dots[i] / (norm * s.norm || 1);
      if (value > (scores.get(s.topic.id)?.value || 0)) scores.set(s.topic.id, {
        value,
        s
      });
    }
    const text = clean(row.text);
    if (!/ucomplex/u.test(text) || /файл|курса|материал|дисциплин/u.test(text)) scores.delete("portal");
    if (!/общежити|коридор|общий проход/u.test(text + " " + normalize(row.building)) || !/свет|освещ|ламп|темно/u.test(text)) scores.delete("dormlight");
    const [first, second] = [...scores.values()].sort((a, b) => b.value - a.value);
    if (!first || first.value < 0.23 || first.value < 0.48 && first.value - (second?.value || 0) < 0.025) return {
      topic: otherTopic,
      phrase: ""
    };
    return {
      topic: first.s.topic,
      phrase: first.s.phrase
    };
  }
  const dateFormat = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/;
  function stamp(value) {
    if (!value) return null;
    const m = value.match(dateFormat);
    if (!m) return NaN;
    const [, year, month, day, h, min, sec = "00", fraction = "", zone = "+03:00"] = m;
    if (+day === 0 || +month < 1 || +month > 12 || +day > new Date(Date.UTC(+year, +month, 0)).getUTCDate() || +h > 23 || +min > 59 || +sec > 59) return NaN;
    return Date.parse(year + "-" + month + "-" + day + "T" + h + ":" + min + ":" + sec + fraction + zone);
  }
  function buildingHint(value) {
    const text = normalize(value);
    const code = text.match(/корпус[а-я]*\s*№?\s*(\d{1,2})(?!\d)/u)?.[1] || String(value || "").match(/[Кк]орпус[а-я]*\s+([А-ЯA-Z])(?=\s|[.,;!?]|$)/u)?.[1];
    if (code) return normalize(code);
    const word = text.match(/(перв|втор|трет|четверт)[а-я]*\s+корпус/u)?.[1];
    return {
      перв: "1",
      втор: "2",
      трет: "3",
      четверт: "4"
    }[word] || "";
  }
  function location(row) {
    const t = normalize(row.text);
    const textRoom = t.match(/(?:аудитори[а-я]*|кабинет[а-я]*|класс[а-я]*|компьютерах|компах|в)\s*№?\s*(\d{1,2}-\d{2}|\d{3})(?!\d)/u)?.[1] || t.match(/(?:^|\s)(\d-\d{2})(?:-й|\s|[.,!?]|$)/u)?.[1] || "";
    const field = normalize(row.room).replace(/^(?:ауд\.?|аудитория|кабинет|№)\s*/u, "");
    const fieldSite = buildingHint(row.building),
      textSite = buildingHint(row.text);
    const conflict = field && textRoom && field !== textRoom ? "Аудитория в тексте и поле CSV различается." : fieldSite && textSite && fieldSite !== textSite ? "Корпус в тексте и поле CSV различается." : "";
    return {
      room: field || textRoom,
      roomFrom: field ? "поле CSV" : textRoom ? "текст обращения" : "",
      conflict,
      building: normalize(row.building),
    };
  }
  function anchor(row) {
    const text = normalize(row.text);
    const cohort = text.match(/(?:^|[^а-я])([а-я]{2,5}-\d{2})(?!\d)/u)?.[1] || "";
    const eventDate = text.match(/(?:^|\D)(\d{1,2})[./](\d{2})(?!\d)/u);
    const month = text.match(/(?:^|[^а-я])(январ|феврал|март|апрел|ма[йяе]|июн|июл|август|сентябр|октябр|ноябр|декабр)/u)?.[1];
    const months = ["январ", "феврал", "март", "апрел", "ма", "июн", "июл", "август", "сентябр", "октябр", "ноябр", "декабр"];
    const monthNo = month ? months.findIndex(x => month.startsWith(x)) + 1 : 0;
    const day = month && text.match(/(\d{1,2})\s+(?:январ|феврал|март|апрел|ма[йяе]|июн|июл|август|сентябр|октябр|ноябр|декабр)/u)?.[1];
    const floor = text.match(/(?:^|\s)(\d{1,2}|перв[а-я]*|втор[а-я]*|трет[а-я]*)[- а-я]{0,4}\s+этаж/u)?.[1] || "";
    return {
      cohort,
      site: buildingHint(row.building) || buildingHint(row.text),
      floor: floor.replace(/^перв.*/, "1").replace(/^втор.*/, "2").replace(/^трет.*/, "3"),
      month: eventDate ? String(+eventDate[2]) : monthNo ? String(monthNo) : "",
      day: eventDate ? String(+eventDate[1]) : day ? String(+day) : ""
    };
  }
  function signals(row) {
    const features = grams(row.text);
    return {
      ...row,
      ...classify(features, row),
      features,
      place: location(row),
      anchor: anchor(row),
      time: stamp(row.created_at),
      context: false
    };
  }
  function similarity(a, b) {
    if (!a.size || !b.size) return 0;
    let overlap = 0;
    for (const x of a) if (b.has(x)) overlap++;
    return overlap / Math.sqrt(a.size * b.size);
  }
  function newGroup(row) {
    return {
      topic: row.topic,
      rows: [],
      root: row,
      room: "",
      building: "",
      anchor: {},
      start: row.time,
      end: row.time
    };
  }
  function append(group, row) {
    group.rows.push(row);
    group.room ||= row.place.room;
    group.building ||= row.place.building;
    for (const [k, v] of Object.entries(row.anchor)) if (v) group.anchor[k] = v;
    if (row.time !== null) {
      group.start = Math.min(group.start ?? row.time, row.time);
      group.end = Math.max(group.end ?? row.time, row.time);
    }
  }
  function compatible(group, row, hours) {
    if (group.start === null || row.time === null || row.place.conflict || group.root.place.conflict) return false;
    if (Math.max(group.end, row.time) - Math.min(group.start, row.time) > hours * 3600000) return false;
    if (group.room && row.place.room && group.room !== row.place.room) return false;
    if (group.building && row.place.building && group.building !== row.place.building) return false;
    return Object.entries(row.anchor).every(([k, v]) => !v || !group.anchor[k] || group.anchor[k] === v);
  }
  function affinity(group, row) {
    const scope = row.topic.scope;
    if (scope === "individual" || !compatible(group, row, scope === "service" ? 8 : 4)) return 0;
    if (scope === "room") return group.room && group.room === row.place.room ? 1 : 0;
    if (scope === "site") return group.building && group.building === row.place.building ? 1 : 0;
    const sameMonth = row.anchor.month && row.anchor.month === group.anchor.month;
    const datedOrder = sameMonth && row.anchor.day && row.anchor.day === group.anchor.day;
    const billingPeriod = sameMonth && ["payment", "support"].includes(row.topic.id);
    const sameCohort = row.anchor.cohort && row.anchor.cohort === group.anchor.cohort;
    const sameAnchor = datedOrder || billingPeriod || sameCohort;
    const sim = similarity(row.features, group.root.features);
    return sameAnchor ? 1 + sim : sim >= 0.32 ? sim : 0;
  }
  function analyze(raw, separated = new Set()) {
    const rows = raw.map(signals);
    const groups = [];
    // Resolve well-located reports first. Missing buildings cannot join two different sites.
    const ordered = rows.filter(row => !separated.has(row.appeal_id)).sort((a, b) => Number(!!b.place.building) - Number(!!a.place.building) || (a.time ?? Infinity) - (b.time ?? Infinity) || a.appeal_id.localeCompare(b.appeal_id));
    for (const row of ordered.filter(r => r.topic.id !== "portal")) {
      const candidates = groups.filter(g => g.topic.id === row.topic.id).map(g => ({
        g,
        n: affinity(g, row)
      })).filter(x => x.n > 0).sort((a, b) => b.n - a.n);
      const ambiguous = new Set(candidates.map(x => x.g.building).filter(Boolean)).size > 1 && !row.place.building;
      const chosen = !ambiguous && candidates.length && (candidates.length === 1 || candidates[0].n - candidates[1].n > 0.08) ? candidates[0].g : null;
      const group = chosen || newGroup(row);
      if (!chosen) groups.push(group);
      append(group, row);
    }
    // Application-only symptoms can corroborate a nearby network cluster, never establish it.
    for (const row of ordered.filter(r => r.topic.id === "portal")) {
      const candidates = groups.filter(g => g.topic.id === "network" && g.room && g.room === row.place.room && compatible(g, row, 4) && g.rows.filter(r => !r.context && Math.abs(row.time - r.time) <= 35 * 60000).length >= 2);
      if (candidates.length === 1) {
        row.context = true;
        append(candidates[0], row);
      } else {
        const matches = groups.filter(g => g.topic.id === "portal" && affinity(g, row) > 0);
        const group = matches.length === 1 ? matches[0] : newGroup(row);
        if (matches.length !== 1) groups.push(group);
        append(group, row);
      }
    }
    for (const row of rows.filter(row => separated.has(row.appeal_id))) {
      row.separated = true;
      const group = newGroup(row);
      append(group, row);
      groups.push(group);
    }
    for (const group of groups) {
      group.rows.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || a.appeal_id.localeCompare(b.appeal_id));
      group.id = "G-" + group.rows.map(r => r.appeal_id).sort()[0];
      group.title = group.topic === otherTopic ? group.root.text : group.topic.title;
      group.location = group.rows.find(r => r.building)?.building || (group.anchor.site ? "Корпус " + group.anchor.site.toUpperCase() + " (из текста)" : "");
    }
    groups.sort((a, b) => b.rows.length - a.rows.length || (b.end ?? 0) - (a.end ?? 0) || a.id.localeCompare(b.id));
    return {
      rows,
      groups
    };
  }
  return {
    analyze,
    location,
    topicFor: row => classify(grams(row.text), row).topic,
    stamp,
    normalize
  };
})();
