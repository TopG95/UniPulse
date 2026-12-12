const Files = (() => {
  const columns = ["appeal_id", "created_at", "author_role", "channel", "building", "room", "text", "data_origin"];
  const labels = {
    id: "appeal_id",
    "номер обращения": "appeal_id",
    "дата": "created_at",
    "дата и время": "created_at",
    "текст": "text",
    "текст обращения": "text",
    "корпус": "building",
    "аудитория": "room"
  };
  function read(content) {
    const head = content.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0];
    const delimiter = [",", ";", "\t"].sort((a, b) => head.split(b).length - head.split(a).length)[0];
    let matrix;
    try {
      matrix = csv_parse_sync.parse(content, {
        bom: true,
        delimiter,
        skip_empty_lines: true,
        trim: true
      });
    } catch (error) {
      throw new Error("Ошибка структуры CSV. Проверьте разделитель, кавычки и число полей в строках. " + (error.lines ? "Строка " + error.lines + "." : ""));
    }
    if (matrix.length < 2) throw new Error("Файл должен содержать заголовок и хотя бы одно обращение.");
    const keys = matrix.shift().map(k => labels[k.toLowerCase()] || k.toLowerCase());
    if (new Set(keys).size !== keys.length) throw new Error("Названия столбцов должны быть уникальны.");
    if (!["appeal_id", "text"].every(k => keys.includes(k))) throw new Error("Нужны столбцы appeal_id и text. Также подойдут ID и Текст.");
    const ids = new Set();
    return matrix.map((line, i) => {
      const row = Object.fromEntries(columns.map(k => [k, (line[keys.indexOf(k)] || "").trim()]));
      if (!row.appeal_id || !row.text) throw new Error("Запись " + (i + 1) + ". Укажите ID и текст обращения.");
      if (ids.has(row.appeal_id)) throw new Error("Повторяющийся ID: " + row.appeal_id);
      ids.add(row.appeal_id);
      if (Number.isNaN(Analysis.stamp(row.created_at))) throw new Error("Дата в записи " + row.appeal_id + " должна иметь формат ГГГГ-ММ-ДД ЧЧ:ММ или ISO 8601 с временем.");
      return row;
    });
  }
  function encode(table) {
    return "\uFEFF" + table.map(line => line.map(v => {
      const s = String(v ?? "");
      return '"' + (/^[=+@\-\t\r]/.test(s) ? "'" : "") + s.replace(/"/g, '""') + '"';
    }).join(",")).join("\r\n") + "\r\n";
  }
  function report(groups, review, depts, ungrouped = []) {
    const header = ["group_id", "problem", "appeal_count", "appeal_id", "created_at", "building", "room", "text", "classified_topic", "match_basis", "group_location", "group_room", "first_seen", "last_seen", "suggested_department_id", "department_id", "department_name", "recommendation", "review_status", "group_solution_steps", "group_resolution_check", "appeal_solution_steps", "appeal_resolution_check"];
    const out = [header];
    for (const r of ungrouped) {
      const fields = { ...r, review_status: r.cloud.progress };
      out.push(header.map(key => fields[key]));
    }
    for (const g of groups) {
      const decision = g.decision || review[g.id] || {},
        dept = decision.dept ?? g.topic.dept;
      const groupSolution = g.solution || Solutions[g.topic.id];
      for (const r of g.rows) {
        const appealSolution = g.solution || Solutions[r.topic.id];
        out.push([g.id, g.title, g.rows.length, r.appeal_id, r.created_at, r.building, r.room, r.text,
          r.topic.title, r.separated ? "Отделено сотрудником" : r.context ? "Косвенный сигнал в той же аудитории и в близкое время" : r.phrase,
          g.location, g.room, g.rows[0].created_at, g.rows.at(-1).created_at, g.topic.dept, dept,
          depts.find(d => d.department_id === dept)?.department_name, g.topic.next, decision.status || "pending",
          groupSolution.steps.join("\n"), groupSolution.verification, appealSolution.steps.join("\n"), appealSolution.verification]);
      }
    }
    return encode(out);
  }
  return {
    read,
    report
  };
})();
