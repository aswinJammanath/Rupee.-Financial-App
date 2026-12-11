'use strict';

const {overview, drawChart, resetOverviewCategoryFilters} = (() => {
 const periods = [['day','Day'],['week','Week'],['month','Month'],['custom','Custom']];
 const firstDate = '0001-01-01';
 const lastDate = '9999-12-31';
 const dayMs = 86400000;
 const expenseColor = '#c4c2fa';
 const spendingColors = ['var(--accent)','#8b81ef','#4bbcaf','#f0ae63','#ed8caf','#a9b6d0'];
 const dayFormat = new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'UTC'});
 const monthFormat = new Intl.DateTimeFormat('en-IN',{month:'short',year:'2-digit',timeZone:'UTC'});
 const payoffFormat = new Intl.DateTimeFormat('en-IN',{month:'short',year:'numeric',timeZone:'UTC'});
 const compactNumber = new Intl.NumberFormat('en-IN',{notation:'compact',maximumFractionDigits:1});
 const formatDay = value => dayFormat.format(toDate(value));
 const formatMonth = value => monthFormat.format(toDate(value));
 const collapsedKey = 'rupee-overview-sections-v1';
 let selectedPeriod = 'month';
 let selectedDate;
 let customRange;
 let categoryMenuOpen = false;
 let chartBuckets = [];
 let chartLayout = null;
 let hoveredIndex = -1;
 let drillCategory = null;
 let showAllInline = false;
 let customProjectionSavingsPaise = null;
 let categoryQuery = '';
 let overviewQuery = '';
 let overviewSearchTimer;
 const excluded = new Set();
 const collapsedSections = loadCollapsed();

 function loadCollapsed() {
  try {
   const saved = JSON.parse(localStorage.getItem(collapsedKey));
   return saved && typeof saved === 'object' ? saved : {};
  } catch { return {}; }
 }

 function saveCollapsed() {
  try { localStorage.setItem(collapsedKey, JSON.stringify(collapsedSections)); } catch {}
 }

 function toDate(value) {
  return new Date(value+'T00:00:00Z');
 }

 function dateString(date) {
  if (date.getUTCFullYear()<1) return firstDate;
  if (date.getUTCFullYear()>9999) return lastDate;
  return date.toISOString().slice(0,10);
 }

 function shiftDate(value,days) {
  return dateString(new Date(toDate(value).valueOf()+days*dayMs));
 }

 function shiftMonth(value,months) {
  const date = toDate(value.slice(0,7)+'-01');
  date.setUTCMonth(date.getUTCMonth()+months);
  return date;
 }

 function dateRange() {
  const date = selectedDate || indiaDate();
  if (selectedPeriod==='custom' && customRange) return customRange;
  if (selectedPeriod==='day') return {from:date,to:date};
  if (selectedPeriod==='week') {
   const sinceMonday = (toDate(date).getUTCDay()+6)%7;
   return {from:shiftDate(date,-sinceMonday),to:shiftDate(date,6-sinceMonday)};
  }
  const monthEnd = shiftMonth(date,1);
  monthEnd.setUTCDate(0);
  return {from:date.slice(0,7)+'-01',to:dateString(monthEnd)};
 }

 function categoryKey(transaction,categoryIds) {
  if (transaction.type === 'transfer') return 'transfer';
  const id = transaction.category;
  return categoryIds.has(id) ? 'category:'+id : 'uncategorised';
 }

 function filterChoices() {
  const choices = state.categories.map(category=>({
   value:'category:'+category.id,
   label:category.name,
   type:category.type
  }));
  const categoryIds = new Set(state.categories.map(category=>category.id));
  if (state.transactions.some(transaction=>categoryKey(transaction,categoryIds)==='uncategorised')) {
   choices.push({value:'uncategorised',label:'Uncategorised',type:'other'});
  }
  choices.push({value:'transfer',label:'Transfers',type:'other'});
  return choices;
 }

 function categorySummary(choices) {
  const selected = choices.filter(choice=>!excluded.has(choice.value)).length;
  return selected===choices.length ? 'All categories' : selected+' of '+choices.length+' selected';
 }

 function visibleCategoryChoices(choices) {
  const needle = categoryQuery.trim().toLowerCase();
  if (!needle) return choices;
  return choices.filter(choice => choice.label.toLowerCase().includes(needle));
 }

 function categoryGroupsMarkup(choices) {
  const groups = [['expense','Expenses'],['income','Income'],['other','Other']];
  const filtered = visibleCategoryChoices(choices);
  const markup = groups.map(([type,label])=>{
   const group = filtered.filter(choice=>choice.type===type);
   if (!group.length) return '';
   return `<fieldset><legend>${label}</legend>${group.map(choice=>
    `<label><input type="checkbox" data-overview-category value="${escape(choice.value)}" ${excluded.has(choice.value)?'':'checked'}>${escape(choice.label)}</label>`
   ).join('')}</fieldset>`;
  }).join('');
  return markup || '<small class="empty-inline">No matching categories.</small>';
 }

 function categoryFilters() {
  const choices = filterChoices();
  return `<details id="overview-categories" class="overview-categories" ${categoryMenuOpen?'open':''}>
   <summary>Categories <span id="overview-category-summary">${categorySummary(choices)}</span></summary>
   <div class="overview-category-body">
    <div class="overview-category-sticky">
     <div class="search-wrap">
      <input type="search" id="overview-category-search" aria-label="Search categories" placeholder="Search categories..." value="${escape(categoryQuery)}">
      <button type="button" class="search-clear" data-overview-clear-category-search aria-label="Clear category search" ${categoryQuery ? '' : 'hidden'}>×</button>
     </div>
     <div class="overview-category-actions">
      <button type="button" class="text-button" data-overview-categories="all">Select all</button>
      <button type="button" class="text-button" data-overview-categories="none">Clear all</button>
     </div>
    </div>
    <div class="overview-category-groups" id="overview-category-groups">
     ${categoryGroupsMarkup(choices)}
    </div>
   </div>
  </details>`;
 }

 function periodPicker() {
  const date = selectedDate || indiaDate();
  if (selectedPeriod==='custom') {
   const {from,to} = dateRange();
   return `<form id="overview-custom" class="overview-date-fields">
    <label>From<input type="date" name="from" value="${from}" min="${firstDate}" max="${lastDate}" required></label>
    <label>To<input type="date" name="to" value="${to}" min="${firstDate}" max="${lastDate}" required></label>
    <button type="submit" class="button">Apply dates</button>
    <p id="overview-date-error" class="form-error" role="alert"></p>
   </form>`;
  }
  const isMonth = selectedPeriod==='month';
  const label = {day:'Date',week:'Week containing',month:'Month'}[selectedPeriod];
  return `<label class="overview-date-label">${label} <input id="overview-date" type="${isMonth?'month':'date'}"
   value="${isMonth?date.slice(0,7):date}" min="${isMonth?'0001-01':firstDate}" max="${isMonth?'9999-12':lastDate}" required></label>`;
 }

 function rangeLabel({from,to}) {
  return from===to ? displayDate(from) : displayDate(from)+' – '+displayDate(to);
 }

 function formatPercent(value) {
  return Number(value.toFixed(1)) + '%';
 }

 function allMonthBuckets(categoryIds) {
  const included = state.transactions.filter(entry =>
   entry.type !== 'transfer' && !excluded.has(categoryKey(entry, categoryIds))
  );
  if (!included.length) return [];

  let minMonth = included[0].date.slice(0, 7);
  let maxMonth = minMonth;
  for (const entry of included) {
   const month = entry.date.slice(0, 7);
   if (month < minMonth) minMonth = month;
   if (month > maxMonth) maxMonth = month;
  }

  const buckets = [];
  const byMonth = new Map();
  let cursor = minMonth + '-01';
  while (true) {
   const month = cursor.slice(0, 7);
   const nextMonthDate = shiftMonth(cursor, 1);
   const monthEndDate = new Date(nextMonthDate.valueOf() - dayMs);
   const bucket = {
    month,
    start: cursor,
    end: dateString(monthEndDate),
    label: formatMonth(cursor),
    income: 0,
    expense: 0
   };
   buckets.push(bucket);
   byMonth.set(month, bucket);
   if (month === maxMonth) break;
   cursor = dateString(nextMonthDate);
  }

  for (const entry of included) {
   const bucket = byMonth.get(entry.date.slice(0, 7));
   if (bucket) bucket[entry.type] += entry.amount;
  }

  return buckets;
 }

 function pastAnalytics(buckets) {
  const active = buckets.filter(bucket => bucket.income > 0 || bucket.expense > 0);
  const count = active.length;
  const totalIncome = active.reduce((acc, bucket) => acc + bucket.income, 0);
  const totalExpense = active.reduce((acc, bucket) => acc + bucket.expense, 0);
  const avgIncome = count ? Math.round(totalIncome / count) : 0;
  const avgExpense = count ? Math.round(totalExpense / count) : 0;
  const avgSavings = avgIncome - avgExpense;
  const savingsRate = totalIncome > 0 ? ((totalIncome - totalExpense) / totalIncome) * 100 : 0;
  const spanLabel = buckets.length
   ? (buckets.length === 1 ? buckets[0].label : `${buckets[0].label} – ${buckets[buckets.length - 1].label} (${buckets.length} months)`)
   : 'No recorded months';
  return { count, avgIncome, avgExpense, avgSavings, savingsRate, spanLabel };
 }

 function chartMarkup(buckets) {
  if (!buckets.some(bucket=>bucket.income || bucket.expense)) {
   return '<div class="chart chart-empty">No income or expenses recorded yet.</div>';
  }
  const label = buckets.map(({start,end,income,expense})=>
   rangeLabel({from:start,to:end})+' income '+money(income)+', expenses '+money(expense)
  ).join('. ');
  return `<div class="chart-stage" id="overview-cash-stage"><div class="chart-scroll" id="overview-cash-scroll"><canvas class="chart" id="overview-cash-chart" role="img" aria-label="${escape(label)}"></canvas></div><div class="chart-tooltip" id="overview-cash-tooltip" hidden></div></div>`;
 }

 function drawChart(preserveScroll) {
  const preserve = preserveScroll === true;
  const canvas = document.querySelector('#overview-cash-chart');
  if (!canvas || !chartBuckets.length) {
   chartLayout = null;
   return;
  }
  const scrollEl = document.querySelector('#overview-cash-scroll');
  const rect = canvas.getBoundingClientRect();
  const containerWidth = scrollEl?.clientWidth || rect.width || 600;
  const height = rect.height || 210;
  const ratio = window.devicePixelRatio || 1;
  const max = Math.max(...chartBuckets.map(bucket=>Math.max(bucket.income,bucket.expense)));
  const idealStep = Math.max(1,max/4);
  const magnitude = 10**Math.floor(Math.log10(idealStep));
  const step = ([1,2,5,10].find(value=>value>=idealStep/magnitude))*magnitude;
  const axisLabel = value => value>=100000 ? '₹'+compactNumber.format(value/100) : money(value);
  const font = getComputedStyle(document.documentElement).getPropertyValue('--font');

  const ctx = canvas.getContext('2d');
  ctx.font = '11px '+font;
  const left = Math.ceil(ctx.measureText(axisLabel(4*step)).width)+12;
  const minSlotWidth = 68;
  const width = Math.max(containerWidth, left + chartBuckets.length * minSlotWidth);
  canvas.style.width = width + 'px';
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.font = '11px '+font;

  const right = width-4;
  const top = 12;
  const bottom = height-25;
  const spacing = (right-left)/chartBuckets.length;
  if (spacing<=0) {
   chartLayout = null;
   return;
  }
  chartLayout = { left, right, top, bottom, spacing, width, height };
  ctx.textBaseline = 'middle';
  for (let tick=0;tick<=4;tick++) {
   const y = bottom-(bottom-top)*tick/4;
   ctx.strokeStyle='#e9ebf4';
   ctx.setLineDash(tick?[3,4]:[]);
   ctx.beginPath();
   ctx.moveTo(left,y);
   ctx.lineTo(right,y);
   ctx.stroke();
   ctx.fillStyle='#687189';
   ctx.textAlign='right';
   ctx.fillText(axisLabel(tick*step),left-8,y);
  }
  for (const [index,bucket] of chartBuckets.entries()) {
   if (index === hoveredIndex) {
    ctx.fillStyle='rgba(73, 66, 223, 0.06)';
    ctx.fillRect(left + spacing * index + 2, top, Math.max(1, spacing - 4), bottom - top);
   }
   const center = left+spacing*(index+.5);
   const gap = Math.min(2,spacing*.1);
   const bar = Math.min(22,spacing*.32);
   const columns = [
    [bucket.income,center-bar-gap,state.appearance.accent],
    [bucket.expense,center+gap,expenseColor]
   ];
   for (const [value,x,color] of columns) {
    if (!value) continue;
    const barHeight = Math.max(1,(bottom-top)*value/(4*step));
    ctx.fillStyle=color;
    ctx.beginPath();
    ctx.roundRect(x,bottom-barHeight,bar,barHeight,[4,4,0,0]);
    ctx.fill();
   }
   ctx.textAlign='center';
   ctx.fillStyle='#687189';
   ctx.fillText(bucket.label,center,bottom+15,Math.max(40,spacing-6));
  }
  if (!preserve && scrollEl && width > containerWidth) {
   scrollEl.scrollLeft = scrollEl.scrollWidth;
  }
 }

 function showChartTooltip(index, clientX, clientY) {
  const stage = document.querySelector('#overview-cash-stage');
  const canvas = document.querySelector('#overview-cash-chart');
  const tooltip = document.querySelector('#overview-cash-tooltip');
  const bucket = chartBuckets[index];
  if (!stage || !canvas || !tooltip || !bucket || !chartLayout) return;

  const net = bucket.income - bucket.expense;
  const netTone = net >= 0 ? 'var(--green)' : 'var(--red)';
  const netText = net > 0 ? `+${money(net)}` : money(net);
  tooltip.innerHTML = `<strong class="chart-tooltip-title">${escape(bucket.label)}</strong>
   <div class="chart-tooltip-row"><span>Income</span><b>${money(bucket.income)}</b></div>
   <div class="chart-tooltip-row"><span>Expenses</span><b>${money(bucket.expense)}</b></div>
   <div class="chart-tooltip-row"><span>Net Savings</span><b style="color:${netTone}">${netText}</b></div>`;
  tooltip.hidden = false;

  const stageRect = stage.getBoundingClientRect();
  const canvasRect = canvas.getBoundingClientRect();
  const margin = 8;
  const tipWidth = tooltip.offsetWidth || 180;
  const tipHeight = tooltip.offsetHeight || 96;
  const stageWidth = stage.clientWidth || stageRect.width || 600;
  const stageHeight = stage.clientHeight || stageRect.height || 210;

  const colCenterX = (canvasRect.left - stageRect.left) + chartLayout.left + (index + 0.5) * chartLayout.spacing;
  const rawLeft = colCenterX - tipWidth / 2;
  const clampedLeft = Math.max(margin, Math.min(stageWidth - tipWidth - margin, rawLeft));

  const cursorY = Number.isFinite(clientY) ? (clientY - stageRect.top) : chartLayout.top + 20;
  const rawTop = cursorY - tipHeight - 12;
  const clampedTop = rawTop >= margin
   ? Math.min(stageHeight - tipHeight - margin, rawTop)
   : Math.max(margin, Math.min(stageHeight - tipHeight - margin, cursorY + 14));

  tooltip.style.left = Math.round(clampedLeft) + 'px';
  tooltip.style.top = Math.round(clampedTop) + 'px';
 }

 function hideChartTooltip() {
  const tooltip = document.querySelector('#overview-cash-tooltip');
  if (tooltip) tooltip.hidden = true;
  if (hoveredIndex !== -1) {
   hoveredIndex = -1;
   drawChart(true);
  }
 }

 function breakdownChart(entries, type, total, categoryIds) {
  const byCategory = new Map();
  for (const entry of entries) {
   if (entry.type !== type) continue;
   const id = categoryIds.has(entry.category) ? entry.category : 'uncategorised';
   byCategory.set(id, (byCategory.get(id) || 0) + entry.amount);
  }
  let groups = [...byCategory].sort((a,b)=>b[1]-a[1]).map(([id,amount])=>({
   key: id,
   ids: [id],
   label: id === 'uncategorised' ? 'Uncategorised' : categoryName(id),
   amount
  }));
  if (groups.length > 6) {
   const rest = groups.slice(5);
   groups = [
    ...groups.slice(0,5),
    {
     key: '__other__',
     ids: rest.flatMap(item => item.ids),
     label: 'Other',
     amount: rest.reduce((acc, item) => acc + item.amount, 0)
    }
   ];
  }
  let start = 0;
  const stops = groups.map(({amount}, index) => {
   const next = start + (total > 0 ? (amount / total) * 100 : 0);
   const stop = `${spendingColors[index]} ${start}% ${next}%`;
   start = next;
   return stop;
  });
  const centerLabel = type === 'expense' ? 'Total spent' : 'Total income';
  const emptyText = type === 'expense' ? 'No expenses in this period.' : 'No income in this period.';
  const legend = groups.map(({key, ids, label, amount}, index) => {
   const active = drillCategory?.type === type && drillCategory?.key === key;
   const pct = total > 0 ? Math.round((amount / total) * 100) : 0;
   return `<button type="button" class="category-line category-btn" data-overview-drill-type="${type}" data-overview-drill-key="${escape(key)}" data-overview-drill-ids="${escape(ids.join(','))}" data-overview-drill-label="${escape(label)}" aria-pressed="${active}">
    <span><i class="dot" style="background:${spendingColors[index]}"></i>${escape(label)}</span>
    <span class="category-line-values"><strong>${money(amount)}</strong><small>${pct}%</small></span>
   </button>`;
  }).join('') || `<small>${emptyText}</small>`;

  return `<div class="spending"><div class="donut" style="background:${total?'conic-gradient('+stops.join(',')+')':'#eef0f6'}"><div class="donut-center"><strong>${money(total)}</strong><small>${centerLabel}</small></div></div><div class="category-legend">${legend}</div></div>`;
 }

 function creditCardChart(card) {
  const {account, limit, used, available, utilization} = card;
  const ringUsed = Math.min(100, Math.max(0, utilization));
  const usedColor = '#ed8caf';
  const availableColor = '#4bbcaf';
  const background = limit > 0
   ? `conic-gradient(${usedColor} 0% ${ringUsed}%, ${availableColor} ${ringUsed}% 100%)`
   : (used > 0 ? usedColor : '#eef0f6');
  const utilText = limit > 0 ? formatPercent(utilization) : (used > 0 ? '100%' : '0%');
  return `<article class="panel">
   <div class="panel-head"><div><h2>${escape(account.name)}</h2><p>${limit > 0 ? `Credit limit ${money(limit)}` : 'No credit limit set'}</p></div></div>
   <div class="spending">
    <div class="donut" role="img" aria-label="${escape(`${account.name}: ${utilText} utilized, ${money(used)} used, ${money(available)} available`)}" style="background:${background}"><div class="donut-center"><strong>${utilText}</strong><small>Utilized</small></div></div>
    <div class="category-legend">
     <div class="category-line"><span><i class="dot" style="background:${usedColor}"></i>Amount used</span><strong>${money(used)}</strong></div>
     <div class="category-line"><span><i class="dot" style="background:${availableColor}"></i>Available credit</span><strong>${money(available)}</strong></div>
     <div class="category-line"><span>Credit limit</span><strong>${limit > 0 ? money(limit) : 'Not set'}</strong></div>
    </div>
   </div>
  </article>`;
 }

 function creditCardsSection(cards) {
  if (!cards.length) return '';
  return `<div style="margin-bottom:15px"><div class="manage-grid">${cards.map(creditCardChart).join('')}</div></div>`;
 }

 function inlineTransactionsParts(entries, range, categoryIds) {
  const drilled = drillCategory
   ? entries.filter(entry => {
      if (entry.type !== drillCategory.type) return false;
      const id = categoryIds.has(entry.category) ? entry.category : 'uncategorised';
      return drillCategory.ids.includes(id);
     })
   : entries;
  const searched = drilled.filter(entry => matchesTransactionQuery(entry, overviewQuery));
  const ordered = latest(searched);
  const hasSearch = Boolean(overviewQuery.trim());
  const expanded = Boolean(drillCategory) || showAllInline || hasSearch;
  const visible = expanded ? ordered : ordered.slice(0, 5);
  const countText = `${ordered.length} ${ordered.length === 1 ? 'transaction' : 'transactions'}`;
  const title = drillCategory
   ? `${escape(drillCategory.label)} transactions`
   : (showAllInline ? 'All transactions in period' : 'Recent transactions');
  const action = drillCategory
   ? `<button type="button" class="text-button" data-overview-clear-drill>Show all categories</button>`
   : (!hasSearch && ordered.length > 5
      ? `<button type="button" class="text-button" data-overview-toggle-all>${showAllInline ? 'Show recent (5)' : `View all (${ordered.length})`} ${icon('chevron')}</button>`
      : '');
  const drillTotal = searched.reduce((acc, entry) => acc + entry.amount, 0);
  const filterBar = drillCategory
   ? `<div class="inline-filter-bar"><span class="inline-filter-pill">${drillCategory.type === 'income' ? 'Income' : 'Expense'}: ${escape(drillCategory.label)} · ${money(drillTotal)}</span><button type="button" class="text-button" data-overview-clear-drill>Clear filter</button></div>`
   : '';
  return {
   title,
   subtitle: `${rangeLabel(range)} · ${countText}`,
   action,
   filterBar,
   matchText: matchCountText(searched.length, drilled.length),
   tableHtml: table(visible)
  };
 }

 function inlineTransactionsSection(entries, range, categoryIds) {
  const parts = inlineTransactionsParts(entries, range, categoryIds);
  return `<section class="panel" id="overview-inline-transactions">
   <div class="panel-head"><div><h2 id="overview-inline-title">${parts.title}</h2><p id="overview-inline-subtitle">${parts.subtitle}</p></div><span id="overview-inline-action">${parts.action}</span></div>
   <div class="inline-search-row">
    <div class="search-wrap search-wrap-grow">
     <input type="search" id="overview-transaction-search" aria-label="Search transactions in view" placeholder="Search by category, notes, amount, or account..." value="${escape(overviewQuery)}">
     <button type="button" class="search-clear" data-overview-clear-tx-search aria-label="Clear transaction search" ${overviewQuery ? '' : 'hidden'}>×</button>
    </div>
    <p class="search-count" id="overview-transaction-match-count">${parts.matchText}</p>
   </div>
   <div id="overview-inline-body">${parts.filterBar}${parts.tableHtml}</div>
  </section>`;
 }

 function updateInlineTransactions() {
  const range = dateRange();
  const categoryIds = new Set(state.categories.map(category=>category.id));
  const entries = state.transactions.filter(entry=>
   entry.date>=range.from && entry.date<=range.to && !excluded.has(categoryKey(entry,categoryIds))
  );
  const parts = inlineTransactionsParts(entries, range, categoryIds);
  const titleEl = document.querySelector('#overview-inline-title');
  if (titleEl) titleEl.innerHTML = parts.title;
  const subEl = document.querySelector('#overview-inline-subtitle');
  if (subEl) subEl.textContent = parts.subtitle;
  const actionEl = document.querySelector('#overview-inline-action');
  if (actionEl) actionEl.innerHTML = parts.action;
  const countEl = document.querySelector('#overview-transaction-match-count');
  if (countEl) countEl.textContent = parts.matchText;
  const bodyEl = document.querySelector('#overview-inline-body');
  if (bodyEl) bodyEl.innerHTML = parts.filterBar + parts.tableHtml;
 }

 function projectionCardsMarkup(netWorth, totalOwed, monthlySavingsPaise) {
  const horizons = [3, 6, 12];
  const cards = horizons.map(months => {
   const projected = netWorth + months * monthlySavingsPaise;
   const delta = months * monthlySavingsPaise;
   const deltaLabel = `${delta >= 0 ? '+' : '−'}${money(Math.abs(delta))} vs today`;
   return `<article class="projection-card">
    <small>In ${months} months</small>
    <div class="big-number">${money(projected)}</div>
    <small>${deltaLabel}</small>
   </article>`;
  }).join('');

  let payoffCard = '';
  if (totalOwed > 0) {
   if (monthlySavingsPaise > 0) {
    const months = Math.ceil(totalOwed / monthlySavingsPaise);
    const payoffDate = shiftMonth(indiaDate(), months);
    const payoffLabel = payoffFormat.format(payoffDate);
    payoffCard = `<article class="projection-card">
     <small>Debt-free estimate</small>
     <div class="big-number">~${months} ${months === 1 ? 'mo' : 'mos'}</div>
     <small>Est. ${payoffLabel} · Paying ${money(totalOwed)} at ${money(monthlySavingsPaise)}/mo</small>
    </article>`;
   } else {
    payoffCard = `<article class="projection-card">
     <small>Debt-free estimate</small>
     <div class="big-number">—</div>
     <small>Set positive monthly savings to estimate payoff for ${money(totalOwed)} owed</small>
    </article>`;
   }
  } else {
   payoffCard = `<article class="projection-card">
    <small>Debt status</small>
    <div class="big-number">Debt-free</div>
    <small>₹0 total owed across cards and loans</small>
   </article>`;
  }

  return cards + payoffCard;
 }

 function stageSection(id, eyebrow, title, subtitle, bodyHtml, label) {
  const collapsed = Boolean(collapsedSections[id]);
  return `<section class="overview-stage" aria-label="${escape(label)}">
   <button type="button" class="stage-toggle" data-overview-section="${id}" aria-expanded="${!collapsed}" aria-controls="overview-stage-${id}">
    <div><span class="stage-eyebrow">${eyebrow}</span><h2>${title}</h2><p>${subtitle}</p></div>
    <span class="stage-chevron" aria-hidden="true">▾</span>
   </button>
   <div class="stage-body" id="overview-stage-${id}" data-collapsed="${collapsed}" ${collapsed ? 'inert' : ''}>
    <div class="stage-body-inner">${bodyHtml}</div>
   </div>
  </section>`;
 }

 function futureProjectionSection(netWorth, totalOwed, avgSavings) {
  const activeSavings = customProjectionSavingsPaise !== null ? customProjectionSavingsPaise : avgSavings;
  const rupeesValue = Math.round(activeSavings / 100);
  const sliderBound = Math.max(50000, Math.abs(Math.round(avgSavings / 100)) * 2, Math.abs(rupeesValue) * 2);
  const clampedSlider = Math.max(-sliderBound, Math.min(sliderBound, rupeesValue));
  const body = `<section class="panel" id="overview-future">
   <div class="projection-controls">
    <div class="projection-input-group">
     <label>Monthly net savings (₹)<input type="number" id="projection-monthly-savings" step="100" value="${rupeesValue}"></label>
     <label>Adjust<input type="range" id="projection-savings-slider" min="${-sliderBound}" max="${sliderBound}" step="500" value="${clampedSlider}" aria-label="Adjust monthly net savings"></label>
    </div>
    <button type="button" class="text-button" data-overview-reset-projection>Use historical avg (${money(avgSavings)})</button>
   </div>
   <div class="projection-grid" id="overview-projection-values" data-net-worth="${netWorth}" data-total-owed="${totalOwed}">${projectionCardsMarkup(netWorth, totalOwed, activeSavings)}</div>
  </section>`;
  return stageSection('future', 'FUTURE', 'Net worth &amp; payoff projection', 'Interactive estimate using your monthly net savings', body, 'Future projection');
 }

 function results(range) {
  const categoryIds = new Set(state.categories.map(category=>category.id));
  const entries = state.transactions.filter(entry=>
   entry.date>=range.from && entry.date<=range.to && !excluded.has(categoryKey(entry,categoryIds))
  );
  const {netWorth, totalOwed, cardOwed, loanOwed, cards} = accountSummary();
  const owedSub = cardOwed && loanOwed
   ? `Cards ${money(cardOwed)} · Loans ${money(loanOwed)}`
   : cardOwed ? 'Credit card amount used' : 'Current across all accounts';
  const income = sum(entries,'income'), spending = sum(entries,'expense');
  const periodBalance = income - spending;
  const periodClass = periodBalance > 0 ? 'positive' : periodBalance < 0 ? 'negative' : '';
  const periodFormatted = periodBalance > 0 ? `+${money(periodBalance)}` : periodBalance < 0 ? `-${money(Math.abs(periodBalance))}` : money(0);
  const periodTone = periodBalance > 0 ? 'mint' : periodBalance < 0 ? 'rose' : '';
  const closingNetWorth = accountSummary(range.to).netWorth;

  const allMonths = allMonthBuckets(categoryIds);
  const past = pastAnalytics(allMonths);
  chartBuckets = allMonths;
  hoveredIndex = -1;

  const pastBody = `<div class="overview-past-stats">
    <div class="overview-past-stat"><small>Avg monthly income</small><strong>${money(past.avgIncome)}</strong></div>
    <div class="overview-past-stat"><small>Avg monthly expenses</small><strong>${money(past.avgExpense)}</strong></div>
    <div class="overview-past-stat"><small>Avg monthly net savings</small><strong class="${past.avgSavings >= 0 ? 'income' : 'expense'}">${money(past.avgSavings)}</strong></div>
    <div class="overview-past-stat"><small>Avg savings rate</small><strong>${formatPercent(past.savingsRate)}</strong></div>
   </div>
   <section class="panel"><div class="panel-head"><div><h2>All-month cash flow</h2><p>Monthly totals across your full history · scroll horizontally</p></div><div class="legend"><span><i class="dot" style="background:var(--accent)"></i>Income</span><span><i class="dot" style="background:${expenseColor}"></i>Expenses</span></div></div>${chartMarkup(allMonths)}</section>`;

  const presentBody = `<section class="stats" aria-label="Financial summary">
    ${stat('Net worth',netWorth,'Owned assets minus amount owed','wallet')}
    ${stat('Total owed',totalOwed,owedSub,'card','amber')}
    ${stat('Period income',income,'Selected dates and categories','down','mint')}
    ${stat('Period expenses',spending,'Selected dates and categories','up','rose')}
    ${stat('Period balance',periodBalance,`Closing balance (as of ${displayDate(range.to)}): ${money(closingNetWorth)}`,periodBalance >= 0 ? 'down' : 'up',periodTone,periodClass,periodFormatted)}
   </section>
   ${creditCardsSection(cards)}
   <div class="manage-grid" style="margin-bottom:15px">
    <section class="panel"><div class="panel-head"><div><h2>Expense breakdown</h2><p>Click a category to view transactions inline</p></div></div>${breakdownChart(entries,'expense',spending,categoryIds)}</section>
    <section class="panel"><div class="panel-head"><div><h2>Income breakdown</h2><p>Click a category to view transactions inline</p></div></div>${breakdownChart(entries,'income',income,categoryIds)}</section>
   </div>
   ${inlineTransactionsSection(entries, range, categoryIds)}`;

  return stageSection('past', 'PAST', 'Historical cash flow &amp; savings', past.spanLabel, pastBody, 'Past performance')
   + stageSection('present', 'PRESENT', 'Balances, credit &amp; active period', rangeLabel(range), presentBody, 'Present snapshot')
   + futureProjectionSection(netWorth, totalOwed, past.avgSavings);
 }

 function overview() {
  const range = dateRange();
  return heading('Your money at a glance','Past trends, present balances and future projections.')
   +(state.sample?`<div class="sample"><span>${icon('info')}You’re viewing sample data. Start fresh when you’re ready to add your own.</span><button class="text-button" data-action="clear-demo">Start fresh ${icon('chevron')}</button></div>`:'')
   +`<section class="overview-filters panel" aria-label="Overview filters">
    <div class="overview-period" role="group" aria-label="Date range">
     ${periods.map(([id,label])=>`<button type="button" data-overview-period="${id}" aria-pressed="${id===selectedPeriod}">${label}</button>`).join('')}
    </div>
    ${periodPicker()}
    ${categoryFilters()}
    <p id="overview-range-label" class="overview-range" aria-live="polite">${rangeLabel(range)}</p>
   </section><div id="overview-results">${results(range)}</div>`;
 }

 function refreshResults() {
  const range = dateRange();
  document.querySelector('#overview-range-label').textContent = rangeLabel(range);
  document.querySelector('#overview-category-summary').textContent = categorySummary(filterChoices());
  document.querySelector('#overview-results').innerHTML = results(range);
  drawChart();
 }

 function updateProjectionPreview() {
  const container = document.querySelector('#overview-projection-values');
  if (!container) return;
  const netWorth = Number(container.dataset.netWorth) || 0;
  const totalOwed = Number(container.dataset.totalOwed) || 0;
  const activeSavings = customProjectionSavingsPaise !== null ? customProjectionSavingsPaise : 0;
  container.innerHTML = projectionCardsMarkup(netWorth, totalOwed, activeSavings);
 }

 document.addEventListener('click',event=>{
  const sectionToggle = event.target.closest('[data-overview-section]');
  if (sectionToggle) {
   const id = sectionToggle.dataset.overviewSection;
   const nextCollapsed = !collapsedSections[id];
   collapsedSections[id] = nextCollapsed;
   saveCollapsed();
   sectionToggle.setAttribute('aria-expanded', String(!nextCollapsed));
   const body = document.querySelector(`#overview-stage-${id}`);
   if (body) {
    body.dataset.collapsed = String(nextCollapsed);
    body.inert = nextCollapsed;
   }
   if (id === 'past' && !nextCollapsed) {
    drawChart(true);
   } else if (id === 'past' && nextCollapsed) {
    hideChartTooltip();
   }
   return;
  }

  const period = event.target.closest('[data-overview-period]');
  if (period) {
   const id = period.dataset.overviewPeriod;
   if (id==='custom' && !customRange) customRange=dateRange();
   selectedPeriod=id;
   categoryMenuOpen=document.querySelector('#overview-categories').open;
   render();
   document.querySelector(`[data-overview-period="${id}"]`)?.focus();
   return;
  }

  const drillBtn = event.target.closest('[data-overview-drill-key]');
  if (drillBtn) {
   const type = drillBtn.dataset.overviewDrillType;
   const key = drillBtn.dataset.overviewDrillKey;
   const ids = drillBtn.dataset.overviewDrillIds ? drillBtn.dataset.overviewDrillIds.split(',') : [key];
   const label = drillBtn.dataset.overviewDrillLabel;
   if (drillCategory && drillCategory.type === type && drillCategory.key === key) {
    drillCategory = null;
   } else {
    drillCategory = { type, key, ids, label };
   }
   refreshResults();
   document.querySelector('#overview-inline-transactions')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
   return;
  }

  if (event.target.closest('[data-overview-clear-drill]')) {
   drillCategory = null;
   refreshResults();
   return;
  }

  if (event.target.closest('[data-overview-toggle-all]')) {
   showAllInline = !showAllInline;
   refreshResults();
   return;
  }

  if (event.target.closest('[data-overview-reset-projection]')) {
   customProjectionSavingsPaise = null;
   refreshResults();
   return;
  }

  if (event.target.closest('[data-overview-clear-category-search]')) {
   categoryQuery = '';
   const inputEl = document.querySelector('#overview-category-search');
   if (inputEl) {
    inputEl.value = '';
    inputEl.focus();
   }
   const clr = document.querySelector('[data-overview-clear-category-search]');
   if (clr) clr.hidden = true;
   const groupsEl = document.querySelector('#overview-category-groups');
   if (groupsEl) groupsEl.innerHTML = categoryGroupsMarkup(filterChoices());
   return;
  }

  if (event.target.closest('[data-overview-clear-tx-search]')) {
   clearTimeout(overviewSearchTimer);
   overviewQuery = '';
   const inputEl = document.querySelector('#overview-transaction-search');
   if (inputEl) {
    inputEl.value = '';
    inputEl.focus();
   }
   const clr = document.querySelector('[data-overview-clear-tx-search]');
   if (clr) clr.hidden = true;
   updateInlineTransactions();
   return;
  }

  const action = event.target.closest('[data-overview-categories]');
  if (!action) return;
  const checked = action.dataset.overviewCategories==='all';
  const visible = visibleCategoryChoices(filterChoices());
  const visibleSet = new Set(visible.map(choice => choice.value));
  for (const choice of visible) {
   if (checked) excluded.delete(choice.value);
   else excluded.add(choice.value);
  }
  for (const checkbox of document.querySelectorAll('[data-overview-category]')) {
   if (visibleSet.has(checkbox.value)) checkbox.checked = checked;
  }
  refreshResults();
 });

 document.addEventListener('change',event=>{
  const field = event.target;
  if (field.id==='overview-date' && field.checkValidity()) {
   selectedDate=field.value+(selectedPeriod==='month'?'-01':'');
   refreshResults();
  } else if (field.matches('[data-overview-category]')) {
   if (field.checked) excluded.delete(field.value);
   else excluded.add(field.value);
   refreshResults();
  }
 });

 document.addEventListener('input',event=>{
  const field = event.target;
  if (field.id === 'overview-category-search') {
   categoryQuery = field.value;
   const clr = document.querySelector('[data-overview-clear-category-search]');
   if (clr) clr.hidden = !categoryQuery;
   const groupsEl = document.querySelector('#overview-category-groups');
   if (groupsEl) groupsEl.innerHTML = categoryGroupsMarkup(filterChoices());
   return;
  }
  if (field.id === 'overview-transaction-search') {
   const value = field.value;
   const clr = document.querySelector('[data-overview-clear-tx-search]');
   if (clr) clr.hidden = !value;
   clearTimeout(overviewSearchTimer);
   overviewSearchTimer = setTimeout(() => {
    overviewQuery = value;
    updateInlineTransactions();
   }, 150);
   return;
  }
  if (field.id === 'projection-monthly-savings') {
   const value = Number(field.value);
   if (!Number.isFinite(value)) return;
   customProjectionSavingsPaise = Math.round(value * 100);
   const slider = document.querySelector('#projection-savings-slider');
   if (slider) {
    const min = Number(slider.min), max = Number(slider.max);
    slider.value = String(Math.max(min, Math.min(max, Math.round(value))));
   }
   updateProjectionPreview();
  } else if (field.id === 'projection-savings-slider') {
   const value = Number(field.value);
   if (!Number.isFinite(value)) return;
   customProjectionSavingsPaise = Math.round(value * 100);
   const numInput = document.querySelector('#projection-monthly-savings');
   if (numInput) numInput.value = String(Math.round(value));
   updateProjectionPreview();
  }
 });

 document.addEventListener('submit',event=>{
  if (event.target.id!=='overview-custom') return;
  event.preventDefault();
  const fields = new FormData(event.target);
  const from = fields.get('from'), to = fields.get('to');
  const error = document.querySelector('#overview-date-error');
  if (from>to) {
   error.textContent='The end date must be on or after the start date.';
   return;
  }
  error.textContent='';
  customRange={from,to};
  refreshResults();
 });

 document.addEventListener('toggle',event=>{
  if (event.target.id==='overview-categories' && event.target.isConnected) {
   categoryMenuOpen=event.target.open;
   if (event.target.open) {
    event.target.querySelector('#overview-category-search')?.focus();
   }
  }
 },true);

 document.addEventListener('mousemove',event=>{
  const canvas = event.target?.id === 'overview-cash-chart' ? event.target : null;
  if (!canvas || !chartLayout || !chartBuckets.length) {
   if (hoveredIndex !== -1) hideChartTooltip();
   return;
  }
  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  if (x < chartLayout.left || x > chartLayout.right || y < 0 || y > chartLayout.bottom + 24) {
   hideChartTooltip();
   return;
  }
  const index = Math.floor((x - chartLayout.left) / chartLayout.spacing);
  if (index < 0 || index >= chartBuckets.length) {
   hideChartTooltip();
   return;
  }
  if (hoveredIndex !== index) {
   hoveredIndex = index;
   drawChart(true);
  }
  showChartTooltip(index, event.clientX, event.clientY);
 });

 document.addEventListener('mouseout',event=>{
  if (event.target?.id === 'overview-cash-chart' && !event.relatedTarget?.closest?.('#overview-cash-stage')) {
   hideChartTooltip();
  }
 });

 document.addEventListener('scroll',event=>{
  if (event.target?.id === 'overview-cash-scroll') {
   hideChartTooltip();
  }
 },true);

 function resetOverviewCategoryFilters() {
  excluded.clear();
  categoryMenuOpen=false;
  drillCategory=null;
  showAllInline=false;
  customProjectionSavingsPaise=null;
  categoryQuery='';
  overviewQuery='';
  clearTimeout(overviewSearchTimer);
 }

 return {overview,drawChart,resetOverviewCategoryFilters};
})();
