const series = [
  ['total', 'Все особи'], ['plants', 'Растения'], ['multi', 'Многоклеточные тела']
];
const windowSeconds = 15 * 60;
const sparseGapSeconds = 45; // The model starts with a 30-second census.
const formatCount = new Intl.NumberFormat('ru-RU');
const cssURL = new URL('./timeline.css', import.meta.url).href;

function clock(seconds) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

function nearest(rows, time) {
  let lo = 0, hi = rows.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (rows[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo && time - rows[lo - 1].time < rows[lo].time - time ? lo - 1 : lo;
}

export function mountTimeline(host) {
  if (!Array.from(document.querySelectorAll('link')).some(link => link.href === cssURL)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = cssURL;
    document.head.append(link);
  }
  host.innerHTML = `<section class="atlas-timeline" aria-label="История численности">
    <p class="tl-empty">Пока нет замеров.</p>
    <div class="tl-data" hidden>
      <div class="tl-head"><strong class="tl-time"></strong><button type="button" class="tl-now">К настоящему</button></div>
      <dl class="tl-values">${series.map(([key, label]) => `<div class="tl-${key}"><dt>${label}</dt><dd></dd></div>`).join('')}</dl>
      <p class="tl-turnover tl-note" hidden></p>
      <div class="tl-scroll"><div class="tl-track"><svg role="slider" tabindex="0" aria-label="Момент замера" aria-valuemin="1" class="tl-plot"></svg></div></div>
      <p class="tl-note">Время модели, мин:сек. Точки — замеры, пунктир — редкие замеры. Категории пересекаются.</p>
    </div></section>`;
  const get = selector => host.querySelector(selector);
  const scroll = get('.tl-scroll'), track = get('.tl-track'), svg = get('.tl-plot');
  const now = get('.tl-now'), timeLabel = get('.tl-time');
  const outputs = [...host.querySelectorAll('dd')];
  let world, rows = [], last, count, live = true, selectedTime = 0;
  let start = 0, width = 0, span = 1, pixels = 1, maxLeft = 0, plannedLeft = 0;

  function layout() {
    width = scroll.clientWidth;
    if (!rows.length || width < 50) return;
    const duration = last.time - rows[0].time;
    span = Math.min(windowSeconds, Math.max(60, duration));
    pixels = (width - 20) / span;
    maxLeft = Math.max(0, Math.round((duration - span) * pixels));
    track.style.width = (width + maxLeft) + 'px';
    svg.setAttribute('width', width);
    move(live ? maxLeft : (start - rows[0].time) * pixels);
    draw();
  }

  function move(left) {
    plannedLeft = Math.round(Math.max(0, Math.min(maxLeft, left)));
    scroll.scrollLeft = plannedLeft;
    start = rows[0].time + plannedLeft / pixels;
  }

  function draw() {
    if (!rows.length || width < 50) return;
    const index = live ? rows.length - 1 : nearest(rows, selectedTime);
    const sample = rows[index];
    selectedTime = sample.time;
    const x = t => 10 + (t - start) * pixels;
    timeLabel.textContent = 'Замер ' + clock(sample.time);
    const previous = rows[index - 1];
    const turnover = get('.tl-turnover');
    turnover.hidden = !Number.isFinite(sample.startSurvivors);
    if (!turnover.hidden) {
      const initial = 'Из стартовой группы живы ' + formatCount.format(sample.startSurvivors) + ' из ' + formatCount.format(rows[0].total) + '.';
      const hasInterval = previous && Number.isFinite(previous.births) && Number.isFinite(sample.births)
        && Number.isFinite(previous.deaths) && Number.isFinite(sample.deaths);
      turnover.textContent = hasInterval
        ? 'За ' + clock(sample.time - previous.time) + ' родилось ' + formatCount.format(sample.births - previous.births)
          + ', погибло ' + formatCount.format(sample.deaths - previous.deaths) + '. ' + initial
        : initial;
    }
    now.disabled = live;
    svg.setAttribute('aria-valuemax', rows.length);
    svg.setAttribute('aria-valuenow', index + 1);
    svg.setAttribute('aria-valuetext', [clock(sample.time), ...series.map(([key,label]) =>
      label + ' ' + (Number.isFinite(sample[key]) ? sample[key] : 'нет данных'))].join(', '));
    let content = '';
    for (let i = 0; i < 3; i++) {
      const [key, label] = series[i], top = i * 58 + 14, bottom = top + 36;
      const max = rows.reduce((m, row) => Number.isFinite(row[key]) ? Math.max(m,row[key]) : m, 0);
      const y = v => bottom - v / (max || 1) * 32;
      outputs[i].textContent = Number.isFinite(sample[key]) ? formatCount.format(sample[key]) : '—';
      content += `<g class="tl-${key}"><text x="5" y="${top - 2}">${label} · ${max ? '0–' + formatCount.format(max) : '0'}</text><path class="tl-base" d="M0 ${bottom}h${width}"/>`;
      let previous;
      for (const row of rows) {
        if (!Number.isFinite(row[key])) { previous = null; continue; }
        const px = x(row.time), py = y(row[key]);
        if (previous && px >= 0 && x(previous.time) <= width) {
          const sparse = row.time - previous.time > sparseGapSeconds;
          content += `<path class="tl-line" ${sparse ? 'stroke-dasharray="2 4"' : ''} d="M${x(previous.time)} ${y(previous[key])}L${px} ${py}"/>`;
        }
        if (px >= 0 && px <= width) content += `<circle cx="${px}" cy="${py}" r="${row === sample ? 3.5 : 2}"/>`;
        previous = row;
      }
      content += '</g>';
    }
    const cx = x(sample.time);
    if (cx >= 0 && cx <= width) content += `<path class="tl-cursor" d="M${cx} 15V167"/>`;
    // Keep tick spacing readable even when the panel is narrow.
    const step = [15,30,60,120,300,600,900].find(s => s * pixels >= 56) || 900;
    for (let t = Math.ceil(start / step) * step; t <= Math.min(last.time, start + span); t += step) {
      const px = x(t);
      const anchor = px < 23 ? 'start' : px > width - 23 ? 'end' : 'middle';
      content += `<text class="tl-tick" x="${px}" y="184" text-anchor="${anchor}">${clock(t)}</text>`;
    }
    svg.innerHTML = content;
  }

  scroll.addEventListener('scroll', () => {
    if (!rows.length || !width || Math.abs(scroll.scrollLeft - plannedLeft) < 1) return;
    plannedLeft = scroll.scrollLeft;
    start = rows[0].time + plannedLeft / pixels;
    live = false;
    selectedTime = start + span / 2;
    draw();
  });
  function select(index) {
    live = false;
    selectedTime = rows[index].time;
    if (selectedTime < start || selectedTime > start + span)
      move((selectedTime - rows[0].time - span / 2) * pixels);
    draw();
  }
  svg.addEventListener('click', event => {
    if (rows.length) select(nearest(rows, start + (event.clientX - svg.getBoundingClientRect().left - 10) / pixels));
  });
  svg.addEventListener('keydown', event => {
    if (!rows.length) return;
    const index = nearest(rows, selectedTime);
    const target = {ArrowLeft:index-1, ArrowRight:index+1, Home:0, End:rows.length-1,
      PageDown:nearest(rows,selectedTime+span), PageUp:nearest(rows,selectedTime-span)}[event.key];
    if (target === undefined) return;
    event.preventDefault();
    select(Math.max(0, Math.min(rows.length-1, target)));
  });
  now.onclick = () => { live = true; layout(); };
  new ResizeObserver(layout).observe(scroll);
  return {update(w) {
    const history = w?.history || [];
    const latest = history[history.length - 1];
    if (w === world && history === rows && history.length === count && latest === last) return;
    // The high-speed worker sends clones of the same world. Keep a past
    // census selected across these snapshots until the observer returns.
    const sameSeed = Number.isInteger(w?.seed) && w.seed === world?.seed;
    if ((w !== world && !sameSeed) || (last && latest && latest.time < last.time)) live = true;
    world = w;
    rows = history;
    last = latest;
    count = history.length;
    get('.tl-empty').hidden = !!count;
    get('.tl-data').hidden = !count;
    if (count) layout();
    else live = true;
  }};
}
