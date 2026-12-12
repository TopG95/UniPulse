// Each symbol is drawn in a 24-unit frame with the same stroke weight.
const symbols = {
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  layers: "M2 8l10-5 10 5-10 5z M3 12l9 5 9-5 M3 16l9 5 9-5",
  chat: "M4 4h16q1 0 1 2v10q0 2-2 2h-7l-5 4v-4H5q-2 0-2-2V6q0-2 1-2z M7 9h10 M7 13h6",
  campus: "M2 8l10-5 10 5z M3 21h18 M5 18h14 M6 10v6 M10 10v6 M14 10v6 M18 10v6",
  check: "M4 12l5 5L20 6",
  verified: "M3 12l6 6 12-13",
  down: "M6 9l6 6 6-6",
  right: "M9 5l7 7-7 7",
  left: "M15 5l-7 7 7 7",
  calendar: "M4 5h16v15H4z M8 3v4 M16 3v4 M4 10h16 M8 14h3",
  upload: "M12 16V3 M7 8l5-5 5 5 M3 15v5h18v-5",
  download: "M12 3v13 M7 11l5 5 5-5 M3 16v4h18v-4",
  db: "M3 6c0-5 18-5 18 0s-18 5-18 0z M3 6v12c0 5 18 5 18 0V6 M3 12c0 5 18 5 18 0",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0z M12 7v5l4 2",
  history: "M3 5v5h5 M3.4 10a9 9 0 1 1 1.7 7.8 M12 7v5l3.5 2",
  activity: "M1 13h5l3-9 5 17 3-10 2 2h4",
  wifi: "M2 8c6-6 14-6 20 0 M5 12c4-4 10-4 14 0 M8.5 15.5c2-2 5-2 7 0 M12 19v.4",
  file: "M5 2h9l5 5v15H5z M14 2v6h5 M8 12h8 M8 16h6",
  book: "M2 4c4-1 7 0 10 2 3-2 6-3 10-2v15c-4-1-7 0-10 2-3-2-6-3-10-2z M12 6v15",
  wallet: "M3 6l14-3 1 3 M3 6h18v14H3z M21 11h-6v5h6 M17 13.5h.2",
  bulb: "M9 17c0-3-4-4-4-8a7 7 0 0 1 14 0c0 4-4 5-4 8z M9 20h6 M10 22h4",
  orbit: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0z M2 19L21 5 M12 9v6 M9 12h6",
  pin: "M19 9c0 5-7 12-7 12S5 14 5 9a7 7 0 0 1 14 0z M14.5 9a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0z",
  search: "M16 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0z M15 15l6 6",
  arrow: "M4 12h15 M14 6l6 6-6 6",
  close: "M5 5l14 14 M19 5L5 19",
  menu: "M3 6h18 M3 12h18 M3 18h18",
  flag: "M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0",
  box: "M3 7l9-5 9 5v11l-9 5-9-5z M3 7l9 5 9-5 M12 12v10",
  queue: "M7 6h14 M7 12h14 M7 18h14 M3 6h.2 M3 12h.2 M3 18h.2",
  chart: "M4 19V9 M10 19V5 M16 19v-7 M22 19H2",
  split: "M3 7h9l4 5 5 0 M3 17h9l4-5 M18 9l3 3-3 3",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3",
  link: "M10 8l3-3c4-4 10 2 6 6l-3 3 M14 16l-3 3c-4 4-10-2-6-6l3-3 M9 15l6-6",
  desktop: "M3 4h18v13H3z M12 17v4 M7 21h10",
  undo: "M9 5L4 10l5 5 M4 10h9c5 0 7 3 7 8",
  cake: "M4 14h16v6H4z M6 14V9h12v5 M9 9V6 M15 9V6",
  logo: "M2 13h4l3-8 4 14 3-11 2 5h4"
};
function icon(name, size = 18) {
  return '<canvas aria-hidden="true" class="icon" data-symbol="' + name + '" style="width:' + size + 'px;height:' + size + 'px"></canvas>';
}
function paintIcons(root = document) {
  const ratio = window.devicePixelRatio || 1;
  root.querySelectorAll("canvas[data-symbol]").forEach(el => {
    const s = parseFloat(el.style.width),
      ctx = el.getContext("2d");
    if (!ctx) return;
    el.width = el.height = Math.ceil(s * ratio);
    ctx.scale(el.width / 24, el.height / 24);
    ctx.strokeStyle = getComputedStyle(el).color;
    ctx.lineWidth = el.dataset.symbol === "logo" ? 2.7 : 1.65;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke(new Path2D(symbols[el.dataset.symbol]));
  });
}
const DAY = 86400000,
  MSK = 10800000;
const shortDate = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  timeZone: "UTC"
});
function series(rows) {
  const days = rows.filter(r => r.time !== null).map(r => Math.floor((r.time + MSK) / DAY));
  if (!days.length) return [];
  const first = days.reduce((a, b) => Math.min(a, b)),
    last = days.reduce((a, b) => Math.max(a, b));
  const span = Math.max(1, Math.ceil((last - first + 1) / 30));
  const bins = Array.from({
    length: Math.floor((last - first) / span) + 1
  }, (_, i) => ({
    from: (first + i * span) * DAY,
    to: Math.min(first + (i + 1) * span - 1, last) * DAY,
    count: 0
  }));
  for (const d of days) bins[Math.floor((d - first) / span)].count++;
  return bins;
}
function binName(b) {
  return shortDate.format(b.from) + (b.to !== b.from ? " – " + shortDate.format(b.to) : "");
}
function drawWave(canvas, bins, selected = -1) {
  if (!canvas || !bins.length) return;
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    dpr = window.devicePixelRatio || 1;
  if (!w || !h) return;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const c = canvas.getContext("2d");
  if (!c) return;
  c.scale(dpr, dpr);
  const pad = 12,
    steps = Math.max(2, bins.length),
    max = Math.max(1, ...bins.map(b => b.count));
  const value = t => {
    const f = Math.max(0, Math.min(1, t)) * (steps - 1),
      i = Math.floor(f),
      p = f - i;
    const y0 = bins[Math.min(i, bins.length - 1)].count / max,
      y1 = bins[Math.min(i + 1, bins.length - 1)].count / max;
    return y0 + (y1 - y0) * (1 - Math.cos(p * Math.PI)) / 2;
  };
  // A sequence of contour traces fades towards the floor. The upper edge encodes counts.
  const x = t => pad + t * (w - 2 * pad);
  const y = (t, depth) => h - 7 - value(t) * (h - 14) * (1 - depth) * (1 + 0.08 * depth * Math.sin(t * 11 + depth * 3));
  const ink = c.createLinearGradient(0, 0, w, 0);
  ink.addColorStop(0, "#ab98ff");
  ink.addColorStop(.35, "#ccb1ff");
  ink.addColorStop(.67, "#bb9bff");
  ink.addColorStop(1, "#72e3ce");
  c.setLineDash([2, 6]);
  c.strokeStyle = "rgba(216,206,255,.15)";
  c.lineWidth = 1;
  for (let i = 0; i < 5; i++) {
    const xx = x(i / 4);
    c.beginPath();
    c.moveTo(xx, 0);
    c.lineTo(xx, h);
    c.stroke();
  }
  c.setLineDash([]);
  c.beginPath();
  c.moveTo(x(0), h);
  const n = Math.max(100, Math.ceil(w / 2));
  for (let i = 0; i <= n; i++) c.lineTo(x(i / n), y(i / n, 0));
  c.lineTo(x(1), h);
  c.closePath();
  const fill = c.createLinearGradient(0, 0, 0, h);
  fill.addColorStop(0, "rgba(171,132,255,.34)");
  fill.addColorStop(1, "rgba(120,91,203,.04)");
  c.fillStyle = fill;
  c.fill();
  c.strokeStyle = ink;
  for (let j = 0; j <= 36; j++) {
    const depth = j / 37;
    c.globalAlpha = .96 - depth * .75;
    c.lineWidth = j === 0 ? 1.7 : .82;
    c.beginPath();
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      if (i) c.lineTo(x(t), y(t, depth));else c.moveTo(x(t), y(t, depth));
    }
    c.stroke();
  }
  c.globalAlpha = 1;
  if (selected >= 0) {
    const t = bins.length === 1 ? .5 : selected / (bins.length - 1),
      xx = x(t),
      yy = y(t, 0);
    c.strokeStyle = "#eee9ff";
    c.setLineDash([2, 3]);
    c.beginPath();
    c.moveTo(xx, 0);
    c.lineTo(xx, h);
    c.stroke();
    c.setLineDash([]);
    c.fillStyle = "#fff";
    c.beginPath();
    c.arc(xx, yy, 4, 0, Math.PI * 2);
    c.fill();
  }
}
