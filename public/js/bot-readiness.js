(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else{root.BotReadiness=api;api.start(root.document,root);}
}(typeof window!=='undefined'?window:this,function(){
  'use strict';
  var MISSING='ડેટા મળ્યો નથી';
  var BACKFILL_SOURCE='/stock-paper-backfill-status.json';
  function count(v){return typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null;}
  function iso(v){if(v==null||v==='')return null;var t=typeof v==='number'?v:typeof v==='string'?Date.parse(v):NaN;return Number.isFinite(t)&&Math.abs(t)<=8640000000000000?new Date(t).toISOString():null;}
  function ist(v){var t=Date.parse(v);return Number.isFinite(t)&&Math.abs(t+19800000)<=8640000000000000?new Date(t+19800000).toISOString().replace('T',' ').slice(0,19)+' IST':MISSING;}
  // Browser-safe, pure checkpoint parser; may also be required by the server.
  function normalizeBackfill(mirror,now){
    var b=mirror&&typeof mirror==='object'&&!Array.isArray(mirror)?mirror:{};
    var checkedAt=iso(b.at||b.generatedAt),age=checkedAt&&Number.isFinite(now)&&Date.parse(checkedAt)<=now?Math.floor((now-Date.parse(checkedAt))/1000):null;
    var reported=typeof b.status==='string'?b.status.slice(0,80):null,total=count(b.total),cursor=count(b.cursor),failed=count(b.failed);
    return {status:age==null?'UNVERIFIED':age>600?'STALE_SNAPSHOT':reported||'UNVERIFIED',reportedStatus:reported,
      cursor:cursor,total:total,bars:count(b.bars),failed:failed,checkedAt:checkedAt,ageSec:age,stale:age==null?null:age>600,
      complete:total!=null&&total>0&&cursor===total&&reported==='COMPLETE'&&failed===0,source:BACKFILL_SOURCE,
      note:'Checkpoint stored work બતાવે છે; worker હમણાં ચાલે છે અથવા historical coverage સંપૂર્ણ છે તેની ખાતરી નથી.'};
  }
  function mdCell(v){return String(v==null?MISSING:v).replace(/\|/g,'\\|').replace(/[\r\n]+/g,' ').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
  function withBackfillEvidence(report,mirror,now){
    var b=normalizeBackfill(mirror,now),composedAt=iso(now);
    if(!report||report.ok!==true||!composedAt||!b.checkedAt||[b.cursor,b.total,b.bars,b.failed].every(function(v){return v==null;}))return report;
    var r=Object.assign({},report,{backfill:b,composedAt:composedAt,composedAtIST:ist(composedAt),
      backfillFallback:{state:'USED',source:BACKFILL_SOURCE,note:'Backendમાં checkpoint મળ્યો નથી; static fileનો checkpoint આ panelમાં અલગથી જોડ્યો છે.'}});
    if(typeof report.markdown==='string'){
      var lines=report.markdown.split('\n'),first=lines.findIndex(function(line){return /^\| Backfill tasks \|/.test(line);});
      var replacement=[
        '| Backfill tasks | '+mdCell(b.cursor)+' / '+mdCell(b.total)+' ('+mdCell(b.status)+') |',
        '| Backfill bars / failed tasks | '+mdCell(b.bars)+' / '+mdCell(b.failed)+' |',
        '| Backfill worker reported | '+mdCell(b.reportedStatus)+' |',
        '| Backfill checkpoint | '+mdCell(b.checkedAt)+' |',
        '| Backfill source | '+BACKFILL_SOURCE+' |',
        '| Panel composed at | '+mdCell(r.composedAtIST)+' |',
        '| Original backend report | '+mdCell(report.generatedAtIST)+' |'
      ];
      if(first>=0)lines.splice.apply(lines,[first,1].concat(replacement));
      else lines.push('','| Backfill evidence | Value |','|---|---|',...replacement);
      lines.push('',r.backfillFallback.note,b.note);
      r.markdown=lines.join('\n');
    }
    return r;
  }
  function esc(v){return String(v==null?MISSING:v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function num(v){return typeof v==='number'&&isFinite(v)?String(v):MISSING;}
  function badge(v){var cls=/^(DISABLED|NOT_CONFIGURED)$/.test(v)?'off':/^(AVAILABLE|MEASURED|STATUS_AVAILABLE)$/.test(v)?'ok':'warn';return '<span class="badge '+cls+'">'+esc(v)+'</span>';}
  function rows(list){return list.map(function(x){return '<tr>'+x.map(function(v){return '<td>'+esc(v)+'</td>';}).join('')+'</tr>';}).join('');}
  function table(head,list){return '<div class="table-wrap"><table><thead><tr>'+head.map(function(h){return '<th scope="col">'+esc(h)+'</th>';}).join('')+'</tr></thead><tbody>'+rows(list)+'</tbody></table></div>';}
  function render(r){
    if(!r||r.ok!==true)return '<div class="empty error">હાલનો report મળ્યો નથી. Refresh કરીને ફરી તપાસો.</div>';
    var f=r.feed||{},s=r.scanner||{},b=r.backfill||{},n=r.news||{},m=r.market||{};
    var flow=(r.stages||[]).map(function(x){return '<div class="node"><strong>'+esc(x.label)+'</strong>'+badge(x.state)+'<div class="muted">'+esc(x.detail)+'</div></div>';}).join('<span class="arrow" aria-hidden="true">→</span>');
    var modules=[['AmiBroker',(r.ami||{}).state],['બજાર',m.state],['Underlying warm-up (stock + index)',num(s.stockWarm)+' / '+num(s.stockPlanned)],['Scannerના tracked CE/PE subset warm-up',num(s.optionWarm)+' / '+num(s.optionLegs)],['Scanner WS routes (underlying / option)',num(s.wsUnderlyingRoutes)+' / '+num(s.wsOptionRoutes)],['WS routes covering / total',num(s.wsRoutesCovering)+' / '+num(s.wsRoutes)],['Candle max age / limit (seconds)',num(s.candleMaxAgeSec)+' / '+num(s.candleLimitSec)]];
    var providerRows=(r.providers||[]).map(function(x){return [x.provider,x.state,x.note];});
    var sources=[['Session',m.source],['Feed + scanner',s.source],['Ami',(r.ami||{}).source],['Claude','/api/claude-status'],['OpenAI report','/api/stock-paper/state'],['News',n.source],['Backfill','/stock-paper-backfill-status.json']];
    var html='<div class="banner"><strong>'+esc(r.generatedAtIST)+'</strong> '+badge(r.overall)+'<p>'+esc(r.summary)+'</p><p class="muted">'+esc(m.reason||'Sessionની સ્થિતિ ઉપર મુજબ છે.')+'</p></div>';
    if(r.backfillFallback)html+='<p class="muted">'+esc(r.backfillFallback.note)+(r.composedAtIST?' · Panel જોડાણ સમય: '+esc(r.composedAtIST)+' · મૂળ server report: '+esc(r.generatedAtIST):'')+'</p>';
    html+='<section class="panel"><h2>Exchange session: CASH અને F&amp;O અલગ</h2>'+table(['Segment','સ્થિતિ','Open IST','Close IST','Source'],(m.segments||[]).map(function(x){return [x.segment,x.state,x.openIST,x.possibleCloseTimes?'વર્ગ મુજબ: '+x.possibleCloseTimes:x.closeIST,(x.sources||[]).join('; ')||MISSING];}))+'<p class="muted">Exchangeના સમય અને strategyના candle/entry સમય અલગ છે. CASH class અજ્ઞાત હોય તો એક ચોક્કસ close time બતાવેલ નથી. Strategy session support: '+esc(m.strategySessionSupported===true?'VERIFIED REGULAR SESSION':m.strategySessionSupported===false?'WAIT_STRATEGY':'UNVERIFIED')+'</p></section>';
    html+='<section class="panel" aria-label="Dataથી report સુધી"><h2>શું થાય → પછી શું થાય</h2><div class="flow">'+flow+'</div><p class="muted">જૂનો / અધૂરો data → WAIT. ઉપલબ્ધ AI factsનો વધારાનો સાર આપી શકે છે.</p></section>';
    html+='<section class="panel"><h2>Data coverage: દરેક સંખ્યા અલગ છે</h2>'+table(['માપ','Count','પુરાવો'],(r.coverage||[]).map(function(x){return [x.label,num(x.count),x.source];}))+'<p class="muted">'+esc(f.note)+'</p></section>';
    html+='<section class="panel"><h2>ભાવ / OI / depthનો સમય</h2>'+table(['માપ','Count'],(f.qualityRows||[]).map(function(x){return [x.label,num(x.count)];}))+'<p class="muted">ચકાસણી: '+esc(f.qualityAt)+' · સમય મર્યાદા: '+esc(num(f.qualityThresholdMs))+' ms. OI/depth receipt time એ exchange update time નથી.</p>';
    if(f.segments&&f.segments.length)html+=table(['Segment','માગેલા','Subscribe','મળેલા','તાજા ભાવ','OI receipt','Depth receipt'],f.segments.map(function(x){return [x.segment,num(x.wanted),num(x.subscribed),num(x.received),num(x.freshTradePrice),num(x.freshOiReceipt),num(x.executableDepth)];}));
    html+='</section><div class="grid" style="margin-top:14px"><section class="panel"><h2>Scanner અને integration</h2>'+table(['ભાગ','સ્થિતિ'],modules)+'</section>';
    html+='<section class="panel"><h2>News અને backfill</h2>'+table(['ભાગ','સ્થિતિ'],[['News items / sources',num(n.items)+' / '+num(n.sources)],['News છેલ્લું collection',n.lastRefresh],['Factual report',n.factualReportsAvailable?'AVAILABLE':'UNVERIFIED'],['Backfill સ્થિતિ',b.status],['છેલ્લે workerએ લખેલું',b.reportedStatus],['પૂર્ણ task windows',num(b.cursor)+' / '+num(b.total)],['Bars / failed tasks',num(b.bars)+' / '+num(b.failed)],['Checkpoint સમય',b.checkedAt],['Checkpoint source',b.source||BACKFILL_SOURCE]])+'<p class="muted">'+esc(b.note)+'</p><p class="muted">'+esc(n.note)+'</p></section></div>';
    html+='<section class="panel"><h2>AI: સેટઅપ અને સફળ connection અલગ છે</h2>'+table(['Provider','સ્થિતિ','અર્થ'],providerRows)+'</section>';
    html+='<div class="grid" style="margin-top:14px"><section class="panel"><h2>ચકાસવાનું બાકી</h2><ul>'+(r.missing||[]).concat(r.outsideVerification||[]).map(function(x){return '<li>'+esc(x)+'</li>';}).join('')+'</ul></section><section class="panel"><h2>આગળનું પગલું</h2><ul>'+(r.priorities||[]).map(function(x){return '<li><strong>'+esc(x.priority)+'</strong> '+esc(x.task)+'</li>';}).join('')+'</ul></section></div>';
    html+='<section class="panel"><h2>પુરાવાના read-only રસ્તા</h2>'+table(['ભાગ','Endpoint'],sources)+'<p class="muted">'+esc(r.note)+'</p></section>';
    return html;
  }
  function start(doc,win){
    if(!doc||!doc.getElementById('report'))return null;
    var byId=function(id){return doc.getElementById(id);},current=null,busy=false,stopped=false;
    function now(){return win.Date&&typeof win.Date.now==='function'?win.Date.now():Date.now();}
    async function checkpoint(){
      var controller=typeof win.AbortController==='function'?new win.AbortController():null,deadline;
      try{return await Promise.race([
        (async function(){var response=await win.fetch(BACKFILL_SOURCE,{method:'GET',cache:'no-store',signal:controller?controller.signal:undefined});if(!response.ok)throw Error('NO_CHECKPOINT');return response.json();}()),
        new Promise(function(_,reject){deadline=win.setTimeout(function(){if(controller)controller.abort();reject(Error('CHECKPOINT_TIMEOUT'));},3000);})
      ]);}finally{if(deadline!==undefined)win.clearTimeout(deadline);}
    }
    async function load(){
      if(busy||stopped)return;busy=true;byId('refresh').disabled=true;
      var controller=typeof win.AbortController==='function'?new win.AbortController():null;
      var deadline=controller?win.setTimeout(function(){controller.abort();},8000):null;
      try{
        var response=await win.fetch('/api/bot-readiness',{method:'GET',cache:'no-store',signal:controller?controller.signal:undefined});
        if(!response.ok)throw Error('HTTP '+response.status);
        var result=await response.json();if(!result||result.ok!==true)throw Error('NO_REPORT');
        if(!result.backfill||!result.backfill.checkedAt||result.backfill.status==='UNVERIFIED'){
          try{var overlaid=withBackfillEvidence(result,await checkpoint(),now());if(overlaid===result)throw Error('INVALID_CHECKPOINT');result=overlaid;}
          catch(_){result=Object.assign({},result,{backfillFallback:{state:'UNAVAILABLE',source:BACKFILL_SOURCE,note:'Static checkpoint મળ્યો નથી; backendની missing સ્થિતિ જ બતાવી છે.'}});if(typeof result.markdown==='string')result.markdown+='\n\n'+result.backfillFallback.note;}
        }
        if(stopped)return;current=result;byId('report').innerHTML=render(result);byId('connection').textContent='છેલ્લી તપાસ: '+result.generatedAtIST+' · 30 secondsએ refresh';byId('connection').className='muted';byId('download').disabled=typeof result.markdown!=='string';
      }catch(_){if(!stopped){byId('connection').className='muted error';byId('connection').textContent=current?'નવું status મળ્યું નથી; નીચે છેલ્લો સફળ report છે: '+current.generatedAtIST:'ડેટા મળ્યો નથી — bot readiness endpoint મળતો નથી.';}}
      finally{if(deadline!==null)win.clearTimeout(deadline);busy=false;if(!stopped)byId('refresh').disabled=false;}
    }
    byId('refresh').addEventListener('click',load);
    byId('print').addEventListener('click',function(){win.print();});
    byId('download').addEventListener('click',function(){
      if(!current||typeof current.markdown!=='string')return;
      var url=win.URL.createObjectURL(new win.Blob([current.markdown],{type:'text/markdown;charset=utf-8'}));
      var a=doc.createElement('a');a.href=url;a.download='bot-readiness-'+String(current.generatedAt||'report').slice(0,10)+'.md';doc.body.appendChild(a);a.click();a.remove();win.setTimeout(function(){win.URL.revokeObjectURL(url);},1000);
    });
    var timer=win.setInterval(function(){if(!doc.hidden)load();},30000);
    function stop(){stopped=true;win.clearInterval(timer);}
    if(win.addEventListener)win.addEventListener('pagehide',stop,{once:true});
    load();return {refresh:load,stop:stop};
  }
  return {render:render,start:start,escape:esc,normalizeBackfill:normalizeBackfill,withBackfillEvidence:withBackfillEvidence};
}));
