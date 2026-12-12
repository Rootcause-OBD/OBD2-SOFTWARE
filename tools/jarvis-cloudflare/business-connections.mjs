export const EXTRA_IDS=['xero','google-ads','meta-ads','ga4','search-console','gmail','calendar','slack','hubspot','sentry','n8n','brave-search'];
const err=(status,message)=>{throw Object.assign(new Error(message),{status})};
const STRIPE_SUB_STATUSES=new Set(['trialing','active','past_due','unpaid','canceled','incomplete','incomplete_expired','paused']);

/** Read-only Stripe *test-mode* SaaS snapshot for chat / Settings. Never claims live MRR. */
export async function readStripeTestSnapshot(secret,request=fetch){
 const key=String(secret||'').trim();
 if(!/^(sk|rk)_test_/.test(key))err(409,'Only Stripe test-mode credentials are allowed.');
 const headers={Authorization:'Bearer '+key,Accept:'application/json'};
 const get=async(path)=>{
  let r;try{r=await request('https://api.stripe.com'+path,{headers,redirect:'manual',signal:AbortSignal.timeout(12000)});}catch{err(502,'Stripe test mode could not be reached.');}
  if(!r.ok)err(r.status===429?429:502,'Stripe test mode could not be read. Check the saved test credential.');
  let d;try{d=await r.json();}catch{err(502,'Stripe returned an invalid response.');}
  return d;
 };
 // Subscriptions are required; products are best-effort (restricted rk_test_ keys may lack product read).
 const subs=await get('/v1/subscriptions?limit=10&expand[]=data.items.data.price');
 if(!Array.isArray(subs.data)||subs.data.some(x=>x.livemode!==false))err(502,'Stripe did not confirm this is test data.');
 let products={data:[],has_more:false};let productsUnavailable=false;
 try{
  const p=await get('/v1/products?limit=10&active=true');
  if(!Array.isArray(p.data)||p.data.some(x=>x.livemode!==false))productsUnavailable=true;
  else products=p;
 }catch{productsUnavailable=true;}
 const statuses={};const currencies={};
 for(const x of subs.data.slice(0,10)){
  const status=STRIPE_SUB_STATUSES.has(x.status)?x.status:'unknown';
  statuses[status]=(statuses[status]||0)+1;
  const cur=String(x.currency||x.items?.data?.[0]?.price?.currency||'').toLowerCase();
  if(/^[a-z]{3}$/.test(cur))currencies[cur]=(currencies[cur]||0)+1;
 }
 const productRows=productsUnavailable?[]:products.data.slice(0,10).map(p=>({id:String(p.id||'').slice(0,64),name:String(p.name||'').slice(0,120),active:!!p.active}));
 return {
  provider:'stripe',
  testMode:true,
  scope:productsUnavailable
   ?'read-only SaaS subscription status sample (test mode), not live MRR or ledger totals'
   :'read-only SaaS subscription + product sample (test mode), not live MRR or ledger totals',
  sampleSize:Math.min(subs.data.length,10),
  more:!!subs.has_more,
  statuses,
  currencies,
  products:productRows,
  productSampleSize:productRows.length,
  productsMore:productsUnavailable?false:!!products.has_more,
  productsUnavailable:productsUnavailable||undefined,
  note:'Test-mode samples only. Do not report these counts as production MRR, ARR, or customer totals.',
  fetchedAt:new Date().toISOString(),
 };
};
const clean=x=>String(x??'').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,240);
const finite=x=>x!==null&&x!==undefined&&x!==''&&Number.isFinite(Number(x))?Number(x):null;
const days=(n)=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
const period=()=>({start:days(-30),end:days(-1)});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function extraConfig(id,value){if(!EXTRA_IDS.includes(id))err(400,'Unsupported provider.');const v=String(value??'').trim();let ok=false;
if(id==='xero')ok=uuid.test(v);else if(id==='google-ads')ok=/^\d{10}$/.test(v);else if(['meta-ads','ga4','hubspot'].includes(id))ok=/^\d{1,22}$/.test(v);else if(id==='search-console'){if(/^sc-domain:[a-z0-9.-]+$/i.test(v))ok=true;else try{const u=new URL(v);ok=u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&v.length<=250}catch{}}
else if(id==='gmail')ok=/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v)&&v.length<200;
else if(id==='calendar')ok=/^[A-Za-z0-9._%+@#-]{1,200}$/.test(v);
else if(id==='slack')ok=/^[CG][A-Z0-9]{8,24}$/.test(v);
else if(id==='sentry')ok=/^[a-z0-9][a-z0-9_-]{0,79}\/[a-z0-9][a-z0-9_-]{0,79}$/i.test(v);
else if(id==='n8n')ok=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(v);
else if(id==='brave-search')return {resource:'RootCause vehicle diagnostics Australia'};
if(!ok)err(400,'Enter the exact authorized business resource identifier.');return {resource:v};}
function token(s){if(typeof s!=='string'||!s.trim()||s.length>4000||/[\r\n]/.test(s))err(400,'Valid scoped credential required.');return s.trim();}
function safeURL(s){try{const u=new URL(s);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href.slice(0,400):''}catch{return ''}}
export async function inspectExtra(id,cfg,secret,request=fetch){cfg=extraConfig(id,cfg?.resource);const v=cfg.resource;let key=token(secret);const p=period();
const call=async(url,{method='GET',body,headers={}}={})=>{let r;try{r=await request(url,{method,headers:{Authorization:'Bearer '+key,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{}),redirect:'manual',signal:AbortSignal.timeout(15000)})}catch{err(502,'Provider unavailable.');}if(!r.ok)err(r.status===429?429:502,'Provider HTTP '+r.status+'. Check account, credential scope or expiry.');let data;try{data=await r.json()}catch{err(502,'Invalid provider response.')}return data;};
let result;
if(id==='xero'){const tenants=await call('https://api.xero.com/connections');if(!Array.isArray(tenants)||!tenants.some(t=>t.tenantId===v))err(502,'Xero tenant identity mismatch.');const d=await call('https://api.xero.com/api.xro/2.0/Invoices?page=1&pageSize=20',{headers:{'xero-tenant-id':v}});if(!Array.isArray(d.Invoices))err(502,'Unexpected invoice response.');const groups={};for(const x of d.Invoices.slice(0,20)){const c=/^[A-Z]{3}$/.test(x.CurrencyCode)?x.CurrencyCode:'UNKNOWN',s=clean(x.Status),t=clean(x.Type);const k=[c,s,t].join('/');const a=groups[k]||(groups[k]={currency:c,status:s,type:t,count:0,amountDue:0,knownDue:0});a.count++;const n=finite(x.AmountDue);if(n!==null){a.amountDue+=n;a.knownDue++}}result={sampleSize:Math.min(d.Invoices.length,20),sampleOnly:true,groups:Object.values(groups),note:'Not an accounting balance or complete invoice ledger.'};}
if(id==='google-ads'){let h={};if(key.startsWith('{')){let j;try{j=JSON.parse(key)}catch{err(400,'Invalid credential JSON.');}key=token(j.accessToken);if(j.developerToken)h['developer-token']=token(j.developerToken);if(j.loginCustomerId){if(!/^\d{10}$/.test(j.loginCustomerId))err(400,'Invalid manager customer ID.');h['login-customer-id']=j.loginCustomerId;}}const d=await call('https://googleads.googleapis.com/v26/customers/'+v+'/googleAds:search',{method:'POST',headers:h,body:{query:'SELECT customer.id, customer.currency_code, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM customer WHERE segments.date DURING LAST_30_DAYS'}});if(!Array.isArray(d.results)||d.results.some(x=>String(x.customer?.id)!==v))err(502,'Customer identity or report mismatch.');result={period:'LAST_30_DAYS',rows:d.results.slice(0,10).map(x=>({currency:clean(x.customer.currencyCode),impressions:finite(x.metrics?.impressions),clicks:finite(x.metrics?.clicks),costMicros:finite(x.metrics?.costMicros),conversions:finite(x.metrics?.conversions)})),more:!!d.nextPageToken};}
if(id==='meta-ads'){const account=await call('https://graph.facebook.com/v27.0/act_'+v+'?fields=id,currency');if(account.id!=='act_'+v)err(502,'Ad account identity mismatch.');const d=await call('https://graph.facebook.com/v27.0/act_'+v+'/insights?fields=spend,impressions,clicks,date_start,date_stop&date_preset=last_30d&level=account&limit=10');if(!Array.isArray(d.data))err(502,'Invalid insights response.');result={currency:clean(account.currency),rows:d.data.slice(0,10).map(x=>({start:clean(x.date_start),end:clean(x.date_stop),spend:finite(x.spend),impressions:finite(x.impressions),clicks:finite(x.clicks)})),more:!!d.paging?.next};}
if(id==='ga4'){const metrics=['activeUsers','sessions','screenPageViews','keyEvents'];const d=await call('https://analyticsdata.googleapis.com/v1beta/properties/'+v+':runReport',{method:'POST',body:{dateRanges:[{startDate:p.start,endDate:p.end}],metrics:metrics.map(name=>({name})),limit:1}});if(!Array.isArray(d.metricHeaders)||d.metricHeaders.map(x=>x.name).join()!==metrics.join())err(502,'Unexpected analytics report.');result={period:p,rows:(d.rows||[]).slice(0,1).map(x=>Object.fromEntries(metrics.map((k,i)=>[k,finite(x.metricValues?.[i]?.value)]))),note:'No demographic or individual user data.'};}
if(id==='search-console'){const d=await call('https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(v)+'/searchAnalytics/query',{method:'POST',body:{startDate:p.start,endDate:p.end,rowLimit:1,dataState:'final',type:'web'}});if(d.rows!==undefined&&!Array.isArray(d.rows))err(502,'Invalid search report.');result={period:p,rows:(d.rows||[]).slice(0,1).map(x=>({clicks:finite(x.clicks),impressions:finite(x.impressions),ctr:finite(x.ctr),position:finite(x.position)}))};}
if(id==='gmail'){const d=await call('https://gmail.googleapis.com/gmail/v1/users/me/profile');if(String(d.emailAddress).toLowerCase()!==v.toLowerCase())err(502,'Business mailbox identity mismatch.');result={messagesTotal:finite(d.messagesTotal),threadsTotal:finite(d.threadsTotal),note:'No messages or personal contact data retrieved.'};}
if(id==='calendar'){const u='https://www.googleapis.com/calendar/v3/calendars/'+encodeURIComponent(v)+'/events?'+new URLSearchParams({timeMin:new Date().toISOString(),timeMax:new Date(Date.now()+7*86400000).toISOString(),singleEvents:'true',maxResults:'100',fields:'items(status),nextPageToken'});const d=await call(u);if(!Array.isArray(d.items))err(502,'Invalid calendar response.');result={nextSevenDays:true,eventCount:d.items.filter(x=>x.status!=='cancelled').length,more:!!d.nextPageToken,note:'No titles, descriptions or attendees retrieved.'};}
if(id==='slack'){const d=await call('https://slack.com/api/conversations.info?channel='+encodeURIComponent(v));if(!d.ok||d.channel?.id!==v)err(502,'Channel identity or access mismatch.');result={channel:clean(d.channel.name),archived:!!d.channel.is_archived,member:!!d.channel.is_member};}
if(id==='hubspot'){const a=await call('https://api.hubapi.com/account-info/v3/details');if(String(a.portalId)!==v)err(502,'CRM portal identity mismatch.');const d=await call('https://api.hubapi.com/crm/v3/objects/deals?limit=20&properties=dealstage');if(!Array.isArray(d.results))err(502,'Invalid deal response.');const g={};for(const x of d.results.slice(0,20)){const stage=clean(x.properties?.dealstage)||'unknown';g[stage]=(g[stage]||0)+1;}result={sampleSize:Math.min(d.results.length,20),stages:g,more:!!d.paging?.next,note:'Counts only; sample is not the full sales pipeline.'};}
if(id==='sentry'){const [org,project]=v.split('/');const d=await call('https://sentry.io/api/0/projects/'+encodeURIComponent(org)+'/'+encodeURIComponent(project)+'/');if(d.slug!==project||d.organization?.slug!==org)err(502,'Sentry project identity mismatch.');result={project:clean(d.slug),platform:clean(d.platform),status:clean(d.status),firstEvent:clean(d.firstEvent)};}
if(id==='n8n'){const d=await call('https://'+v+'.app.n8n.cloud/api/v1/workflows?limit=10',{headers:{Authorization:'','X-N8N-API-KEY':key}});if(!Array.isArray(d.data))err(502,'Invalid workflow response.');result={sampleSize:Math.min(d.data.length,10),active:d.data.slice(0,10).filter(x=>x.active===true).length,more:!!d.nextCursor,note:'Workflow status only; no workflow definitions or execution.'};}
if(id==='brave-search'){const d=await call('https://api.search.brave.com/res/v1/web/search?'+new URLSearchParams({q:v,count:'5',country:'AU',search_lang:'en'}),{headers:{Authorization:'','X-Subscription-Token':key}});if(!Array.isArray(d.web?.results))err(502,'No verified web result list.');result={query:v,untrusted:true,results:d.web.results.slice(0,5).map(x=>({title:clean(x.title),url:safeURL(x.url),description:clean(x.description)})).filter(x=>x.url)};}
return {provider:id,scope:cfg,fetchedAt:new Date().toISOString(),result};}

// Select existing read-only integrations for actual business reporting, not hypothetical plans or actions.
// RootCause is a SaaS product: subscription / MRR / billing questions prefer Stripe (test-mode)
// before Xero (bookkeeping). Never invent live revenue from samples.
export function businessReportProviders(query){
 const q=String(query||'').trim().toLowerCase();
 if(!q||/\b(?:send|publish|delete|refund|transfer|pay|launch|change|create|update|implement|fix|write|deploy|purchase|increase|cancel|book|schedule|draft|could|should|hypothetical|forecast|projected|estimate|plan|strategy|how to)\b/.test(q))return [];
 if(!/\b(?:check|show|report|review|analyse|analyze|summari[sz]e|how much|how many|what|current|actual|status|performance|how (?:is|are)|where)\b/.test(q))return [];
 const ids=[];const add=(rx,providers)=>{if(rx.test(q))for(const id of providers)if(!ids.includes(id))ids.push(id);};
 // SaaS / entitlement first — Stripe test-mode subscription sample (not live MRR).
 add(/\b(?:subscriptions?|mrr|arr|churn|saas|billing|entitlements?|tier|tiers|paying customers?|checkout|stripe)\b/,['stripe']);
 // Money / books: Stripe for product revenue signal, Xero for ledger/invoices.
 add(/\b(?:revenue|profit|cash ?flow|expenses?|accounts?|accounting|invoices?|bookkeeping|money|financial|finances?|spending)\b/,['stripe','xero']);
 add(/\b(?:sales|crm|leads?|deals?|pipeline|customers?)\b/,['hubspot']);
 add(/\b(?:ads?|advertising|marketing|campaigns?|ad spend)\b/,['google-ads','meta-ads']);
 add(/\b(?:seo|search performance|search console|organic traffic)\b/,['search-console']);
 add(/\b(?:analytics|website traffic|visitors?|page views?|sessions?|marketing)\b/,['ga4']);
 add(/\b(?:transactional email|email domain|deliverability|resend)\b/,['resend']);
 // Mailbox only via mailbox/inbox, or bare “email(s)” when not a Resend/deliverability topic.
 add(/\b(?:mailbox|inbox)\b/,['gmail']);
 if(!/\b(?:transactional email|email domain|deliverability|resend)\b/.test(q))add(/\bemails?\b/,['gmail']);
 add(/\b(?:calendar|appointments?|meetings?)\b/,['calendar']);
 add(/\b(?:support tickets?|incidents?|error monitoring)\b/,['sentry','linear']);
 return ids.slice(0,3);
}
