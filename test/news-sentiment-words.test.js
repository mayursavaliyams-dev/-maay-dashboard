'use strict';
/* @test:unit @test:regression — 03-10-2026: news-engine sentiment matches WHOLE words. Found on the News Panel's
   first read: BEAR "ban" inside "Bank" made "HDFC Bank appoints Anup Bagchi as MD and CEO" read −33. */
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const { sentiment } = require('../news-engine.js');
console.log('news sentiment — whole words\n');
ok(sentiment('HDFC Bank appoints Anup Bagchi as MD and CEO').score === 0, '"Bank" is not the word "ban"');
ok(sentiment('Tata Steel executes plan').score === 0 && sentiment('shortfall in revenue').score === 0, '"executes" is not "cut", "shortfall" is not "fall"');
ok(sentiment('Sebi bans promoter for two years').score < 0 && sentiment('stocks fall on tariff fears').score < 0, 'real bear words still count');
ok(sentiment('company optimistic on growth').score > 0 && sentiment('Infosys bags order worth Rs 500 crore').score > 0, 'stems ("optimis") and phrases ("bags order") still count');
ok(sentiment('order not approved by the board').score < 0, 'negation near a bull word still flips it');
console.log(`\n${n} assertions passed`);
