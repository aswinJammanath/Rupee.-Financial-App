'use strict';

/**
 * Hardened CSV parser for MyMoney imports
 * Handles multiline quoted fields, literal quotes within quoted text,
 * trailing spaces, header/cell trimming, and 12-hour AM/PM timestamps
 */

// Month name lookup for date parsing
const myMoneyMonths = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december'
];

function format12HourTime(hour24, minute) {
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
}

/**
 * Parse MyMoney dates and optional 12-hour AM/PM (or 24-hour) timestamps
 * into { date: 'YYYY-MM-DD', time: 'h:mm AM/PM' | null }
 */
function parseMyMoneyDateTime(value, dateOrder = 'DMY') {
  if (!value || typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const numeric = /^(\d{1,4})([-/.])(\d{1,2})\2(\d{1,4})(.*)$/u.exec(trimmed);
  let year, month, day, suffix;
  if (numeric) {
    const [, first, , second, third] = numeric;
    const yearFirst = first.length === 4;
    year = yearFirst ? first : third;
    month = yearFirst || dateOrder === 'DMY' ? second : first;
    day = yearFirst ? third : dateOrder === 'DMY' ? first : second;
    suffix = numeric[5];
  } else {
    const written = /^([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})(.*)$/iu.exec(trimmed);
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
  let time = null;
  if (suffix && suffix.trim()) {
    const match = /^(?:T|[ ,]+)(\d{1,2}):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?(?:\s*(am|pm))?(?:\s*(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d))?$/iu.exec(suffix);
    if (!match) return null;
    const rawHour = Number(match[1]);
    const minute = Number(match[2]);
    const meridiem = match[3] ? match[3].toUpperCase() : null;
    if (meridiem ? rawHour < 1 || rawHour > 12 : rawHour > 23) return null;
    time = meridiem
      ? `${rawHour}:${String(minute).padStart(2, '0')} ${meridiem}`
      : format12HourTime(rawHour, minute);
  }

  const date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  const parsed = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return null;
  }

  return { date, time };
}

/**
 * Parse MyMoney dates in DMY, MDY, or month-name formats
 */
function parseMyMoneyDate(value, dateOrder) {
  return parseMyMoneyDateTime(value, dateOrder)?.date ?? null;
}

/**
 * Parse INR amounts handling various formats and signs
 */
function parseMyMoneyAmount(value) {
  if (!value || typeof value !== 'string') return null;

  // Handle Unicode minus
  let text = value.trim().replace('−', '-');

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
  const arrows = /\s*(→|⟶|⇒|->|←|⟵|⇐|<-)\s*/u;
  const parts = account.split(arrows);

  if (parts.length !== 3 || !parts[0] || !parts[2]) return null;

  const [first, arrow, last] = parts;

  // Arrows point from source to destination: Savings->Cash means Cash is destination
  const directionCorrect = /^(?:→|⟶|⇒|->)$/u.test(arrow);
  return {
    from: directionCorrect ? first : last,
    to: directionCorrect ? last : first
  };
}

/**
 * Read CSV rows handling multiline quoted fields, escaped/literal quotes,
 * and trailing horizontal spaces after closing quotes.
 */
function readRupeeCsvRows(text) {
  if (!text || typeof text !== 'string') return [];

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
        if (char === '\r' && source[index + 1] === '\n') {
          field += '\n';
          index++;
        } else {
          field += char;
        }
      } else if (source[index + 1] === '"') {
        field += '"';
        index++;
      } else {
        let nextIndex = index + 1;
        while (nextIndex < source.length && (source[nextIndex] === ' ' || source[nextIndex] === '\t')) {
          nextIndex++;
        }
        const followingChar = source[nextIndex];
        if (nextIndex >= source.length || followingChar === ',' || followingChar === '\r' || followingChar === '\n') {
          mode = 'closed';
          index = nextIndex - 1;
        } else {
          // Literal unescaped quote inside a quoted field (e.g. 12.7" 3K Display)
          field += '"';
        }
      }
    } else if (char === ',') {
      finishField();
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && source[index + 1] === '\n') index++;
      finishRow();
    } else if (char === '"' && mode === 'start') {
      field = '';
      mode = 'quoted';
    } else if (char === '"' || mode === 'closed') {
      throw new Error('The CSV contains an incorrectly quoted field.');
    } else {
      field += char;
      if (mode !== 'start' || (char !== ' ' && char !== '\t')) {
        mode = 'plain';
      }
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

  if (!text || typeof text !== 'string') {
    throw new Error('MyMoney CSV content is missing.');
  }
  if (!['DMY', 'MDY'].includes(dateOrder)) {
    throw new Error('Choose the date order for this file.');
  }

  const requiredHeaders = ['time', 'type', 'amount', 'category', 'account', 'notes'];
  const [firstRow, ...rows] = readRupeeCsvRows(text);

  const header = (firstRow || []).map(name => {
    const normalized = name.trim().toLowerCase();
    return normalized === 'categories' ? 'category' : normalized;
  });

  if (!header.length || new Set(header).size !== header.length || requiredHeaders.some(name => !header.includes(name))) {
    throw new Error('MyMoney CSV must have headers: TIME, TYPE, AMOUNT, CATEGORY, ACCOUNT, NOTES');
  }

  if (!rows.length) {
    throw new Error('The MyMoney CSV contains no transactions.');
  }

  const labels = { income: 'Income', expense: 'Expense', transfer: 'Transfer' };
  const markedTypes = { '+': 'income', '-': 'expense', '*': 'transfer' };

  const accounts = new Map();
  const categories = new Map();
  const pendingTransfers = [];
  const transactions = [];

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

  rows.forEach((cells, rowIndex) => {
    const rowNumber = rowIndex + 2;
    const fail = message => {
      throw new Error(`MyMoney CSV record ${rowNumber}: ${message}`);
    };

    if (cells.length !== header.length) {
      fail('Expected the same number of fields as the header.');
    }

    // Trim all cell values while preserving embedded newlines inside NOTES
    const row = Object.fromEntries(
      header.map((name, columnIndex) => [name, cells[columnIndex].trim()])
    );

    // Parse and normalize transaction type: (-) Expense, (+) Income, (*) Transfer
    const rawType = row.type.toLowerCase();
    const marked = /^\(([+*-])\)\s*(income|expense|transfer)?$/u.exec(rawType);
    const markedType = marked && markedTypes[marked[1]];
    const type = markedType && (!marked[2] || marked[2] === markedType) ? markedType : rawType;

    if (!Object.hasOwn(labels, type)) {
      fail('Use Income, Expense or Transfer for the transaction type.');
    }

    // Parse date and 12-hour AM/PM time
    const parsedTime = parseMyMoneyDateTime(row.time, dateOrder);
    if (!parsedTime) {
      fail('Use a valid date with a four-digit year and check the selected date order.');
    }
    const { date, time } = parsedTime;

    // Validate currency if present
    if (row.currency && !/^(?:INR|₹)$/iu.test(row.currency)) {
      fail('Only INR transactions can be imported.');
    }

    // Parse amount
    const signedAmount = parseMyMoneyAmount(row.amount);
    if (!signedAmount || (type === 'income' && signedAmount < 0)) {
      fail('Use a nonzero INR amount with up to two decimal places. Income amounts must be positive.');
    }

    const amount = Math.abs(signedAmount);
    const accountName = row.account;
    const categoryName = row.category;
    const notes = row.notes;

    if (notes.length > 2000) {
      fail('Notes can contain up to 2,000 characters.');
    }
    if (categoryName.length > 2000) {
      fail('Category names can contain up to 2,000 characters.');
    }

    const transactionName = notes || categoryName || labels[type];

    const transaction = {
      id: 'T' + (rowIndex + 1),
      name: transactionName,
      type,
      amount,
      date
    };
    if (time) {
      transaction.time = time;
    }

    if (type === 'transfer') {
      const supplied = Object.hasOwn(transfers, rowNumber) ? transfers[rowNumber] : null;
      const pair = supplied ? {
        from: supplied.from?.trim(),
        to: supplied.to?.trim()
      } : myMoneyTransferPair(accountName);

      if (!pair) {
        pendingTransfers.push({
          rowNumber,
          date,
          ...(time ? { time } : {}),
          amount,
          account: accountName,
          category: categoryName,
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
    parseMyMoneyDateTime,
    parseMyMoneyDate,
    parseMyMoneyAmount,
    myMoneyTransferPair,
    parseMyMoneyCsv
  };
}
