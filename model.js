/* Budget Note 2: local model and monthly recurrence. */
(function(global){
'use strict';
const uid=()=>crypto.randomUUID();
const monthKey=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
const today=d=>monthKey(d)+'-'+String(d.getDate()).padStart(2,'0');
function shiftMonth(key,n){const [y,m]=key.split('-').map(Number);return monthKey(new Date(y,m-1+n,1))}
const validMonth=k=>typeof k==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(k);
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const amount=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const str=v=>typeof v==='string';
const blank=()=>({months:{},expenses:[],recurring:[],recurringSkips:[],revision:null,updatedAt:null});
function normalize(input){
 if(!obj(input)||!obj(input.months)||!Array.isArray(input.expenses))throw Error('データ形式が不正です');
 const out=structuredClone(input);
 for(const [k,m] of Object.entries(out.months)){
  if(!validMonth(k)||!obj(m)||!Array.isArray(m.categories)||!m.categories.every(str)||!Array.isArray(m.plans))throw Error('予算データ形式が不正です');
  for(const p of m.plans)if(!obj(p)||!str(p.id)||!str(p.name)||!str(p.category)||!amount(p.amount))throw Error('購入予定の形式が不正です');
 }
 for(const e of out.expenses)if(!obj(e)||!str(e.id)||!validMonth(e.month)||!str(e.category)||!amount(e.amount)||!str(e.date)||!Number.isFinite(e.created)||!(e.memo===undefined||str(e.memo)))throw Error('支出の形式が不正です');
 out.recurring??=[];out.recurringSkips??=[];
 if(!Array.isArray(out.recurring)||!Array.isArray(out.recurringSkips)||!out.recurringSkips.every(str))throw Error('固定支出の形式が不正です');
 const ids=new Set();
 for(const r of out.recurring){
  if(!obj(r)||!str(r.id)||ids.has(r.id)||!str(r.name)||!str(r.category)||!validMonth(r.startMonth)||!(r.stopMonth===undefined||r.stopMonth===null||validMonth(r.stopMonth))||!Array.isArray(r.rates)||!r.rates.length)throw Error('固定支出の形式が不正です');
  ids.add(r.id);
  for(const rate of r.rates)if(!obj(rate)||!validMonth(rate.month)||!amount(rate.amount))throw Error('固定支出の金額形式が不正です');
 }
 out.revision=typeof out.revision==='string'?out.revision:null;
 out.updatedAt=typeof out.updatedAt==='string'?out.updatedAt:null;
 return out;
}
function hasData(d){return !!(d.expenses.length||d.recurring.length||d.recurringSkips.length||Object.values(d.months).some(m=>m.plans.length||m.categories.length))}
function dataFor(d,k){return d.months[k]||{categories:[],plans:[]}}
function ensureMonth(d,k){if(!d.months[k])d.months[k]={categories:[],plans:[]};return d.months[k]}
function categories(d,k){const m=dataFor(d,k);return [...new Set([...m.categories,...m.plans.map(p=>p.category),...d.expenses.filter(e=>e.month===k).map(e=>e.category)])]}
function categoryUsage(d,k,category){
 const m=dataFor(d,k),plans=m.plans.filter(p=>p.category===category);
 return {plans:plans.length,budget:plans.reduce((sum,p)=>sum+p.amount,0),expenses:d.expenses.filter(e=>e.month===k&&e.category===category).length,recurring:d.recurring.filter(r=>r.category===category&&r.startMonth<=k&&(!r.stopMonth||k<r.stopMonth)).length};
}
function deleteCategory(d,k,category){
 const usage=categoryUsage(d,k,category);
 if(usage.expenses||usage.recurring)throw Error('支出履歴や固定支出のある分類は、データを守るため削除できません。');
 const m=d.months[k];
 if(!m||(!m.categories.includes(category)&&!usage.plans))throw Error('この月に該当する分類がありません。');
 m.categories=m.categories.filter(c=>c!==category);
 m.plans=m.plans.filter(p=>p.category!==category);
 return usage;
}
function rateAt(r,k){return r.rates.filter(x=>x.month<=k).sort((a,b)=>b.month.localeCompare(a.month))[0]?.amount}
function setNextRate(r,k,a){r.rates=r.rates.filter(x=>x.month!==k);r.rates.push({month:k,amount:a})}
function fillRecurring(d,now=new Date()){
 const current=monthKey(now);let changed=false;
 const seen=new Set(d.expenses.filter(e=>e.recurringId).map(e=>e.recurringId+'|'+e.month));
 const skipped=new Set(d.recurringSkips);
 for(const r of d.recurring){
  let k=r.startMonth;
  // Bound to legitimate years and avoid accidentally traversing extreme imported dates.
  for(let i=0;i<1200&&k<=current&&(!r.stopMonth||k<r.stopMonth);i++,k=shiftMonth(k,1)){
   const key=r.id+'|'+k,a=rateAt(r,k);
   if(seen.has(key)||skipped.has(key)||a===undefined)continue;
   d.expenses.push({id:uid(),month:k,date:k+'-01',created:Date.now(),amount:a,category:r.category,memo:r.name,recurringId:r.id,autoRecurring:true});seen.add(key);changed=true;
  }
 }
 return changed;
}
function registerExpense(d,{month,date,amount:cost,category,memo,recurring}){
 if(!Number.isSafeInteger(cost)||cost<1||!category||!validMonth(month))throw Error('金額・分類を確認してください');
 if(recurring&&!memo.trim())throw Error('固定支出名を入力してください');
 if(recurring&&d.recurring.some(r=>r.name===memo&&r.category===category&&(!r.stopMonth||r.stopMonth>month)))throw Error('同名の固定支出がすでにあります。履歴で金額を編集してください。');
 const e={id:uid(),month,date,created:Date.now(),amount:cost,category,memo};
 if(recurring){const r={id:uid(),name:memo,category,startMonth:month,stopMonth:null,rates:[{month,amount:cost}]};d.recurring.push(r);e.recurringId=r.id}
 d.expenses.push(e);return e
}
function deleteExpense(d,e){if(e.recurringId){const k=e.recurringId+'|'+e.month;if(!d.recurringSkips.includes(k))d.recurringSkips.push(k)}d.expenses=d.expenses.filter(x=>x.id!==e.id)}
function envelope(d){d.revision=uid();d.updatedAt=new Date().toISOString();return d}
global.BN={uid,monthKey,today,shiftMonth,validMonth,blank,normalize,hasData,dataFor,ensureMonth,categories,categoryUsage,deleteCategory,rateAt,setNextRate,fillRecurring,registerExpense,deleteExpense,envelope};
})(globalThis);
