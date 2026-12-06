# MyMoney Import Audit Findings

## Verified Specifications (from wake comment)

### 1. Header & Row Parsing
- Trims whitespace around headers and cell values
- Handles trailing spaces after closing quotes

- GAP: Multiline NOTES fields not supported yet
- GAP: Unescaped double quotes inside notes need handling

### 2. Fresh Account Initialization
- Auto-creates accounts from transactions and transfers
- Opening balance of 0 for new accounts

### 3. Types, Transfers & Categories
- Maps (-) Expense, (+) Income, (*) Transfer
- Handles Source->Destination transfer format
- Need to confirm merge vs replace behavior for existing accounts

### 4. Interactive Clarification & Preview
- BLOCKER: No pre-import summary UI exists yet

## Technical Gaps in mymoney-import.js

### Current CSV Parser Issues
- Only handles standard CSV parsing
- Fails on multiline quoted fields
- Cannot handle unescaped quotes inside notes field

## Action Plan

1. Create hardened parser that handles:
   - Multiline NOTES with embedded newlines
   - Unescaped double quotes in notes
   - Proper trailing space handling

2. Build import UI components:
   - Pre-import summary screen
   - Interactive clarifications for ambiguous mappings
   - Confirmation before overwriting ledger

3. Add account merge/replace logic as configurable option

4. Create integration point with Rupee's Import MyMoney flow

## Questions for User Before Proceeding

1. Should existing accounts be merged (keep history) or replaced (clean slate)?
2. How should ambiguous category/amount mappings be flagged for manual review?
3. What preview information is most important to show before import?
