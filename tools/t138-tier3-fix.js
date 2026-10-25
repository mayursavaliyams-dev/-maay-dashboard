// T138 tier-3: named the 4 silent catches in server.js (PERF-DEBT sites 1,2,3,4).
// Heredoc-safe + CRLF-safe: core2 is built from parts so no \r literal survives the heredoc.
const fs = require('fs');
const F = 'C:/Users/Admin/Downloads/Expiry-Friday-5x/server.js';
const src = fs.readFileSync(F, 'utf8');

let done = {};
function replaceAllOnce(str, core, newCore, tag) {
  const parts = str.split(core);
  if (parts.length === 1) throw new Error('NOT FOUND [' + tag + ']: ' + JSON.stringify(core.slice(0, 80)));
  const c = parts.length - 1;
  if (c !== 1) throw new Error('EXPECTS-1 [' + tag + '] got ' + c + ': ' + JSON.stringify(core.slice(0, 80)));
  done[tag] = c;
  return parts[0] + newCore + parts[1];
}

let out = src;
const NL = String.fromCharCode(92) + 'n'; // literal backslash-n as written in server.js source
const CRLF = '\r' + '\n'; // built from char codes so the heredoc cannot eat it

// site 1: crash-guard appendFileSync catch (line ~114)
const s1 = 'try { fsCrash.appendFileSync(crashLog, `[${ts}] ${kind}' + NL + '${msg}' + NL + NL + '`); } catch {}';
out = replaceAllOnce(out, s1,
  s1.replace('} catch {}', "} catch (e) { _noteCatch('crash-guard-log', e); } // T138 tier-3: named catch, append kept"), 'site1');

// site 2: _confluenceBias — core2 built as bias line + CRLF + '    }' + CRLF + catch line
const core2 = 'if (sig) bias = sig.confluence.bias;' + CRLF + '    }' + CRLF + '  } catch (_) {}';
const has2 = out.split(core2).length;
if (has2 !== 2) throw new Error('site2 core2 occurrences = ' + (has2 - 1));
out = out.split(core2)[0]
  + 'if (sig) bias = sig.confluence.bias;' + CRLF + '    }' + CRLF + "  } catch (e) { _noteCatch('confluence-bias', e); } // T138 tier-3: named catch, bias stays"
  + out.split(core2)[1];
done['site2'] = 1;

// sites 3 + 4: identical analytics line in early-signals (~6958) and hl-accuracy (~7011)
const s3 = 'try { const a = await _psFetchAnalytics(inst); if (a) { atm = a.atm; step = a.step; } } catch (_) {}';
const parts3 = out.split(s3);
if (parts3.length - 1 !== 2) throw new Error('site3/4 occurrences = ' + (parts3.length - 1));
out = parts3[0]
  + s3.replace('} catch (_) {}', "} catch (e) { _noteCatch('early-signals-analytics', e); } // T138 tier-3: named catch, defaults kept")
  + parts3[1]
  + s3.replace('} catch (_) {}', "} catch (e) { _noteCatch('hl-accuracy-analytics', e); } // T138 tier-3: named catch, defaults kept")
  + parts3[2];
done['site3'] = 1; done['site4'] = 1;

// sanity: no bare analytics catch remains; all four tagged catches present
if (out.split('step = a.step; } } catch (_) {}').length !== 1) throw new Error('bare analytics catch still present');
for (const t of ['crash-guard-log', 'confluence-bias', 'early-signals-analytics', 'hl-accuracy-analytics']) {
  if (out.indexOf(t) < 0) throw new Error('missing tag: ' + t);
}

fs.writeFileSync(F, out);
console.log('T138 tier-3 done:', JSON.stringify(done));
