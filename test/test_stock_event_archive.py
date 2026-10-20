import importlib.util,io,json,tempfile,unittest,zipfile
from pathlib import Path
s=importlib.util.spec_from_file_location('a',Path(__file__).parents[1]/'tools/stock-event-archive.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
def fixture(day='2024-07-15',extra=''):
 b=io.BytesIO()
 with zipfile.ZipFile(b,'w') as z:z.writestr('a.csv','TradDt,FinInstrmTp,TckrSymb,XpryDt,StrkPric,OptnTp,ClsPric,OpnIntrst,TtlTradgVol\n'+f'{day},STO,OLD,2024-07-25,100,CE,2,100,5\n{day},STO,OLD,2024-07-25,100,PE,3,200,10\n'+extra)
 return b.getvalue()
class ArchiveTests(unittest.TestCase):
 def test_exact_archive(self):self.assertEqual(m.validate(fixture(),'2024-07-15')['types'],{'CE':1,'PE':1})
 def test_date_and_duplicate(self):
  with self.assertRaises(ValueError):m.validate(fixture(),'2024-07-16')
  with self.assertRaises(ValueError):m.validate(fixture(extra='2024-07-15,STO,OLD,2024-07-25,100,CE,2,100,5\n'),'2024-07-15')
 def test_invalid_payload(self):
  with self.assertRaises(zipfile.BadZipFile):m.validate(b'<html>blocked</html>','2024-07-15')
 def test_changed_cached_archive_rejected_without_request(self):
  with tempfile.TemporaryDirectory() as t:
   root=Path(t);cal=root/'cal.json';cal.write_text(json.dumps({'session_dates':['2024-07-15'],'unresolved_gaps':[]}));out=root/'out'
   m.collect(root,out,cal,'2024-07-15','2024-07-15',fetch=lambda _:fixture(),sleep=lambda _:None)
   f=next((out/'archives').glob('*.zip'));f.write_bytes(fixture(extra='2024-07-15,STO,OTHER,2024-07-25,100,CE,2,100,5\n'))
   def forbidden(_):raise AssertionError('Must not redownload silently')
   r=m.collect(root,out,cal,'2024-07-15','2024-07-15',fetch=forbidden,sleep=lambda _:None)
   self.assertEqual(r['status'],'STOPPED_ERROR');self.assertIn('hash changed',r['errors'][0]['message'])
 def test_resume_bound_and_stop_on_error(self):
  with tempfile.TemporaryDirectory() as t:
   root=Path(t);cal=root/'cal.json';cal.write_text(json.dumps({'session_dates':['2024-07-15','2024-07-16'],'unresolved_gaps':[]}));out=root/'out';calls=[]
   def fetch(u):calls.append(u);return fixture()
   r=m.collect(root,out,cal,'2024-07-15','2024-07-16',1,fetch,lambda _:None);self.assertEqual(r['status'],'BOUNDED_LIMIT');self.assertEqual(len(calls),1)
   def bad(u):calls.append(u);raise OSError('blocked')
   r=m.collect(root,out,cal,'2024-07-15','2024-07-16',None,bad,lambda _:None);self.assertEqual(r['status'],'STOPPED_ERROR');self.assertEqual(r['completed'],1);self.assertEqual(len(calls),2)
   self.assertEqual(len(list((out/'archives').glob('*.zip'))),1)
   meta=json.loads(next((out/'archives').glob('*.json')).read_text());self.assertEqual(meta['source'],'downloaded_official');self.assertIn('retrieved_at',meta)
if __name__=='__main__':unittest.main()
