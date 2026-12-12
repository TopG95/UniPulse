(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
  const demo = JSON.parse($("dataset").textContent),
    departments = demo.departments;
  const firebaseConfig = JSON.parse($("firebase-config").textContent);
  const demoName = "Демонабор ЧГУ",
    key = "unipulse.workspace.v1";
  const pages = {
    overview: "Обзор",
    cloud: "Облачный ИИ",
    groups: "Группы проблем",
    appeals: "Обращения",
    directory: "Подразделения"
  };
  const hosted = location.protocol !== "file:" && firebaseConfig.projectId;
  let journal = { entries: [], groups: [], sent: [], loading: Boolean(hosted) };
  let inboxDepartment = "";
  const states = {
    pending: "На проверке",
    confirmed: "Подтверждено",
    clarify: "Уточнить"
  };
  const roleNames = {
    student: "Студент",
    staff: "Сотрудник",
    teacher: "Преподаватель"
  };
  const channelNames = {
    web_form: "Веб-форма",
    email: "Электронная почта",
    staff_intake: "Приём сотрудником",
    mobile_form: "Мобильная форма"
  };
  const dateTime = new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow"
  });
  const fullDay = new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  });
  const short = id => departments.find(d => d.department_id === id);
  let raw = demo.appeals,
    datasetName = demoName,
    isDemo = true,
    reviews = {},
    separated = new Set(),
    persistOK = true;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "null");
    if (saved && (saved.demo || Array.isArray(saved.rows) && saved.rows.length)) {
      isDemo = saved.demo;
      raw = isDemo ? demo.appeals : saved.rows;
      datasetName = isDemo ? demoName : saved.name;
      reviews = saved.reviews || {};
      separated = new Set(saved.separated || []);
    }
  } catch {
    persistOK = false;
  }
  let localResult, result,
    bins,
    groupsById,
    itemGroup,
    page = "overview",
    selected = null,
    draft = null,
    importToken = 0;
  let query = "",
    area = "",
    groupKind = "",
    statusFilter = "",
    deptFilter = "",
    pageNo = 0,
    menuOpen = false,
    chartAt = -1;
  const perPage = 18;
  let memoryKey = "";
  let memoryView = "history";
  function combine() {
    result = combineWorkspace(localResult, journal);
    bins = series(result.rows);
    chartAt = -1;
  }
  function calculate() {
    memoryKey = "";
    localResult = Analysis.analyze(raw, separated);
    groupsById = new Map(localResult.groups.map(g => [g.id, g]));
    itemGroup = new Map();
    for (const g of localResult.groups) for (const r of g.rows) itemGroup.set(r.appeal_id, g);
    combine();
  }
  function persist() {
    try {
      sessionStorage.setItem(key, JSON.stringify({
        demo: isDemo,
        name: datasetName,
        rows: isDemo ? undefined : raw,
        reviews,
        separated: [...separated]
      }));
      persistOK = true;
    } catch {
      persistOK = false;
      try {
        sessionStorage.removeItem(key);
      } catch {}
    }
  }
  const decisionFor = g => g.decision || reviews[g.id];
  const status = g => decisionFor(g)?.status || "pending";
  const dept = g => decisionFor(g)?.dept ?? g.topic.dept;
  const empty = message => `<div class="empty">${esc(message)}</div>`;
  const plural = (n, one, few, many) => n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
  const tally = (n, one, few, many) => n + " " + plural(n, one, few, many);
  const appealCount = n => tally(n, "обращение", "обращения", "обращений");
  const stateBadge = g => `<span class="status ${status(g)}">${g.cloud && status(g) === "confirmed" ? "Передано" : states[status(g)]}</span>`;
  function btn(action, label, sym, style = "") {
    return `<button type="button" class="btn ${style}" data-action="${action}">${sym ? icon(sym, 16) : ""}${esc(label)}</button>`;
  }
  function areaIcon(key, size = 18) {
    const [, symbol, color] = areas[key];
    return `<span class="area-icon" style="color:${color};background:${color}17">${icon(symbol, size)}</span>`;
  }
  function toast(text) {
    $("notice").textContent = text;
    $("notice").hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => $("notice").hidden = true, 3200);
  }
  function toggleMenu(open) {
    menuOpen = open;
    document.body.classList.toggle("menu-open", open);
    $("scrim").hidden = !open;
    const toggle = document.querySelector(".mobile-toggle");
    if (toggle) toggle.setAttribute("aria-expanded", String(open));
  }
  function navLink(id, sym) {
    const badge = id === "appeals" ? '<span class="badge" id="appeal-total"></span>' : "";
    return `<button class="nav-item" data-action="nav" data-page="${id}">${icon(sym, 18)}<span>${pages[id]}</span>${badge}</button>`;
  }
  function mode() {
    if (journal.readFailed) return "Ошибка загрузки";
    if (journal.loading) return "Синхронизация…";
    return journal.connected ? "Подключено" : "В этом браузере";
  }
  // Create the same controls once. Cloud updates only change the total.
  function buildSidebar() {
    $("side").innerHTML = `<button class="brand" data-action="nav" data-page="overview" aria-label="UniPulse — обзор"><span class="brandmark">${icon("logo", 29)}</span>UniPulse</button>
      <div class="nav-caption">Рабочая область</div>
      <nav class="side-nav" aria-label="Рабочая область">
        ${navLink("cloud", "activity")}
        ${navLink("overview", "grid")}
        ${navLink("groups", "layers")}
        ${navLink("appeals", "chat")}
      </nav>
      <div class="side-divider"></div>
      <div class="nav-caption">Справочник</div>
      <nav class="side-nav" aria-label="Справочник">${navLink("directory", "campus")}</nav>
      <div class="side-bottom">
      <button class="dataset-button" data-action="import" aria-haspopup="dialog">
        <span class="db-icon">${icon("db", 17)}</span>
        <span class="grow"><small>Набор данных</small><strong id="dataset-name"></strong></span>
        ${icon("right", 14)}
      </button>
      <div class="institution">${icon("campus", 24)}<span><strong>ЧГУ</strong><small>им. А. А. Кадырова</small></span></div>
    </div>`;
  }
  function chrome() {
    for (const link of $("side").querySelectorAll(".nav-item")) {
      const active = link.dataset.page === page;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    $("dataset-name").textContent = datasetName;
    $("appeal-total").textContent = result.rows.length;
    $("top").innerHTML = `<div class="mobile-head">
      <button class="btn icon-only bare mobile-toggle" data-action="menu" aria-label="Открыть меню" aria-controls="side" aria-expanded="${menuOpen}">${icon("menu")}</button>
      <div class="crumb"><span class="home-crumb">${icon("campus", 16)}</span><span class="home-crumb">Рабочее пространство</span><span class="slash first-slash">/</span><b>${pages[page]}</b></div>
    </div>
      <div class="mode"><span class="dot"></span><span id="connection">${mode()}</span></div>`;
  }
  function period() {
    if (!bins.length) return "Период не указан";
    const a = bins[0].from,
      b = bins.at(-1).to;
    if (a === b) return fullDay.format(a);
    const sameYear = new Date(a).getUTCFullYear() === new Date(b).getUTCFullYear();
    return (sameYear ? shortDate.format(a) : fullDay.format(a)) + " — " + fullDay.format(b);
  }
  function heading(title, sub, actions = "") {
    return `<div class="heading">
      <div>
      <h1>${esc(title)}</h1><p>${esc(sub)}</p></div>
      <div class="heading-actions">${actions}</div>
    </div>`;
  }
  function metric(label, value, sym, color, action) {
    return `<button class="metric" data-action="${action}"><span class="metric-label">${label}</span><span class="metric-num">${value}</span><span class="stat-icon ${color}">${icon(sym, 21)}</span></button>`;
  }
  function groupRow(g, compact = false) {
    const subtitle = [g.room ? "ауд. " + g.room : "", compact ? g.location || areas[g.topic.area][0] : short(dept(g))?.department_name || "Назначить подразделение"].filter(Boolean).join(" · ");
    const target = g.cloud
      ? `data-cloud="${status(g) === "confirmed" ? "assignment" : "group"}" data-book="${esc(g.cloud.bookId)}" data-id="${esc(status(g) === "confirmed" ? g.cloud.signature : g.id)}"`
      : `data-action="group" data-id="${esc(g.id)}"`;
    return `<button class="queue-row" ${target}>${areaIcon(g.topic.area)}<span class="row-copy"><span class="row-name">${esc(g.title)}</span><span class="row-detail">${esc(subtitle)}</span></span>${compact ? "" : stateBadge(g)}<span class="count-chip" aria-label="${appealCount(g.rows.length)}">${icon("chat", 12)}${g.rows.length}</span><span class="row-chevron" aria-hidden="true">${icon("right", 14)}</span></button>`;
  }
  function themeCounts() {
    const totals = new Map();
    for (const r of result.rows) totals.set(r.topic.area, (totals.get(r.topic.area) || 0) + 1);
    return [...totals].sort((a, b) => b[1] - a[1]);
  }
  function memoryIndex() {
    return Math.max(0, result.recurrences.findIndex(m => m.key === memoryKey));
  }
  function memoryTitle(m) {
    return `${esc(m.topic.title)} · ауд. ${esc(m.room)}`;
  }
  function memorySummary(m) {
    return `${appealCount(m.count)} за ${tally(m.span, "день", "дня", "дней")} · ${tally(m.days.length, "дата", "даты", "дат")}`;
  }
  function memorySite(m) {
    return esc(/^\d+$/.test(m.location) ? "Корпус " + m.location : m.location);
  }
  function memoryPanel() {
    const list = result.recurrences, index = memoryIndex(), m = list[index];
    const title = `<h2 id="memory-heading">${icon("history", 21)}Память кампуса</h2>`;
    if (!m) return `<section class="panel memory empty-memory" id="campus-memory" aria-labelledby="memory-heading">
      ${title}<p>Повторов пока нет. Здесь появятся похожие инциденты в одной аудитории с интервалом от 1 до 30 дней.</p></section>`;
    const pager = list.length > 1 ? `<div class="memory-pager">
      <button class="btn icon-only" data-action="memory-prev" aria-label="Предыдущий повтор">${icon("left", 16)}</button>
      <span>${index + 1} из ${list.length}</span>
      <button class="btn icon-only" data-action="memory-next" aria-label="Следующий повтор">${icon("right", 16)}</button></div>` : "";
    const max = Math.max(...m.days.map(d => d.rows.length));
    return `<section class="panel memory" id="campus-memory" aria-labelledby="memory-heading">
      <div class="memory-head">${title}<span class="memory-flag">Возможный повтор</span>${pager}</div>
      <div class="memory-main">
        <div aria-live="polite">
          <h3>${memoryTitle(m)}</h3>
          <p class="memory-site">${icon("pin", 14)}${memorySite(m)}</p>
          <p class="memory-summary"><strong>${appealCount(m.count)}</strong> за ${tally(m.span, "день", "дня", "дней")}</p>
        </div>
        <div class="memory-line" role="group" aria-label="Даты начала инцидентов. Выберите дату, чтобы прочитать обращения.">
          ${m.days.map(({ day, rows }, i) => `<button class="memory-event${rows.length === max ? " peak" : ""}" data-action="memory-history" data-id="${day}" aria-haspopup="dialog"
            aria-label="${fullDay.format(day * DAY)}, ${appealCount(rows.length)}. Открыть обращения">
            <span>${shortDate.format(day * DAY)}</span><strong>${rows.length}</strong>
            <span>${plural(rows.length, "обращение", "обращения", "обращений")}</span>
            ${i ? `<span class="memory-gap" aria-hidden="true">${tally(day - m.days[i - 1].day, "день", "дня", "дней")}</span>` : ""}</button>`).join("")}
        </div>
      </div>
      <div class="memory-bottom">
        <p>${icon("bulb", 18)}${esc(m.check)}</p>
        <div class="memory-actions">
          ${btn("memory-history", "Посмотреть историю", "calendar")}
          ${btn("memory-plan", "Открыть план решения", "arrow", "primary")}
        </div>
      </div>
    </section>`;
  }
  function memorySources(m) {
    const filter = (id, label) => `<button class="btn" data-action="memory-history" data-id="${id}" aria-pressed="${memoryView === id}">${label}</button>`;
    return `<div class="memory-filters" role="group" aria-label="Дата начала инцидента">
      ${filter("history", "Все даты")}
      ${m.days.map(d => filter(String(d.day), shortDate.format(d.day * DAY))).join("")}
    </div>
    ${m.days.filter(d => memoryView === "history" || memoryView === String(d.day)).map(({ day, rows }) => `
      <section class="block"><h3>${fullDay.format(day * DAY)} · ${appealCount(rows.length)}</h3>
      <div class="source-list">${rows.map(r => `
        <button class="source-card memory-source" ${appealTarget(r)}>
          <span class="source-head"><span class="source-id">${r.cloud ? "Облачный ИИ" : esc(r.appeal_id)}</span>
            <time>${dateTime.format(r.time)} МСК</time>${icon("right", 14)}</span>
          <span>${esc(r.text)}</span>
          ${r.context ? '<span class="evidence-note">Косвенный сигнал · UComplex</span>' : ""}
          ${!r.building ? '<span class="evidence-note">Корпус не указан в исходном поле</span>' : ""}
        </button>`).join("")}</div></section>`).join("")}`;
  }
  function showMemory(m, view, refresh = false) {
    const panel = $("memory-dialog"), plan = view === "plan";
    const scroll = panel.scrollTop;
    const indirect = m.days.reduce((n, d) => n + d.rows.filter(r => r.context).length, 0);
    memoryKey = m.key;
    memoryView = plan || m.days.some(d => String(d.day) === view) ? view : "history";
    panel.innerHTML = `<div class="dialog-head"><span>Память кампуса · ${plan ? "План решения" : "История обращений"}</span>
      <button class="btn icon-only bare" data-action="close-memory" aria-label="Закрыть окно">${icon("close")}</button></div>
      <div class="dialog-body">
        <h2 id="memory-title">${memoryTitle(m)}</h2>
        <p class="memory-site">${memorySite(m)}</p>
        <p class="memory-summary">${memorySummary(m)}</p>
        <p>У инцидентов совпадают тема, корпус и аудитория. Они начались в разные дни с интервалом до 30 дней. Общую причину ещё нужно проверить.</p>
        ${indirect ? `<p class="memory-note">Косвенных сигналов о UComplex — ${indirect}. Их связь со сбоем сети предполагается по месту и времени.</p>` : ""}
        ${plan ? `<section class="solution-plan">
          <h3>Как проверить причину</h3>
          <div class="evidence-line">${icon("campus", 15)}<span>Рекомендуемый отдел · ${esc(short(m.topic.dept)?.department_name)}</span></div>
          ${solutionSteps(m.topic, m.check)}
        </section>
        <div class="review-actions">${btn("memory-history", "Посмотреть историю", "calendar")}</div>`
          : memorySources(m)}
      </div>`;
    showDialog(panel);
    panel.scrollTop = refresh ? scroll : 0;
    if (!refresh) panel.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
  function overview() {
    const multi = result.groups.filter(g => g.rows.length > 1),
      single = result.groups.length - multi.length;
    const unreviewed = multi.filter(g => status(g) === "pending").slice(0, 5);
    const themes = themeCounts(),
      total = result.rows.length,
      channels = new Set(result.rows.map(r => r.channel).filter(Boolean)).size;
    const routes = new Set(result.groups.map(dept).filter(Boolean)).size;
    const chart = bins.length ? `<div class="chart-wrap">
      <div class="chart-label"><span><i></i>${bins.some(b => b.to !== b.from) ? "Обращения по периодам" : "Обращения по дням"}</span><output id="wave-value"></output></div>
      <canvas id="wave" class="wave" tabindex="0" role="slider" aria-label="Динамика обращений. Выбирайте дату стрелками" aria-valuemin="1" aria-valuemax="${bins.length}" aria-valuenow="1"></canvas>
      <div class="chart-dates"><span>${shortDate.format(bins[0].from)}</span>${bins.length > 2 ? `<span>${shortDate.format(bins[Math.floor(bins.length / 2)].from)}</span>` : ''}${bins.length > 1 ? `<span>${shortDate.format(bins.at(-1).to)}</span>` : ''}</div>
    </div>` : '<div class="no-series">Укажите дату и время, чтобы увидеть динамику.</div>';
    return `${heading("Пульс кампуса", period(), btn("export", "Экспорт", "download") + btn("import", "Загрузить CSV", "upload", "primary"))}<section class="hero" aria-label="Активность кампуса">
      <div class="hero-summary">
      <div class="hero-label">${icon("activity", 18)}Всего обращений</div>
      <div class="hero-total">${total}</div>
      <div class="hero-source"><span class="dot"></span>${channels ? tally(channels, "канал", "канала", "каналов") + " поступления" : "Каналы не указаны"}</div>
    </div>${chart}</section>
      <div class="metrics">${metric("Связанные группы", multi.length, "layers", "lav", "multi")}${metric("Одиночные обращения", single, "chat", "amber", "single")}${metric("Подразделения в сводке", routes, "campus", "mint", "routes")}</div>
      ${memoryPanel()}
      <div class="overview-grid">
      <section class="panel">
      <div class="panel-head">
      <div>
      <h2>Очередь проверки</h2>
      <p class="panel-note">Группы с наибольшим числом обращений</p></div>
      <button class="section-link" data-action="pending">Все группы ${icon("arrow", 15)}</button></div>${unreviewed.map(g => groupRow(g, true)).join("") || empty("Связанных групп в очереди нет.")}</section>
      <section class="panel">
      <div class="panel-head">
      <div>
      <h2>Темы обращений</h2>
      <p class="panel-note">Пять самых частых направлений</p></div>${icon("chart", 18)}</div>
      <div class="theme-rows">${themes.slice(0, 5).map(([k, n]) => `<button class="theme-row" data-action="theme" data-area="${k}"><span class="theme-name"><span>${areas[k][0]}</span><strong>${n}</strong></span><span class="track"><i style="width:${n / total * 100}%;background:${areas[k][2]}"></i></span></button>`).join("")}</div>
      <div class="themes-footer"><span>Всего направлений</span><b>${themes.length}</b></div></section></div>`;
  }
  function inputSearch(placeholder) {
    return `<label class="field-icon">${icon("search", 16)}<input type="search" id="query" aria-label="${placeholder}" placeholder="${placeholder}" value="${esc(query)}"></label>`;
  }
  function select(id, label, options, value) {
    return `<select id="${id}" aria-label="${label}">${options.map(([v, t]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
  }
  const themeOptions = () => [["", "Все темы"], ...themeCounts().map(([k]) => [k, areas[k][0]])];
  function inSearch(values) {
    return !query || Analysis.normalize(values.filter(Boolean).join(" ")).includes(Analysis.normalize(query));
  }
  function listings() {
    const isGroup = page === "groups";
    const entries = isGroup ? result.groups.filter(g => (!groupKind || (groupKind === "multi" ? g.rows.length > 1 : g.rows.length === 1)) && (!statusFilter || status(g) === statusFilter) && (!deptFilter || dept(g) === deptFilter) && (!area || g.topic.area === area) && inSearch([g.title, g.room, g.location, short(dept(g))?.department_name, ...g.rows.map(r => r.appeal_id + " " + r.text)])) : result.rows.filter(r => (!area || area === r.topic.area) && inSearch([r.appeal_id, r.text, r.topic.title, r.building, r.place.room]));
    const pagesN = Math.max(1, Math.ceil(entries.length / perPage));
    pageNo = Math.min(pageNo, pagesN - 1);
    const visible = entries.slice(pageNo * perPage, (pageNo + 1) * perPage);
    return `${deptFilter ? `<div class="toolbar"><span>${esc(short(deptFilter)?.department_name)}</span>${btn("clear-dept", "Снять фильтр", "close")}</div>` : ''}<div class="list-rows">${visible.map(r => isGroup ? groupRow(r) : appealRow(r)).join("") || empty("По заданным условиям ничего не найдено.")}</div>
      <div class="pagination"><span>${entries.length ? pageNo * perPage + 1 + "–" + Math.min((pageNo + 1) * perPage, entries.length) + " из " + entries.length : "0 результатов"}</span><span class="inline">
      <button class="btn icon-only" data-action="prev" aria-label="Предыдущая страница" ${pageNo ? "" : "disabled"}>${icon("left", 14)}</button>
      <button class="btn icon-only" data-action="next" aria-label="Следующая страница" ${pageNo + 1 < pagesN ? "" : "disabled"}>${icon("right", 14)}</button></span></div>`;
  }
  function appealTarget(r) {
    const { cloud } = r;
    const target = cloud
      ? `data-cloud="appeal" data-book="${esc(cloud.bookId)}"`
      : 'data-action="appeal"';
    return `${target} data-id="${esc(r.appeal_id)}"`;
  }
  function appealRow(r) {
    const { cloud } = r;
    const size = cloud ? cloud.size : itemGroup.get(r.appeal_id).rows.length;
    const label = !cloud ? r.appeal_id : cloud.assignment ? "Передано · " + short(cloud.assignment.departmentId)?.department_name
      : cloud.status === "clarify" ? "Требует уточнения" : size ? "План готов" : cloud.progress;
    const details = [!cloud || size ? r.topic.title : "", r.time != null ? dateTime.format(r.time) + " МСК" : "", r.building,
      cloud && r.place.room ? "ауд. " + r.place.room : ""].filter(Boolean).join(" · ");
    return `<button class="queue-row appeal-row" ${appealTarget(r)}>
      ${areaIcon(r.topic.area)}
      <span class="row-copy"><span class="${cloud ? "ai-label" : "source-id"}">${esc(label)}</span>
      <span class="row-name">${esc(r.text)}</span><span class="row-detail">${esc(details)}</span></span>
      ${size ? `<span class="count-chip">${size} ${icon("link", 12)}</span>` : icon("clock", 16)}
    </button>`;
  }
  function intakePage() {
    const pending = result.pending;
    const title = journal.loading ? "Загружаем обращения…" : `На проверке · ${pending.length}`;
    return `${CloudWorkspace.intake()}
      <section class="panel">
        <div class="panel-head"><h2>${title}</h2>
          <button class="section-link" data-action="nav" data-page="appeals">Все обращения ${icon("arrow", 15)}</button>
        </div>
        <div id="cloud-list" aria-live="polite">${pending.map(appealRow).join("") ||
          (journal.loading || journal.readFailed ? "" : empty("Нет обращений на проверке."))}</div>
      </section>`;
  }
  function listPage() {
    const isGroup = page === "groups";
    const toolbar = `<div class="toolbar">${inputSearch(isGroup ? "Поиск по группам" : "Поиск обращений")}<div class="filters">${isGroup ? select("kind", "Размер группы", [["", "Все размеры"], ["multi", "Связанные"], ["single", "Одиночные"]], groupKind) + select("status-filter", "Статус", [["", "Все статусы"], ...Object.entries(states)], statusFilter) : ""}${select("area", "Направление", themeOptions(), area)}</div>
    </div>`;
    const subtitle = isGroup ? "Связанные обращения и планы решений" : appealCount(result.rows.length) + (isDemo ? "" : " · " + datasetName);
    const action = !isGroup && hosted ? '<button class="btn primary" data-cloud="new">Добавить обращение</button>'
      : isGroup && (journal.groups.length || journal.sent.length) ? '<button class="btn" data-cloud="export">Экспорт решений ИИ</button>'
      : btn("import", "Загрузить CSV", "upload", "primary");
    return `${heading(pages[page], subtitle, btn("export", "Экспорт", "download") + action)}<section class="panel">${toolbar}<div id="listing">${listings()}</div></section>`;
  }
  function directoryCards() {
    const cards = departments.filter(d => inSearch([d.department_id, d.department_name, d.responsibilities])).map(d => {
      const count = result.groups.filter(g => dept(g) === d.department_id).length;
      return `<article class="panel dept-card"><span class="source-id">${esc(d.department_id)}</span>
      <h2>${esc(d.department_name)}</h2><p>${esc(d.responsibilities)}</p>
      <button class="section-link" data-action="department" data-dept="${esc(d.department_id)}">${tally(count, "группа", "группы", "групп")} ${icon("arrow", 14)}</button></article>`;
    }).join("");
    return `<div class="directory">${cards || empty("Подразделение не найдено.")}</div>`;
  }
  function directory() {
    return `${heading("Подразделения", "Справочник ЧГУ · " + departments.length + " маршрутов")}
      ${journal.sent.length ? CloudWorkspace.inbox(journal, inboxDepartment) : ""}
      <div class="search-block">${inputSearch("Найти подразделение")}</div>
      <div id="listing">${directoryCards()}</div>
      <p class="dept-note">Маршруты предложены для учебного кейса. Сотрудник подтверждает исполнителя перед передачей.</p>`;
  }
  function updateChart(index = -1) {
    const canvas = $("wave");
    if (!canvas || !bins.length) return;
    chartAt = index;
    drawWave(canvas, bins, index);
    const peak = bins.reduce((a, b) => a.count < b.count ? b : a);
    const label = index >= 0 ? binName(bins[index]) + " · " + appealCount(bins[index].count) : "Пик · " + peak.count;
    $("wave-value").textContent = label;
    canvas.setAttribute("aria-valuenow", String(Math.max(0, index) + 1));
    const active = bins[Math.max(index, 0)];
    canvas.setAttribute("aria-valuetext", binName(active) + " · " + appealCount(active.count));
  }
  function renderContent() {
    $("content").innerHTML = page === "cloud" ? intakePage() : page === "overview" ? overview()
      : page === "directory" ? directory() : listPage();
    paintIcons($("content"));
    updateChart();
  }
  function render() {
    chrome();
    document.title = pages[page] + " · UniPulse";
    paintIcons($("side"));
    paintIcons($("top"));
    renderContent();
  }
  function syncCloud(state) {
    journal = state;
    combine();
    $("appeal-total").textContent = result.rows.length;
    $("connection").textContent = mode();
    // Snapshots can arrive while typing in a filter or editing a review.
    const field = document.activeElement;
    const focused = field.id && $("content").contains(field);
    const selection = focused && field.id === "query" && [field.selectionStart, field.selectionEnd];
    renderContent();
    if ($("memory-dialog").open) {
      const current = result.recurrences.find(m => m.key === memoryKey);
      if (current) showMemory(current, memoryView, true);
      else $("memory-dialog").close();
    }
    if (focused && $(field.id)) {
      $(field.id).focus({ preventScroll: true });
      if (selection) $(field.id).setSelectionRange(...selection);
    }
  }
  function navigate(id, filters = {}) {
    page = id;
    query = "";
    area = filters.area || "";
    groupKind = filters.kind || "";
    statusFilter = filters.status || "";
    deptFilter = filters.dept || "";
    inboxDepartment = filters.inbox || "";
    pageNo = 0;
    toggleMenu(false);
    render();
    window.scrollTo(0, 0);
    $("main").focus({
      preventScroll: true
    });
  }
  function redrawList() {
    const el = $("listing");
    el.innerHTML = page === "directory" ? directoryCards() : listings();
    paintIcons(el);
  }
  function showDialog(el) {
    if (!el.open) el.showModal();
    document.body.classList.add("locked");
    paintIcons(el);
  }
  function solutionSteps(topic, firstStep) {
    const solution = Solutions[topic.id];
    const steps = firstStep ? [firstStep, ...solution.steps] : solution.steps;
    return `<ol class="solution-steps">${steps.map(step => `<li>${esc(step)}</li>`).join("")}</ol>
      <p class="solution-check"><strong>Как проверить результат</strong> ${esc(solution.verification)}</p>`;
  }
  function sourceCard(r, group, selectedSource) {
    const hasOwnPlan = r.topic.id !== group.topic.id || (selectedSource && group.rows.length > 1);
    const ownPlan = hasOwnPlan ? `<details class="source-solution"${selectedSource ? " open" : ""}>
      <summary><span>Решение по обращению</span>${icon("down", 14)}</summary>
      ${solutionSteps(r.topic)}
    </details>` : "";
    return `<article class="source-card" data-source="${esc(r.appeal_id)}">
      <div class="source-head"><span class="source-id">${esc(r.appeal_id)}</span><time>${esc(r.time === null ? "Время неизвестно" : dateTime.format(r.time))}</time></div><p>${esc(r.text)}</p>
      <span class="source-classification">${esc(areas[r.topic.area][0])} · ${esc(r.topic.title)}</span>
      <div class="row-detail">${esc([r.building || "Корпус не указан", r.place.room ? "ауд. " + r.place.room + " (" + r.place.roomFrom + ")" : "", channelNames[r.channel] || r.channel, roleNames[r.author_role] || r.author_role].filter(Boolean).join(" · "))}</div>${r.context ? '<div class="evidence-note">Косвенный сигнал. Недоступность UComplex может иметь отдельную причину.</div>' : ''}${r.place.conflict ? `<div class="evidence-note">${esc(r.place.conflict)}</div>` : ''}${r.phrase ? `<div class="row-detail">Близкий пример темы · ${esc(r.phrase)}</div>` : ''}
      ${ownPlan}
      ${r.separated || group.rows.length > 1 ? `<button class="source-action" data-action="membership" data-id="${esc(r.appeal_id)}">${icon(r.separated ? "undo" : "split", 13)}${r.separated ? "Вернуть в анализ" : "Отделить от группы"}</button>` : ''}</article>`;
  }
  function explain(g) {
    const total = g.rows.length;
    const lines = [];
    if (total === 1) {
      lines.push(g.root.separated
        ? "Сотрудник отделил это обращение от предложенной группы."
        : "Обращение оставлено для самостоятельной проверки.");
    } else {
      const minutes = Math.round((g.end - g.start) / 60000);
      lines.push(appealCount(total) + " за " + tally(minutes, "минуту", "минуты", "минут") + ".");
      const direct = g.rows.filter(row => !row.context).length;
      lines.push("Тема «" + g.topic.title + "» определена для " + direct + " из " + total + " сообщений.");
      if (g.room) {
        const located = g.rows.filter(row => row.place.room === g.room).length;
        lines.push("Аудитория " + g.room + " указана в поле или тексте " + located + " из " + total + " сообщений.");
      }
      if (g.topic.scope === "service") {
        const detail = g.anchor.cohort ? " В сообщениях указана группа " + g.anchor.cohort.toUpperCase() + "." : "";
        lines.push("Сообщения сближены по времени и формулировкам или общим деталям." + detail);
      }
      if (direct < total) {
        lines.push("Косвенных сигналов UComplex — " + (total - direct) + ". Для каждого найдены как минимум два сообщения о сети в той же аудитории в пределах 35 минут.");
      }
    }
    const missing = g.rows.filter(row => !row.building).length;
    if (missing) lines.push("Без корпуса в поле CSV — " + missing + " из " + total + ".");
    return lines.map(text => `<div class="evidence-line">${icon("link", 14)}<span>${esc(text)}</span></div>`).join("");
  }
  function detail(g, source = "") {
    selected = g.id;
    const deptId = dept(g),
      d = short(deptId),
      panel = $("detail");
    const place = [g.location, g.room ? "ауд. " + g.room : ""].filter(Boolean).join(" · ");
    panel.innerHTML = `<div class="dialog-head"><span>Карточка проблемы</span>
      <button class="btn icon-only bare" data-action="close-detail" aria-label="Закрыть карточку">${icon("close")}</button></div>
      <div class="dialog-body">
      <div class="drawer-title">${areaIcon(g.topic.area, 23)}<div>
      <h2 id="detail-title">${esc(g.title)}</h2>
      <div class="small-meta">${stateBadge(g)}<span>${appealCount(g.rows.length)}</span><span>${esc(areas[g.topic.area][0])}</span></div>
    </div>
    </div>
      <section class="solution-plan">
        <h3>Предлагаемое решение</h3>
        ${place ? `<div class="evidence-line">${icon("pin", 14)}<span>${esc(place)}</span></div>` : ""}
        ${solutionSteps(g.topic)}
      </section>
      <div class="block">
      <h3>Основание группировки</h3>${explain(g)}</div>
      <div class="decision">
      <h3>Предлагаемый маршрут</h3>
      <label for="route">Ответственное подразделение</label>${select("route", "Ответственное подразделение", [["", "Выбрать подразделение"], ...departments.map(d => [d.department_id, d.department_id + " · " + d.department_name])], deptId)}<p class="row-detail" id="route-why">${esc(d?.responsibilities || "Маршрут требует решения сотрудника.")}</p>
      <div class="review-actions">${status(g) === "confirmed" ? btn("pending-review", "Вернуть на проверку", "undo") : btn("confirm", "Подтвердить", "check", "primary")}${status(g) !== "clarify" ? btn("clarify", "Нужно уточнить", "flag") : btn("pending-review", "Вернуть на проверку", "undo")}</div>
    </div>
      <div class="block">
      <h3>Исходные обращения · ${g.rows.length}</h3>
      <div class="source-list">${g.rows.map(row => sourceCard(row, g, row.appeal_id === source)).join("")}</div>
    </div>
    </div>`;
    if ($("detail").querySelector('[data-action="confirm"]')) $("detail").querySelector('[data-action="confirm"]').disabled = !deptId;
    showDialog(panel);
    panel.scrollTop = 0;
    if (source && g.rows.length > 1) Array.from(panel.querySelectorAll("[data-source]")).find(el => el.dataset.source === source)?.scrollIntoView({
      block: "center"
    });
  }
  function changeMembership(appealId) {
    const signature = g => JSON.stringify(g.rows.map(r => r.appeal_id).sort());
    const prior = new Map(Object.keys(reviews).filter(id => groupsById.has(id)).map(id => [id, signature(groupsById.get(id))]));
    const restore = separated.has(appealId);
    if (restore) separated.delete(appealId);else separated.add(appealId);
    calculate();
    for (const [id, members] of prior) if (!groupsById.has(id) || signature(groupsById.get(id)) !== members) delete reviews[id];
    persist();
    render();
    detail(itemGroup.get(appealId));
    toast(restore ? "Обращение снова участвует в группировке" : "Обращение вынесено в отдельную карточку");
  }
  function decision(value) {
    const g = groupsById.get(selected);
    if (!g) return;
    const chosen = $("route").value;
    if (value === "confirmed" && !chosen) return;
    reviews[g.id] = {
      dept: chosen,
      status: value
    };
    persist();
    detail(g);
    render();
    toast((states[value] || "Решение сохранено") + (persistOK ? "" : " · только до закрытия страницы"));
  }
  function openImport() {
    toggleMenu(false);
    importToken++;
    draft = null;
    $("importer").innerHTML = `<div class="dialog-head"><span>Источник данных</span>
      <button class="btn icon-only bare" data-action="close-import" aria-label="Закрыть окно">${icon("close")}</button></div>
      <div class="dialog-body">
      <h2 id="import-title">Загрузить обращения</h2><p>Выберите обезличенный CSV в UTF-8. Обработка выполняется в этом браузере.</p>
      <label class="filepick">${icon("upload", 26)}<strong>Выбрать CSV-файл</strong><small>или перетащить сюда</small>
      <input id="file" type="file" accept=".csv,text/csv" aria-label="CSV с обращениями"></label><p>Обязательные столбцы <b>appeal_id</b> и <b>text</b>. Для группировки укажите <b>created_at</b>, а также известные корпус и аудиторию в <b>building</b> и <b>room</b>.</p>
      <div class="import-sample" id="preview" role="status"></div>
      <div id="file-error" role="alert" hidden class="error"></div><p>Файл заменит локальные данные и решения по ним. Облачные обращения сохранятся.</p>
      <div class="import-actions">${btn("reset-demo", "Открыть демонабор", "undo")}${btn("apply", "Анализировать", "activity", "primary")}</div>
    </div>`;
    $("importer").querySelector('[data-action="apply"]').disabled = true;
    $("importer").querySelector('[data-action="reset-demo"]').disabled = isDemo && !Object.keys(reviews).length && !separated.size;
    showDialog($("importer"));
  }
  async function chooseFile(file) {
    if (!file) return;
    const token = ++importToken;
    draft = null;
    const apply = $("importer").querySelector('[data-action="apply"]');
    apply.disabled = true;
    $("file-error").hidden = true;
    $("preview").textContent = "Читаем файл…";
    try {
      const content = new TextDecoder("utf-8", {
        fatal: true
      }).decode(await file.arrayBuffer());
      if (token !== importToken) return;
      const rows = Files.read(content);
      draft = {
        rows,
        name: file.name
      };
      $("preview").textContent = file.name + " · " + appealCount(rows.length);
      apply.disabled = false;
    } catch (e) {
      if (token !== importToken) return;
      $("preview").textContent = "";
      $("file-error").textContent = e instanceof TypeError ? "Не удалось прочитать файл в UTF-8." : e.message;
      $("file-error").hidden = false;
    }
  }
  function replace(rows, name, demoFlag) {
    raw = rows;
    datasetName = name;
    isDemo = demoFlag;
    reviews = {};
    separated.clear();
    calculate();
    persist();
    $("importer").close();
    navigate("overview");
    toast(appealCount(rows.length) + " · анализ завершён" + (persistOK ? "" : " · набор доступен до закрытия страницы"));
  }
  function download() {
    const a = document.createElement("a"),
      file = new Blob([Files.report(result.groups, reviews, departments, result.ungrouped)], {
        type: "text/csv;charset=utf-8"
      });
    a.href = URL.createObjectURL(file);
    a.download = "UniPulse-report.csv";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 15000);
    toast("Отчёт подготовлен · " + appealCount(result.rows.length));
  }
  document.addEventListener("click", e => {
    const target = e.target.closest("[data-action]");
    if (!target) return;
    const {
      action,
      id
    } = target.dataset;
    switch (action) {
      case "memory-prev":
      case "memory-next": {
        const list = result.recurrences;
        const i = memoryIndex() + (action === "memory-prev" ? -1 : 1);
        memoryKey = list[(i + list.length) % list.length].key;
        $("campus-memory").outerHTML = memoryPanel();
        paintIcons($("campus-memory"));
        $("campus-memory").querySelector(`[data-action="${action}"]`).focus({ preventScroll: true });
        break;
      }
      case "memory-plan":
      case "memory-history":
        showMemory(result.recurrences[memoryIndex()], action === "memory-plan" ? "plan" : id || "history");
        break;
      case "close-memory":
        $("memory-dialog").close();
        break;
      case "nav":
        navigate(target.dataset.page);
        break;
      case "menu":
        toggleMenu(!menuOpen);
        break;
      case "multi":
        navigate("groups", {
          kind: "multi"
        });
        break;
      case "single":
        navigate("groups", {
          kind: "single"
        });
        break;
      case "routes":
        navigate("directory");
        break;
      case "pending":
        navigate("groups", {
          kind: "multi",
          status: "pending"
        });
        break;
      case "theme":
        navigate("appeals", {
          area: target.dataset.area
        });
        break;
      case "department":
        navigate("groups", {
          dept: target.dataset.dept
        });
        break;
      case "clear-dept":
        deptFilter = "";
        redrawList();
        break;
      case "group":
        detail(groupsById.get(id));
        break;
      case "appeal":
        detail(itemGroup.get(id), id);
        break;
      case "close-detail":
        $("detail").close();
        break;
      case "membership":
        changeMembership(id);
        break;
      case "confirm":
        decision("confirmed");
        break;
      case "clarify":
        decision("clarify");
        break;
      case "pending-review":
        decision("pending");
        break;
      case "prev":
        pageNo = Math.max(0, pageNo - 1);
        redrawList();
        break;
      case "next":
        pageNo++;
        redrawList();
        break;
      case "import":
        openImport();
        break;
      case "close-import":
        $("importer").close();
        break;
      case "apply":
        if (draft) replace(draft.rows, draft.name, false);
        break;
      case "reset-demo":
        replace(demo.appeals, demoName, true);
        break;
      case "export":
        download();
        break;
    }
  });
  document.addEventListener("input", e => {
    if (e.target.id === "query") {
      query = e.target.value;
      pageNo = 0;
      redrawList();
    }
  });
  document.addEventListener("change", e => {
    const {
      id,
      value
    } = e.target;
    if (id === "cloud-department") {
      inboxDepartment = value;
      renderContent();
      $("cloud-department").focus({ preventScroll: true });
      return;
    }
    if (id === "file") {
      chooseFile(e.target.files[0]);
      return;
    }
    if (id === "route") {
      const g = groupsById.get(selected);
      reviews[g.id] = {
        status: "pending",
        dept: value
      };
      persist();
      detail(g);
      render();
      $("route").focus();
      return;
    }
    if (!["kind", "status-filter", "area"].includes(id)) return;
    if (id === "kind") groupKind = value;
    if (id === "status-filter") statusFilter = value;
    if (id === "area") area = value;
    pageNo = 0;
    redrawList();
  });
  $("memory-dialog").addEventListener("click", e => {
    if (e.target.closest(".memory-source")) $("memory-dialog").close();
  });
  for (const id of ["importer", "detail", "memory-dialog"]) {
    const dlg = $(id);
    dlg.addEventListener("close", () => {
      if (!document.querySelector("dialog[open]:not(#cloud-dialog)")) document.body.classList.remove("locked");
      if (id === "importer") ++importToken;
    });
    dlg.addEventListener("click", e => {
      const r = dlg.getBoundingClientRect();
      if (e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dlg.close();
    });
  }
  $("importer").addEventListener("dragover", e => {
    e.preventDefault();
  });
  $("importer").addEventListener("drop", e => {
    e.preventDefault();
    chooseFile(e.dataTransfer.files[0]);
  });
  $("scrim").addEventListener("click", () => toggleMenu(false));
  document.addEventListener("pointermove", e => {
    if (e.target.id !== "wave") return;
    const rect = e.target.getBoundingClientRect(),
      t = (e.clientX - rect.left - 12) / Math.max(1, rect.width - 24);
    updateChart(Math.round(Math.max(0, Math.min(1, t)) * (bins.length - 1)));
  });
  document.addEventListener("pointerout", e => {
    if (e.target.id === "wave") updateChart();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && menuOpen) toggleMenu(false);
    if (e.target.id !== "wave" || !["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    updateChart(e.key === "Home" ? 0 : e.key === "End" ? bins.length - 1 : Math.max(0, Math.min(bins.length - 1, Math.max(0, chartAt) + (e.key === "ArrowRight" ? 1 : -1))));
  });
  window.addEventListener("resize", () => {
    if (window.innerWidth > 700 && menuOpen) toggleMenu(false);
    updateChart(chartAt);
  });
  calculate();
  buildSidebar();
  render();
  CloudWorkspace.start($("main"), syncCloud, departmentId => {
    navigate("directory", { inbox: departmentId });
    toast("Передано в подразделение «" + short(departmentId).department_name + "».");
  }, () => {
    if (page === "appeals") navigate("appeals");
    toast(journal.connected ? "Обращения приняты" : "Сохранено в этом браузере");
  });
})();
