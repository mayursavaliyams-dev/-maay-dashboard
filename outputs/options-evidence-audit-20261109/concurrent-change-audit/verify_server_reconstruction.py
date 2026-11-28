from pathlib import Path
import hashlib
r=Path(__file__).resolve().parents[3]
b=(r/'server.js').read_bytes()
h=lambda x:hashlib.sha256(x).hexdigest()
assert h(b)=='6a732331698c0d226ca902321051b339e3f9189edbf1620ef5cf6fd4ff9c1136', 'Current server changed; re-audit before interpreting'
s=b.index(b'  /* official NSE feeds (announcements / board meetings / SAST)')
e=b.index(b"} catch (e) { console.error('[news-ai] mount failed:', e.message); }",s)
after=b[:s]+b[e:]
a=after.index(b'/* >>> bot-auditor (2026-11-09)')
z=after.index(b'/* <<< bot-auditor <<< */',a)+len(b'/* <<< bot-auditor <<< */')
z+=2 if after[z:z+2]==b'\r\n' else (1 if after[z:z+1]==b'\n' else 0)
before=after[:a]+after[z:]
assert h(after)=='dbf02c40301b2615df01f101474596b640f4c42f7cf499a1e5ebc247c5889c2f'
assert h(before)=='2da251a90d45bd96aaeff1148a899bb8fb12ec617f4be72433c98181da0ca881'
assert z-a==569 and e-s==440
print('PASS: exact before/after reconstruction; no files written')
