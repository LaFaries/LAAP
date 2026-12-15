import {getStore} from '@netlify/blobs';
import {createHash,randomBytes} from 'node:crypto';
import paypal from './verify-subscription.js';
const env=process.env,hash=s=>createHash('sha256').update(s).digest('hex'),random=()=>randomBytes(32).toString('hex');
const roles={Francis:'formation and compliance',Aria:'administrative operations',Grace:'ministry and nonprofit operations',Rex:'research planning',Lex:'document organization',Nova:'legacy and succession planning'};
const reply=(body,status=200,headers={})=>Response.json(body,{status,headers:{'Cache-Control':'no-store',...headers}});
const deny=()=>reply({error:'Access unavailable. Check your membership or sign in again.'},403);
const cookie=(value,seconds)=>({'set-cookie':'__Host-laap='+value+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+seconds});
async function mail(to,subject,text,key){
 const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({from:env.LAAP_FROM,to:[to],subject,text}),signal:AbortSignal.timeout(9000)});
 if(!r.ok)throw Error('Email unavailable')
}
export default async function handler(req,context){
 try{
 const origin=new URL(req.url).origin;
 if(req.method!=='POST'||req.headers.get('origin')!==origin||!req.headers.get('content-type')?.startsWith('application/json'))return deny();
 const b=await req.json(),a=b.action;
 if(a==='logout')return reply({ok:true},200,cookie('',0));
 if(!env.LAAP_FROM||!env.RESEND_API_KEY||env.LAAP_MEMBER_ORIGIN!==origin)return reply({error:'Member sign-in is awaiting configuration. Contact support. Do not pay again.'},503);
 const store=getStore({name:'laap-members-v1',consistency:'strong'});
 const get=k=>store.get(k,{type:'json'}),put=(k,v)=>store.setJSON(k,v);
 const now=Date.now(),token=req.headers.get('cookie')?.match(/(?:^|; )__Host-laap=([a-f0-9]{64})(?:;|$)/)?.[1];
 if(a==='start'){
 const id=String(b.id||'').trim().toUpperCase(),owner=id==='OWNER';
 const rate='limit/'+hash(String(context.ip)+'/'+id);
 if(await get(rate)>now)return reply({error:'Wait one minute before requesting another code.'},429);
 await put(rate,now+60000);
 const sub=owner?null:await paypal.lookup(id);
 const email=owner?env.LAAP_OWNER_EMAIL:sub?.verified&&sub.sub.subscriber?.email_address;
 if(!email)return deny();
 const code=random().slice(0,16);
 await put('login/'+hash(code),{id,expires:now+600000});
 await mail(email,'Your LAAP sign-in code','Enter '+code+' in LAAP within ten minutes. If you did not request this code, ignore this email.','login-'+hash(code));
 return reply({ok:true})
 }
 let session;
 if(a==='confirm'){
 const key='login/'+hash(String(b.code).trim().toLowerCase());
 session=await get(key);
 if(!session||session.expires<=now)return deny();
 const claim=await store.set('used/'+key,'yes',{onlyIfNew:true});
 if(!claim?.modified)return deny();
 await store.delete(key);
 }else if(token) session=await get('session/'+hash(token));
 if(!session||session.expires<=now)return deny();
 const id=session.id,owner=id==='OWNER',uid=hash(id);
 const sub=owner?null:await paypal.lookup(id);
 if(!owner&&!sub.verified)return deny();
 const email=owner?env.LAAP_OWNER_EMAIL:sub.sub.subscriber.email_address;
 if(!email||session.emailHash&&session.emailHash!==hash(email))return deny();
 let headers={};
 if(a==='confirm'){
 const key=random();
 await put('session/'+hash(key),{id,emailHash:hash(email),expires:now+3600000});
 headers=cookie(key,3600);
 }
 if(owner){
 if(!['confirm','load'].includes(a))return deny();
 const {blobs}=await store.list({prefix:'summary/'});
 return reply({owner:true,rows:await Promise.all(blobs.map(x=>get(x.key)))},200,headers)
 }
 const tier=sub.tier,name=sub.sub.subscriber.name?.given_name||'there',prefix='members/'+uid+'/';
 const state=await get(prefix+'state')||{fields:{},done:[],tasks:[],track:'New business'};
 const files=async()=> (await store.list({prefix:prefix+'files/'})).blobs.map(x=>x.key.slice((prefix+'files/').length));
 const summary=async()=>{
 const f=state.fields;
 const ids=["businessConcept", "primaryAudience", "coreServices", "missionStatement", "brandValues", "preferredName", "altName1", "altName2", "domainIdeas", "entityType", "memberCount", "registeredAgent", "neededDocs", "missingDocs", "sunbizSearchDone", "conflicts", "finalNameChoice", "structureRationale", "ownershipSplit", "managementModel", "filingAddress", "mailingAddress", "officerMembers", "responsibleParty", "responsiblePartyId", "businessStartDate", "einNotes", "countyCity", "salesTax", "taxNotes", "bankPlan", "paymentTools", "bookkeeping", "licensesNeeded", "insurance", "complianceNotes", "emailDomain", "websitePlan", "crmPlan", "milestones", "first90Days", "supportCadence"];
 const answered=ids.filter(id=>typeof f[id]==='string'&&f[id].trim()&&f[id].trim()!=='Select…').length;
 const activity={answered,blank:ids.length-answered,files:(await files()).length};
 return put('summary/'+uid,{name,tier,track:state.track,completed:new Set(state.done.filter(i=>Number.isInteger(i)&&i>=0&&i<10)).size,activity,updated:new Date().toISOString(),support:state.support||'',agents:await get(prefix+'activity')||{}});
 };
 if(a==='save'){
 if(!b.state||JSON.stringify(b.state).length>75000||!Array.isArray(b.state.tasks)||!Array.isArray(b.state.done)||!b.state.fields)return deny();
 Object.assign(state,{fields:b.state.fields,track:b.state.track,done:b.state.done,tasks:b.state.tasks,support:String(b.state.support||'').slice(0,1000)});
 await put(prefix+'state',state);
 }
 if(a==='chat'){
 const agent=b.agent;if(typeof b.question!=='string'||!b.question.trim())return deny();
 if(!Object.keys(roles).slice(0,{Builder:0,Growth:4,Elite:6}[tier]??0).includes(agent))return deny();
 if(!env.OPENAI_API_KEY||!env.LAAP_MODEL)return reply({error:'AI conversations are awaiting configuration.'},503);
 const usage=prefix+'usage/'+new Date().toISOString().slice(0,10),n=await get(usage)||0;
 if(n>=40)return reply({error:'Daily conversation limit reached.'},429);
 await put(usage,n+1);
 const r=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:env.LAAP_MODEL,store:false,max_output_tokens:700,instructions:'You are '+agent+', LAAP AI specialist for '+roles[agent]+'. Provide practical planning support. Never claim to perform filings, send messages, verify current deadlines or give professional advice. Refer regulated matters to a qualified professional.',input:String(b.question).slice(0,2000)})});
 const answer=(await r.json()).output?.flatMap(x=>x.content||[]).map(x=>x.text).join(' ');
 if(!r.ok||!answer)throw Error();
 const activity=await get(prefix+'activity')||{};activity[agent]=(activity[agent]||0)+1;await put(prefix+'activity',activity);await summary();
 return reply({answer})
 }
 if(['upload','download','delete'].includes(a)){
 if(!/^[a-zA-Z0-9 _-]{1,80}\.(pdf|jpg|jpeg|png|txt)$/i.test(b.file))return deny();
 const key=prefix+'files/'+b.file;
 if(a==='download')return reply({data:await store.get(key)});
 if(a==='delete')await store.delete(key);
 if(a==='upload'){
 if(!/^[a-zA-Z0-9+/=]+$/.test(b.data)||b.data.length>1400000||(await files()).length>=20)return deny();
 const result=await store.set(key,b.data,{onlyIfNew:true});if(!result.modified)return reply({error:'Choose a different filename.'},409)
 }
 }
 let welcome='';
 if(['load','confirm'].includes(a)&&!await get(prefix+'welcome')){
 try{await mail(email,'Welcome to LAAP Suite™','Hello '+name+',\n\nYour '+tier+' membership is active. Open '+origin+'/member/ to set up your business profile and review your next steps.\n\nWarm regards,\nAria\nAI Administrative Operations Assistant\nLaFaries Mortimer LLC','welcome-'+uid);await put(prefix+'welcome',true)}catch{welcome='Welcome email pending.'}
 }
 await summary();
 return reply({name,tier,state,files:await files(),welcome},200,headers);
 }catch{return reply({error:'Request could not be confirmed. Please retry or contact support.'},503)}
}

