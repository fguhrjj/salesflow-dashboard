(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const {fields, start, dayCount, period, regions, catalog, rows} = JSON.parse($('dataset').textContent);
  const pageSize = 6;
  const days = Array.from({length: dayCount}, (_, i) =>
    new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10));
  const md = date => date.slice(5).replace('-', '/');
  const range = i => days[i].replaceAll('-', '.') + ' – ' + md(days[i + period - 1]).replace('/', '.');
  const whole = new Intl.NumberFormat('zh-CN');
  const decimals = new Intl.NumberFormat('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const money = value => value == null ? '—' : decimals.format(value / 100);
  const sign = value => value > 0 ? '+' : value < 0 ? '−' : '';
  const color = value => value > 0 ? 'up' : value < 0 ? 'down' : '';
  const deltaMoney = cents => sign(cents) + money(Math.abs(cents)) + ' 元';

  // Both operands are nonnegative integers. Compare the remainder to half the divisor.
  function rounded(n, d) {
    return Math.floor(n / d) + Number((n % d) * 2 >= d);
  }
  function percent(value, base, signed = true) {
    if (!base) return '—';
    const units = rounded(Math.abs(value) * 10000, base);
    return (signed && units ? sign(value) : '') + decimals.format(units / 100) + '%';
  }

  // Keep the eight original columns and original order for the independent export.
  const calendar = new Map(days.map(day => [day, []]));
  for (const [id, date, region, category, product, count, unit, unitCost] of rows) {
    const qty = Number(count), sales = qty * Number(unit), cost = qty * Number(unitCost);
    calendar.get(date).push({id, date, region, category, product, qty, sales, cost, profit: sales - cost});
  }
  for (const list of calendar.values()) list.sort((a, b) => b.id.localeCompare(a.id));

  $('export').onclick = () => {
    const csv = [fields.join(','), ...rows.map(row => row.join(','))].join('\r\n') + '\r\n';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], {type: 'text/csv;charset=utf-8'}));
    link.download = `商流_合成订单_${days[0]}_${days.at(-1)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  $('source').textContent = `合成订单 ${whole.format(rows.length)} 笔`;
  $('range').textContent = `合成样本 · ${days[0]} 至 ${days.at(-1)}`;
  for (let i = dayCount - period; i >= period; i -= period) {
    const latest = i === dayCount - period;
    $('period').add(new Option(range(i), days[i], latest, latest));
  }
  for (const name of regions) $('region').add(new Option(name, name));
  for (const [category, names] of Object.entries(catalog)) {
    const group = document.createElement('optgroup');
    group.label = category;
    group.append(new Option('全部' + category, category));
    for (const name of names) group.append(new Option(name, name));
    $('product').append(group);
  }

  function totals(list) {
    let sales = 0, profit = 0;
    for (const order of list) {
      sales += order.sales;
      profit += order.profit;
    }
    return {rows: list, sales, profit, count: list.length, average: list.length ? rounded(sales, list.length) : null};
  }
  let series, current, selected, driver, page;
  let dimension = 'product';
  let view = 'all';

  function render(keepDay = false) {
    const begin = days.indexOf($('period').value);
    const region = $('region').value, item = $('product').value;
    function bucket(index) {
      const date = days[index];
      const filtered = calendar.get(date).filter(r => (!region || r.region === region) &&
        (!item || item === r.product || item === r.category));
      return {date, ...totals(filtered)};
    }
    series = Array.from({length: period}, (_, i) => {
      const a = bucket(begin + i), b = bucket(begin + i - period);
      const diff = a.sales - b.sales;
      return {a, b, diff, alert: b.sales > 0 && 2 * Math.abs(diff) >= b.sales};
    });
    // Walk backwards by date, preserving the descending ID order inside each day.
    const aggregate = key => {
      const list = [];
      for (let i = period - 1; i >= 0; i--) list.push(...series[i][key].rows);
      return totals(list);
    };
    current = aggregate('a');
    const old = aggregate('b');
    $('scope').textContent = `本期 ${current.count} 笔　对照 ${range(begin - period)}（${old.count} 笔）`;
    $('empty').hidden = current.count !== 0;
    for (const key of ['sales', 'profit', 'average']) {
      $(key).textContent = money(current[key]);
      $('old' + key[0].toUpperCase() + key.slice(1)).textContent = '上期 ' + money(old[key]);
    }
    const delta = current.sales - old.sales;
    $('growth').textContent = percent(delta, old.sales);
    $('growth').className = old.sales ? color(delta) : '';
    $('delta').textContent = old.sales ? '差额 ' + deltaMoney(delta) : '上期为零，不计算';
    const flags = $('alerts');
    flags.replaceChildren();
    series.forEach(({a, b, diff, alert}, i) => {
      if (!alert) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.day = i;
      button.innerHTML = `${md(a.date)} <b class="${color(diff)}">${percent(diff, b.sales)}</b>`;
      flags.append(button);
    });
    $('alertCount').textContent = `异常 ${flags.childElementCount} 天`;
    drawBars();
    const first = series.findIndex(d => d.alert);
    selectDay(keepDay ? selected : first < 0 ? period - 1 : first, keepDay ? 'day' : 'all');
  }

  function drawPlot() {
    const svg = $('plot'), w = svg.clientWidth, h = svg.clientHeight;
    const peak = Math.max(...series.map(d => Math.max(d.a.sales, d.b.sales)));
    // Four equal intervals in yuan; even a wholly empty view keeps a usable axis.
    const rough = Math.max(1, peak / 400);
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * magnitude >= rough) * magnitude;
    const left = Math.max(54, whole.format(4 * step).length * 7.5 + 12);
    const bottom = h - 29, right = w - 22, dx = (right - left) / (period - 1);
    const x = i => left + i * dx, y = cents => bottom - cents * (bottom - 37) / (400 * step);
    const points = key => series.map((d, i) => `${x(i)},${y(d[key].sales)}`).join(' ');
    const line = points('a'), at = x(selected), today = series[selected].a;
    let art = `<rect x="${at - dx * .36}" y="29" width="${dx * .72}" height="${bottom - 29}" rx="3" fill="var(--wash)"/>`;
    for (let i = 0; i <= 4; i++) {
      const yy = y(100 * step * i);
      art += `<path d="M${left} ${yy}H${right}" stroke="var(--line)"/>
        <text x="${left - 9}" y="${yy + 4}" text-anchor="end">${whole.format(i * step)}</text>`;
    }
    art += `<polygon points="${left},${bottom} ${line} ${right},${bottom}" fill="var(--green)" opacity=".055"/>
      <polyline points="${points('b')}" stroke="var(--prior)" stroke-dasharray="5 5" stroke-width="2" fill="none"/>
      <polyline points="${line}" stroke="var(--green)" stroke-width="2.8" stroke-linejoin="round" fill="none"/>
      <path d="M${at} 26V${bottom}" stroke="var(--green)" stroke-dasharray="2 4"/>`;
    series.forEach(({a, b, alert}, i) => {
      const xx = x(i), yy = y(a.sales);
      if (alert) art += `<circle class="anomaly" cx="${xx}" cy="${yy}" r="7" stroke="var(--rust)" stroke-width="2" fill="var(--paper)"/>`;
      if (i === selected) art += `<circle cx="${xx}" cy="${y(b.sales)}" r="4.5" stroke="var(--prior)" stroke-width="2" fill="white"/>`;
      art += `<circle cx="${xx}" cy="${yy}" r="${i === selected ? 4 : 3}" stroke="var(--green)" stroke-width="1.7" fill="${i === selected ? 'var(--green)' : 'white'}"/>`;
    });
    const label = `${md(today.date)} · ${money(today.sales)}`;
    const half = Math.max(66, label.length * 3.9 + 6), labelX = Math.min(w - half, Math.max(half, at));
    art += `<rect x="${labelX - half}" y="1" width="${2 * half}" height="23" rx="5" fill="var(--ink)"/>
      <text x="${labelX}" y="17" text-anchor="middle" fill="white">${label}</text>`;
    // The plot has one target per day. The date band has fewer, wider targets on narrow screens.
    const tickWidth = Math.max(42, dx), band = bottom + 9;
    series.forEach(({a}, i) => {
      const xx = x(i);
      art += `<g data-day="${i}"><title>${md(a.date)} · ${money(a.sales)} 元</title>
        <rect class="hit" x="${xx - dx / 2}" y="26" width="${dx}" height="${band - 26}"/>`;
      if (dx >= 42 || [0, 3, 6, 9, 13].includes(i)) {
        art += `<text x="${xx}" y="${bottom + 22}" text-anchor="middle">${md(a.date)}</text>
          <rect class="hit" x="${xx - tickWidth / 2}" y="${band}" width="${tickWidth}" height="${h - band}"/>`;
      }
      art += '</g>';
    });
    svg.innerHTML = art;
    svg.setAttribute('aria-valuenow', selected + 1);
    svg.setAttribute('aria-valuetext', `${md(today.date)}，销售额 ${money(today.sales)} 元`);
  }

  // A contribution is a monetary difference, including combinations missing on one side.
  function biggestChange({a, b, diff}) {
    if (!diff) return null;
    const groups = new Map();
    function add(order, amount) {
      const {region, product} = order;
      const key = region + '/' + product;
      if (!groups.has(key)) groups.set(key, {region, product, delta: 0});
      groups.get(key).delta += amount;
    }
    for (const r of a.rows) add(r, r.sales);
    for (const r of b.rows) add(r, -r.sales);
    let best = null;
    for (const group of groups.values()) {
      const target = best?.delta ?? 0;
      if (diff > 0 ? group.delta > target : group.delta < target) best = group;
    }
    return best;
  }

  function selectDay(i, nextView = 'day') {
    selected = i;
    const {a, b, diff, alert} = series[i];
    for (const btn of $('alerts').children) btn.setAttribute('aria-pressed', Number(btn.dataset.day) === i);
    $('prevDay').disabled = i === 0;
    $('nextDay').disabled = i === period - 1;
    $('focusDate').textContent = `${Number(a.date.slice(5, 7))} 月 ${Number(a.date.slice(-2))} 日 · 周${'一二三四五六日'[i % 7]}`;
    $('dayGrowth').textContent = percent(diff, b.sales);
    $('dayGrowth').className = b.sales ? color(diff) : '';
    $('dayStatus').textContent = !b.sales ? '上期当日为零，不计算' : alert ? '销售额异常变动' : '销售额变动';
    $('currentDate').textContent = '本期 ' + md(a.date);
    $('baseDate').textContent = '上期 ' + md(b.date);
    const metrics = [['销售额', 'sales'], ['毛利', 'profit'], ['订单数（笔）', 'count'], ['客单价', 'average']];
    $('daily').innerHTML = metrics.map(([label, key]) => {
      const format = key === 'count' ? String : money;
      return `<tr><th scope="row">${label}</th><td>${format(a[key])}</td><td>${format(b[key])}</td></tr>`;
    }).join('');
    driver = biggestChange(series[i]);
    const button = $('driverFilter');
    button.hidden = $('driverAmount').hidden = !driver;
    $('driverLabel').textContent = !driver ? '当日销售额无变化' : diff > 0 ? '增额最大' : '减额最大';
    if (driver) {
      $('driverAmount').textContent = deltaMoney(driver.delta);
      $('driverAmount').className = color(driver.delta);
      button.disabled = $('region').value === driver.region && $('product').value === driver.product;
      const text = driver.region + ' · ' + driver.product;
      button.innerHTML = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><use href="#filter"/></svg>${text}`;
      button.setAttribute('aria-label', (button.disabled ? '已筛选：' : '按组合筛选：') + text);
    }
    drawPlot();
    view = nextView;
    showPage(0);
  }

  function drawBars() {
    const grouped = new Map();
    for (const row of current.rows) {
      const group = row[dimension];
      grouped.set(group, (grouped.get(group) || 0) + row.sales);
    }
    $('bars').innerHTML = [...grouped].sort((a, b) => b[1] - a[1]).map(([name, value]) => {
      const width = current.sales ? 100 * value / current.sales : 0;
      return `<div><div class="pair"><b>${name}</b><span>${money(value)} <small>${percent(value, current.sales, false)}</small></span></div>
        <span class="track"><span style="width:${width}%"></span></span></div>`;
    }).join('') || '<p class="note">没有符合条件的订单</p>';
    for (const btn of $('dimension').children) btn.setAttribute('aria-pressed', btn.dataset.by === dimension);
  }

  function showPage(index) {
    page = index;
    const day = series[selected].a;
    const list = view === 'all' ? current.rows : day.rows;
    const pages = Math.ceil(list.length / pageSize);
    $('view').firstElementChild.textContent = `本期 ${current.count} 笔`;
    $('view').lastElementChild.textContent = `${md(day.date)} ${day.count} 笔`;
    for (const btn of $('view').children) btn.setAttribute('aria-pressed', btn.dataset.view === view);
    $('prevPage').disabled = page === 0;
    $('nextPage').disabled = page + 1 >= pages;
    $('page').textContent = pages ? `${page + 1} / ${pages}` : '0 / 0';
    let html = '';
    for (let j = page * pageSize; j < Math.min(list.length, (page + 1) * pageSize); j++) {
      const r = list[j];
      html += `<tr><td>${r.id}<span class="compact">${md(r.date)}</span></td><td>${md(r.date)}</td><td>${r.region}</td>
        <td>${r.product}<span class="compact">${r.qty} 件 · ${r.region}</span></td><td>${r.qty}</td>
        <td>${money(r.sales)}<span class="compact">${money(r.cost)}</span></td><td>${money(r.cost)}</td><td>${money(r.profit)}</td></tr>`;
    }
    $('orders').tBodies[0].innerHTML = html || '<tr><td class="none" colspan="8">没有符合条件的订单</td></tr>';
  }

  $('filters').onchange = () => render();
  $('resetFilters').onclick = () => {
    $('filters').reset();
    dimension = 'product';
    render();
  };
  $('driverFilter').onclick = () => {
    $('region').value = driver.region;
    $('product').value = driver.product;
    render(true);
  };
  $('plot').onclick = $('alerts').onclick = event => {
    const target = event.target.closest('[data-day]');
    if (target) selectDay(Number(target.dataset.day));
  };
  $('plot').onkeydown = event => {
    const dest = {ArrowLeft: selected - 1, ArrowRight: selected + 1, Home: 0, End: period - 1}[event.key];
    if (dest != null) {
      event.preventDefault();
      selectDay(Math.max(0, Math.min(dest, period - 1)));
    }
  };
  $('prevDay').onclick = () => selectDay(selected - 1);
  $('nextDay').onclick = () => selectDay(selected + 1);
  $('dimension').onclick = event => {
    if (event.target.dataset.by) {
      dimension = event.target.dataset.by;
      drawBars();
    }
  };
  $('view').onclick = event => {
    if (event.target.dataset.view) {
      view = event.target.dataset.view;
      showPage(0);
    }
  };
  $('prevPage').onclick = () => showPage(page - 1);
  $('nextPage').onclick = () => showPage(page + 1);
  render();
  new ResizeObserver(drawPlot).observe($('plot'));
})();
