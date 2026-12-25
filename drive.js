/* Google Drive appDataFolder transport. Never persist access tokens. */
(function(global){
'use strict';
const SCOPE='https://www.googleapis.com/auth/drive.appdata';
const NAME='budget-note-v2-backup.json';
const API='https://www.googleapis.com/drive/v3';
let token=null,expires=0,client=null;
function connected(){return !!token&&Date.now()<expires-15000}
function disconnect(){token=null;expires=0;client=null}
function authorize(clientId,onSuccess,onError){
 if(!global.google?.accounts?.oauth2)throw Error('Google認証の読み込みが完了していません。通信状態を確認して再読み込みしてください。');
 client=google.accounts.oauth2.initTokenClient({
  client_id:clientId,scope:SCOPE,include_granted_scopes:false,
  callback:r=>{
   if(r.error||!r.access_token||!google.accounts.oauth2.hasGrantedAllScopes(r,SCOPE)){disconnect();onError(new Error('認証・権限の許可が完了していません。'));return}
   token=r.access_token;expires=Date.now()+Number(r.expires_in||3600)*1000;onSuccess()
  },
  error_callback:e=>{disconnect();onError(new Error(e.type==='popup_closed'?'認証画面が閉じられました。':'認証画面が開けませんでした。Chromeのブラウザ画面から再試行してください。'))}
 });
 client.requestAccessToken({prompt:'select_account'});
}
async function request(url,options={}){
 if(!connected())throw Error('Googleの認証が切れました。再接続してください。');
 const headers=new Headers(options.headers||{});headers.set('Authorization','Bearer '+token);
 const r=await fetch(url,{...options,headers,cache:'no-store'});
 if(r.status===401){disconnect();throw Error('Googleの認証が切れました。再接続してください。')}
 if(!r.ok)throw Error('Google Drive通信エラー（'+r.status+'）');
 return r
}
async function latest(){
 const params=new URLSearchParams({spaces:'appDataFolder',q:"name = '"+NAME+"'",orderBy:'createdTime desc',pageSize:'10',fields:'files(id,name,createdTime,appProperties),nextPageToken'});
 const r=await request(API+'/files?'+params);const j=await r.json();
 return j.files?.[0]||null
}
async function read(file){
 const r=await request(API+'/files/'+encodeURIComponent(file.id)+'?alt=media');
 const payload=await r.json();
 if(payload.app!=='Budget Note'||payload.format!==2)throw Error('Driveのバックアップ形式を確認できません。');
 const d=BN.normalize(payload.data);
 if(!d.revision||d.revision!==file.appProperties?.revision)throw Error('Driveのバックアップ識別情報が一致しません。');
 return d
}
async function upload(data){
 const json=JSON.stringify({app:'Budget Note',format:2,data});
 if(new Blob([json]).size>4*1024*1024)throw Error('バックアップが大きすぎます。手動バックアップを利用してください。');
 const boundary='budget-note-'+BN.uid();
 const metadata={name:NAME,mimeType:'application/json',parents:['appDataFolder'],appProperties:{revision:data.revision}};
 const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',JSON.stringify(metadata),'\r\n--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',json,'\r\n--'+boundary+'--\r\n']);
 const r=await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,createdTime,appProperties',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});
 const j=await r.json();if(!j.id)throw Error('Drive保存の確認ができません。');return j
}
global.BNDrive={connected,disconnect,authorize,latest,read,upload}
})(globalThis);
