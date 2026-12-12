// Rebuild from the current snapshots. Only the local rows go through Analysis.analyze.
function combineWorkspace(local, journal) {
  const byBook = new Map();
  const incoming = journal.entries.map(({ row, book, assignment, classification, progress }) => {
    const time = Analysis.stamp(row.created_at);
    const item = {
      ...row,
      time: Number.isFinite(time) ? time : null,
      place: { room: row.room || classification?.details?.room || "" },
      topic: {
        area: classification?.category || "Other",
        title: classification?.topic || assignment?.group.title || progress
      },
      phrase: classification?.explanation,
      cloud: { bookId: book?.id, assignment, classification, progress }
    };
    // A CSV may reuse an appeal ID from another upload or from the demo.
    if (!byBook.has(book?.id)) byBook.set(book?.id, new Map());
    byBook.get(book?.id).set(row.appeal_id, item);
    return item;
  });

  incoming.sort((a, b) => b.time - a.time);
  const analyzed = [];
  for (const { book, group } of [...journal.groups, ...journal.sent]) {
    const members = byBook.get(book.id);
    const rows = group.appeal_ids.map(id => members?.get(id)).filter(Boolean);
    if (!rows.length) continue;
    rows.sort((a, b) => a.time - b.time);
    const review = book.reviews[group.signature];
    const { plan } = group;
    for (const row of rows) {
      row.cloud.size = rows.length;
      row.cloud.status = review?.status || "pending";
    }
    analyzed.push({
      id: group.id, title: group.title, rows,
      cloud: { bookId: book.id, signature: group.signature },
      decision: { status: review?.status || "pending", dept: review?.departmentId || plan.department_id },
      topic: { area: rows[0].topic.area, dept: plan.department_id, next: plan.department_reason },
      solution: { steps: plan.steps, verification: plan.verification.join("\n") },
      location: rows[0].building, room: rows[0].place.room
    });
  }
  analyzed.sort((a, b) => b.rows.at(-1).time - a.rows.at(-1).time);
  const groups = [...analyzed, ...local.groups];
  return {
    rows: [...incoming, ...local.rows],
    groups,
    recurrences: CampusMemory.find(groups),
    pending: incoming.filter(row => !row.cloud.assignment),
    ungrouped: incoming.filter(row => !row.cloud.size)
  };
}
