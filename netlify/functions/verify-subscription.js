exports.lookup=lookup;
const plans = new Map([['P-8FP51663WY2299235NGGRYOQ', 'Builder'], ['P-8LY060363C748960GNGZOIUQ', 'Growth'], ['P-4HY83171XK551225MNGZOLBA', 'Elite']]);
async function lookup(id) {
  if(typeof id!=='string'||!/^I-[A-Z0-9]{6,40}$/.test(id)) return {verified:false,status:'INVALID'};
  const {PAYPAL_CLIENT_ID:client,PAYPAL_CLIENT_SECRET:secret}=process.env;
  if(!client||!secret) throw Error('Configuration');
  const base=process.env.PAYPAL_ENV==='sandbox'?'https://api-m.sandbox.paypal.com':'https://api-m.paypal.com';
  const auth=await fetch(base+'/v1/oauth2/token',{
    method:'POST',signal:AbortSignal.timeout(6000),
    headers:{Authorization:'Basic '+Buffer.from(client+':'+secret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},
    body:'grant_type=client_credentials'
  });
  if(!auth.ok) throw Error('Provider unavailable');
  const {access_token}=await auth.json();
  if(!access_token) throw Error('Authentication');
  const res=await fetch(base+'/v1/billing/subscriptions/'+id,{
    headers:{Authorization:'Bearer '+access_token},signal:AbortSignal.timeout(6000)
  });
  if(res.status===404)return {verified:false,status:'NOT_FOUND'};
  if(!res.ok)throw Error('Lookup');
  const sub=await res.json();
  if(sub.id!==id||!sub.status)throw Error('Invalid response');
  const tier=plans.get(sub.plan_id);
  const verified=sub.status==='ACTIVE'&&!!tier;
  return {verified,status:tier?sub.status:'UNRECOGNIZED_PLAN',tier:verified?tier:null,sub};
}

exports.handler=async event=>{
  const send=(statusCode,data)=>({statusCode,headers:{'Cache-Control':'no-store','Content-Type':'application/json'},body:JSON.stringify(data)});
  if(event.httpMethod!=='POST')return send(405,{verified:false});
  let id;
  try{id=JSON.parse(event.body).subscriptionId}catch{return send(400,{verified:false})}
  try{
    const {verified,status,tier}=await lookup(id);
    return send(200,{verified,status,tier,
      reason:verified?'Active subscription':'Access not confirmed. Check your subscription or contact support before subscribing again.'});
  }catch{return send(503,{verified:false,reason:'Verification unavailable. Please retry.'})}
};
