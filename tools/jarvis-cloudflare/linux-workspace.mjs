import {DurableObject,WorkerEntrypoint} from "cloudflare:workers";
const REPO="https://github.com/Rootcause-OBD/OBD2-SOFTWARE.git", ROOT="/workspace/OBD2-SOFTWARE";
const HOSTS=["github.com","deb.debian.org","security.debian.org","registry.npmjs.org","pypi.org","files.pythonhosted.org","index.crates.io","static.crates.io","crates.io","static.rust-lang.org","nodejs.org"];
const opts={main:"workspace-001",idle:300000};
const NODE_VERSION="v22.24.0";
const PNPM_VERSION="10.28.0";
const RUST_VERSION="1.97.0";
export class JarvisLinux extends DurableObject {}
export class BootstrapEgress extends WorkerEntrypoint {
 async fetch(req){
  const u=new URL(req.url), read=["GET","HEAD"].includes(req.method);
  const allowed=HOSTS.includes(u.hostname)&&(u.hostname==="github.com"?u.pathname.startsWith("/Rootcause-OBD/OBD2-SOFTWARE.git/")&&(read||req.method==="POST"&&u.pathname.endsWith("/git-upload-pack")):read);
  if(!allowed)return new Response("Outbound destination or method not allowed",{status:403});
  const headers=new Headers(req.headers);headers.delete("authorization");headers.delete("cookie");
  return fetch(new Request(req,{headers,redirect:"manual"}));
 }
}
const decode=(x)=>new TextDecoder().decode(x);
const TOOLCHAIN = `set -eu
export DEBIAN_FRONTEND=noninteractive
export PATH="/usr/local/bin:/usr/bin:/bin"
export CARGO_HOME=/usr/local/cargo
export RUSTUP_HOME=/usr/local/rustup
# A timed-out terminal command can leave a uid 10000 process behind via setsid.
# Stop those processes before root touches paths that user can replace with a symlink.
kill_uid_10000() {
  local attempt status uid state pid task live seen found
  for attempt in 1 2 3 4 5 6 7 8; do
    found=0
    for status in /proc/[0-9]*/status; do
      test -r "$status" || continue
      uid=$(awk '/^Uid:/{print $2; exit}' "$status" 2>/dev/null || true)
      test "$uid" = 10000 || continue
      pid=\${status#/proc/}
      pid=\${pid%/status}
      # /proc lists the thread-group leader only. The leader can be a zombie
      # while another thread is still running and can replace a home path.
      # PID 1 is sleep infinity and does not reap, so a fully dead leftover
      # stays visible as zombies. Skip only when every task is a zombie.
      live=0
      seen=0
      for task in /proc/"$pid"/task/[0-9]*/status; do
        test -r "$task" || continue
        seen=1
        state=$(awk '/^State:/{print $2; exit}' "$task" 2>/dev/null || true)
        test "$state" = Z || live=1
      done
      test "$seen" = 1 && test "$live" = 0 && continue
      kill -KILL "$pid" 2>/dev/null || true
      found=1
    done
    test "$found" = 0 && return 0
    sleep 0.05
  done
  echo "uid 10000 processes are still running" >&2
  return 1
}
ensure_user_home() {
  home=$1
  if test -L "$home" || { test -e "$home" && ! test -d "$home"; }; then rm -rf "$home"; fi
  if ! test -d "$home" || test -L "$home"; then
    rm -rf "$home"
    mkdir -m 0700 "$home"
  fi
  test ! -L "$home" && test -d "$home"
  chown --no-dereference jarvis:jarvis "$home"
}
apt-get update -qq >/tmp/apt-init.log 2>&1
apt-get install -y -qq --no-install-recommends git ca-certificates curl xz-utils unzip ripgrep python3 python3-venv python3-pip just build-essential >/tmp/apt-install.log 2>&1
id jarvis >/dev/null 2>&1 || useradd -m -u 10000 -s /bin/bash jarvis
kill_uid_10000
install -d -o jarvis -g jarvis /workspace
if test -f /etc/cloudflare/certs/cloudflare-containers-ca.crt; then
  cp /etc/cloudflare/certs/cloudflare-containers-ca.crt /usr/local/share/ca-certificates/cloudflare-containers.crt
  update-ca-certificates >/dev/null
fi
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0])>=22?0:1)' >/dev/null 2>&1; then
  arch=$(uname -m)
  case "$arch" in
    x86_64) node_arch=x64 ;;
    aarch64|arm64) node_arch=arm64 ;;
    *) echo "Unsupported architecture: $arch" >&2; exit 1 ;;
  esac
  curl -fsSL "https://nodejs.org/dist/${NODE_VERSION}/SHASUMS256.txt" -o /tmp/SHASUMS256.txt
  curl -fsSL "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-\${node_arch}.tar.xz" -o "/tmp/node-${NODE_VERSION}-linux-\${node_arch}.tar.xz"
  (cd /tmp && grep " node-${NODE_VERSION}-linux-\${node_arch}.tar.xz\$" SHASUMS256.txt | sha256sum -c -)
  tar -xJf "/tmp/node-${NODE_VERSION}-linux-\${node_arch}.tar.xz" -C /usr/local --strip-components=1
fi
corepack enable
corepack prepare pnpm@${PNPM_VERSION} --activate
if ! command -v uv >/dev/null 2>&1; then
  python3 -m pip install --break-system-packages uv >/tmp/uv-install.log 2>&1
fi
if ! test -x /usr/local/cargo/bin/cargo; then
  arch=$(uname -m)
  case "$arch" in
    x86_64) rust_arch=x86_64-unknown-linux-gnu ;;
    aarch64|arm64) rust_arch=aarch64-unknown-linux-gnu ;;
    *) echo "Unsupported architecture: $arch" >&2; exit 1 ;;
  esac
  curl -fsSL "https://static.rust-lang.org/rustup/dist/\${rust_arch}/rustup-init" -o /tmp/rustup-init
  chmod +x /tmp/rustup-init
  /tmp/rustup-init -y --no-modify-path --default-toolchain ${RUST_VERSION} --profile minimal --component rustfmt
fi
for t in cargo rustc rustup rustfmt; do
  ln -sfn "/usr/local/cargo/bin/$t" "/usr/local/bin/$t"
done
chmod -R a+rX,go-w /usr/local/cargo /usr/local/rustup
kill_uid_10000
for home in /home/jarvis/.cargo /home/jarvis/.rustup; do
  ensure_user_home "$home"
done
if ! su -s /bin/sh jarvis -c 'export HOME=/home/jarvis PATH=/usr/local/bin:/usr/bin:/bin CARGO_HOME=/home/jarvis/.cargo RUSTUP_HOME=/home/jarvis/.rustup; cargo --version >/dev/null'; then
  kill_uid_10000
  rm -rf /home/jarvis/.rustup
  mkdir -m 0700 /home/jarvis/.rustup
  test ! -L /home/jarvis/.rustup && test -d /home/jarvis/.rustup
  cp -a /usr/local/rustup/. /home/jarvis/.rustup/
  chown -R --no-dereference jarvis:jarvis /home/jarvis/.rustup
  su -s /bin/sh jarvis -c 'export HOME=/home/jarvis PATH=/usr/local/bin:/usr/bin:/bin CARGO_HOME=/home/jarvis/.cargo RUSTUP_HOME=/home/jarvis/.rustup; cargo --version >/dev/null'
fi
chown -R --no-dereference jarvis:jarvis /home/jarvis/.cargo /home/jarvis/.rustup
if ! command -v bun >/dev/null 2>&1; then
  npm install -g bun >/tmp/bun-install.log 2>&1
fi
git --version
node --version
python3 --version
pnpm --version
just --version
uv --version
cargo --version
bun --version
`;
export class JarvisTerminal extends DurableObject {
 busy=false;
 async start(){
  const c=this.ctx.container;if(!c)throw Error("Missing container configuration");
  if(c.running){await c.setInactivityTimeout(opts.idle);return !(await this.ctx.storage.get("checkpoint"))}
  for(const host of HOSTS){await c.interceptOutboundHttp(host,this.ctx.exports.BootstrapEgress);await c.interceptOutboundHttps(host,this.ctx.exports.BootstrapEgress)}
  const snapshot=await this.ctx.storage.get("checkpoint");
  const base=snapshot?{containerSnapshot:{id:snapshot.id},instance:"standard-2"}:{image:"cloudflare/debian-trixie",instance:"standard-2"};
  c.start({...base,entrypoint:["/bin/sh","-lc","if command -v update-ca-certificates >/dev/null && test -r /etc/cloudflare/certs/cloudflare-containers-ca.crt; then cp /etc/cloudflare/certs/cloudflare-containers-ca.crt /usr/local/share/ca-certificates/cloudflare-containers.crt && update-ca-certificates >/dev/null; fi; exec sleep infinity"],enableInternet:false});
  await c.setInactivityTimeout(opts.idle);
  return !snapshot;
 }
 async collect(p){
  const o=await p.output();return {exitCode:o.exitCode,stdout:decode(o.stdout).slice(-20000),stderr:decode(o.stderr).slice(-12000)};
 }
 async save(){
  const snap=await this.ctx.container.snapshotContainer({name:"jarvis-rootcause-workspace"});
  const checkpoint={id:snap.id,size:snap.size,savedAt:new Date().toISOString()};
  await this.ctx.storage.put("checkpoint",checkpoint);
  return {saved:true,savedAt:checkpoint.savedAt,size:checkpoint.size};
 }
 async toolsReady(){
  const r=await this.collect(await this.ctx.container.exec(["bash","-lc","set -eu; export PATH=/usr/local/bin:/usr/bin:/bin; /usr/local/bin/node -e 'process.exit(Number(process.versions.node.split(\".\")[0])>=22?0:1)'; for t in git python3 pnpm just uv cargo bun; do command -v \"$t\" >/dev/null; done; test -x /usr/local/bin/cargo; test ! -L /home/jarvis/.cargo; test ! -L /home/jarvis/.rustup; test -d /home/jarvis/.cargo; test -d /home/jarvis/.rustup; su -s /bin/sh jarvis -c 'test -w /home/jarvis/.cargo && test -w /home/jarvis/.rustup && export HOME=/home/jarvis PATH=/usr/local/bin:/usr/bin:/bin CARGO_HOME=/home/jarvis/.cargo RUSTUP_HOME=/home/jarvis/.rustup && cargo --version >/dev/null'"]));
  return r.exitCode===0;
 }
 async ensureTools(){
  if(await this.toolsReady())return false;
  const r=await this.collect(await this.ctx.container.exec(["timeout","600","bash","-lc",TOOLCHAIN]));
  if(r.exitCode!==0)throw Error("Tool installation failed: "+(r.stderr||r.stdout).slice(-500));
  return true;
 }
 async init(){
  const fresh=await this.start();
  const installed=await this.ensureTools();
  if(fresh){
   const clone=await this.collect(await this.ctx.container.exec(["timeout","180","git","clone","--no-tags",REPO,ROOT],{user:"10000:10000",cwd:"/workspace",env:{HOME:"/home/jarvis",GIT_TERMINAL_PROMPT:"0"}}));
   if(clone.exitCode!==0)throw Error("Clone failed: "+clone.stderr.slice(-500));
   const config=await this.collect(await this.ctx.container.exec(["bash","-lc","set -eu; git config user.name 'JARVIS'; git config user.email 'jarvis@local.invalid'; git switch -c jarvis/workspace-001; git rev-parse HEAD; git ls-files | wc -l"],{user:"10000:10000",cwd:ROOT,env:{HOME:"/home/jarvis"}}));
   if(config.exitCode!==0)throw Error("Git workspace init failed: "+config.stderr.slice(-500));
   await this.save();
   return {initialized:true,...config};
  }
  if(installed)await this.save();
  return {initialized:true,restored:true};
 }
 async status(){const cp=await this.ctx.storage.get("checkpoint");return {running:this.ctx.container?.running??false,checkpoint:cp?{savedAt:cp.savedAt,size:cp.size}:null,repo:REPO,root:ROOT,busy:this.busy}}
 async execute(input){
  if(!input||typeof input.command!=="string"||!input.command.trim()||input.command.length>16000||!/^[-a-zA-Z0-9_]{8,80}$/.test(input.requestId||""))return {ok:false,error:"Invalid command or request id"};
  if(this.busy)return {ok:false,error:"Workspace busy; do not enqueue"};
  this.busy=true;
  try{
   const key="command:"+input.requestId,previous=await this.ctx.storage.get(key);
   if(previous)return previous;
   await this.ctx.storage.put(key,{ok:false,state:"outcome_unknown",message:"Do not retry this request ID blindly"});
   await this.init();
   // Publish export is a fixed program. A prior terminal step can write a PATH
   // shim or a login profile, so that export must not resolve tools from the
   // user PATH or source user rc files. Ordinary terminal commands still can.
   const trusted=input.trustedExport===true;
   const shell=trusted?["/bin/bash","--noprofile","--norc","-c",input.command]:["/bin/bash","-lc",input.command];
   const path=trusted?"/usr/local/bin:/usr/bin:/bin":"/usr/local/bin:/home/jarvis/.cargo/bin:/home/jarvis/.local/bin:/home/jarvis/.bun/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin";
   const p=await this.ctx.container.exec(["timeout","--kill-after=5s","180s",...shell],{user:"10000:10000",cwd:ROOT,env:{HOME:"/home/jarvis",GIT_TERMINAL_PROMPT:"0",TERM:"dumb",PATH:path,BASH_ENV:"",ENV:"",...(trusted?{GIT_CONFIG_GLOBAL:"/dev/null",GIT_CONFIG_NOSYSTEM:"1"}:{}),NODE_EXTRA_CA_CERTS:"/etc/cloudflare/certs/cloudflare-containers-ca.crt",npm_config_cafile:"/etc/cloudflare/certs/cloudflare-containers-ca.crt",SSL_CERT_FILE:"/etc/cloudflare/certs/cloudflare-containers-ca.crt",GIT_SSL_CAINFO:"/etc/cloudflare/certs/cloudflare-containers-ca.crt",CARGO_HOME:"/home/jarvis/.cargo",RUSTUP_HOME:"/home/jarvis/.rustup"}});
   const r=await this.collect(p);
   let checkpoint;try{checkpoint=await this.save()}catch(e){checkpoint={saved:false,error:String(e).slice(0,300)}}
   const result={ok:r.exitCode===0&&checkpoint.saved,...r,checkpoint};
   await this.ctx.storage.put(key,result);
   return result;
  }catch(e){return {ok:false,error:String(e).slice(0,1000),state:"execution_or_checkpoint_unconfirmed"}}finally{this.busy=false}
 }
 async smoke(){
  if(this.busy)return {ok:false,error:"Busy"};
  const prior=await this.ctx.storage.get("validation-v2");if(prior)return prior;
  this.busy=true;
  try{
   await this.init();
   const c=this.ctx.container;
   const info=await this.collect(await c.exec(["bash","-lc","set -eu; uname -s; node -v; git --version; python3 --version; git rev-parse HEAD; git ls-files | wc -l; printf 'jarvis-snapshot-proof' >/workspace/.terminal-proof"],{cwd:ROOT,user:"10000:10000",env:{HOME:"/home/jarvis"}}));
   if(info.exitCode!==0)throw Error("Workspace check failed: "+info.stderr.slice(-300));
   const saved=await this.save();
   await c.destroy();
   await this.start();
   const restored=await this.collect(await c.exec(["bash","-lc","set -eu; test \"$(cat /workspace/.terminal-proof)\" = jarvis-snapshot-proof; git status --porcelain; rm /workspace/.terminal-proof; printf 'snapshot restored'"],{cwd:ROOT,user:"10000:10000",env:{HOME:"/home/jarvis"}}));
   if(restored.exitCode!==0)throw Error("Restore check failed: "+restored.stderr.slice(-300));
   const finalCheckpoint=await this.save();
   const result={ok:true,stage:"linux-repo-snapshot",evidence:info.stdout,restored:restored.stdout,checkpoint:finalCheckpoint};
   await this.ctx.storage.put("validation-v2",result);
   await c.destroy();
   return result;
  }catch(e){const result={ok:false,stage:"linux-repo-snapshot",error:String(e).slice(0,750)};await this.ctx.storage.put("validation-v2",result);if(this.ctx.container?.running)await this.ctx.container.destroy();return result}finally{this.busy=false}
 }
}
export class TerminalService extends WorkerEntrypoint {
 status(){return this.ctx.exports.JarvisTerminal.getByName(opts.main).status()}
 execute(input){return this.ctx.exports.JarvisTerminal.getByName(opts.main).execute(input)}
}
export default {fetch(){return new Response("Not found",{status:404})}};
