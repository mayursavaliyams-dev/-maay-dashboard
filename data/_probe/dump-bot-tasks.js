// Read-only: dump full task definitions (actions + triggers) for the bot task list.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const outDir = __dirname;
const roots = ['']; // all in root folder apparently
const wanted = [
  'Antigravity-Bot-Auto-Start',
  'AntigravityBot-Server',
  'AntigravityBot-Tunnel',
  'Codex-StockPaper-Backfill-1m',
  'Expiry-Friday-5x EVENTS-EOD',
  'Expiry-Friday-5x EVENTS-PREOPEN',
  'Expiry-Friday-5x opening-drive-forward',
  'Expiry-Friday-5x OUTLOOK-EARLY',
  'Expiry-Friday-5x OUTLOOK-EVENING',
  'Expiry-Friday-5x OUTLOOK-MEASURE',
  'Expiry-Friday-5x OUTLOOK-MORNING',
  'Expiry-Friday-5x RESULTS-WATCH',
  'Expiry-Friday-5x results-watch-enable',
  'Expiry-Friday-5x watchdog',
  'Expiry5x-AutoStart',
];

for (const name of wanted) {
  const safe = name.replace(/[^\w-]/g, '_');
  const cmd = 'schtasks.exe /Query /XML "' + name + '"';
  try {
    const xml = execSync(cmd, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
    fs.writeFileSync(path.join(outDir, safe + '.xml'), xml);
    console.log('OK  ' + name + '  (' + xml.length + ' bytes XML)');
  } catch (e) {
    console.log('FAIL ' + name + ' :: ' + String(e.message).split('\n')[0]);
  }
}
