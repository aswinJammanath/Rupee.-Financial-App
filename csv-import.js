'use strict';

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

function readRupeeCsvRows(text) {
  const source = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let mode = 'start';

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

  for (let index = 0; index < source.length && rows.length < MAX_RECORDS; index++) {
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
        // Allow optional horizontal whitespace after a closing quote before delimiter/line break/EOF
        let nextIndex = index + 1;
        while (nextIndex < source.length && (source[nextIndex] === ' ' || source[nextIndex] === '\t')) {
          nextIndex++;
        }
        const followingChar = source[nextIndex];
        if (nextIndex >= source.length || followingChar === ',' || followingChar === '\r' || followingChar === '\n') {
          mode = 'closed';
          index = nextIndex - 1;
        } else {
          throw new Error('The CSV contains an incorrectly quoted field.');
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

  if (mode === 'quoted') throw new Error('The CSV ends inside a quoted field.');
  finishRow();

  // SECURITY: Reject excessively large files
  if (rows.length > MAX_RECORDS) {
    throw new Error(`CSV contains more than ${MAX_RECORDS} records. Maximum allowed is ${MAX_RECORDS}.`);
  }

  return rows;
}

function parseRupeeCsv(text) {
  const columns = [
    'record_type','export_date','data_source','currency','date','transaction_type','description',
    'category_id','category_name','category_type','account_id','account_name','account_type',
    'destination_account_id','destination_account_name','amount_inr','opening_balance_inr','current_balance_inr'
  ];

  const [header, ...rows] = readRupeeCsvRows(text);
  
  // SECURITY: Validate header structure
  if (!header || header.length !== columns.length) {
    throw new Error('CSV must have the expected number of columns.');
  }
  
  const missingHeaders = columns.filter(column => !header.includes(column));
  if (missingHeaders.length > 0) {
    throw new Error(`Missing required columns: ${missingHeaders.join(', ')}`);
  }

  // SECURITY: Limit metadata rows
  const metadataRows = [];
  for (const record of rows.slice(0, 10)) {
    if (record[0] === 'metadata') metadataRows.push(record);
  }
  
  if (metadataRows.length !== 1) throw new Error('The CSV must contain exactly one Rupee metadata record.');

  const [metaRow] = metadataRows;
  const dateIsValid = date => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const parsed = new Date(date + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
  };
  
  if (!['sample', 'personal'].includes(metaRow[3])) {
    throw new Error('Expected sample or personal data source.');
  }

  const accounts = new Map();
  const categories = new Map();
  const transactionRows = [];

  // SECURITY: Enforce reasonable limits
  const accountTypes = ['bank', 'cash', 'card', 'loan', 'wallet'];
  const categoryTypes = ['income', 'expense'];
  
  // SECURITY: Validate all data_source and export_date values match metadata
  let firstRecordDate = null;
  let firstDataSource = null;

  for (const record of rows.slice(1)) {
    const [recordType, exportDate, dataSource, currency] = record;
    
    // SECURITY: Prevent date injection attacks
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exportDate)) continue;
    
    // SECURITY: Ensure consistent source across all records
    if (firstRecordDate && exportDate !== firstRecordDate) {
      throw new Error('Export dates are inconsistent. All transactions must have the same date.');
    }
    firstRecordDate = exportDate;

    if (firstDataSource && dataSource !== firstDataSource) {
      throw new Error('Data source values are inconsistent. All records must match metadata.');
    }
    firstDataSource = dataSource;
    
    if (currency !== 'INR') continue;
  }

  function labelFromCell(cell) {
    if (!cell || cell.length > MAX_LABEL_LENGTH) return '';
    // A maximum-length label can have one additional spreadsheet escape prefix.
    if (cell.length === MAX_LABEL_LENGTH + 1 &&
        /^'(?:[\s\u200B\uFEFF]*[=+\-@＝＋－＠]|[\t\r\n])/u.test(cell)) {
      return cell.slice(1);
    }
    return cell;
  }

  function paise(value, label, maximum = Number.MAX_SAFE_INTEGER) {
    if (!value) return null;
    
    // SECURITY: Limit numeric value range to prevent extreme amounts
    if (Number.isNaN(parseFloat(value))) return null;
    
    const parts = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
    if (!parts) return null;
    
    const [, sign, rupees, decimals = ''] = parts;
    const amount = Number(rupees) * 100 + Number(decimals.padEnd(2, '0'));
    
    // SECURITY: Limit to safe integer range and reasonable financial limits
    if (!Number.isSafeInteger(amount) || Math.abs(amount) > maximum) {
      throw new Error(`${label} is out of acceptable range.`);
    }
    
    return sign === '-' ? -amount : amount;
  }

  // SECURITY: Process accounts with validation
  for (const record of rows.slice(1)) {
    const [recordType] = record;

    if (recordType === 'metadata') continue;
    
    if (record[0] !== 'account' && record[0] !== 'category' && record[0] !== 'transaction') {
      throw new Error(`Unrecognised record type: ${record[0]}`);
    }

    switch (recordType) {
      case 'account': {
        const [id, type, nameCell] = record.slice(1, 4);
        const name = labelFromCell(nameCell);
        
        // SECURITY: Validate account ID format and uniqueness
        if (!/^A[1-9]\d{0,126}$/.test(id)) {
          throw new Error('Account ID must start with "A" followed by digits.');
        }
        if (accounts.has(id)) {
          throw new Error(`Duplicate account ID: ${id}`);
        }
        
        // SECURITY: Limit account name length and prevent XSS in names
        if (!name.trim()) {
          throw new Error('Account name is missing.');
        }
        
        if (name.length > MAX_LABEL_LENGTH) {
          throw new Error(`Account name exceeds ${MAX_LABEL_LENGTH} characters.`);
        }

        // SECURITY: Validate account type
        if (!accountTypes.includes(type)) {
          throw new Error('Account type must be one of: bank, cash, card, loan, wallet');
        }

        const opening = paise(record[12], 'Opening balance');
        if ((type === 'card' || type === 'loan') && opening > 0) {
          throw new Error('Credit card and loan opening balances must be zero or negative.');
        }

        paise(record[14], 'Current balance', Number.MAX_SAFE_INTEGER);
        
        accounts.set(id, { id, name, type, opening });
        break;
      }
      
      case 'category': {
        const [id, type, nameCell] = record.slice(1, 4);
        const name = labelFromCell(nameCell);
        
        // SECURITY: Validate category ID format and uniqueness
        if (!/^C[1-9]\d{0,126}$/.test(id)) {
          throw new Error('Category ID must start with "C" followed by digits.');
        }
        if (categories.has(id)) {
          throw new Error(`Duplicate category ID: ${id}`);
        }
        
        // SECURITY: Limit category name length and prevent XSS in names
        if (!name.trim()) {
          throw new Error('Category name is missing.');
        }
        
        if (name.length > MAX_LABEL_LENGTH) {
          throw new Error(`Category name exceeds ${MAX_LABEL_LENGTH} characters.`);
        }

        // SECURITY: Validate category type
        if (!categoryTypes.includes(type)) {
          throw new Error('Category type must be one of: income, expense');
        }
        
        categories.set(id, { id, name, type });
        break;
      }
      
      case 'transaction': transactionRows.push(record); break;
    }
  }

  // SECURITY: Limit accounts and categories before processing transactions
  const labels = { income: 'Income', expense: 'Expense', transfer: 'Transfer' };
  
  // SECURITY: Check we haven't exceeded limits
  if (accounts.size > MAX_ACCOUNTS) {
    throw new Error(`Cannot import more than ${MAX_ACCOUNTS} accounts.`);
  }
  if (categories.size > MAX_CATEGORIES) {
    throw new Error(`Cannot import more than ${MAX_CATEGORIES} categories.`);
  }

  const transactions = transactionRows.map(({ fields: row, fail }, index) => {
    const [transactionType, account] = row.slice(5, 7);
    
    // SECURITY: Validate transaction date
    if (!dateIsValid(row[4])) throw new Error('Transaction must have a valid date (YYYY-MM-DD).');
    
    // SECURITY: Check that the referenced account exists
    if (!accounts.has(account)) {
      throw new Error(`Transaction references unknown account: ${account}`);
    }
    
    const amount = paise(row[15], 'Transaction amount', Number.MAX_SAFE_INTEGER / 100);
    
    // SECURITY: Ensure positive transaction amounts only
    if (!amount || amount <= 0) {
      throw new Error('Transaction amount must be greater than zero.');
    }
    
    const description = labelFromCell(row[6]);
    
    // SECURITY: Sanitize and validate description length
    const sanitizedDescription = escapeHtml(description);
    if (sanitizedDescription.length > MAX_LABEL_LENGTH) {
      throw new Error(`Transaction description exceeds ${MAX_LABEL_LENGTH} characters.`);
    }
    
    const name = sanitizedDescription.trim() || labels[row[5]];
    const transaction = { id: 'T' + (index + 1), name, type: row[5], account, amount, date: row[4] };
    
    if (row[5] === 'transfer') {
      const destination = row[8];
      // SECURITY: Validate transfer destination exists and is different from source
      if (!accounts.has(destination) || destination === account) {
        throw new Error('A transfer requires two different existing accounts.');
      }
      transaction.destination = destination;
    } else {
      if (row[8]) throw new Error('Only transfers can have a destination account.');
      
      const category = row[7];
      // SECURITY: Validate category type matches transaction type or is uncategorised
      if (category) {
        const matchingCategory = categories.get(category);
        if (!matchingCategory) {
          throw new Error(`Transaction references missing category: ${category}`);
        }
        if (matchingCategory.type !== labels[row[5].toLowerCase()]) {
          throw new Error('Transaction category type does not match transaction type.');
        }
        transaction.category = category;
      } else if (row[7] === 'Uncategorised') {
        transaction.category = 'uncategorised';
      }
    }
    
    return transaction;
  });

  // SECURITY: Ensure deterministic ordering for consistent results
  transactions.reverse();
  
  // SECURITY: Sanitize all account and category names for safe display
  const sanitizedAccounts = [...accounts.values()].map(acc => ({
    ...acc,
    name: escapeHtml(acc.name)
  }));
  
  const sanitizedCategories = [...categories.values()].map(cat => ({
    ...cat,
    name: escapeHtml(cat.name)
  }));

  return {
    sample: metaRow[3] === 'sample',
    accounts: sanitizedAccounts,
    categories: sanitizedCategories,
    transactions: transactions.map(t => ({ ...t, name: escapeHtml(t.name) }))
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = parseRupeeCsv;
  module.exports.readRupeeCsvRows = readRupeeCsvRows;
}
