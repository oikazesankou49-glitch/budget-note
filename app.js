'use strict';
const $=id=>document.getElementById(id);
const {uid,monthKey,today,shiftMonth,blank,normalize,hasData,dataFor,ensureMonth,categories,categoryUsage,deleteCategory,rateAt,setNextRate,fillRecurring,registerExpense,deleteExpense,envelope}=BN;
const KEY='budgetNoteData',BASE='budgetNoteDriveBaseV2',CLIENT='budgetNoteGoogleClientId';
const yen=n=>'¥'+Math.round(n||0).toLocaleString('ja-JP');
const displayDate=t=>t?new Date(t).toLocaleString('ja-JP'):'なし';
let selectedMonth=monthKey(new Date()), db=blank(),locked=false,localError='',fresh=false,base=null;
let connectedReady=false,busy=false,queued=false,conflict=null,cloudStatus='未接続。Driveに接続してください。',cloudKind='error';
function storageGet(k){try{return localStorage.getItem(k)}catch{return null}}
function storageSet(k,v){try{localStorage.setItem(k,v);return true}catch{return false}}
function initialize(){
 try{
  const raw=localStorage.getItem(KEY);
  if(raw===null){fresh=true;return}
  db=normalize(JSON.parse(raw));
  if(!db.revision){envelope(db);if(!storageSet(KEY,JSON.stringify(db)))localError='端末への保存に失敗しました。JSONに書き出してください。'}
  try{base=JSON.parse(localStorage.getItem(BASE)||'null')}catch{base=null}
 }catch(e){locked=true;localError='端末のデータを読み込めません。元の保存データは変更しません。DriveまたはJSONから復元してください。'}
}
initialize();
function showTab(tab){
 document.querySelectorAll('.tabs button').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));
 document.querySelectorAll('.panel').forEach(p=>p.classList.toggle('active',p.id===tab))
}
function showBackup(){showTab('history');$('backupCard').scrollIntoView({block:'start',behavior:'smooth'})}
function status(t,k='error'){cloudStatus=t;cloudKind=k;renderSync()}
function renderSync(){
 const warning=$('localWarning');
 warning.hidden=!(localError||fresh);
 warning.textContent=localError||(fresh?'端末に保存データが見つかりません。以前利用していた場合は、新しく入力する前にDriveまたはJSONから復元してください。':'');
 $('driveStatus').textContent=cloudStatus;
 $('syncSummary').textContent=localError?'端末保存エラー':cloudKind==='ok'&&base?.revision===db.revision?'Drive保存済み '+displayDate(base.at):cloudStatus;
 $('syncSummary').dataset.kind=localError?'error':cloudKind;
 $('lastBackup').textContent='端末の更新：'+displayDate(db.updatedAt)+' ／ Drive最終確認：'+displayDate(base?.at);
 const active=BNDrive.connected()&&connectedReady;
 $('backupNow').disabled=!active||busy||!!conflict||locked||!db.revision;
 $('restoreDrive').disabled=!active||busy||!!conflict;
 $('connectDrive').disabled=busy;
 $('cloudConflict').hidden=!conflict;
 if(conflict){
  $('conflictTitle').textContent=conflict.remote?'Driveのバックアップが見つかりました':'このGoogleアカウントにはバックアップがありません';
  $('conflictDetail').textContent='端末：'+summary(db)+' ／ Drive：'+(conflict.remote?summary(conflict.remote):'なし')+'。内容を確認し、使用するデータを選択してください。';
  $('useCloud').hidden=!conflict.remote;$('useLocal').hidden=locked||!db.revision;
 }
}
function summary(d){return d.expenses.length+'件の支出・'+Object.values(d.months).reduce((s,m)=>s+m.plans.length,0)+'件の購入予定・'+d.recurring.length+'件の固定支出（'+displayDate(d.updatedAt)+'）'}
function persist({stamp=true}={}){
 if(locked)return false;
 if(stamp)envelope(db);
 if(storageSet(KEY,JSON.stringify(db))){localError='';fresh=false}
 else localError='端末に保存できませんでした。アプリを閉じず、Drive保存またはJSON書き出しを行ってください。';
 return !localError
}
function mutate(fn){if(locked){alert('復元を先に行ってください。');return false}try{fn();persist();render();queueBackup();return true}catch(e){alert(e.message);return false}}
function catchUp(){if(!locked&&fillRecurring(db)){persist();render();queueBackup();return true}return false}
function setBase(file,revision){
 allowEmptyCloud=false;base={id:file.id,revision,at:new Date().toISOString()};
 storageSet(BASE,JSON.stringify(base));
}
function queueBackup(){
 if(locked||!db.revision)return;
 queued=true;
 if(conflict){renderSync();return}
 if(!connectedReady||!BNDrive.connected()){status('Drive未接続・未送信。再接続してください。');return}
 if(!navigator.onLine){status('オフライン：Driveへの保存待ち');return}
 if(!busy)void flush()
}
async function compareHead(head){
 if(head?.appProperties?.revision===db.revision && db.revision){setBase(head,db.revision);return 'same'}
 if(head&&base?.id===head.id&&base?.revision===head.appProperties?.revision&&!locked)return 'safe';
 if(!head&&allowEmptyCloud&&!locked)return 'safe';
 if(!head&&!base&&!locked&&!hasData(db)&&!db.revision)return 'empty';
 if(head){
  const remote=await BNDrive.read(head);
  conflict={head,remote};status('Driveと端末のデータを確認してください。');return 'conflict'
 }
 // First link or a different account: do not silently upload existing data.
 if(db.revision&&!locked){conflict={head:null,remote:null};status('このGoogleドライブへ保存するか確認してください。');return 'conflict'}
 return 'empty'
}
async function flush(){
 if(busy||!connectedReady||conflict||locked||!db.revision)return;
 if(!BNDrive.connected()){status('Google認証期限切れ。再接続してください。');return}
 if(!navigator.onLine){status('オフライン：Driveへの保存待ち');return}
 busy=true;status('Googleドライブへ保存中…','pending');
 try{
  while(queued&&!conflict&&!locked&&BNDrive.connected()){
   queued=false;
   const head=await BNDrive.latest();
   const cmp=await compareHead(head);
   if(cmp==='conflict'){queued=true;break}
   if(cmp==='same'){status('Driveに保存済み','ok');continue}
   if(locked)break;
   const snapshot=structuredClone(db);
   const saved=await BNDrive.upload(snapshot);
   setBase(saved,snapshot.revision);
   if(snapshot.revision!==db.revision)queued=true;
   status(queued?'Driveへ次の変更を保存中…':'Driveに保存済み',queued?'pending':'ok');
  }
 }catch(e){queued=true;status('Drive保存失敗：'+e.message+'。再試行してください。')}
 finally{busy=false;renderSync()}
}
async function afterConnect(){
 busy=true;connectedReady=false;conflict=null;status('Googleドライブの保存データを確認中…','pending');
 try{
  const head=await BNDrive.latest();
  const cmp=await compareHead(head);connectedReady=true;
  if(cmp==='same'){status('Driveに保存済み','ok')}
  else if(cmp==='safe'){queued=true;status('未送信の変更を確認中…','pending')}
  else if(cmp==='empty'){allowEmptyCloud=true;status('接続済み。まだバックアップはありません。','ok')}
 }catch(e){status('Drive確認失敗：'+e.message);connectedReady=false}
 finally{busy=false;renderSync()}
 if(connectedReady&&!conflict&&queued&&db.revision)void flush()
}
async function chooseLocal(){
 if(busy||!conflict||!db.revision||locked||!BNDrive.connected())return;
 if(!confirm('端末のデータを新しいDriveバックアップとして保存しますか？ 以前のバックアップファイルは削除されません。'))return;
 busy=true;const chosen=conflict;status('端末のデータをDriveへ保存中…','pending');
 try{
  const head=await BNDrive.latest();
  if((head?.id||null)!==(chosen.head?.id||null)){conflict=null;connectedReady=false;throw Error('Driveのバックアップが変わりました。再接続して確認してください。')}
  const snapshot=structuredClone(db),saved=await BNDrive.upload(snapshot);
  setBase(saved,snapshot.revision);conflict=null;connectedReady=true;queued=db.revision!==snapshot.revision;status('Driveに保存済み','ok')
 }catch(e){status('Drive保存失敗：'+e.message)}
 finally{busy=false;renderSync()}
 if(queued&&!conflict&&connectedReady)void flush()
}
function adoptRemote(remote,head){
 db=normalize(remote);locked=false;localError='';fresh=false;
 persist({stamp:false});setBase(head,db.revision);conflict=null;connectedReady=true;queued=false;
 if(fillRecurring(db)){persist();queued=true}
 render();status(queued?'復元済み・新しい固定支出を保存待ち':'Driveから復元しました',queued?'pending':'ok');
 if(queued)void flush()
}
async function chooseCloud(){
 if(busy||!conflict?.remote||!BNDrive.connected())return;
 if(!confirm('Driveのデータで端末のデータを置き換えますか？ 端末にしかないデータは先にJSONに書き出してください。'))return;
 busy=true;const chosen=conflict;
 try{
  const head=await BNDrive.latest();if(head?.id!==chosen.head.id)throw Error('Driveのバックアップが変わりました。再接続してください。');
  adoptRemote(await BNDrive.read(head),head)
 }catch(e){status('復元失敗：'+e.message)}
 finally{busy=false;renderSync()}
 if(queued&&!conflict)void flush()
}
function buildSelect(el,values){
 const old=el.value;el.replaceChildren();
 if(!values.length){const o=new Option('先に分類を追加してください','');el.add(o)}
 else values.forEach(v=>el.add(new Option(v,v)));
 if(values.includes(old))el.value=old
}
function el(tag,cls,txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n}
function action(txt,fn,danger=false){const b=el('button','smallbtn'+(danger?' danger':''),txt);b.type='button';b.onclick=fn;b.disabled=locked;return b}
function item(name,sub,amount,buttons){
 const row=el('div','item'),left=el('div'),right=el('div');
 left.append(el('div','itemname',name),el('div','itemsub',sub));right.style.cssText='display:flex;align-items:center;gap:7px';
 if(amount!==null)right.append(el('b','amount',yen(amount)));right.append(...buttons);row.append(left,right);return row
}
function drawPie(used,budget){
 const c=$('overallChart'),ctx=c.getContext('2d'),cx=c.width/2,cy=c.height/2,r=112;
 ctx.clearRect(0,0,c.width,c.height);
 const ratio=budget?Math.min(1,used/budget):used?1:0;
 ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fillStyle='#e8eeeb';ctx.fill();
 if(ratio){ctx.beginPath();ctx.moveTo(cx,cy);ctx.arc(cx,cy,r,-Math.PI/2,-Math.PI/2+Math.PI*2*ratio);ctx.closePath();ctx.fillStyle=used>budget?'#c23b3b':'#238363';ctx.fill()}
 ctx.beginPath();ctx.arc(cx,cy,72,0,Math.PI*2);ctx.fillStyle='white';ctx.fill();ctx.textAlign='center';ctx.fillStyle='#18231f';ctx.font='bold 31px system-ui';
 ctx.fillText(budget?Math.round(used/budget*100)+'%':'—',cx,cy+9);ctx.font='15px system-ui';ctx.fillStyle='#66736d';ctx.fillText(budget?'消化率':'予算なし',cx,cy+35)
}
function render(){
 const current=monthKey(new Date()),d=dataFor(db,selectedMonth),cats=categories(db,selectedMonth),hist=db.expenses.filter(e=>e.month===selectedMonth).sort((a,b)=>b.created-a.created);
 const budget=d.plans.reduce((s,p)=>s+p.amount,0),spent=hist.reduce((s,e)=>s+e.amount,0),remain=budget-spent,pct=budget?spent/budget*100:0;
 $('monthLabel').textContent=selectedMonth.replace('-','年')+'月';
 $('totalBudget').textContent=yen(budget);$('remaining').textContent='残り '+yen(remain);$('remaining').classList.toggle('dangerText',remain<0);
 $('spentLabel').textContent='使用済み '+yen(spent);$('totalPercent').textContent=budget?Math.round(pct)+'%':'—';
 $('totalProgress').style.width=(budget?Math.min(100,pct):spent?100:0)+'%';$('totalProgress').style.background=spent>budget?'#c23b3b':'#176b52';
 drawPie(spent,budget);$('overallLegend').replaceChildren();
 for(const [name,v] of [['使用済み',spent],['未使用',Math.max(0,remain)],['予算合計',budget]]){const r=el('div','legendrow');r.append(el('span','',name),el('b','',yen(v)));$('overallLegend').append(r)}
 $('categoryProgress').replaceChildren();
 if(!cats.length)$('categoryProgress').append(el('div','empty','予算作成画面から分類を追加してください。'));
 for(const cat of cats){
  const b=d.plans.filter(p=>p.category===cat).reduce((s,p)=>s+p.amount,0),s=hist.filter(e=>e.category===cat).reduce((s,e)=>s+e.amount,0),p=b?s/b*100:0;
  const box=el('div','category'),head=el('div','cathead'),bar=el('div','progress'),fill=el('span'),foot=el('div','summaryrow muted');
  head.append(el('span','catname',cat),el('span','percent'+(s>b?' dangerText':''),b?Math.round(p)+'%':'予算なし'));
  fill.style.width=(b?Math.min(100,p):s?100:0)+'%';fill.style.background=s>b?'#c23b3b':'#238363';bar.append(fill);
  foot.append(el('span','','使用 '+yen(s)),el('span','','予算 '+yen(b)));box.append(head,bar,foot);$('categoryProgress').append(box)
 }
 buildSelect($('expenseCategory'),cats);buildSelect($('planCategory'),cats);
 // Category management is scoped to the displayed month; never delete actual expenses or recurring rules.
 $('categoryList').replaceChildren();
 if(!cats.length)$('categoryList').append(el('div','empty','分類はまだありません。'));
 for(const cat of cats){
  const key=selectedMonth,usage=categoryUsage(db,key,cat);
  const protectedReason=usage.expenses?'支出履歴 '+usage.expenses+'件（削除不可）':usage.recurring?'固定支出あり（削除不可）':'';
  const sub=(usage.plans?'購入予定 '+usage.plans+'件・予算 '+yen(usage.budget):'購入予定なし')+(protectedReason?' ／ '+protectedReason:'');
  const remove=action('削除',()=>{
   if(selectedMonth!==key)return;
   const u=categoryUsage(db,key,cat);
   if(u.expenses||u.recurring)return alert('支出履歴や固定支出があるため削除できません。');
   const detail=u.plans?'購入予定 '+u.plans+'件（合計 '+yen(u.budget)+'）も削除されます。':'';
   if(confirm(key.replace('-','年')+'月の分類「'+cat+'」を削除しますか？ '+detail+' 他の月や支出履歴には影響しません。'))mutate(()=>deleteCategory(db,key,cat))
  },true);
  if(usage.expenses||usage.recurring){remove.disabled=true;remove.title=protectedReason}
  $('categoryList').append(item(cat,sub,null,[remove]))
 }
 $('makeRecurring').disabled=locked||selectedMonth!==current;
 if(selectedMonth!==current)$('makeRecurring').checked=false;
 $('recurringHint').textContent=selectedMonth===current?'今月分を保存し、翌月以降は初回起動時に自動計上します。':'固定支出の新規登録は現在の月で行ってください。';
 $('planTotal').textContent=yen(budget);$('planList').replaceChildren();
 if(!d.plans.length)$('planList').append(el('div','empty','購入予定はまだありません。'));
 for(const cat of cats){
  const plans=d.plans.filter(p=>p.category===cat);if(!plans.length)continue;
  const heading=el('div','item');heading.append(el('strong','',cat),el('strong','',yen(plans.reduce((s,p)=>s+p.amount,0))));$('planList').append(heading);
  for(const p of plans)$('planList').append(item(p.name,cat,p.amount,[action('編集',()=>{
   const name=prompt('購入するもの',p.name);if(name===null)return;const raw=prompt('予定金額（円）',p.amount);if(raw===null)return;
   const a=Number(raw);if(!name.trim()||!raw.trim()||!Number.isSafeInteger(a)||a<0)return alert('商品名と金額を確認してください。');
   mutate(()=>{p.name=name.trim();p.amount=a})
  }),action('削除',()=>{if(confirm('この購入予定を削除しますか？'))mutate(()=>{d.plans=d.plans.filter(x=>x.id!==p.id)})},true)]))
 }
 $('recurringList').replaceChildren();
 if(!db.recurring.length)$('recurringList').append(el('div','empty','固定支出は未登録です。'));
 const next=shiftMonth(current,1);
 for(const r of db.recurring){
  const active=!r.stopMonth||r.stopMonth>next;
  const a=rateAt(r,next)??rateAt(r,current);
  const buttons=active?[action('標準額変更',()=>{
   const v=prompt('翌月以降の標準金額（円）',a);if(v===null)return;const n=Number(v);
   if(!v.trim()||!Number.isSafeInteger(n)||n<0)return alert('0円以上の整数を入力してください。');
   mutate(()=>setNextRate(r,next,n))
  }),action('停止',()=>{if(confirm('翌月以降の自動計上を停止しますか？ 過去の支出は残ります。'))mutate(()=>{r.stopMonth=next})},true)]:[];
  $('recurringList').append(item(r.name,r.category+' ・ '+(active?'翌月標準額':'停止済み（'+r.stopMonth+'〜）'),a,buttons))
 }
 $('historyTotal').textContent=yen(spent);$('historyList').replaceChildren();
 if(!hist.length)$('historyList').append(el('div','empty','この月の支出はまだありません。'));
 for(const e of hist)$('historyList').append(item(e.memo||e.category,e.date+' ・ '+e.category+(e.recurringId?' ・ 固定支出':''),e.amount,[
 action('編集',()=>{const v=prompt(e.recurringId?'この月だけの金額（円）':'金額（円）',e.amount);if(v===null)return;const n=Number(v);
 if(!v.trim()||!Number.isSafeInteger(n)||n<0)return alert('0円以上の整数を入力してください。');mutate(()=>{e.amount=n})}),
 action('削除',()=>{if(confirm(e.recurringId?'この月の固定支出だけ削除しますか？ 翌月以降は登録されます。':'この支出を削除しますか？'))mutate(()=>deleteExpense(db,e))},true)]));
 for(const form of ['expenseForm','categoryForm','planForm'])$(form).querySelectorAll('button').forEach(b=>b.disabled=locked);
 $('carryButton').disabled=locked;
 renderSync()
}
document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
$('openSync').onclick=showBackup;
function move(n){selectedMonth=shiftMonth(selectedMonth,n);$('carryStatus').textContent='';catchUp();render()}
$('prevMonth').onclick=()=>move(-1);$('nextMonth').onclick=()=>move(1);
$('categoryForm').onsubmit=e=>{
 e.preventDefault();const v=$('newCategory').value.trim();if(!v)return;
 if(categories(db,selectedMonth).includes(v))return alert('同じ分類が既にあります。');
 if(mutate(()=>ensureMonth(db,selectedMonth).categories.push(v))){$('newCategory').value='';$('expenseCategory').value=v;$('planCategory').value=v}
};
$('planForm').onsubmit=e=>{
 e.preventDefault();const name=$('planName').value.trim(),raw=$('planAmount').value,amount=Number(raw),category=$('planCategory').value;
 if(!name||!raw.trim()||!Number.isSafeInteger(amount)||amount<0||!category)return alert('購入予定と金額、分類を確認してください。');
 if(mutate(()=>{const d=ensureMonth(db,selectedMonth);if(!d.categories.includes(category))d.categories.push(category);d.plans.push({id:uid(),name,amount,category})})){$('planName').value='';$('planAmount').value=''}
};
$('expenseForm').onsubmit=e=>{
 e.preventDefault();const amount=Number($('expenseAmount').value),category=$('expenseCategory').value,memo=$('expenseMemo').value.trim(),now=new Date(),current=monthKey(now),recurring=$('makeRecurring').checked;
 if(recurring&&selectedMonth!==current)return alert('固定支出の新規登録は今月で行ってください。');
 if(mutate(()=>registerExpense(db,{month:selectedMonth,date:selectedMonth===current?today(now):selectedMonth+'-01',amount,category,memo,recurring}))){
  $('expenseAmount').value='';$('expenseMemo').value='';$('makeRecurring').checked=false;
  $('expenseAmount').focus()
 }
};
$('carryButton').onclick=()=>{
 const k=shiftMonth(selectedMonth,1),from=dataFor(db,selectedMonth),to=dataFor(db,k);
 if(to.categories.length||to.plans.length)return alert(k+' の予算は既にあります。上書きしません。');
 if(!from.categories.length&&!from.plans.length)return alert('コピーする予算がありません。');
 if(mutate(()=>{db.months[k]=structuredClone(from);db.months[k].plans.forEach(p=>p.id=uid())}))$('carryStatus').textContent=k+' に予算をコピーしました。実際の支出はコピーしません。';
};
$('exportButton').onclick=()=>{
 let raw;
 if(locked){raw=db.revision?JSON.stringify(db,null,2):storageGet(KEY);if(!raw)return alert('書き出せる端末データがありません。')}
 else raw=JSON.stringify(db,null,2);
 const url=URL.createObjectURL(new Blob([raw],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='budget-note-'+today(new Date())+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000)
};
$('importFile').onchange=async e=>{
 const f=e.target.files[0];if(!f)return;
 try{
  const raw=JSON.parse(await f.text()),imported=normalize(raw.app==='Budget Note'&&raw.format===2?raw.data:raw);
  if(!confirm('端末のデータをこのバックアップ（'+summary(imported)+'）で置き換えますか？'))return;
  db=imported;locked=false;fresh=false;localError='';fillRecurring(db);persist();render();queueBackup()
 }catch(err){alert('バックアップを読み込めません：'+err.message)}
 finally{e.target.value=''}
};
$('googleClientId').value=storageGet(CLIENT)||'';
$('connectDrive').onclick=()=>{
 const id=$('googleClientId').value.trim();
 if(!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(id))return alert('正しい OAuth クライアントID を入力してください。');
 if(!window.google?.accounts?.oauth2){loadGoogle();return alert('Google認証を読み込み中です。通信状態を確認し、少し待ってから再度押してください。')}
 storageSet(CLIENT,id);BNDrive.disconnect();connectedReady=false;conflict=null;allowEmptyCloud=false;
 busy=true;status('Google認証を実行中…','pending');
 try{BNDrive.authorize(id,()=>void afterConnect(),err=>{busy=false;status(err.message)})}catch(e){busy=false;status(e.message)}
};
$('backupNow').onclick=()=>{queued=true;void flush()};
$('restoreDrive').onclick=async()=>{
 if(!connectedReady||busy||!BNDrive.connected())return;
 busy=true;status('Driveの最新バックアップを確認中…','pending');
 try{
  const head=await BNDrive.latest();if(!head){status('Driveにバックアップがありません。');return}
  conflict={head,remote:await BNDrive.read(head)};status('復元するデータを確認してください。')
 }catch(e){status('Drive確認失敗：'+e.message)}
 finally{busy=false;renderSync()}
};
$('useCloud').onclick=()=>void chooseCloud();
$('useLocal').onclick=()=>void chooseLocal();
let googleLoading=false;
function loadGoogle(){
 if(window.google?.accounts?.oauth2||googleLoading)return;
 googleLoading=true;const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.async=true;
 script.onload=()=>{googleLoading=false};script.onerror=()=>{googleLoading=false;script.remove()};document.head.append(script)
}
window.addEventListener('online',()=>{if(queued)queueBackup()});
window.addEventListener('offline',()=>{if(queued)status('オフライン：Driveへの保存待ち')});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){catchUp();if(queued)queueBackup();renderSync()}});
setInterval(()=>{if(document.hidden)return;catchUp();if(connectedReady&&!BNDrive.connected()){connectedReady=false;status('Google認証期限切れ。再接続してください。')}else if(queued&&connectedReady&&!conflict&&!busy&&!locked&&navigator.onLine)void flush()},30000);
window.addEventListener('storage',e=>{if((e.key===KEY||e.key===null)&&e.newValue!==JSON.stringify(db)){status('別の画面でデータが変更されました。この画面を閉じて開き直してください。');locked=true;localError='別の画面でデータが変更されました。上書きを防ぐため、この画面の編集を停止しました。';render()}});
if('serviceWorker' in navigator){navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(reg=>reg.update()).catch(()=>{})}
let allowEmptyCloud=false;
catchUp();render();loadGoogle();
