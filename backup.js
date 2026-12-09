'use strict';

const {createRupeeBackup, restoreRupeeBackup} = (() => {
 const format = 'rupee-workspace';
 const version = 1;
 const iterations = 600000;
 const maxFileSize = 20 * 1024 * 1024;
 const encoder = new TextEncoder();
 const decoder = new TextDecoder('utf-8', {fatal:true});
 const context = encoder.encode(format + '/v' + version);
 const accountTypes = new Set(['bank','cash','card','loan','wallet']);
 const entryTypes = new Set(['income','expense','transfer']);
 const categoryTypes = new Set(['income','expense']);
 const fonts = new Set(['System','Humanist','Georgia','Monospace']);
 const sizes = new Set(['13','14','16','18']);

 function browserCrypto() {
  if (!globalThis.crypto?.subtle) {
   throw new Error('Encrypted backups require a browser connection using HTTPS or localhost.');
  }
  return globalThis.crypto;
 }

 function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
 }

 function isId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
 }

 function isLabel(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 2000;
 }

 function isPaise(value) {
  return Number.isSafeInteger(value) && Math.abs(value) <= 10000000000000;
 }

 function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const parsed = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0,10) === value;
 }

 function isTime(value) {
  return typeof value === 'string' && /^(1[0-2]|[1-9]):[0-5]\d\s(?:AM|PM)$/.test(value);
 }

 function assert(condition, details) {
  if (!condition) throw new Error('Invalid workspace data. ' + details);
 }

 function validateWorkspace(workspace) {
  assert(isRecord(workspace) && typeof workspace.sample === 'boolean', 'The workspace information is missing.');
  assert(Array.isArray(workspace.accounts) && Array.isArray(workspace.categories) && Array.isArray(workspace.transactions),
   'Accounts, categories or transactions are missing.');
  const appearance = workspace.appearance;
  assert(isRecord(appearance) && typeof appearance.accent === 'string' && /^#[\da-f]{6}$/i.test(appearance.accent) &&
   fonts.has(appearance.font) && sizes.has(appearance.size), 'The appearance settings are invalid.');

  const accountIds = new Set();
  const accounts = workspace.accounts.map(account => {
   assert(isRecord(account) && isId(account.id) && isLabel(account.name) && accountTypes.has(account.type) &&
    isPaise(account.opening) && !accountIds.has(account.id), 'An account is invalid or duplicated.');
   const {id, name, type, opening, limit} = account;
   assert((type !== 'card' && type !== 'loan') || opening <= 0, 'A debt account has an invalid opening balance.');
   accountIds.add(id);
   const entry = {id,name,type,opening};
   if (type === 'card' && limit !== undefined) {
    assert(isPaise(limit) && limit >= 0, 'A credit card has an invalid credit limit.');
    entry.limit = limit;
   }
   return entry;
  });

  const categoryById = new Map();
  const categories = workspace.categories.map(category => {
   assert(isRecord(category) && isId(category.id) && isLabel(category.name) && categoryTypes.has(category.type) &&
    !categoryById.has(category.id), 'A category is invalid or duplicated.');
   const {id, name, type} = category;
   categoryById.set(id,type);
   return {id,name,type};
  });

  const entryIds = new Set();
  const transactions = workspace.transactions.map(transaction => {
   assert(isRecord(transaction) && isId(transaction.id) && isLabel(transaction.name) && entryTypes.has(transaction.type) &&
    accountIds.has(transaction.account) && isPaise(transaction.amount) && transaction.amount > 0 && isDate(transaction.date) &&
    !entryIds.has(transaction.id), 'A transaction is invalid or duplicated.');
   const {id, name, type, account, amount, date, time, destination, category} = transaction;
   entryIds.add(id);
   const entry = {id,name,type,account,amount,date};
   if (time !== undefined) {
    assert(isTime(time), 'A transaction has an invalid time.');
    entry.time = time;
   }
   if (type === 'transfer') {
    assert(accountIds.has(destination) && account !== destination, 'A transfer needs two different accounts.');
    entry.destination = destination;
   } else {
    assert(categoryById.get(category) === type ||
     (category === 'uncategorised' && !categoryById.has(category)), 'A transaction has an invalid category.');
    entry.category = category;
   }
   return entry;
  });

  const {accent, font, size} = appearance;
  return {sample:workspace.sample,accounts,categories,transactions,appearance:{accent,font,size}};
 }

 function base64(bytes) {
  let binary = '';
  for (let start = 0; start < bytes.length; start += 16384) {
   binary += String.fromCharCode(...bytes.subarray(start,start + 16384));
  }
  return btoa(binary);
 }

 function parseBackup(text) {
  if (typeof text !== 'string' || text.length > maxFileSize) throw new Error('Choose a Rupee backup under 20 MB.');
  try {
   const file = JSON.parse(text);
   if (!isRecord(file) || file.format !== format) throw new Error();
   if (file.version !== version) return {unsupported:true};
   if (typeof file.salt !== 'string' || file.salt.length !== 24 ||
       typeof file.iv !== 'string' || file.iv.length !== 16 || typeof file.ciphertext !== 'string') throw new Error();
   const salt = Uint8Array.from(atob(file.salt), character => character.charCodeAt(0));
   const iv = Uint8Array.from(atob(file.iv), character => character.charCodeAt(0));
   if (salt.length !== 16 || iv.length !== 12) throw new Error();
   const binary = atob(file.ciphertext);
   if (binary.length < 16) throw new Error();
   const ciphertext = Uint8Array.from(binary, character => character.charCodeAt(0));
   return {salt,iv,ciphertext};
  } catch {
   throw new Error('This file is not a valid Rupee backup.');
  }
 }

 async function deriveKey(crypto, password, salt, usage) {
  const material = await crypto.subtle.importKey('raw',encoder.encode(password),{name:'PBKDF2'},false,['deriveKey']);
  return crypto.subtle.deriveKey(
   {name:'PBKDF2',salt,iterations,hash:'SHA-256'},
   material,{name:'AES-GCM',length:256},false,[usage]
  );
 }

 async function createRupeeBackup(workspace, password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256 || !password.trim()) {
   throw new Error('Choose a password with 12 to 256 characters.');
  }
  const data = encoder.encode(JSON.stringify(validateWorkspace(workspace)));
  // Allow for the envelope, Base64 expansion and the GCM authentication tag.
  if (data.length > maxFileSize * 3 / 4 - 1024) throw new Error('The workspace is too large for a single backup file.');
  const crypto = browserCrypto();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(crypto,password,salt,'encrypt');
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context},key,data);
  return JSON.stringify({
   format,version,salt:base64(salt),iv:base64(iv),ciphertext:base64(new Uint8Array(encrypted))
  });
 }

 async function restoreRupeeBackup(text, password) {
  if (typeof password !== 'string' || !password.length || password.length > 256) {
   throw new Error('Enter the password for this backup.');
  }
  const file = parseBackup(text);
  if (file.unsupported) throw new Error('This backup version is not supported by this copy of Rupee.');
  const {salt, iv, ciphertext} = file;
  const crypto = browserCrypto();
  const key = await deriveKey(crypto,password,salt,'decrypt');
  let workspace;
  try {
   const plaintext = await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:context},key,ciphertext);
   workspace = JSON.parse(decoder.decode(plaintext));
  } catch {
   throw new Error('Could not open the backup. Check the password and that the file is intact.');
  }
  return validateWorkspace(workspace);
 }

 return {createRupeeBackup,restoreRupeeBackup};
})();
