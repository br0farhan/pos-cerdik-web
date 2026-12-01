// Grafik SVG ringan tanpa library. Semua teks dipasang lewat textContent.
const Charts = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const tooltip = () => document.getElementById('tooltip');

  function el(tag, attrs = {}, text) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function html(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function hover(node, label) {
    const show = (event) => {
      const tip = tooltip();
      tip.textContent = label;
      tip.style.display = 'block';
      const box = node.getBoundingClientRect();
      const x = event.clientX ?? box.x + box.width / 2;
      const y = event.clientY ?? box.y;
      tip.style.left = Math.min(x + 12, innerWidth - tip.offsetWidth - 8) + 'px';
      tip.style.top = Math.max(8, y - tip.offsetHeight - 10) + 'px';
    };
    const hide = () => (tooltip().style.display = 'none');
    node.setAttribute('tabindex', '0');
    node.setAttribute('aria-label', label.replace(/\n/g, ', '));
    node.addEventListener('pointermove', show);
    node.addEventListener('focus', show);
    node.addEventListener('pointerleave', hide);
    node.addEventListener('blur', hide);
  }

  function niceMax(value) {
    if (value <= 4) return 4;
    const step = 10 ** Math.floor(Math.log10(value / 4));
    const nice = [1, 2, 2.5, 5, 10].find((m) => m * step * 4 >= value) * step;
    return nice * 4;
  }

  const short = (n) =>
    n >= 1e9 ? +(n / 1e9).toFixed(1) + ' M' : n >= 1e6 ? +(n / 1e6).toFixed(1) + ' jt' : n >= 1e3 ? +(n / 1e3).toFixed(0) + ' rb' : String(Math.round(n));

  // Batang dengan ujung membulat 4px, menempel di baseline.
  function column(x, y, w, h, color) {
    const r = Math.min(4, w / 2, h);
    return el('path', {
      d: `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`,
      fill: color,
      class: 'mark',
    });
  }

  function frame(box, height, max, format) {
    const width = Math.max(260, box.clientWidth);
    const svg = el('svg', { width: '100%', height, viewBox: `0 0 ${width} ${height}`, role: 'img' });
    const pad = { left: 46, right: 8, top: 18, bottom: 24 };
    const inner = { w: width - pad.left - pad.right, h: height - pad.top - pad.bottom };
    const y = (v) => pad.top + inner.h - (v / max) * inner.h;
    for (let i = 0; i <= 4; i++) {
      const v = (max / 4) * i;
      svg.append(el('line', { x1: pad.left, x2: width - pad.right, y1: y(v), y2: y(v), class: 'grid-line' }));
      svg.append(el('text', { x: pad.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, format(v)));
    }
    return { svg, pad, inner, y, width };
  }

  const empty = (box) => box.replaceChildren(html('p', { className: 'empty', textContent: 'Belum ada data pada periode ini.' }));

  // Kolom berkelompok; series: [{name, color, values}]
  function columns(box, { labels, series, format, height = 240 }) {
    const peak = Math.max(0, ...series.flatMap((s) => s.values));
    if (!peak) return empty(box);
    const f = frame(box, height, niceMax(peak), short);
    box.replaceChildren(f.svg);
    const group = f.inner.w / labels.length;
    const bar = Math.max(2, Math.min(18, (group * 0.75 - 2 * (series.length - 1)) / series.length));
    const used = bar * series.length + 2 * (series.length - 1);
    const every = Math.ceil(labels.length / Math.max(1, Math.floor(f.inner.w / 34)));
    labels.forEach((label, i) => {
      const x0 = f.pad.left + group * i + (group - used) / 2;
      series.forEach((s, j) => {
        const v = s.values[i];
        if (!v) return;
        const mark = column(x0 + j * (bar + 2), f.y(v), bar, f.pad.top + f.inner.h - f.y(v), s.color);
        hover(mark, `${label} · ${s.name}\n${format(v)}`);
        f.svg.append(mark);
        // Label langsung hanya untuk nilai tertinggi.
        if (v === peak) f.svg.append(el('text', { x: x0 + j * (bar + 2) + bar / 2, y: f.y(v) - 5, 'text-anchor': 'middle', class: 'value' }, short(v)));
      });
      if (i % every === 0) {
        f.svg.append(el('text', { x: f.pad.left + group * (i + 0.5), y: height - 6, 'text-anchor': 'middle' }, label));
      }
    });
  }

  // Garis tunggal dengan crosshair.
  function line(box, { labels, values, color, name, format, height = 240 }) {
    const peak = Math.max(0, ...values);
    if (!peak) return empty(box);
    const f = frame(box, height, niceMax(peak), short);
    box.replaceChildren(f.svg);
    const step = values.length > 1 ? f.inner.w / (values.length - 1) : 0;
    const x = (i) => (values.length > 1 ? f.pad.left + step * i : f.pad.left + f.inner.w / 2);
    const points = values.map((v, i) => `${x(i)},${f.y(v)}`);
    const base = f.pad.top + f.inner.h;
    f.svg.append(el('path', { d: `M${x(0)},${base}L${points.join('L')}L${x(values.length - 1)},${base}Z`, fill: color, opacity: 0.12 }));
    f.svg.append(el('polyline', { points: points.join(' '), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    const cross = el('line', { y1: f.pad.top, y2: base, class: 'grid-line', visibility: 'hidden', stroke: 'var(--muted)' });
    const dot = el('circle', { r: 4.5, fill: color, stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' });
    f.svg.append(cross, dot);
    const every = Math.ceil(labels.length / Math.max(1, Math.floor(f.inner.w / 56)));
    values.forEach((v, i) => {
      if (i % every === 0) f.svg.append(el('text', { x: x(i), y: height - 6, 'text-anchor': 'middle' }, labels[i]));
      const w = step || f.inner.w;
      const hit = el('rect', { x: x(i) - w / 2, y: f.pad.top, width: w, height: f.inner.h, class: 'hit' });
      hover(hit, `${labels[i]} · ${name}\n${format(v)}`);
      const mark = () => {
        cross.setAttribute('x1', x(i));
        cross.setAttribute('x2', x(i));
        dot.setAttribute('cx', x(i));
        dot.setAttribute('cy', f.y(v));
        cross.setAttribute('visibility', 'visible');
        dot.setAttribute('visibility', 'visible');
      };
      hit.addEventListener('pointerenter', mark);
      hit.addEventListener('focus', mark);
      f.svg.append(hit);
    });
    if (values.length === 1) f.svg.append(el('circle', { cx: x(0), cy: f.y(values[0]), r: 4.5, fill: color }));
  }

  // Batang horizontal untuk peringkat (satu warna).
  function bars(box, { items, color, format }) {
    if (!items.length) return empty(box);
    const width = Math.max(260, box.clientWidth);
    const row = 34;
    const svg = el('svg', { width: '100%', height: items.length * row, viewBox: `0 0 ${width} ${items.length * row}`, role: 'img' });
    box.replaceChildren(svg);
    const labelWidth = Math.min(150, width * 0.4);
    const room = width - labelWidth - 66;
    const max = Math.max(...items.map((i) => i.value));
    const chars = Math.floor(labelWidth / 6.4);
    items.forEach((item, i) => {
      const y = i * row + 8;
      const w = Math.max(2, (item.value / max) * room);
      const r = Math.min(4, w);
      const name = item.label.length > chars ? item.label.slice(0, chars - 1) + '…' : item.label;
      svg.append(el('text', { x: 0, y: y + 13 }, name));
      const mark = el('path', { d: `M${labelWidth},${y}H${labelWidth + w - r}Q${labelWidth + w},${y} ${labelWidth + w},${y + r}V${y + 18 - r}Q${labelWidth + w},${y + 18} ${labelWidth + w - r},${y + 18}H${labelWidth}Z`, fill: color, class: 'mark' });
      hover(mark, `${item.label}\n${format(item.value)}${item.extra ? '\n' + item.extra : ''}`);
      svg.append(mark);
      svg.append(el('text', { x: labelWidth + w + 8, y: y + 13, class: 'value' }, short(item.value)));
    });
  }

  // Donat dengan total di tengah dan legenda berangka.
  function donut(box, { items, format, centerLabel }) {
    const total = items.reduce((t, i) => t + i.value, 0);
    if (!total) return empty(box);
    const svg = el('svg', { width: 190, height: 190, viewBox: '0 0 190 190', role: 'img' });
    const R = 90, r = 62, c = 95;
    const point = (radius, a) => `${c + radius * Math.sin(a)},${c - radius * Math.cos(a)}`;
    let angle = 0;
    const visible = items.filter((i) => i.value);
    for (const item of visible) {
      const sweep = (item.value / total) * Math.PI * 2;
      const end = angle + Math.min(sweep, Math.PI * 2 - 0.0001);
      const large = sweep > Math.PI ? 1 : 0;
      const slice = el('path', {
        d: `M${point(R, angle)}A${R},${R} 0 ${large} 1 ${point(R, end)}L${point(r, end)}A${r},${r} 0 ${large} 0 ${point(r, angle)}Z`,
        fill: item.color,
        class: 'mark',
      });
      if (visible.length > 1) {
        slice.setAttribute('stroke', 'var(--surface)');
        slice.setAttribute('stroke-width', 2);
      }
      hover(slice, `${item.label}\n${format(item.value)} (${((item.value / total) * 100).toFixed(1)}%)`);
      svg.append(slice);
      angle += sweep;
    }
    svg.append(el('text', { x: c, y: c - 8, 'text-anchor': 'middle' }, centerLabel));
    svg.append(el('text', { x: c, y: c + 18, 'text-anchor': 'middle', class: 'big' }, short(total)));
    const legendBox = legend(items.map((i) => ({ ...i, value: `${Math.round((i.value / total) * 100)}%` })));
    box.replaceChildren(html('div', { className: 'donut-wrap' }, svg, legendBox));
  }

  function legend(items) {
    const box = html('div', { className: 'legend' });
    for (const item of items) {
      const key = html('i');
      key.style.background = item.color;
      const entry = html('span', {}, key, item.label ?? item.name);
      if (item.value !== undefined) entry.append(html('b', { textContent: item.value }));
      box.append(entry);
    }
    return box;
  }

  function table(head, rows) {
    const cell = (tag, value, i) => html(tag, { textContent: value, className: i ? 'num' : '' });
    return html(
      'div',
      { className: 'table-scroll' },
      html(
        'table',
        {},
        html('thead', {}, html('tr', {}, ...head.map((h, i) => cell('th', h, i)))),
        html('tbody', {}, ...rows.map((row) => html('tr', {}, ...row.map((v, i) => cell('td', v, i))))),
      ),
    );
  }

  return { columns, line, bars, donut, legend, table, html };
})();
