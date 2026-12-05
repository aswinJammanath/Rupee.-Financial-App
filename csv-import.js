'use strict';

function readRupeeCsvRows(text) {
 const source = text.replace(/^\uFEFF/, '');
 const rows = [];
 let row = [];
 let field = '';
 let mode = 'start';

 const finishField = () => {
  row.push(field);
  field = '';
  mode = 'start';
 };
 const finishRow = () => {
  finishField();
  if (row.some(value => value !== '')) rows.push(row);
  row = [];
 };

 for (let index = 0; index < source.length; index++) {
  const char = source[index];
  if (mode === 'quoted') {
   if (char !== '"') {
    field += char;
   } else if (source[index + 1] === '"') {
    field += '"';
    index++;
   } else {
    mode = 'closed';
   }
  } else if (char === ',') {
   finishField();
  } else if (char === '\r' || char === '\n') {
   if (char === '\r' && source[index + 1] === '\n') index++;
   finishRow();
  } else if (char === '"' && mode === 'start') {
   mode = 'quoted';
  } else if (char === '"' || mode === 'closed') {
   throw new Error('The CSV contains an incorrectly quoted field.');
  } else {
   field += char;
   mode = 'plain';
  }
 }
 if (mode === 'quoted') throw new Error('The CSV ends inside a quoted field.');
 finishRow();
 return rows;
}

function parseRupeeCsv(text) {
 const columns = [
  'record_type','export_date','data_source','currency','date','transaction_type','description',
  'category_id','category_name','category_type','account_id','account_name','account_type',
  'destination_account_id','destination_account_name','amount_inr','opening_balance_inr','current_balance_inr'
 ];
 const [header, ...rows] = readRupeeCsvRows(text);
 if (!header || header.length !== columns.length || columns.some(column => !header.includes(column))) {
  throw new Error('Choose a CSV downloaded from Rupee with its original column headings.');
 }

 const records = rows.map((row, index) => {
  const recordNumber = index + 2;
  const fail = message => { throw new Error(`CSV record ${recordNumber}: ${message}`); };
  if (row.length !== header.length) fail('Expected the same number of fields as the header.');
  return { fields: Object.fromEntries(header.map((column, index) => [column, row[index]])), fail };
 });

 const metadataRows = records.filter(({fields}) => fields.record_type === 'metadata');
 if (metadataRows.length !== 1) throw new Error('The CSV must contain one Rupee metadata record.');
 const {fields: metadata, fail: metadataError} = metadataRows[0];
 const dateIsValid = date => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return false;
  const parsed = new Date(date + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
 };
 if (!['sample', 'personal'].includes(metadata.data_source)) metadataError('Expected sample or personal data.');
 if (!dateIsValid(metadata.export_date)) metadataError('Expected a valid export date in YYYY-MM-DD format.');

 const accounts = new Map();
 const categories = new Map();
 const transactionRows = [];
 const accountTypes = ['bank', 'cash', 'card', 'loan', 'wallet'];
 const categoryTypes = ['income', 'expense'];
 const maxLabelLength = 2000;

 function labelFromCell(cell) {
  // A maximum-length label can have one additional spreadsheet escape prefix.
  if (cell.length === maxLabelLength + 1 &&
      /^'(?:[\s\u200B\uFEFF]*[=+\-@＝＋－＠]|[\t\r\n])/u.test(cell)) {
   return cell.slice(1);
  }
  return cell;
 }

 function paise(value, fail, label, maximum = 10000000000000) {
  const parts = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!parts) fail(`${label} must be an INR amount with at most two decimal places.`);
  const [, sign, rupees, decimals = ''] = parts;
  const amount = Number(rupees) * 100 + Number(decimals.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount) || amount > maximum) fail(`${label} is out of range.`);
  return sign === '-' ? -amount : amount;
 }

 for (const record of records) {
  const {fields: row, fail} = record;
  if (row.currency !== 'INR') fail('Rupee CSV imports require INR.');
  if (row.data_source !== metadata.data_source || row.export_date !== metadata.export_date) {
   fail('The export date and data source must match the metadata.');
  }
  switch (row.record_type) {
   case 'metadata': break;
   case 'account': {
    const {account_id: id, account_type: type} = row;
    const name = labelFromCell(row.account_name);
    if (!/^A[1-9]\d{0,126}$/.test(id) || accounts.has(id)) fail('Account ID is invalid or repeated.');
    if (!name.trim() || name.length > maxLabelLength) fail('Account name is missing or too long.');
    if (!accountTypes.includes(type)) fail('Account type is unrecognised.');
    const opening = paise(row.opening_balance_inr, fail, 'Opening balance');
    if ((type === 'card' || type === 'loan') && opening > 0) {
     fail('Credit card and loan opening balances must be zero or negative.');
    }
    paise(row.current_balance_inr, fail, 'Current balance', Number.MAX_SAFE_INTEGER);
    accounts.set(id, {id, name, type, opening});
    break;
   }
   case 'category': {
    const {category_id: id, category_type: type} = row;
    const name = labelFromCell(row.category_name);
    if (!/^C[1-9]\d{0,126}$/.test(id) || categories.has(id)) fail('Category ID is invalid or repeated.');
    if (!name.trim() || name.length > maxLabelLength) fail('Category name is missing or too long.');
    if (!categoryTypes.includes(type)) fail('Category type is unrecognised.');
    categories.set(id, {id, name, type});
    break;
   }
   case 'transaction': transactionRows.push(record); break;
   default: fail('Record type is unrecognised.');
  }
 }

 const labels = {income:'Income', expense:'Expense', transfer:'Transfer'};
 const transactions = transactionRows.map(({fields: row, fail}, index) => {
  const {transaction_type: type, account_id: account, date} = row;
  if (!Object.hasOwn(labels, type)) fail('Transaction type is unrecognised.');
  if (!dateIsValid(date)) fail('Expected a valid transaction date in YYYY-MM-DD format.');
  if (!accounts.has(account)) fail('Transaction references an unknown account.');
  const amount = paise(row.amount_inr, fail, 'Transaction amount');
  if (amount <= 0) fail('Transaction amount must be greater than zero.');
  const description = labelFromCell(row.description);
  if (description.length > maxLabelLength) fail('Transaction description is too long.');
  const name = description.trim() ? description : labels[type];
  const transaction = {id:'T' + (index + 1), name, type, account, amount, date};
  if (type === 'transfer') {
   const destination = row.destination_account_id;
   if (!accounts.has(destination) || destination === account) {
    fail('A transfer requires two different existing accounts.');
   }
   transaction.destination = destination;
  } else {
   if (row.destination_account_id) fail('Only transfers can have a destination account.');
   const category = row.category_id;
   if (!category && row.category_name === 'Uncategorised') {
    transaction.category = 'uncategorised';
   } else {
    if (categories.get(category)?.type !== type) {
     fail('Transaction references a missing category or one of the wrong type.');
    }
    transaction.category = category;
   }
  }
  return transaction;
 });
 // The app displays transactions in reverse insertion order for ties on date.
 transactions.reverse();
 return {
  sample: metadata.data_source === 'sample',
  accounts: [...accounts.values()],
  categories: [...categories.values()],
  transactions
 };
}
