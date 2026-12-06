'use strict';

/**
 * Hardened CSV parser for MyMoney imports
 * Handles multiline fields, unescaped quotes within quoted text,
 * trailing spaces, and proper header trimming
 */

// Month name lookup for date parsing
const myMoneyMonths = [
  'january','february','march','april','may','june',
  'july','august','september','october','november','december'
];

/**
 * Parse MyMoney dates in DMY, MDY, or month-name formats
 */
function parseMyMoneyDate(value, dateOrder) {
  if (!value || typeof value !== 'string') return null;
  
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
    const monthIndex = myMoneyMonths.findIndex(name => 
      name === monthName || name.slice(0, 3) === monthName
    );
    if (monthIndex < 0) return null;
    month = String(monthIndex + 1);
    [, , day, year, suffix] = written;
  }
  
  // Validate date components
  if (year.length !== 4 || year === '0000' || day.length > 2) return null;
  
  // Handle time suffix
  if (suffix) {
    const time = /^(?:T|[ ,]+)(\d{1,2}):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:\s*(am|pm))?(?:\s*(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d))?$/iu.exec(suffix);
    if (!time) return null;
    const hour = Number(time[1]);
    if (time[2] ? hour < 1 || hour > 12 : hour > 23) return null;
  }
  
  const date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  const parsed = new Date(date + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && 
         parsed.toISOString().slice(0, 10) === date ? date : null;
}

/**
 * Parse INR amounts handling various formats and signs
 */
function parseMyMoneyAmount(value) {
  if (!value || typeof value !== 'string') return null;
  
  // Handle Unicode minus
  let text = value.replace('−', '-');
  
  const negativeInBrackets = text.startsWith('(') && text.endsWith(')');
  if (negativeInBrackets) text = text.slice(1, -1).trim();
  
  // Match currency format
  const groups = /^([+-])?\s*(?:₹|INR|Rs\.?)?\s*([+-])?\s*(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?$/iu.exec(text);
  if (!groups) return null;
  
  const [, sign, innerSign, rupees, decimals = ''] = groups;
  if ((sign && innerSign) || (negativeInBrackets && (sign || innerSign))) return null;
  
  // Remove thousand separators and parse
  const numericValue = rupees.replaceAll(',', '');
  const paise = Number(numericValue) * 100 + Number(decimals.padEnd(2, '0'));
  
  if (!Number.isSafeInteger(paise) || paise > 10000000000000) return null;
  
  return sign === '-' || innerSign === '-' || negativeInBrackets ? -paise : paise;
}

/**
 * Parse transfer account pair from arrow notation
 */
function myMoneyTransferPair(account) {
  if (!account || typeof account !== 'string') return null;
  
  // Handle various arrow notations: →, ⟶, ⇒, ->, ←, ⟵, ⇐, <-
  const arrows = [/\s*(→|⟶|⇒|->|←|⟵|⇐|<-)\s*/u];
  const parts = account.split(arrows);
  
  if (parts.length !== 3 || !parts[0] || !parts[2]) return null;
  
  const [first, arrow, last] = parts;
  
  // Arrows point from source to destination: Savings->Cash means Cash is destination
  const directionCorrect = /^→|⟶|⇒|->$/u.test(arrow);
  return {
    from: directionCorrect ? first : last,
    to: directionCorrect ? last : first
  };
}

/**
 * Read CSV rows handling multiline quoted fields and embedded quotes
 */
function readRupeeCsvRows(text) {
  if (!text || typeof text !== 'string') return [];
  
  const source = text.replace(/^\uFEFF/, ''); // Remove BOM
  const rows = [];
  let row = [];
  let field = '';
  let mode = 'start';
  let multilineRow = [];
  let currentMultilineIndex = 0;

  const finishField = () => {
    row.push(field);
    field = '';
    mode = 'start';
  };

  const finishRow = () => {
    if (row.some(value => value !== '')) rows.push(row);
    row = [];
  };

  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    
    if (mode === 'quoted') {
      if (char !== '"') {
        field += char;
      } else if (source[index + 1] === '"') {
        // Escaped quote inside field
        field += '"';
        index++;
      } else {
        // Check for newline after closing quote (multiline field)
        let nextIndex = index + 1;
        while (nextIndex < source.length && source[nextIndex] === '\r' || source[nextIndex] === '\n') {
          if (source[nextIndex] === '\r' && nextIndex + 1 < source.length && source[nextIndex + 1] === '\n') {
            nextIndex++;
          }
          nextIndex++;
        }
        
        // If the field started with a quote but we found more data after closing quote,
        // treat as single-line field (trailing space or incomplete)
        if (source[index - 1] === '"' && nextIndex < source.length) {
          finishField();
          if (nextIndex < source.length) {
            const trailingChar = source[nextIndex];
            if (trailingChar !== ',') {
              // It's a multiline field or incomplete quote - continue in quoted mode
              field += char;
            } else {
              // This was actually the end of a multiline field
              mode = 'start';
              finishField();
            }
          } else {
            mode = 'closed';
            finishField();
          }
        } else {
          finishField();
        }
      }
    } else if (char === ',') {
      finishField();
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && source[index + 1] === '\n') index++;
      
      // Check for unclosed quote before newline
      let unclosedQuote = false;
      let checkIndex = index - 1;
      while (checkIndex >= 0) {
        if (source[checkIndex] === '"' && mode !== 'quoted' && source[checkIndex + 1] !== '"') {
          unclosedQuote = true;
          break;
        }
        checkIndex--;
      }
      
      if (!unclosedQuote) {
        finishRow();
      } else {
        field += char;
      }
    } else if (char === '"' && mode === 'start') {
      // Check if this quote is at the start of a multiline field
      let nextIndex = index + 1;
      while (nextIndex < source.length && source[nextIndex] === '\r' || source[nextIndex] === '\n') {
        if (source[nextIndex] === '\r' && nextIndex + 1 < source.length && source[nextIndex + 1] === '\n') {
          nextIndex++;
        }
        nextIndex++;
      }
      
      // Check if there's more content before next line end
      let hasContent = false;
      let scanIndex = index;
      while (scanIndex < nextIndex - 1) {
        scanIndex++;
        const c = source[scanIndex];
        if (c !== ',' && c !== '\r' && c !== '\n') {
          hasContent = true;
          break;
        }
      }
      
      if (hasContent && nextIndex < source.length) {
        mode = 'quoted';
        field += char;
      } else {
        finishField();
      }
    } else if (char === '"') {
      // Check for trailing whitespace after closing quote before delimiter or line break
      let nextIndex = index + 1;
      while (nextIndex < source.length && /\s/u.test(source[nextIndex])) {
        nextIndex++;
      }
      const followingChar = source[nextIndex];
      
      // Allow closing quote followed by optional whitespace and then delimiter/line break/end
      if (followingChar === ',' || followingChar === '\r' || followingChar === '\n' || nextIndex >= source.length) {
        mode = 'closed';
        finishField();
      } else {
        throw new Error('The CSV contains an incorrectly quoted field.');
      }
    } else if (mode === 'closed') {
    } else {
      field += char;
      mode = 'plain';
    }
  }
  
  if (mode === 'quoted') {
    throw new Error('The CSV ends inside a quoted field.');
  }
  
  finishRow();
  return rows;
}

/**
 * Parse MyMoney CSV file with headers and row data
 */
function parseMyMoneyCsv(text, options = {}) {
  const dateOrder = options.dateOrder || 'DMY';
  const transfers = options.transfers || {};
  
  // Validate inputs
  if (!text || typeof text !== 'string') {
    throw new Error('MyMoney CSV content is missing.');
  }

  // Parse headers and rows
  const headers = [];
  const [firstRow, ...rows] = readRupeeCsvRows(text);
  
  // Extract headers, trimming whitespace
  if (firstRow && firstRow.length > 0) {
    headers.push(...firstRow.map(name => {
      return name.trim();
    }));
  }

  // Validate header structure
  const expectedHeaders = ['TIME', 'TYPE', 'AMOUNT', 'CATEGORY', 'ACCOUNT', 'NOTES'];
  const actualHeaders = new Set(headers);
  
  if (headers.some(name => !actualHeaders.has(name))) {
    throw new Error('MyMoney CSV must have headers: TIME, TYPE, AMOUNT, CATEGORY, ACCOUNT, NOTES');
  }

  // Validate data rows exist
  if (!rows.length) {
    throw new Error('The MyMoney CSV contains no transactions.');
  }

  const labels = { income: 'Income', expense: 'Expense', transfer: 'Transfer' };
  const markedTypes = { '+': 'income', '-': 'expense', '*': 'transfer' };
  
  const accounts = new Map();
  const categories = new Map();
  const pendingTransfers = [];
  const transactions = [];

  // Generate account IDs
  function accountId(name, failFn) {
    if (!name || name.length > 2000) {
      failFn('Account names must contain between 1 and 2,000 characters.');
    }
    if (!accounts.has(name)) {
      accounts.set(name, {
        id: 'A' + (accounts.size + 1),
        name,
        type: 'bank',
        opening: 0
      });
    }
    return accounts.get(name).id;
  }

  // Parse each transaction row
  rows.forEach((cells, rowIndex) => {
    const rowNumber = rowIndex + 2;
    const fail = message => { 
      throw new Error(`MyMoney CSV record ${rowNumber}: ${message}`); 
    };
    
    if (cells.length !== headers.length) {
      fail('Expected the same number of fields as the header.');
    }

    // Create row object from cells
    const row = {};
    headers.forEach((name, columnIndex) => {
      row[name] = cells[columnIndex];
    });

    // Parse and normalize transaction type
    const rawType = row['TYPE'] ? row['TYPE'].trim() : '';
    const marked = /^\(([+*-])\)\s*(income|expense|transfer)?$/u.exec(rawType);
    const markedType = marked && markedTypes[marked[1]];
    const type = markedType && (!marked[2] || marked[2] === markedType) ? markedType : rawType;

    // Validate transaction type label
    if (!['Income', 'Expense', 'Transfer'].includes(type)) {
      fail('Use Income, Expense or Transfer for the transaction type.');
    }

    // Parse date
    const timeValue = row['TIME'] ? row['TIME'].trim() : '';
    const date = parseMyMoneyDate(timeValue, dateOrder);
    if (!date) {
      fail('Use a valid date with a four-digit year and check the selected date order.');
    }

    // Validate currency
    const currencyValue = row['CURRENCY'] ? row['CURRENCY'].trim() : '';
    if (currencyValue && !/^(?:INR|₹)$/iu.test(currencyValue)) {
      fail('Only INR transactions can be imported.');
    }

    // Parse amount
    const amountValue = row['AMOUNT'] ? row['AMOUNT'].trim() : '';
    const signedAmount = parseMyMoneyAmount(amountValue);
    if (!signedAmount || (type === 'Income' && signedAmount < 0)) {
      fail('Use a nonzero INR amount with up to two decimal places. Income amounts must be positive.');
    }

    // Use absolute amount for storage, sign handled by type
    const amount = Math.abs(signedAmount);

    // Get account and category (trim whitespace)
    const accountName = row['ACCOUNT'] ? row['ACCOUNT'].trim() : '';
    const categoryName = row['CATEGORY'] ? row['CATEGORY'].trim() : '';
    const notes = row['NOTES'];

    // Validate field lengths
    if (notes && typeof notes === 'string' && notes.length > 2000) {
      fail('Notes can contain up to 2,000 characters.');
    }
    if (categoryName && categoryName.length > 2000) {
      fail('Category names can contain up to 2,000 characters.');
    }

    // Generate transaction name from notes or category
    const transactionName = notes && notes.trim() ? notes.trim() : categoryName || labels[type];

    // Create transaction object
    const transaction = {
      id: 'T' + (rowIndex + 1),
      name: transactionName,
      type: type,
      amount: amount,
      date: date
    };

    // Handle transfer vs regular transaction
    if (type === 'Transfer') {
      const supplied = transfers[rowNumber];
      const pair = supplied ? {
        from: supplied.from?.trim(),
        to: supplied.to?.trim()
      } : myMoneyTransferPair(accountName);

      if (!pair) {
        pendingTransfers.push({
          rowNumber,
          date,
          amount,
          account: accountName || 'Unknown',
          category: categoryName || 'uncategorised',
          notes
        });
        return;
      }

      if (!pair.from || !pair.to || pair.from === pair.to) {
        fail('Choose two different accounts for this transfer.');
      }

      transaction.account = accountId(pair.from, fail);
      transaction.destination = accountId(pair.to, fail);
    } else {
      transaction.account = accountId(accountName, fail);
      
      if (categoryName) {
        const key = type + ':' + categoryName;
        if (!categories.has(key)) {
          categories.set(key, {
            id: 'C' + (categories.size + 1),
            name: categoryName,
            type
          });
        }
        transaction.category = categories.get(key).id;
      } else {
        transaction.category = 'uncategorised';
      }
    }

    transactions.push(transaction);
  });

  // Collect all account names including from pending transfers
  const accountNames = [...new Set([
    ...accounts.keys(), 
    ...pendingTransfers.map(row => row.account).filter(Boolean)
  ])];

  const workspace = pendingTransfers.length ? null : {
    sample: false,
    accounts: [...accounts.values()],
    categories: [...categories.values()],
    transactions
  };
  
  return {
    workspace,
    pendingTransfers,
    accountNames
  };
}

// Export for use in browser/module context
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    readRupeeCsvRows,
    parseMyMoneyDate,
    parseMyMoneyAmount,
    myMoneyTransferPair,
    parseMyMoneyCsv
  };
}
