'use strict';
// T138 batch 5 - name the 27 tier-4 silent catches in server.js. Idempotent.
const fs = require('fs');
const S = 'C:/Users/Admin/Downloads/Expiry-Friday-5x/server.js';
let src = fs.readFileSync(S, 'utf8');
let errors = 0;

function patch(tag, old, neu) {
  const parts = src.split(old);
  if (parts.length === 1) { console.error(tag + ': NOT FOUND'); errors++; return; }
  if (parts.length > 2) { console.error(tag + ': MULTI ' + (parts.length-1)); errors++; return; }
  src = parts[0] + neu + parts[1];
  console.log(tag + ': OK');
}
