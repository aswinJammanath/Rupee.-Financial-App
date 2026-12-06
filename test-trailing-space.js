const csv = require('./csv-import.js');

const csvText = '"TIME","TYPE","AMOUNT","CATEGORY","ACCOUNT","NOTES" \n"Sep 30, 2025 11:55 PM",(-) Expense,440.00,Food,Scapia Credit Card,Sweets" \n';

try {
  const result = csv(csvText);
  console.log('SUCCESS: Parsed', result.transactions.length, 'transactions');
} catch(e) {
  console.log('ERROR:', e.message);
}
