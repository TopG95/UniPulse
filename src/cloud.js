const CloudWorkspace = (() => {
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);
  const areaNames = {
    IT: "Цифровые сервисы",
    Campus: "Среда кампуса",
    Study: "Учебный процесс",
    Docs: "Документы",
    Finance: "Выплаты",
    Library: "Библиотека",
    Science: "Наука",
    Ideas: "Инициативы",
    Other: "Уточнить"
  };
  const statuses = {
    staging: "Сохранение",
    awaiting_configuration: "Ожидает подключения ИИ",
    queued: "В очереди",
    running: "ИИ анализирует",
    failed: "Ошибка анализа",
    completed: "Анализ завершён",
    superseded: "Есть более новая версия"
  };
  const dateTime = new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23", timeZone: "Europe/Moscow"
  });
  const appealPlural = new Intl.PluralRules("ru-RU");
  const appealNouns = {one: "обращение", few: "обращения", many: "обращений"};
  const departments = JSON.parse(document.getElementById("dataset").textContent).departments;
  const draftKey = "unipulse.cloud-draft.v1";
  const books = new Map();
  let root, updateWorkspace, onTransfer, onSubmit, sdk, auth, db, functions, user, connecting, stopDatasets;
  let busy = false, error = "", cloudProblem = "";
  let datasetsLoaded = false, readFailed = false;
  let pendingRequest = null;
  let drafts = [];
  try {
    drafts = JSON.parse(localStorage.getItem(draftKey) || "[]");
  } catch {}

  function button(action, label, primary = false) {
    return `<button class="btn ${primary ? "primary" : ""}" data-cloud="${action}" ${busy ? "disabled" : ""}>${esc(label)}</button>`;
  }

  function departmentOptions(selected, placeholder) {
    return [[ "", placeholder ], ...departments.map(d => [d.department_id, d.department_name])]
      .map(([id, name]) => `<option value="${esc(id)}" ${selected === id ? "selected" : ""}>${esc(name)}</option>`).join("");
  }

  const departmentName = id => departments.find(d => d.department_id === id)?.department_name || "Подразделение";
  const countLabel = n => n + " " + appealNouns[appealPlural.select(n)];
  const classification = (book, id) => book.classifications.find(c => c.appeal_id === id);
  function appealTime(row) {
    const time = Analysis.stamp(row.created_at);
    return Number.isFinite(time) ? dateTime.format(time) + " МСК" : "Время не указано";
  }

  function ready(book) {
    const count = book.rows.length - (book.job.routedIds?.length || 0);
    return book.rowsLoaded && book.job.status === "completed" &&
      book.dataset.analysisJob === book.jobId && book.dataset.analysisRevision === book.dataset.revision &&
      book.classifications.length === count && book.groups.reduce((n, group) => n + group.appeal_ids.length, 0) === count;
  }

  function routed(book) {
    return Object.entries(book.reviews).flatMap(([signature, review]) => {
      if (review.status !== "confirmed" || !review.departmentId) return [];
      // Older reviews recover their plan from the original group until the next submission migrates them.
      const group = review.group || book.groups.find(g => g.signature === signature);
      return group ? [{ ...review, group, signature, book }] : [];
    });
  }

  function journal() {
    const entries = [], groups = [], sent = [];
    for (const book of books.values()) {
      const assignments = routed(book);
      const analyzed = ready(book);
      sent.push(...assignments);
      const byAppeal = new Map();
      for (const assignment of assignments) {
        for (const id of assignment.group.appeal_ids) byAppeal.set(id, assignment);
      }
      if (analyzed) {
        for (const group of book.groups) {
          if (!group.appeal_ids.some(id => byAppeal.has(id))) groups.push({ book, group });
        }
      }
      const current = new Map(book.classifications.map(c => [c.appeal_id, c]));
      for (const row of book.rows) {
        const assignment = byAppeal.get(row.appeal_id);
        const c = assignment?.jobId && assignment.jobId !== book.jobId
          ? book.history.get(assignment.jobId)?.get(row.appeal_id)
          : analyzed && current.get(row.appeal_id);
        entries.push({ row, book, assignment, classification: c, progress: bookStatus(book) });
      }
    }
    if (!user) entries.push(...drafts.map(row => ({ row, progress: bookStatus() })));
    sent.sort((a, b) => b.updatedAt - a.updatedAt);
    return { entries, groups, sent, loading: loadingAppeals(), readFailed, connected: Boolean(user) };
  }

  function loadingAppeals() {
    if (connecting && !user) return true;
    if (!user || readFailed) return false;
    return !datasetsLoaded || [...books.values()].some(book => {
      if (!book.datasetLoaded || book.dataset.staging && !book.dataset.inputJob) return true;
      if (!book.dataset.inputJob) return false;
      const needsOldGroups = Object.values(book.reviews).some(review => review.status === "confirmed" && !review.group);
      return !book.rowsLoaded || !book.reviewsLoaded || (needsOldGroups && !book.groupsLoaded);
    });
  }

  function bookStatus(book) {
    if (!book) return "Сохранено в браузере";
    if (book.job.status === "running" && book.job.error) return "Ожидает повторной попытки";
    return statuses[book.job.status] || "Ожидает анализа ИИ";
  }

  function intake() {
    const jobs = [...books.values()].map(book => book.job);
    const retry = jobs.find(job => ["failed", "awaiting_configuration"].includes(job.status));
    const problem = readFailed ? "Не удалось загрузить обращения." : cloudProblem;
    const message = error || problem || (retry && (retry.error || "Не удалось завершить анализ. Повторите попытку."));
    return `<div id="cloud-space">
      <div class="heading">
        <div><h1>Облачный ИИ</h1><p>ИИ определит тему, объединит похожие обращения и предложит план действий.</p></div>
        <div class="heading-actions">${button("new", "Добавить обращение", true)}${button("csv", "Загрузить CSV")}</div>
      </div>
      ${message ? `<p class="error" role="alert">${esc(message)}</p>` : ""}
      ${retry ? button("retry", "Повторить анализ") : ""}
      ${problem ? button("reconnect", "Переподключиться") : ""}
      ${user && drafts.length ? button("send-draft", "Отправить сохранённые обращения") : ""}
    </div>`;
  }

  function inbox(state, department) {
    const records = state.sent.filter(entry => !department || department === entry.departmentId);
    const count = records.reduce((n, entry) => n + entry.group.appeal_ids.length, 0);
    return `<section class="panel cloud-inbox">
      <div class="toolbar"><h2>Передано · ${countLabel(count)}</h2>
        <select id="cloud-department" aria-label="Фильтр по подразделению">${departmentOptions(department, "Все подразделения")}</select>
      </div>
      <div id="cloud-list">${records.map(({ group, book, signature, departmentId }) =>
        `<button class="queue-row" data-cloud="assignment" data-book="${esc(book.id)}" data-id="${esc(signature)}">
          <span class="row-copy"><span class="row-name">${esc(group.title)}</span><span class="row-detail">${esc(departmentName(departmentId))}</span></span>
          <span class="count-chip">${group.appeal_ids.length}</span></button>`
      ).join("") || '<p class="empty">Нет переданных обращений.</p>'}</div>
    </section>`;
  }

  function render() {
    if (!updateWorkspace) return;
    updateWorkspace(journal());
    const waiting = root.querySelector("#cloud-dialog[open] [data-waiting]");
    if (waiting) {
      const book = books.get(waiting.dataset.book);
      if (book && ready(book)) source(book, waiting.dataset.waiting);
      else waiting.textContent = bookStatus(book);
    }
    const feedback = root.querySelector("#cloud-dialog[open] [data-dialog-error]");
    if (feedback) {
      feedback.hidden = !error;
      feedback.textContent = error;
    }
  }

  function stopBook(book) {
    book.stop?.();
    book.stopReviews?.();
    book.runSubscriptions.forEach(stop => stop());
    books.delete(book.id);
  }

  function useAccount(account) {
    if (user?.uid === account?.uid) return;
    stopDatasets?.();
    books.forEach(stopBook);
    user = account;
    datasetsLoaded = false;
    readFailed = false;
    pendingRequest = null;
    if (user) {
      const collection = sdk.collection(db, "users", user.uid, "datasets");
      stopDatasets = sdk.onSnapshot(collection, snapshot => {
        const ids = new Set(snapshot.docs.map(doc => doc.id));
        books.forEach(book => {
          if (!ids.has(book.id) && !book.justSubmitted) stopBook(book);
        });
        for (const doc of snapshot.docs) {
          observeBook(doc.id).justSubmitted = false;
        }
        datasetsLoaded = true;
        render();
      }, showLoadError);
    }
    render();
  }
  async function openGuestWorkspace() {
    if (!auth) {
      let config = JSON.parse(document.getElementById("firebase-config").textContent);
      if (!config.projectId) {
        const response = await fetch("/__/firebase/init.json");
        if (response.ok) config = await response.json();
      }
      if (!config.projectId) throw Error("Firebase configuration is missing.");
      const base = "https://www.gstatic.com/firebasejs/11.10.0/";
      const [application, a, f, s] = await Promise.all(
        ["firebase-app.js", "firebase-auth.js", "firebase-functions.js", "firebase-firestore.js"].map(name => import(base + name))
      );
      const app = application.initializeApp(config, "unipulse-cloud");
      sdk = {...a, ...f, ...s};
      auth = a.getAuth(app);
      db = s.getFirestore(app);
      functions = f.getFunctions(app, config.region || "europe-west1");
      if (config.emulators) {
        a.connectAuthEmulator(auth, "http://127.0.0.1:9099");
        s.connectFirestoreEmulator(db, "127.0.0.1", 8080);
        f.connectFunctionsEmulator(functions, "127.0.0.1", 5001);
      }
      a.onAuthStateChanged(auth, useAccount);
    }
    await auth.authStateReady();
    // Keep a restored session so its existing datasets are still available.
    const account = auth.currentUser || (await sdk.signInAnonymously(auth)).user;
    useAccount(account);
  }
  function connect() {
    if (user) return Promise.resolve();
    if (!connecting) {
      cloudProblem = "";
      connecting = openGuestWorkspace().catch(error => {
        cloudProblem = ["auth/operation-not-allowed", "auth/configuration-not-found"].includes(error.code)
          ? "Для облачного сохранения включите гостевой доступ в Firebase. Черновики сохранены в этом браузере."
          : "Облачное сохранение пока недоступно. Черновики сохраняются в этом браузере.";
        throw Error(cloudProblem);
      }).finally(() => {
        connecting = undefined;
        render();
      });
      render();
    }
    return connecting;
  }
  function showError(e) {
    error = e.message || String(e);
    render();
  }
  function showLoadError() {
    readFailed = true;
    render();
  }
  async function call(name, data) {
    const response = await sdk.httpsCallable(functions, name, {
      timeout: 120000
    })(data);
    return response.data;
  }
  // Transferred groups keep their original plan. Later jobs skip their classifications.
  function restoreClassifications(book) {
    if (!book.jobId) return;
    for (const { jobId } of routed(book)) {
      if (!jobId || jobId === book.jobId || book.history.has(jobId)) continue;
      book.history.set(jobId, new Map());
      const ref = sdk.collection(db, "users", user.uid, "datasets", book.id, "jobs", jobId, "classifications");
      sdk.getDocs(ref).then(snapshot => {
        if (books.get(book.id) !== book) return;
        const items = snapshot.docs.map(doc => doc.data());
        book.history.set(jobId, new Map(items.map(c => [c.appeal_id, c])));
        render();
      }).catch(() => book.history.delete(jobId));
    }
  }

  function observeBook(id) {
    if (books.has(id)) return books.get(id);
    const book = {
      id, dataset: {}, datasetLoaded: false, job: {}, rows: [], rowsLoaded: false,
      groups: [], groupsLoaded: false, classifications: [], history: new Map(),
      reviews: {}, reviewsLoaded: false, jobId: "", runSubscriptions: []
    };
    books.set(id, book);
    const base = ["users", user.uid, "datasets", id];
    book.stop = sdk.onSnapshot(sdk.doc(db, ...base), snapshot => {
      book.dataset = snapshot.data() || {};
      book.datasetLoaded = true;
      if (book.dataset.inputJob && book.dataset.inputJob !== book.jobId) watchRun(book, base, book.dataset.inputJob);
      render();
    }, showLoadError);
    book.stopReviews = sdk.onSnapshot(sdk.collection(db, ...base, "reviews"), snapshot => {
      book.reviews = Object.fromEntries(snapshot.docs.map(d => [d.id, d.data()]));
      book.reviewsLoaded = true;
      restoreClassifications(book);
      render();
    }, showLoadError);
    return book;
  }

  function watchRun(book, base, jobId) {
    book.runSubscriptions.forEach(stop => stop());
    if (book.job.status === "completed" && book.classifications.length && routed(book).some(entry => entry.jobId === book.jobId)) {
      book.history.set(book.jobId, new Map(book.classifications.map(c => [c.appeal_id, c])));
    }
    book.jobId = jobId;
    restoreClassifications(book);
    book.job = {};
    book.rowsLoaded = false;
    book.groups = [];
    book.groupsLoaded = false;
    book.classifications = [];
    const run = [...base, "jobs", jobId];
    book.runSubscriptions = [
      sdk.onSnapshot(sdk.doc(db, ...run), snapshot => {
        book.job = snapshot.data() || {};
        render();
      }, showLoadError)
    ];
    for (const field of ["appeals", "classifications", "groups"]) {
      book.runSubscriptions.push(sdk.onSnapshot(sdk.collection(db, ...run, field), snapshot => {
        const records = snapshot.docs.map(doc => doc.data());
        if (field === "appeals") {
          book.rows = records;
          book.rowsLoaded = true;
        } else {
          book[field] = records;
          if (field === "groups") book.groupsLoaded = true;
        }
        render();
      }, showLoadError));
    }
  }

  async function submit(appeals) {
    if (connecting) await connecting.catch(() => {});
    if (appeals.length > 500 || appeals.some(r => r.text.length > 6000)) throw Error("Загрузите до 500 обращений. Текст одного обращения — до 6000 символов.");
    if (!user) {
      const combined = [...drafts, ...appeals];
      if (new Set(combined.map(r => r.appeal_id)).size !== combined.length) throw Error("В файле повторяются обращения.");
      localStorage.setItem(draftKey, JSON.stringify(combined));
      drafts = combined;
      onSubmit();
      return;
    }
    const primary = [...books.values()].sort((a, b) => (b.dataset.updatedAt || 0) - (a.dataset.updatedAt || 0))[0];
    const knownIds = new Set(primary?.rows.map(r => r.appeal_id));
    const data = { appeals, name: "Обращения" };
    if (primary?.rowsLoaded && primary.rows.length + appeals.length <= 500 && !appeals.some(row => knownIds.has(row.appeal_id))) data.datasetId = primary.id;
    const fingerprint = JSON.stringify(appeals);
    if (pendingRequest?.fingerprint !== fingerprint) pendingRequest = { fingerprint, data, requestId: crypto.randomUUID() };
    const { datasetId } = await call("submitAppeals", {
      ...pendingRequest.data, requestId: pendingRequest.requestId
    });
    pendingRequest = null;
    if (!books.has(datasetId)) observeBook(datasetId).justSubmitted = true;
    onSubmit();
  }

  function dialog(content) {
    const d = root.querySelector("#cloud-dialog");
    d.innerHTML = `<div class="dialog-head"><span>UniPulse</span>${button("close", "Закрыть")}</div><div class="dialog-body"><p class="error" data-dialog-error role="alert" hidden></p>${content}</div>`;
    if (!d.open) {
      d.addEventListener("close", () => {
        if (d.isConnected) render();
      }, {once: true});
      d.showModal();
    }
    d.scrollTop = 0;
  }

  function newForm() {
    const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    dialog(`<h2>Новое обращение</h2><form id="cloud-new"><label class="cloud-field">Текст обращения<textarea name="text" rows="4" required maxlength="6000"></textarea></label>
      <label class="cloud-field">Корпус<input name="building" maxlength="250"></label><label class="cloud-field">Аудитория<input name="room" maxlength="100"></label>
      <label class="cloud-field">Время события<input name="created_at" type="datetime-local" value="${local}" required></label>
      <div class="review-actions"><button class="btn primary" type="submit">Отправить на анализ</button></div></form>`);
  }

  function renderPlan(group) {
    const plan = group.plan;
    return `<div class="block"><h3>Предлагаемые действия</h3><ol>${plan.steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol></div>
      <div class="block"><h3>Как проверить результат</h3><ul>${plan.verification.map(s => `<li>${esc(s)}</li>`).join("")}</ul></div>
      ${group.missing_information.length ? `<div class="block"><h3>Что нужно уточнить</h3><ul>${group.missing_information.map(s => `<li>${esc(s)}</li>`).join("")}</ul></div>` : ""}`;
  }

  function source(book, id) {
    const row = (book ? book.rows : drafts).find(r => r.appeal_id === id);
    if (!row) return;
    const assignment = book && routed(book).find(entry => entry.group.appeal_ids.includes(id));
    if (assignment) {
      assignmentCard(assignment);
      return;
    }
    const c = book && ready(book) ? classification(book, id) : null;
    const group = c && book.groups.find(g => g.appeal_ids.includes(id));
    dialog(`<h2>Обращение</h2><p class="cloud-text">${esc(row.text)}</p><p>${esc(appealTime(row))}</p>
      ${c ? `<p><strong>${esc(areaNames[c.category])} · ${esc(c.topic)}</strong></p><p>${esc(c.explanation)}</p>` : `<p data-waiting="${esc(id)}" data-book="${esc(book?.id)}" role="status">${esc(bookStatus(book))}</p>`}
      ${group ? `<div class="review-actions"><button class="btn primary" data-cloud="group" data-book="${esc(book.id)}" data-id="${esc(group.id)}">План решения</button></div>
      <details class="cloud-edit"><summary>Исправить классификацию</summary>
      <form id="cloud-correction" data-book="${esc(book.id)}" data-id="${esc(id)}" data-revision="${book.dataset.revision}"><label class="cloud-field">Категория<select name="category">${Object.entries(areaNames).map(([value, label]) => `<option value="${value}" ${c.category === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="cloud-field">Тема<input name="topic" value="${esc(c.topic)}" required maxlength="160"></label><button class="btn" type="submit">Исправить и переанализировать</button></form>
      <div class="review-actions"><button class="btn" data-cloud="separate" data-book="${esc(book.id)}" data-id="${esc(id)}">${book.dataset.overrides?.separated?.includes(id) ? "Вернуть в группировку" : "Оставить отдельным обращением"}</button></div></details>` : ""}`);
  }

  function groupCard(book, group) {
    const review = book.reviews[group.signature] || {};
    const plan = group.plan;
    dialog(`<h2>${esc(group.title)}</h2><p>${esc(group.explanation)}</p>
      <div class="block"><h3>Рабочая гипотеза</h3><p>${esc(group.hypothesis)}</p></div>${renderPlan(group)}
      <div class="decision"><h3>Ответственное подразделение</h3><p>${esc(plan.department_reason)}</p>
      <form id="cloud-review" data-book="${esc(book.id)}" data-id="${esc(group.id)}" data-job="${esc(book.jobId)}" data-signature="${esc(group.signature)}">
        <label class="cloud-field">Подразделение<select name="departmentId" required>${departmentOptions(review.departmentId ?? plan.department_id, "Выберите подразделение")}</select></label>
        <div class="review-actions"><button class="btn primary" name="status" value="confirmed">Передать в подразделение</button>
        <button class="btn" name="status" value="clarify" formnovalidate>Нужно уточнить</button></div>
      </form></div><div class="block"><h3>Исходные обращения</h3>${group.appeal_ids.map(id => {
        const row = book.rows.find(r => r.appeal_id === id);
        return `<button class="queue-row" data-cloud="appeal" data-book="${esc(book.id)}" data-id="${esc(id)}"><span class="row-copy"><span class="row-detail">${esc(row?.text)}</span></span></button>`;
      }).join("")}</div>`);
  }

  function assignmentCard({ book, group, departmentId, updatedAt }) {
    const sourceTexts = book.rows.filter(row => group.appeal_ids.includes(row.appeal_id));
    dialog(`<h2>${esc(group.title)}</h2><p><strong>Передано в подразделение</strong></p>
      <p>${esc(departmentName(departmentId))} · ${esc(dateTime.format(updatedAt))} МСК</p>
      <p>${esc(group.explanation)}</p>${renderPlan(group)}
      <div class="block"><h3>Исходные обращения</h3>${sourceTexts.map(row => `<p>${esc(row.text)}</p>`).join("")}</div>`);
  }

  async function requestAnalysis(datasetId) {
    await call("submitAppeals", { datasetId, requestId: crypto.randomUUID(), appeals: [], reanalyze: true });
  }

  async function exportCSV() {
    const state = journal();
    const records = [...state.groups, ...state.sent];
    const table = [["appeal_id", "text", "created_at", "building", "room", "category", "topic", "classification_reason", "group_id", "problem", "group_reason", "hypothesis", "department_id", "suggested_department_id", "steps", "verification", "missing_information", "review_status"]];
    const priorClassifications = new Map();
    for (const { book, group, jobId } of records) {
      let classified = book.classifications;
      if (book.history.get(jobId)?.size) {
        classified = [...book.history.get(jobId).values()];
      } else if (jobId && jobId !== book.jobId) {
        const key = book.id + "/" + jobId;
        if (!priorClassifications.has(key)) {
          const collection = sdk.collection(db, "users", user.uid, "datasets", book.id, "jobs", jobId, "classifications");
          const snapshot = await sdk.getDocs(collection);
          priorClassifications.set(key, snapshot.docs.map(doc => doc.data()));
        }
        classified = priorClassifications.get(key);
      }
      const review = book.reviews[group.signature] || {};
      for (const r of book.rows.filter(row => group.appeal_ids.includes(row.appeal_id))) {
        const c = classified.find(item => item.appeal_id === r.appeal_id);
        table.push([r.appeal_id, r.text, r.created_at, r.building, r.room, c?.category, c?.topic, c?.explanation, group.id, group.title, group.explanation, group.hypothesis,
          review.departmentId || group.plan.department_id, group.plan.department_id, group.plan.steps.join("\n"), group.plan.verification.join("\n"), group.missing_information.join("\n"), review.status || "pending"]);
      }
    }
    const csv = "\uFEFF" + table.map(row => row.map(value => {
      const s = String(value ?? "");
      return '"' + (/^[=+@\-\t\r]/.test(s) ? "'" : "") + s.replace(/"/g, '""') + '"';
    }).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "UniPulse-AI.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  async function perform(action, control) {
    if (busy) return;
    busy = true;
    if (control) control.disabled = true;
    error = "";
    try {
      await action();
      root.querySelector("#cloud-dialog")?.close();
    } catch (e) {
      error = e.message || String(e);
    } finally {
      busy = false;
      if (control) control.disabled = false;
      render();
    }
  }

  function start(element, onDatasetChange, onAssignment, onAccepted) {
    root = element;
    updateWorkspace = onDatasetChange;
    onTransfer = onAssignment;
    onSubmit = onAccepted;
    root.onclick = async event => {
      const b = event.target.closest("[data-cloud]");
      if (!b) return;
      const { cloud: action, id } = b.dataset;
      const book = books.get(b.dataset.book);
      if (action === "new") return newForm();
      if (action === "close") {
        root.querySelector("#cloud-dialog").close();
        return;
      }
      if (action === "csv") return root.querySelector("#cloud-file").click();
      if (action === "reconnect") {
        if (user) location.reload();
        else connect().catch(() => {});
        return;
      }
      if (action === "appeal") return source(book, id);
      if (action === "group" && book && ready(book)) {
        const group = book.groups.find(g => g.id === id);
        if (group) groupCard(book, group);
        return;
      }
      if (action === "assignment" && book) {
        const assignment = routed(book).find(entry => entry.signature === id);
        if (assignment) assignmentCard(assignment);
        return;
      }
      if (action === "export") return perform(exportCSV, b);
      await perform(async () => {
        if (action === "send-draft") {
          await connect();
          await submit(drafts);
          drafts = [];
          localStorage.removeItem(draftKey);
        }
        if (action === "retry") {
          for (const b of books.values()) {
            if (["failed", "awaiting_configuration"].includes(b.job.status)) await call("retryAnalysis", { datasetId: b.id, jobId: b.jobId });
          }
        }
        if (action === "separate" && book) {
          await call("correctAppeal", {
            datasetId: book.id, revision: book.dataset.revision, appealId: id,
            separated: !book.dataset.overrides?.separated?.includes(id)
          });
          await requestAnalysis(book.id);
        }
      }, b);
    };
    root.onchange = async e => {
      if (e.target.id !== "cloud-file" || !e.target.files[0]) return;
      const file = e.target.files[0];
      e.target.value = "";
      try {
        const content = new TextDecoder("utf-8", {fatal: true}).decode(await file.arrayBuffer());
        const parsed = Files.read(content);
        dialog(`<h2>Загрузить обращения</h2><p>${esc(file.name)} · ${countLabel(parsed.length)}</p><form id="cloud-upload">
          <button class="btn primary">Отправить на анализ</button></form>`);
        root.querySelector("#cloud-upload").onsubmit = e => {
          e.preventDefault();
          perform(() => submit(parsed), e.submitter);
        };
      } catch (e) {
        showError(e);
      }
    };
    root.onsubmit = e => {
      const f = e.target;
      if (!["cloud-new", "cloud-review", "cloud-correction"].includes(f.id)) return;
      e.preventDefault();
      const values = Object.fromEntries(new FormData(f));
      const book = books.get(f.dataset.book);
      const status = e.submitter?.value === "clarify" ? "clarify" : "confirmed";
      perform(async () => {
        if (f.id === "cloud-new") {
          f.dataset.appealId ||= crypto.randomUUID();
          // Keep precise submission order and a stable timestamp on retry.
          f.dataset.submittedAt ||= new Date().toISOString();
          const created_at = values.created_at === f.elements.created_at.defaultValue
            ? f.dataset.submittedAt : new Date(values.created_at).toISOString();
          await submit([{ ...values, appeal_id: f.dataset.appealId, created_at, channel: "web_form" }]);
        }
        if (f.id === "cloud-review" && book) {
          const group = book.groups.find(g => g.id === f.dataset.id);
          if (!group) throw Error("Откройте актуальный план после завершения анализа.");
          const result = await call("saveReview", {
            datasetId: book.id, jobId: f.dataset.job, groupId: group.id, signature: f.dataset.signature,
            departmentId: values.departmentId, status
          });
          book.reviews[group.signature] = result.review || {
            departmentId: values.departmentId, status, updatedAt: Date.now(), group, jobId: f.dataset.job
          };
          if (status === "confirmed") onTransfer(values.departmentId);
        }
        if (f.id === "cloud-correction" && book) {
          await call("correctAppeal", {
            datasetId: book.id, revision: Number(f.dataset.revision), appealId: f.dataset.id, classification: values
          });
          await requestAnalysis(book.id);
        }
      }, e.submitter);
    };
    if (location.protocol !== "file:" && !user) connect().catch(() => {});
    else render();
  }

  return { start, intake, inbox };
})();
