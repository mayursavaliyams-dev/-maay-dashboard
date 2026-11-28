"""Independent offline comparison of the eight already-fetched Q3 responses.
No new provider requests, authentication or application module imports.
"""
from pathlib import Path
from datetime import datetime, timezone, timedelta
import gzip,json,hashlib
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]
Q3=ROOT/'outputs/dhan-october-cache-audit-20261109'
results=json.loads((Q3/'result.json').read_text())
assert results['planned']==results['sent']==results['completed']==8 and results['stopped'] is None
assert len(results['networkLog'])==8 and all(x['status']==200 for x in results['networkLog'])
fields={'open':'o','high':'h','low':'l','close':'c','volume':'v','oi':'oi','iv':'iv','spot':'spot','strike':'strike'}
ist=timezone(timedelta(hours=5,minutes=30))
rows=[]; assertions=0
for item in results['results']:
    symbol=item['symbol']; typ=item['type']; day=item['date']
    stem=f'{symbol}_{typ}_ATM_{day}_{day}'
    response=Q3/(stem+'.response.json')
    cache=ROOT/'bt-data/stock-paper-1m-20261020/cache'/symbol/'2026'/(stem+'.json.gz')
    fresh=json.loads(response.read_text())['data'][typ.lower()]
    with gzip.open(cache,'rt',encoding='utf-8') as f: old=json.load(f)
    keep=[]; excluded=0; excluded_dates=set()
    for i,t in enumerate(fresh['timestamp']):
        sec=t/1000 if t>1e12 else t
        dt=datetime.fromtimestamp(sec,ist)
        if dt.strftime('%Y-%m-%d')==day:keep.append((sec,i,dt))
        else:excluded+=1;excluded_dates.add(dt.strftime('%Y-%m-%d'))
    assert [t for t,i,d in keep]==old['t'];assertions+=1
    for raw,dest in fields.items():
        assert len(fresh[raw])==len(fresh['timestamp']);assertions+=1
        for n,(_,i,_) in enumerate(keep):
            assert fresh[raw][i]==old[dest][n],(symbol,typ,n,raw);assertions+=1
    strikes=[fresh['strike'][i] for _,i,_ in keep]
    after=sum(d.hour*60+d.minute>=15*60+30 for _,_,d in keep)
    switches=sum(a!=b for a,b in zip(strikes,strikes[1:]))
    rows.append({'symbol':symbol,'type':typ,'day':day,'rawBars':len(fresh['timestamp']),
      'retainedBars':len(keep),'excludedOtherDateBars':excluded,'excludedDates':sorted(excluded_dates),
      'exactTimestampAndNineFields':True,'post1529Rows':after,
      'uniqueStrikes':sorted(set(strikes)),'strikeSwitches':switches,
      'cacheSha256':hashlib.sha256(cache.read_bytes()).hexdigest(),
      'responseSha256':hashlib.sha256(response.read_bytes()).hexdigest()})
assert len(rows)==8
summary={'status':'PASS','assertions':assertions,'providerRequestsByThisVerifier':0,
  'rawBars':sum(x['rawBars'] for x in rows),'retainedBars':sum(x['retainedBars'] for x in rows),
  'excludedOtherDateBars':sum(x['excludedOtherDateBars'] for x in rows),
  'post1529Rows':sum(x['post1529Rows'] for x in rows),'samples':rows,
  'limits':'Only reproducibility of eight rolling ATM samples. Same strike at each matched timestamp is not constant strike over time or verified exact expiry. No execution or G2 certification.'}
(HERE/'q3-independent-verification.json').write_text(json.dumps(summary,indent=2)+'\n')
print(json.dumps(summary,indent=2))
