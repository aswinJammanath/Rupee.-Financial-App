// Test trailing space handling for MyMoney CSV imports
const csvContent = `TIME,TYPE,AMOUNT,CATEGORY,ACCOUNT,NOTES
"Sep 30, 2025 11:55 PM","(-) Expense","440.00","Food","Scapia Credit Card","Sweets" 
"Oct 13, 2026 11:55 AM",(+ Income,"1200.00","Salary","Savings","Bonus from employer"
`;

console.log("Testing MyMoney CSV with trailing spaces after quotes...");
console.log(csvContent);
try {
  const rows = require('csv').parse(csvContent);
  console.log('SUCCESS: Parsed', rows.length, 'rows');
} catch(e) {
  console.log('ERROR:', e.message);
}
