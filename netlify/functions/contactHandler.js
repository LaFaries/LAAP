exports.handler=async event=>{
 const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'https://scintillating-fairy.netlify.app','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'POST, OPTIONS'};
 if(event.httpMethod==='OPTIONS')return {statusCode:204,headers,body:''};
 try{return {...await handle(event),headers}}catch{return {statusCode:502,headers,body:'{"success":false}'}}
};
async function handle(event){
  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      body: JSON.stringify({ error: "Method not allowed" })
    };
  }

  let data;
  try {
    data = JSON.parse(event.body || "{}");
  } catch {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: "Invalid JSON" })
    };
  }

 const token = process.env.NOTION_SECRET;
  const dbId  = process.env.NOTION_DATABASE_ID;

  if (!token) {
    console.error("NOTION_TOKEN is not set");
    return {
      statusCode: 500,
      body: JSON.stringify({
        error: "Server configuration error",
        detail: "NOTION_SECRET is missing from Netlify environment variables"
      })
    };
  }

  if (!dbId) {
    console.error("NOTION_DATABASE_ID is not set");
    return {
      statusCode: 500,
      body: JSON.stringify({
        error: "Server configuration error",
        detail: "NOTION_DATABASE_ID is missing from Netlify environment variables"
      })
    };
  }

  if(!data||typeof data!=='object')return {statusCode:400,body:'{}'};
  const paid=!!data.paypalOrderId;
  let tier,started;
  if(paid){
    try{
      const result=await require('./verify-subscription').lookup(data.paypalOrderId);
      if(!result.verified)return {statusCode:409,body:JSON.stringify({success:false,status:result.status})};
      tier=result.tier;
      if(data.expectedTier && tier!==data.expectedTier)return {statusCode:409,body:'{}'};
      const person=result.sub.subscriber||{};
      data.email=person.email_address;
      data.fullName=[person.name?.given_name,person.name?.surname].filter(Boolean).join(' ')||data.email;
      if(!data.email)return {statusCode:422,body:'{}'};
      data.plan='LAAP '+tier;
      started=result.sub.start_time||result.sub.create_time;
    }catch{return {statusCode:503,body:'{}'}}
  }else if(data.wizardComplete||/^(?:LAAP |Builder|Growth|Elite|full)/i.test(data.plan||data.tier||'')){
    return {statusCode:400,body:'{}'};
  }
  const fullName  = data.fullName  || data.name  || "Unknown";
  const email     = data.email                   || null;
  const phone     = data.phone                   || "";
  const role      = data.role                    || "";
  const orgName   = data.orgName                 || "";
  const orgType   = data.type                    || "General";
  const plan      = data.plan     || data.tier   || "Free Preview";
  const paypalId  = data.paypalOrderId           || "";
  const startDate = (started||new Date().toISOString()).split("T")[0];



  const properties = {
    "Name": {
      title: [{ text: { content: fullName } }]
    },
    "Role": {
      rich_text: [{ text: { content: role } }]
    },
    "Type": {
      select: { name: orgType }
    },
    "Plan": {
      select: { name: plan }
    },
    "Start Date": {
      date: { start: startDate }
    },
    "Status": {
      select: { name: paid ? "Active" : "Inquiry" }
    }
  };

  if (email) {
    properties["Email"] = { email: email };
  }

  if (phone) {
    properties["Phone"] = { phone_number: phone };
  }

  if (orgName) {
    properties["Organization"] = {
      rich_text: [{ text: { content: orgName } }]
    };
  }

  if (paypalId) {
    properties["PayPal Order ID"] = {
      rich_text: [{ text: { content: paypalId } }]
    };
  }


  async function notion(path,body,method='POST'){
    const response=await fetch('https://api.notion.com/v1/'+path,{
      method,headers:{Authorization:'Bearer '+token,'Notion-Version':'2022-06-28','Content-Type':'application/json'},
      body:JSON.stringify(body),signal:AbortSignal.timeout(6500)
    });
    if(!response.ok)throw Error('Record save failed');
    return response.json();
  }
  let existing;
  if(paid){
    const found=await notion('databases/'+dbId+'/query',{filter:{property:'PayPal Order ID',rich_text:{equals:paypalId}},page_size:2});
    if(!Array.isArray(found.results)||found.results.length>1)throw Error('Check records');
    existing=found.results[0]?.id;
    if(existing){
      delete properties['Start Date'];
      if(!role)delete properties.Role;
      if(!data.type)delete properties.Type;
    }
  }
  const saved=existing?await notion('pages/'+existing,{properties},'PATCH'):await notion('pages',{parent:{database_id:dbId},properties});
  if(!saved.id)throw Error('No confirmation');
  return {statusCode:200,body:JSON.stringify({success:true,tier,notionPageId:saved.id})};
}
