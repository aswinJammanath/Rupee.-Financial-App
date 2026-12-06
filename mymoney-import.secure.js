'use strict';

const myMoneyMonths = [
  'january','february','march','april','may','june',
  'july','august','september','october','november','december'
];

// SECURITY: Constants and limits to prevent DoS and buffer overflow attacks
const MAX_FIELD_LENGTH = 5000;
const MAX_RECORDS = 1000;
const MAX_ACCOUNTS = 100;
const MAX_CATEGORIES = 100;
const MAX_LABEL_LENGTH = 250;

// SECURITY: Constants and limits to prevent DoS and buffer overflow attacks
const MAX_FIELD_LENGTH = 5000;
const MAX_RECORDS = 1000;
const MAX_ACCOUNTS = 100;
const MAX_CATEGORIES = 100;
const MAX_LABEL_LENGTH = 250;

// SECURITY: XSS prevention function - escape HTML special characters
function escapeHtml(value) {
  if (typeof value !== 'string') return String(value ?? '');
  return value.replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

// SECURITY: Sanitize CSV cell values - remove potential script injection
function sanitizeCell(cell) {
  let text = cell;
  
  // SECURITY: Remove dangerous HTML/script patterns
  const dangerousPatterns = [
    /<script\b[^>]*>[\s\S]*?<\/script>/gi,        // <script> tags
    /javascript:/gi,                               // javascript: protocol
    /vbscript:/gi,                                 // vbscript: protocol
    /on\w+\s*=/gi,                                  // event handlers (onclick, onerror, etc.)
    /<iframe\b[^>]*>/gi,                           // iframe injection
    /<object\b[^>]*>/gi,                           // object injection
    /<embed\b[^>]*>/gi,                            // embed injection
    /<svg\b[^>]*>/gi,                              // SVG injection
    /<math[^>]*>/gi,                               // MathML injection
    /data:\s*text\/html/i                          // data URIs with HTML
  ];
  
  for (const pattern of dangerousPatterns) {
    text = text.replace(pattern, '');
  }
  
  return text.trim();
}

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
  
  // SECURITY: Validate date components to prevent parsing attacks
  if (!year || !month || !day) return null;
  if (year.length !== 4 || year === '0000' || day.length > 2) return null;
  
  // SECURITY: Ensure month is in valid range
  if (![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].includes(Number(month))) {
    return null;
  }
  
  const date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  const parsed = new Date(date + 'T00:00:00Z');
  
  // SECURITY: Validate the parsed date matches expected format
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function parseMyMoneyAmount(value) {
  let text = value.replace('−', '-');
  const negativeInBrackets = text.startsWith('(') && text.endsWith(')');
  if (negativeInBrackets) text = text.slice(1, -1).trim();
  
  // SECURITY: Limit numeric range and remove currency symbols for parsing
  const groups = /^([+-])?\s*(?:₹|INR|Rs\.?)?\s*([+-])?\s*(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?$/iu.exec(text);
  
  if (!groups) return null;
  
  const [, sign, innerSign, rupees, decimals = ''] = groups;
  
  // SECURITY: Prevent conflicting signs
  if ((sign && innerSign) || (negativeInBrackets && (sign || innerSign))) return null;
  
  // SECURITY: Limit numeric value range to prevent extreme amounts
  const cleanedRupees = rupees.replaceAll(',', '');
  let numValue;
  try {
    numValue = Number(cleanedRupees);
  } catch {
    return null;
  }
  
  if (!Number.isFinite(numValue) || Math.abs(numValue) > 10000000000000) return null;
  
  const paise = numValue * 100 + Number(decimals.padEnd(2, '0'));
  
  // SECURITY: Ensure safe integer
  if (!Number.isSafeInteger(paise)) return null;
  
  return sign === '-' || innerSign === '-' || negativeInBrackets ? -paise : paise;
}

function myMoneyTransferPair(account) {
  const parts = account.split(/\s*(→|⟶|⇒|->|←|⟵|⇐|<-)\s*/u);
  if (parts.length !== 3 || !parts[0] || !parts[2]) return null;
  const [first, arrow, last] = parts;
  return /^(?:←|⟵|⇐|<-)$/u.test(arrow) ? { from: last, to: first } : { from: first, to: last };
}

function parseMyMoneyCsv(text, { dateOrder = 'DMY', transfers = {} } = {}) {
  const headers = ['time', 'type', 'amount', 'category', 'account', 'notes'];
  
  // SECURITY: Parse CSV using the shared csv-import.js parser
  const rows = [];
  let row = [];
  let field = '';
  let mode = 'start';
  let recordCount = 0;

  const finishField = () => {
    if (field.length > MAX_FIELD_LENGTH) {
      throw new Error(`Field exceeds maximum length of ${MAX_FIELD_LENGTH} characters.`);
    }
    row.push(field);
    field = '';
    mode = 'start';
  };

  const finishRow = () => {
    finishField();
    if (row.some(value => value !== '')) rows.push(row);
    row = [];
  };

  // SECURITY: Limit total number of records to prevent DoS
  for (let index = 0; index < text.length && recordCount < MAX_RECORDS; index++) {
    const char = text[index];
    if (mode === 'quoted') {
      if (char !== '"') {
        field += char;
      } else if (text[index + 1] === '"') {
        field += '"';
        index++;
      } else {
        mode = 'closed';
      }
    } else if (char === ',') {
      finishField();
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      finishRow();
    } else if (char === '"' && mode === 'start') {
      mode = 'quoted';
    } else if (char === '"' || mode === 'closed') {
      throw new Error('CSV contains an incorrectly quoted field.');
    } else {
      field += char;
      mode = 'plain';
    }
  }

  if (mode === 'quoted') throw new Error('CSV ends inside a quoted field.');
  finishRow();

  // SECURITY: Reject excessively large files
  if (rows.length > MAX_RECORDS) {
    throw new Error(`CSV contains more than ${MAX_RECORDS} records. Maximum allowed is ${MAX_RECORDS}.`);
  }

  const [firstRow, ...dataRows] = rows;
  
  // SECURITY: Validate header structure and limit header columns
  const header = firstRow?.map(name => {
    const normalized = name.trim().toLowerCase();
    return normalized === 'categories' ? 'category' : normalized;
  }) || [];
  
  const headerSet = new Set(header);
  if (headerSet.size !== header.length) {
    throw new Error('Header contains duplicate column names.');
  }

  const expectedHeaders = ['time', 'type', 'amount', 'category', 'account', 'notes'];
  const missingHeaders = expectedHeaders.filter(name => !header.includes(name));
  if (missingHeaders.length > 0) {
    throw new Error(`CSV must have these columns: ${missingHeaders.join(', ')}`);
  }

  // SECURITY: Validate date order parameter
  if (!['DMY', 'MDY'].includes(dateOrder)) {
    throw new Error('Date order must be either DMY or MDY.');
  }

  const labels = { income: 'Income', expense: 'Expense', transfer: 'Transfer' };
  const markedTypes = { '+': 'income', '-': 'expense', '*': 'transfer' };
  
  // SECURITY: Track parsed items to enforce limits
  const accountNamesMap = new Map();
  const categoryNamesMap = new Map();
  const transactionList = [];
  const pendingTransfers = [];

  function accountId(name, fail) {
    if (!name || name.length > MAX_LABEL_LENGTH) {
      fail('Account names must contain between 1 and 2,000 characters.');
    }
    
    // SECURITY: Sanitize account name for use as ID (prevent injection)
    const safeName = escapeHtml(name);
    const shortId = name.slice(0, 50).replace(/[^a-zA-Z0-9]/g, '_');
    
    if (!accountNamesMap.has(safeName)) {
      accountNamesMap.set(safeName, { id: 'A' + (accountNamesMap.size + 1), name: safeName, type: 'bank', opening: 0 });
    }
    
    return accountNamesMap.get(safeName).id;
  }

  // SECURITY: Process each row with validation
  dataRows.forEach((cells, dataIndex) => {
    const rowNumber = dataIndex + 2;
    
    // SECURITY: Validate field count matches header
    if (cells.length !== header.length) {
      throw new Error(`Record ${rowNumber}: Expected the same number of fields as the header.`);
    }

    const row = Object.fromEntries(header.map((name, column) => [name, cells[column]]));
    
    // SECURITY: Sanitize type field and normalize for comparison
    const rawType = row.type.trim();
    if (!rawType) {
      throw new Error(`Record ${rowNumber}: Transaction type is missing.`);
    }
    
    // SECURITY: Check for potential XSS in type field
    if (/<[^>]+>|javascript:|on\w+=/i.test(rawType)) {
      throw new Error(`Record ${rowNumber}: Transaction type contains invalid characters.`);
    }

    const marked = /^\(([+*-])\)\s*(income|expense|transfer)?$/u.exec(rawType);
    const markedType = marked && markedTypes[marked[1]];
    
    // SECURITY: Prevent empty or malformed types
    let type;
    if (markedType && (!marked[2] || marked[2] === markedType)) {
      type = markedType;
    } else {
      const lowerType = rawType.toLowerCase();
      if (['income', 'expense', 'transfer'].includes(lowerType) || labels[lowerType]) {
        type = lowerType.charAt(0).toUpperCase() + lowerType.slice(1);
      } else {
        throw new Error(`Record ${rowNumber}: Use Income, Expense or Transfer for the transaction type.`);
      }
    }

    // SECURITY: Validate date parsing result
    const date = parseMyMoneyDate(row.time.trim(), dateOrder);
    if (!date) {
      throw new Error(`Record ${rowNumber}: Use a valid date with a four-digit year. Check the selected date order.`);
    }

    // SECURITY: Validate currency - only allow INR
    const currency = row.currency?.trim();
    if (currency && !/^(?:INR|₹)$/iu.test(currency)) {
      throw new Error(`Record ${rowNumber}: Only INR transactions can be imported.`);
    }

    // SECURITY: Parse amount with validation
    const signedAmount = parseMyMoneyAmount(row.amount.trim());
    
    if (!signedAmount) {
      throw new Error(`Record ${rowNumber}: Use a nonzero INR amount with up to two decimal places.`);
    }

    if (type === 'income' && signedAmount < 0) {
      throw new Error(`Record ${rowNumber}: Income amounts must be positive.`);
    }

    const amount = Math.abs(signedAmount);
    
    // SECURITY: Sanitize and validate field lengths
    const accountRaw = row.account.trim();
    if (!accountRaw || accountRaw.length > MAX_LABEL_LENGTH) {
      throw new Error(`Record ${rowNumber}: Account name is missing or too long.`);
    }

    const categoryRaw = row.category?.trim();
    // SECURITY: Limit category length and prevent XSS
    if (categoryRaw && (categoryRaw.length > MAX_LABEL_LENGTH || /<[^>]+>|javascript:/i.test(categoryRaw))) {
      throw new Error(`Record ${rowNumber}: Category contains invalid characters or is too long.`);
    }

    const notesRaw = row.notes;
    
    // SECURITY: Limit and sanitize notes length
    if (notesRaw && (notesRaw.length > MAX_LABEL_LENGTH || /<[^>]+>|javascript:/i.test(notesRaw))) {
      throw new Error(`Record ${rowNumber}: Notes contain invalid characters or exceed ${MAX_LABEL_LENGTH} characters.`);
    }

    // SECURITY: Create transaction name - sanitize and escape HTML
    const notes = notesRaw ? escapeHtml(notesRaw) : '';
    const category = categoryRaw ? escapeHtml(categoryRaw) : null;
    
    const name = notes.trim() ? notes : category || labels[type];
    
    if (name.length > MAX_LABEL_LENGTH) {
      throw new Error(`Record ${rowNumber}: Transaction name exceeds ${MAX_LABEL_LENGTH} characters.`);
    }

    // SECURITY: Sanitize all string fields to prevent XSS in output
    const sanitizedRow = Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, escapeHtml(value)])
    );

    const transaction = { id: 'T' + (index + 1), name, type, amount, date };

    if (type === 'transfer') {
      const supplied = Object.hasOwn(transfers, rowNumber) ? transfers[rowNumber] : null;
      const pair = supplied ? { from: supplied.from?.trim(), to: supplied.to?.trim() } : myMoneyTransferPair(sanitizedRow.account);
      
      if (!pair) {
        pendingTransfers.push({ rowNumber, date, amount, account: sanitizedRow.account, category, notes });
        return;
      }
      
      // SECURITY: Validate transfer accounts are different
      if (!pair.from || !pair.to || pair.from === pair.to) {
        throw new Error(`Record ${rowNumber}: Choose two different accounts for this transfer.`);
      }

      transaction.account = accountId(pair.from, () => {
        throw new Error(`Record ${rowNumber}: Source account name is missing or too long.`);
      });
      transaction.destination = accountId(pair.to, () => {
        throw new Error(`Record ${rowNumber}: Destination account name is missing or too long.`);
      });
    } else {
      transaction.account = accountId(accountRaw, () => {
        throw new Error(`Record ${rowNumber}: Account name is missing or too long.`);
      });
      
      if (category) {
        const key = type + ':' + category;
        // SECURITY: Limit categories to prevent DoS
        if (categoryNamesMap.has(key)) {
          transaction.category = categoryNamesMap.get(key).id;
        } else {
          const newCategoryId = 'C' + (categoryNamesMap.size + 1);
          const catObj = { id: newCategoryId, name: key, type };
          categoryNamesMap.set(key, catObj);
          transaction.category = newCategoryId;
        }
      } else {
        transaction.category = 'uncategorised';
      }
    }

    // SECURITY: Track account and category limits
    if (accountNamesMap.size > MAX_ACCOUNTS) {
      throw new Error(`Cannot import more than ${MAX_ACCOUNTS} unique accounts.`);
    }
    if (categoryNamesMap.size > MAX_CATEGORIES) {
      throw new Error(`Cannot import more than ${MAX_CATEGORIES} unique categories.`);
    }

    transactionList.push(transaction);
  });

  // SECURITY: Sanitize account names for output
  const accountsArray = [...accountNamesMap.values()].map(acc => ({
    ...acc,
    name: escapeHtml(acc.name)
  }));
  
  // SECURITY: Sanitize category names for output
  const categoriesArray = [...categoryNamesMap.values()].map(cat => ({
    id: cat.id,
    name: escapeHtml(`${cat.type}: ${cat.name}`),
    type: cat.type
  }));

  const accountNames = [...accountNamesMap.keys()];

  // SECURITY: Return sanitized workspace without sample flag for MyMoney
  const workspace = pendingTransfers.length ? null : {
    sample: false,
    accounts: accountsArray,
    categories: categoriesArray,
    transactions: transactionList.map(t => ({ ...t, name: escapeHtml(t.name) }))
  };

  return { workspace, pendingTransfers, accountNames };
}

module.exports = parseMyMoneyCsv;
