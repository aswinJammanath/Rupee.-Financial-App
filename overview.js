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
 const compactNumber = new Intl.NumberFormat('en-IN',{notation:'compact',maximumFractionDigits:1});
 const formatDay = value => dayFormat.format(toDate(value));
 const formatMonth = value => monthFormat.format(toDate(value));
 let selectedPeriod = 'month';
 let selectedDate;
 let customRange;
 let categoryMenuOpen = false;
 let chartBuckets = [];
 const excluded = new Set();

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

 function categoryFilters() {
  const choices = filterChoices();
  const groups = [['expense','Expenses'],['income','Income'],['other','Other']];
  return `<details id="overview-categories" class="overview-categories" ${categoryMenuOpen?'open':''}>
   <summary>Categories <span id="overview-category-summary">${categorySummary(choices)}</span></summary>
   <div class="overview-category-body">
    <div class="overview-category-actions">
     <button type="button" class="text-button" data-overview-categories="all">Select all</button>
     <button type="button" class="text-button" data-overview-categories="none">Clear all</button>
    </div>
    <div class="overview-category-groups">
    ${groups.map(([type,label])=>{
     const group = choices.filter(choice=>choice.type===type);
     if (!group.length) return '';
     return `<fieldset><legend>${label}</legend>${group.map(choice=>
      `<label><input type="checkbox" data-overview-category value="${escape(choice.value)}" ${excluded.has(choice.value)?'':'checked'}>${escape(choice.label)}</label>`
     ).join('')}</fieldset>`;
    }).join('')}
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

 function cashBuckets(entries,{from,to}) {
  const days = (toDate(to)-toDate(from))/dayMs+1;
  const monthly = days>63;
  const startMonth = toDate(from);
  const endMonth = toDate(to);
  const months = (endMonth.getUTCFullYear()-startMonth.getUTCFullYear())*12+endMonth.getUTCMonth()-startMonth.getUTCMonth()+1;
  const interval = monthly ? Math.ceil(months/12) : days>14 ? 7 : 1;
  const buckets = [];
  let start = from;
  while (true) {
   let end;
   if (monthly) {
    const finalDay = shiftMonth(start,interval);
    finalDay.setUTCDate(0);
    end = dateString(finalDay);
   } else {
    end = shiftDate(start,interval-1);
   }
   end = end<to ? end : to;
   const label = monthly ? formatMonth(start) : formatDay(start);
   buckets.push({start,end,label,income:0,expense:0});
   if (end===to) break;
   start = shiftDate(end,1);
  }
  for (const entry of entries) {
   if (entry.type==='transfer') continue;
   const bucket = buckets.find(bucket=>entry.date>=bucket.start && entry.date<=bucket.end);
   bucket[entry.type] += entry.amount;
  }
  return {
   buckets,
   description:monthly ? (interval===1?'Monthly totals':'Grouped by '+interval+' months') : interval===7?'Weekly totals':'Daily totals'
  };
 }

 function chartMarkup(buckets) {
  if (!buckets.some(bucket=>bucket.income || bucket.expense)) {
   return '<div class="chart chart-empty">No income or expenses in this view.</div>';
  }
  const label = buckets.map(({start,end,income,expense})=>
   rangeLabel({from:start,to:end})+' income '+money(income)+', expenses '+money(expense)
  ).join('. ');
  return `<canvas class="chart" id="overview-cash-chart" role="img" aria-label="${escape(label)}"></canvas>`;
 }

 function drawChart() {
  const canvas = document.querySelector('#overview-cash-chart');
  if (!canvas) return;
  const {width,height} = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width*ratio;
  canvas.height = height*ratio;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio,ratio);
  const max = Math.max(...chartBuckets.map(bucket=>Math.max(bucket.income,bucket.expense)));
  const idealStep = Math.max(1,max/4);
  const magnitude = 10**Math.floor(Math.log10(idealStep));
  const step = ([1,2,5,10].find(value=>value>=idealStep/magnitude))*magnitude;
  const axisLabel = value => value>=100000 ? '₹'+compactNumber.format(value/100) : money(value);
  const font = getComputedStyle(document.documentElement).getPropertyValue('--font');
  ctx.font = '11px '+font;
  const left = Math.ceil(ctx.measureText(axisLabel(4*step)).width)+12;
  const right = width-4;
  const top = 12;
  const bottom = height-25;
  const spacing = (right-left)/chartBuckets.length;
  if (spacing<=0) return;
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
  const stride = Math.max(1,Math.ceil(52/spacing));
  for (const [index,bucket] of chartBuckets.entries()) {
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
   if (index%stride===0) {
    ctx.textAlign='center';
    ctx.fillStyle='#687189';
    ctx.fillText(bucket.label,center,bottom+15,2*Math.min(center,right-center));
   }
  }
 }

 function spendingChart(entries,total) {
  const byCategory = new Map();
  entries.filter(entry=>entry.type==='expense').forEach(entry=>byCategory.set(entry.category,(byCategory.get(entry.category)||0)+entry.amount));
  let groups = [...byCategory].sort((a,b)=>b[1]-a[1]);
  if (groups.length>6) groups=[...groups.slice(0,5),[null,groups.slice(5).reduce((sum,group)=>sum+group[1],0)]];
  let start = 0;
  const stops = groups.map(([,amount],index)=>{
   const next = start+amount/total*100;
   const stop = `${spendingColors[index]} ${start}% ${next}%`;
   start = next;
   return stop;
  });
  return `<div class="spending"><div class="donut" style="background:${total?'conic-gradient('+stops.join(',')+')':'#eef0f6'}"><div class="donut-center"><strong>${money(total)}</strong><small>Total spent</small></div></div><div class="category-legend">${groups.map(([id,amount],index)=>`<div class="category-line"><span><i class="dot" style="background:${spendingColors[index]}"></i>${escape(id===null?'Other':categoryName(id))}</span><strong>${Math.round(amount/total*100)}%</strong></div>`).join('') || '<small>No expenses in this view.</small>'}</div></div>`;
 }

 function formatPercent(value) {
  return Number(value.toFixed(1)) + '%';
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
  return `<section aria-label="Credit card utilization" style="margin-bottom:17px"><div class="manage-grid">${cards.map(creditCardChart).join('')}</div></section>`;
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
  const flow = cashBuckets(entries,range);
  chartBuckets = flow.buckets;
  return `<section class="stats" aria-label="Financial summary">
   ${stat('Net worth',netWorth,'Owned assets minus amount owed','wallet')}
   ${stat('Income',income,'Selected dates and categories','down','mint')}
   ${stat('Expenses',spending,'Selected dates and categories','up','rose')}
   ${stat('Total owed',totalOwed,owedSub,'card','amber')}
   </section><div class="analytics"><section class="panel"><div class="panel-head"><div><h2>Cash flow</h2><p>${flow.description} for your selection</p></div><div class="legend"><span><i class="dot" style="background:var(--accent)"></i>Income</span><span><i class="dot" style="background:${expenseColor}"></i>Expenses</span></div></div>${chartMarkup(flow.buckets)}</section>
   <section class="panel"><div class="panel-head"><div><h2>Spending breakdown</h2><p>Expenses by category</p></div></div>${spendingChart(entries,spending)}</section></div>
   ${creditCardsSection(cards)}
   <section class="panel"><div class="panel-head"><div><h2>Recent transactions</h2><p>Activity for your selection</p></div><a class="text-button" href="#transactions">View all ${icon('chevron')}</a></div>${table(latest(entries).slice(0,5))}</section>`;
 }

 function overview() {
  const range = dateRange();
  return heading('Your money at a glance','A simple view of what you have, earn and spend.')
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

 document.addEventListener('click',event=>{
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
  const action = event.target.closest('[data-overview-categories]');
  if (!action) return;
  const checked = action.dataset.overviewCategories==='all';
  for (const checkbox of document.querySelectorAll('[data-overview-category]')) {
   checkbox.checked=checked;
   if (checked) excluded.delete(checkbox.value);
   else excluded.add(checkbox.value);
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
  }
 },true);

 function resetOverviewCategoryFilters() {
  excluded.clear();
  categoryMenuOpen=false;
 }

 return {overview,drawChart,resetOverviewCategoryFilters};
})();
