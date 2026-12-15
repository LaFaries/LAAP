const fs=require('fs'),assert=require('assert'),{createHash,randomBytes}=require('crypto');
const records=new Map(),store={get:async k=>records.get(k),setJSON:async(k,v)=>records.set(k,v),delete:async k=>records.delete(k),set:async(k,v)=>{if(records.has(k))return {modified:false};records.set(k,v);return {modified:true}},list:async({prefix})=>({blobs:[...records.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))})};
let tier='Builder',code,subject,active=true;
const origin='https://example.org';
const env={RESEND_API_KEY:'test',LAAP_FROM:'test@example.org',LAAP_OWNER_EMAIL:'owner@example.org',LAAP_MEMBER_ORIGIN:origin,OPENAI_API_KEY:'test',LAAP_MODEL:'test'};
const paypal={lookup:async id=>({verified:active,tier,sub:{subscriber:{email_address:'member@example.org'}}})};
const fetch=async(url,o)=>{const b=JSON.parse(o.body);if(b.text?.includes('within ten'))code=b.text.split(' ')[1];subject=b.subject;return {ok:true,json:async()=>({output:[{content:[{text:'Sample'}]}]})}};
const src=fs.readFileSync('netlify/functions/member.mjs','utf8').replace(/^import .*$/gm,'').replace('export default async function handler','async function handler');
const handler=Function('getStore','paypal','fetch','process','createHash','randomBytes',src+';return handler')(()=>store,paypal,fetch,{env},createHash,randomBytes);
let cookie='';
async function call(action,data={},expected=200){
const r=await handler(new Request(origin,{method:'POST',headers:{'content-type':'application/json',origin,cookie},body:JSON.stringify({action,...data})}),{ip:'test'});
assert.equal(r.status,expected);cookie=r.headers.get('set-cookie')?.split(';')[0]??cookie;return r.json()}
(async()=>{
await call('load',{},403);await call('start',{id:'I-TEST00000001'});await call('confirm',{code:'invalid'},403);
let r=await call('confirm',{code});assert.equal(r.tier,tier);assert(subject.startsWith('Welcome'));await call('confirm',{code},403);
await call('chat',{question:'Sample',agent:'Francis'},403);tier='Growth';await call('chat',{question:'Sample',agent:'Lex'},403);await call('chat',{question:'Sample',agent:'Aria'});tier='Elite';await call('chat',{question:'Sample',agent:'Lex'});
await call('save',{state:{track:'Ministry',done:[0],tasks:[],fields:{businessConcept:'Sample',entityType:'Select…'}}});
await call('upload',{file:'test.txt',data:'YWJj'});assert.equal((await call('download',{file:'test.txt'})).data,'YWJj');await call('delete',{file:'test.txt'});
active=false;await call('load',{},403);await call('logout');await call('start',{id:'OWNER'});r=await call('confirm',{code});assert.equal(r.rows[0].activity.answered,1);assert.equal(r.rows[0].activity.files,0);assert(r.owner&&r.rows[0].completed===1);await call('download',{file:'test.txt'},403);console.log('backend simulation passed')
})()
