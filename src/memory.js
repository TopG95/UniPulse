// A recurrence is a link between existing incidents. Never merge or reroute them.
const CampusMemory = (() => {
  const checks = {
    network: "Сопоставьте время жалоб с журналом сбоев сети и историей работ в аудитории.",
    portal: "Сравните доступ к UComplex из аудитории и из другой сети в часы жалоб.",
    projector: "Уточните, какой проектор, кабель и источник сигнала использовали в каждый из этих дней.",
    software: "Сравните версии программы и даты обновлений на компьютерах, где возникала ошибка.",
    hardware: "Сверьте инвентарные номера компьютеров и историю обслуживания каждого из них.",
    heat: "Сопоставьте замеры температуры в аудитории с графиком работы отопления.",
    light: "Сравните расположение неисправных светильников с записями о предыдущих заменах.",
    window: "Уточните, о какой раме сообщали каждый раз, и проверьте историю её ремонта.",
    chair: "Сверьте номера рабочих мест с записями о ремонте и замене мебели.",
    socket: "Попросите техническую службу сверить места повреждений с журналом предыдущих работ.",
    timetable: "Сравните бронирования аудитории и версии расписания на каждую дату.",
    roomchange: "Сверьте время публикации замен аудитории во всех каналах расписания."
  };

  // Cloud topic titles are free text. Match them to a room-specific local
  // topic for comparison only. The saved classification and plan stay intact.
  function cloudIncident(group) {
    const buildings = new Set(), rooms = new Set(), topics = new Set();
    let location;
    for (const row of group.rows) {
      const c = row.cloud.classification;
      if (!c) return null;
      const site = row.building || c.details?.building;
      const place = Analysis.location({ text: row.text, building: site, room: row.place.room });
      if (place.conflict) return null;
      if (place.building) {
        buildings.add(place.building);
        location ||= site;
      }
      if (place.room) rooms.add(place.room);
      const title = Analysis.normalize(c.topic);
      let topic = catalog.find(t => Analysis.normalize(t.title) === title)
        || Analysis.topicFor({ text: c.topic });
      if (topic === otherTopic) topic = Analysis.topicFor(row);
      if (topic.scope !== "room" || topic.area !== c.category) return null;
      topics.add(topic);
    }
    if (buildings.size !== 1 || rooms.size !== 1 || topics.size !== 1) return null;
    return { building: [...buildings][0], room: [...rooms][0], topic: [...topics][0], location };
  }

  function find(groups) {
    const byPlace = new Map();
    for (const group of groups) {
      const incident = group.cloud ? cloudIncident(group) : group;
      if (!incident?.building || !incident.room || incident.topic.scope !== "room") continue;
      if (group.rows.some(row => row.place.conflict || !Number.isFinite(row.time))) continue;
      const { topic, building, location, room } = incident;
      const key = JSON.stringify([topic.id, building, room]);
      if (!byPlace.has(key)) byPlace.set(key, { topic, location, room, byDay: new Map() });
      const { byDay } = byPlace.get(key);
      // One incident crossing midnight is still one event. Both group sources
      // supply their rows in chronological order.
      const day = Math.floor((group.rows[0].time + MSK) / DAY);
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(...group.rows);
    }

    const matches = [];
    for (const [key, { topic, location, room, byDay }] of byPlace) {
      const dates = [...byDay.keys()].sort((a, b) => a - b);
      // Work backwards from the newest occurrence in the data, even for
      // historical CSVs. Each date belongs to at most one window.
      let end = dates.length;
      while (end >= 2) {
        const last = dates[end - 1];
        let start = end - 1;
        while (start > 0 && last - dates[start - 1] <= 30) start--;
        if (end - start >= 2) {
          const days = dates.slice(start, end).map(day => ({
            day, rows: byDay.get(day).sort((a, b) => a.time - b.time)
          }));
          matches.push({
            key: key + "/" + last, topic, location, room, days, last,
            span: last - dates[start], count: days.reduce((n, d) => n + d.rows.length, 0),
            check: checks[topic.id]
          });
        }
        end = start;
      }
    }
    return matches.sort((a, b) => b.days.length - a.days.length || b.count - a.count || b.last - a.last || a.key.localeCompare(b.key));
  }
  return { find };
})();
