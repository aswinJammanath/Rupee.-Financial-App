'use strict';

const myMoneyMonths = [
 'january','february','march','april','may','june',
 'july','august','september','october','november','december'
];

function parseMyMoneyDate(value, dateOrder) {
 const numeric = /^(\d{1,4})([-/.])(\d{1,2})\2(\d{1,4})(.*)$/u.exec(value);
 let year, month, day, suffix;
 if (numeric) {
  const [, first, , second, third] = numeric;
  const yearFirst = first.length === 4;
  year = yearFirst ? first : third;
  month = yearFirst || dateOrder === 'DMY' ? second : first;
  day = yearFirst ? third : dateOrder === 'DMY' ? first : second;
  suffix = numeric[5];
 } else {
  const written = /^([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})(.*)$/iu.exec(value);
  if (!written) return null;
  const monthName = written[1].toLowerCase();
  const monthIndex = myMoneyMonths.findIndex(name => name === monthName || name.slice(0, 3) === monthName);
  if (monthIndex < 0) return null;
  month = String(monthIndex + 1);
  [, , day, year, suffix] = written;
 }
 if (year.length !== 4 || year === '0000' || day.length > 2) return null;
 if (suffix) {
  const time = /^(?:T|[ ,]+)(\d{1,2}):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:\s*(am|pm))?(?:\s*(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d))?$/iu.exec(suffix);
  if (!time) return null;
  const hour = Number(time[1]);
  if (time[2] ? hour < 1 || hour > 12 : hour > 23) return null;
 }
 const date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
 const parsed = new Date(date + 'T00:00:00Z');
 return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function parseMyMoneyAmount(value) {
 let text = value.replace('−', '-');
 const negativeInBrackets = text.startsWith('(') && text.endsWith(')');
 if (negativeInBrackets) text = text.slice(1, -1).trim();
 const groups = /^([+-])?\s*(?:₹|INR|Rs\.?)?\s*([+-])?\s*(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?$/iu.exec(text);
 if (!groups) return null;
 const [, sign, innerSign, rupees, decimals = ''] = groups;
 if ((sign && innerSign) || (negativeInBrackets && (sign || innerSign))) return null;
 const paise = Number(rupees.replaceAll(',', '')) * 100 + Number(decimals.padEnd(2, '0'));
 if (!Number.isSafeInteger(paise) || paise > 10000000000000) return null;
 return sign === '-' || innerSign === '-' || negativeInBrackets ? -paise : paise;
}

function myMoneyTransferPair(account) {
 const parts = account.split(/\s*(→|⟶|⇒|->|←|⟵|⇐|<-)\s*/u);
 if (parts.length !== 3 || !parts[0] || !parts[2]) return null;
 const [first, arrow, last] = parts;
 return /^(?:←|⟵|⇐|<-)$/u.test(arrow) ? {from:last, to:first} : {from:first, to:last};
}

function parseMyMoneyCsv(text, {dateOrder = 'DMY', transfers = {}} = {}) {
 const headers = ['time', 'type', 'amount', 'category', 'account', 'notes'];
 const [firstRow, ...rows] = readRupeeCsvRows(text);
 const header = firstRow?.map(name => {
  const normalized = name.trim().toLowerCase();
  return normalized === 'categories' ? 'category' : normalized;
 }) || [];
 if (new Set(header).size !== header.length || headers.some(name => !header.includes(name))) {
  throw new Error('Choose a MyMoney CSV with the Time, Type, Amount, Category, Account and Notes columns.');
 }
 if (!rows.length) throw new Error('The MyMoney CSV contains no transactions.');
 if (!['DMY', 'MDY'].includes(dateOrder)) throw new Error('Choose the date order for this file.');

 const labels = {income:'Income', expense:'Expense', transfer:'Transfer'};
 const markedTypes = {'+':'income', '-':'expense', '*':'transfer'};
 const accounts = new Map();
 const categories = new Map();
 const pendingTransfers = [];
 const transactions = [];

 function accountId(name, fail) {
  if (!name || name.length > 2000) fail('Account names must contain between 1 and 2,000 characters.');
  if (!accounts.has(name)) accounts.set(name, {id:'A' + (accounts.size + 1), name, type:'bank', opening:0});
  return accounts.get(name).id;
 }

 rows.forEach((cells, index) => {
  const rowNumber = index + 2;
  const fail = message => { throw new Error(`MyMoney CSV record ${rowNumber}: ${message}`); };
  if (cells.length !== header.length) fail('Expected the same number of fields as the header.');
  const row = Object.fromEntries(header.map((name, column) => [name, cells[column]]));
  const rawType = row.type.trim().toLowerCase();
  const marked = /^\(([+*-])\)\s*(income|expense|transfer)?$/u.exec(rawType);
  const markedType = marked && markedTypes[marked[1]];
  const type = markedType && (!marked[2] || marked[2] === markedType) ? markedType : rawType;
  if (!Object.hasOwn(labels,type)) fail('Use Income, Expense or Transfer for the transaction type.');
  const date = parseMyMoneyDate(row.time.trim(), dateOrder);
  if (!date) fail('Use a valid date with a four-digit year and check the selected date order.');
  if (row.currency?.trim() && !/^(?:INR|₹)$/iu.test(row.currency.trim())) fail('Only INR transactions can be imported.');
  const signedAmount = parseMyMoneyAmount(row.amount.trim());
  if (!signedAmount || (type === 'income' && signedAmount < 0)) {
   fail('Use a nonzero INR amount with up to two decimal places. Income amounts must be positive.');
  }
  const amount = Math.abs(signedAmount);
  const account = row.account.trim();
  const category = row.category.trim();
  const notes = row.notes;
  if (notes.length > 2000 || category.length > 2000) fail('Notes and categories can contain up to 2,000 characters.');
  const name = notes.trim() ? notes : category || labels[type];
  const transaction = {id:'T' + (index + 1), name, type, amount, date};

  if (type === 'transfer') {
   const supplied = Object.hasOwn(transfers, rowNumber) ? transfers[rowNumber] : null;
   const pair = supplied ? {from:supplied.from?.trim(), to:supplied.to?.trim()} : myMoneyTransferPair(account);
   if (!pair) {
    pendingTransfers.push({rowNumber, date, amount, account, category, notes});
    return;
   }
   if (!pair.from || !pair.to || pair.from === pair.to) {
    fail('Choose two different accounts for this transfer.');
   }
   transaction.account = accountId(pair.from, fail);
   transaction.destination = accountId(pair.to, fail);
  } else {
   transaction.account = accountId(account, fail);
   if (category) {
    const key = type + ':' + category;
    if (!categories.has(key)) categories.set(key, {id:'C' + (categories.size + 1), name:category, type});
    transaction.category = categories.get(key).id;
   } else {
    transaction.category = 'uncategorised';
   }
  }

  transactions.push(transaction);
 });

 const accountNames = [...new Set([...accounts.keys(), ...pendingTransfers.map(row => row.account).filter(Boolean)])];
 const workspace = pendingTransfers.length ? null : {
  sample:false,
  accounts:[...accounts.values()],
  categories:[...categories.values()],
  transactions
 };
 return {workspace, pendingTransfers, accountNames};
}
