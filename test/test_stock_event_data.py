import gzip,importlib.util,json,sqlite3,tempfile,unittest,zipfile
from pathlib import Path
spec=importlib.util.spec_from_file_location('data',Path(__file__).parents[1]/'tools/stock-event-data.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class DataTests(unittest.TestCase):
 def test_numbers(self):
  self.assertIsNone(m.number(''));self.assertIsNone(m.number('nan'));self.assertEqual(m.number('0'),0)
 def test_row_date_and_negative_oi(self):
  r={'INSTRUMENT':'OPTSTK','SYMBOL':'OLD','EXPIRY_DT':'28-Oct-2021','STRIKE_PR':'100','OPTION_TYP':'PE','OPEN_INT':'10','TIMESTAMP':'21-Oct-2021'}
  v=m.option(r,'2021-10-20',1,True);self.assertFalse(m.valid(v,'2021-10-20'))
  r['TIMESTAMP']='bad date';self.assertFalse(m.valid(m.option(r,'2021-10-20',1,True),'2021-10-20'))
  r['TIMESTAMP']='20-Oct-2021';r['OPEN_INT']='-1';self.assertFalse(m.valid(m.option(r,'2021-10-20',1,True),'2021-10-20'))
 def test_source_change_refused(self):
  with tempfile.TemporaryDirectory() as t:
   p=Path(t);f=p/'input';f.write_text('original');c=m.connect(p/'out.sqlite');m.source(c,f,'test');f.write_text('changed')
   with self.assertRaisesRegex(ValueError,'Source changed'):m.source(c,f,'test')
   c.close()
 def test_additional_raw_priority_and_provenance(self):
  with tempfile.TemporaryDirectory() as t:
   p=Path(t);old=p/'data-s3/lake/raw/fo';old.mkdir(parents=True);extra=p/'recovery';extra.mkdir()
   header='INSTRUMENT,SYMBOL,EXPIRY_DT,STRIKE_PR,OPTION_TYP,CLOSE,OPEN_INT,CONTRACTS,TIMESTAMP\n'
   for directory,price in [(old,3),(extra,9)]:
    with zipfile.ZipFile(directory/'fo20OCT2021bhav.csv.zip','w') as z:z.writestr('a.csv',header+f'OPTSTK,OLD,28-Oct-2021,100,CE,{price},100,10,20-Oct-2021\n')
   s=m.extract(p,p/'v2','2021-10-20','2021-10-20',additional_raw_dirs=[extra])
   self.assertEqual(s['issues_by_kind']['RAW_SOURCE_OVERRIDE'],1)
   c=sqlite3.connect(p/'v2/event-data.sqlite')
   row=c.execute('SELECT o.close,s.path,s.sha256 FROM options o JOIN sources s ON s.id=o.source_id').fetchone();self.assertEqual(row[0],9);self.assertIn('recovery',row[1]);self.assertEqual(len(row[2]),64);c.close()
   with self.assertRaisesRegex(ValueError,'different source/date request'):m.extract(p,p/'v2','2021-10-20','2021-10-20')
 def test_exact_identity(self):
  r={'INSTRUMENT':'OPTSTK','SYMBOL':'DELISTED','EXPIRY_DT':'28-Oct-2021','STRIKE_PR':'100','OPTION_TYP':'CE','OPEN_INT':'1200','CONTRACTS':'5','CLOSE':'4'}
  v=m.option(r,'2021-10-20',1,True);self.assertEqual(v[:5],('2021-10-20','DELISTED','2021-10-28',100,'CE'));self.assertEqual(v[10],1200);self.assertEqual(v[12],5);self.assertIsNone(v[13]);self.assertTrue(m.valid(v,'2021-10-20'));r['INSTRUMENT']='OPTIDX';self.assertIsNone(m.option(r,'2021-10-20',1,True))
 def test_extract_conflict_resume(self):
  with tempfile.TemporaryDirectory() as t:
   p=Path(t);raw=p/'data-s3/lake/raw/fo/2021';raw.mkdir(parents=True);cache=p/'bt-data/bhav-stocks';cache.mkdir(parents=True);eq=p/'bt-data/bhav-equity';eq.mkdir()
   header='INSTRUMENT,SYMBOL,EXPIRY_DT,STRIKE_PR,OPTION_TYP,OPEN,HIGH,LOW,CLOSE,SETTLE_PR,OPEN_INT,CHG_IN_OI,CONTRACTS\n'
   with zipfile.ZipFile(raw/'fo20OCT2021bhav.csv.zip','w') as z:z.writestr('a.csv',header+'OPTSTK,OLD,28-Oct-2021,100,CE,2,4,1,3,3,1000,50,10\n')
   with gzip.open(cache/'stk-20211020.csv.gz','wt') as f:f.write('date,sym,expiry,strike,type,open,high,low,close,settle,oi,chgOi,vol,under,underSrc,lot\n2021-10-20,OLD,2021-10-28,100,CE,2,4,1,9,3,1000,50,10,100,future,50\n')
   with gzip.open(eq/'eq-20211020.csv.gz','wt') as f:f.write('date,sym,open,high,low,close,prevClose,vol\n2021-10-20,OLD,99,101,98,100,99,500\n')
   s=m.extract(p,p/'out','2021-10-20','2021-10-21');self.assertEqual(s['counts']['options'],1);self.assertEqual(s['issues_by_kind']['VALUE_MISMATCH'],1);self.assertEqual(s['missing_weekdays_not_verified_holidays'],['2021-10-21'])
   c=sqlite3.connect(p/'out/event-data.sqlite');v=c.execute('select close,underlying,coverage from options').fetchone();self.assertEqual(v,(3,100,'FULL_RAW_FO'));c.close()
   s=m.extract(p,p/'out','2021-10-20','2021-10-21');self.assertEqual(s['counts']['options'],1)
if __name__=='__main__':unittest.main()
