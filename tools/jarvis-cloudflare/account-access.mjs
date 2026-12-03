// Email sign-in is delegated to Cloudflare Access. Verify the signed identity
// before issuing the same private-workspace session used by password sign-in.
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
export async function accountIdentity(request,env){
 const issuer=env.ACCOUNT_ACCESS_ISSUER,audience=env.ACCOUNT_ACCESS_AUD;
 if(!issuer||!audience)return null;
 const cookie=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('CF_Authorization='))?.slice(17);
 const tokens=[request.headers.get('Cf-Access-Jwt-Assertion'),cookie].filter(Boolean);
 for(const token of new Set(tokens))try{
  if(token.length>12000)continue;
  const parts=token.split('.');if(parts.length!==3)continue;
  const [h,p,s]=parts,head=JSON.parse(new TextDecoder().decode(decode(h))),claims=JSON.parse(new TextDecoder().decode(decode(p))),now=Date.now()/1000;
  if(head.alg!=='RS256'||typeof head.kid!=='string'||head.jku||head.jwk||head.crit||claims.iss!==issuer||!(claims.aud===audience||Array.isArray(claims.aud)&&claims.aud.includes(audience))||!Number.isFinite(claims.exp)||claims.exp<=now||!Number.isFinite(claims.iat)||claims.iat>now+60||claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now)||typeof claims.sub!=='string'||!claims.sub||typeof claims.email!=='string')continue;
  const email=claims.email.toLowerCase();
  if(!['jack.bradley1407@gmail.com','jackbradley669@gmail.com'].includes(email))continue;
  const response=await fetch(issuer+'/cdn-cgi/access/certs',{redirect:'error',signal:AbortSignal.timeout(10000)});if(!response.ok)continue;
  const keys=await response.json(),jwk=keys.keys?.find(k=>k.kid===head.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));if(!jwk)continue;
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  if(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(s),new TextEncoder().encode(h+'.'+p)))return {email,expires:claims.exp*1000};
 }catch{}
 return null;
}