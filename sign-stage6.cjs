'use strict';
const a=require('node:assert/strict'),c=require('node:crypto'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {keys,signPayload}=require('./sign-helper-release-48.cjs');
const {ci,REPO,SIGNER,OWNER,OWNER_ID,NEXT}=require('./sign-release57-kit-v2.cjs');
const FILE='stage6-request.json',WORKFLOW='.github/workflows/sign-stage6.yml',OUT='bridge-stage6-kit.json';
const HEX=/^[0-9a-f]{40}$/u,SHA=/^[0-9a-f]{64}$/u;
const names=['meter','nativeMeter','core','coreBoot','nativeCore','nativeBundle'];
const groups=['native-bootstrap','guest-bootstrap','meter','core','native-candidates','core-boot'];
const json=x=>Buffer.from(JSON.stringify(x)),sha=x=>c.createHash('sha256').update(x).digest('hex');
const blob=x=>c.createHash('sha1').update('blob '+x.length+'\0').update(x).digest('hex');
const exact=(x,ns)=>a.deepEqual(Object.keys(x).sort(),ns.slice().sort());
function request(raw){
 a.ok(Buffer.isBuffer(raw)&&raw.length<=2048);
 const r=JSON.parse(raw);exact(r,['source','testRun','revision','digest']);
 a.match(r.source,HEX);a.match(r.digest,SHA);
 for(const v of [r.testRun,r.revision])a.ok(Number.isSafeInteger(v)&&v>0);
 return r;
}
const tag=r=>`bridge-stage6-r${r.revision}-${r.source}`;
function confirmation(r,head){a.match(head,HEX);return `SIGN ${tag(r)} ${head} ${r.source} ${r.testRun} ${r.digest}`;}
function authorize(r,env){
 for(const [k,v] of Object.entries({GITHUB_REPOSITORY:SIGNER,GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',
  GITHUB_WORKFLOW_REF:`${SIGNER}/${WORKFLOW}@refs/heads/main`,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_ACTOR:OWNER,
  GITHUB_ACTOR_ID:OWNER_ID,GITHUB_TRIGGERING_ACTOR:OWNER,GITHUB_RUN_ATTEMPT:'1'}))a.equal(env[k],v);
 const text=env.OWNER_CONFIRMATION;
 a.ok(typeof text==='string'&&text.length<=512&&/^[\x20-\x7e\t\r\n]+$/u.test(text)&&!/\r(?!\n)/u.test(text));
 a.equal(text.trim().replace(/[ \t\r\n]+/gu,' '),confirmation(r,env.GITHUB_SHA));
}
// Independent exact-main Android evidence; no CI inputs or candidate code execute here.
function androidGate(api,source){
 a.match(source,HEX);
 const p='repos/'+REPO,workflow='stage6-android-emulator.yml';
 const runs=api(`${p}/actions/workflows/${workflow}/runs?branch=main&event=push&head_sha=${source}`).workflow_runs;
 a.ok(Array.isArray(runs)&&runs.length>0,'android-ci-missing');
 const run=runs[0];
 a.equal(run.path,'.github/workflows/'+workflow);a.equal(run.head_sha,source);
 a.equal(run.head_branch,'main');a.equal(run.event,'push');
 a.equal(run.repository?.full_name,REPO);a.equal(run.head_repository?.full_name,REPO);
 a.equal(run.status,'completed');a.equal(run.conclusion,'success','android-ci-failed');
 a.ok(Number.isSafeInteger(run.id)&&run.id>0&&Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0);
 const result=api(`${p}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
 a.equal(result.total_count,1);a.equal(result.jobs.length,1);
 const job=result.jobs[0];
 a.equal(job.name,'Native Termux Android QA');a.equal(job.head_sha,source);a.equal(job.run_id,run.id);
 a.equal(job.run_attempt,run.run_attempt);a.equal(job.status,'completed');a.equal(job.conclusion,'success');
 for(const name of ['Подготовить SDK и проверенный APK','Проверить переход в настоящем Termux на чистом AVD'])
  a.equal(job.steps.filter(t=>t.name===name&&t.status==='completed'&&t.conclusion==='success').length,1);
}
function gate(r,api,signerApi,head){
 const p='repos/'+REPO,s='repos/'+SIGNER;
 const branch=signerApi(s+'/branches/main');a.equal(branch.protected,true);a.equal(branch.commit.sha,head);
 const workflow='check-stage6.yml';
 const runs=signerApi(`${s}/actions/workflows/${workflow}/runs?branch=main&event=push&head_sha=${head}`).workflow_runs;
 a.ok(runs.length>0);const x=runs[0];
 a.equal(x.path,'.github/workflows/'+workflow);a.equal(x.head_sha,head);a.equal(x.head_branch,'main');a.equal(x.event,'push');
 a.equal(x.repository?.full_name,SIGNER);a.equal(x.head_repository?.full_name,SIGNER);
 a.equal(x.status,'completed');a.equal(x.conclusion,'success');
 a.ok(Number.isSafeInteger(x.id)&&x.id>0&&Number.isSafeInteger(x.run_attempt)&&x.run_attempt>0);
 const signedJobs=signerApi(`${s}/actions/runs/${x.id}/attempts/${x.run_attempt}/jobs?per_page=100`);
 a.equal(signedJobs.total_count,1);a.equal(signedJobs.jobs.length,1);
 const j=signedJobs.jobs[0];a.equal(j.name,'check');a.equal(j.head_sha,head);a.equal(j.run_id,x.id);
 a.equal(j.run_attempt,x.run_attempt);a.equal(j.status,'completed');a.equal(j.conclusion,'success');
 a.equal(j.steps.filter(t=>t.name==='Проверить политику и подпись тестовым ключом'&&t.status==='completed'&&t.conclusion==='success').length,1);
 ci(api,r.source,r.testRun,true);
 androidGate(api,r.source);
 const run=api(`${p}/actions/runs/${r.testRun}`);
 const jobs=api(`${p}/actions/runs/${r.testRun}/attempts/${run.run_attempt}/jobs?per_page=100`).jobs;
 for(const n of ['Этап 6 — журнал независимого восстановления','Подготовить неподписанный комплект этапа 6'])
  a.equal(jobs[0].steps.filter(t=>t.name===n&&t.status==='completed'&&t.conclusion==='success').length,1);
 const bridge=api(p+'/branches/main');a.equal(bridge.commit.sha,r.source);
 const w=api(`${p}/contents/worker-release.cjs?ref=${r.source}`);a.equal(w.sha,NEXT);
 a.ok(!api(`${p}/git/matching-refs/tags/${tag(r)}`).some(t=>t.ref===`refs/tags/${tag(r)}`));
 const tree=bridge.commit.commit.tree.sha;a.match(tree,HEX);return {p,tree};
}
// Exact user-reviewed digest pins every member. No code from the artifact is
// loaded by the Signer; generation runs on a separate unprivileged runner.
function validate(r,raw){
 a.ok(Buffer.isBuffer(raw)&&raw.length>0&&raw.length<=12000000);
 const b=JSON.parse(raw);exact(b,['manifest','review','files']);
 const m=b.manifest;exact(m,['repo','kind','source','testRun','revision','components','files']);
 a.equal(m.repo,REPO);a.equal(m.kind,'bridge-stage6-install-kit-v1');a.equal(m.source,r.source);
 a.equal(m.testRun,r.testRun);a.equal(m.revision,r.revision);a.equal(sha(json(m)),r.digest);
 exact(m.components,names);exact(m.files,groups);
 a.equal(m.components.core.worker,NEXT);
 for(const n of ['meter','nativeMeter','core','nativeCore','nativeBundle']){
  a.equal(m.components[n].source,r.source);a.equal(m.components[n].testRun,r.testRun);
 }
 a.equal(m.components.nativeBundle.workerBlob,NEXT);a.equal(m.components.coreBoot.workerBlob,NEXT);
 const paths=[];
 for(const g of groups){
  const rows=Object.entries(m.files[g]);a.ok(rows.length>0&&rows.length<=128);
  for(const [name,pin] of rows){
   a.match(name,/^(?:[a-z0-9.-]+\/)*[a-z0-9.-]+$/u);a.ok(!name.split('/').some(p=>p==='.'||p==='..'));a.match(pin,SHA);
   const p=`${g}/${name}`,text=b.files[p];paths.push(p);
   a.equal(typeof text,'string');const bytes=Buffer.from(text,'base64');
   a.ok(bytes.length>0&&bytes.length<=256000&&bytes.toString('base64')===text);a.equal(sha(bytes),pin);
  }
 }
 exact(b.files,paths);a.ok(paths.includes('native-bootstrap/native/stage6-local-installer.cjs'));
 // The installer's review view must be the signed manifest's exact fields.
 const q=b.review;exact(q,['kind','source','testRun','revision',...names,'nativeCandidates','nativeBootstrap','guestBootstrap']);
 a.equal(q.kind,'bridge-stage6-meter-review-v1');
 for(const k of ['source','testRun','revision'])a.equal(q[k],m[k]);
 for(const n of names)a.deepEqual(q[n],m.components[n]);
 for(const [n,g] of [['nativeCandidates','native-candidates'],['nativeBootstrap','native-bootstrap'],['guestBootstrap','guest-bootstrap']])a.deepEqual(q[n],m.files[g]);
 return b;
}
function seal(b,privatePem,publicPem){
 const {key,pub}=keys(privatePem,publicPem);
 const sign=x=>signPayload(x,key,pub).signature;
 return json({...b,signatures:{kit:sign(b.manifest),...Object.fromEntries(names.map(n=>[n,sign(b.manifest.components[n])]))}});
}
function publish(api,{p,tree},r,content){
 const b=api(p+'/git/blobs','POST',{content:content.toString('base64'),encoding:'base64'});a.equal(b.sha,blob(content));
 const t=api(p+'/git/trees','POST',{base_tree:tree,tree:[{path:OUT,type:'blob',mode:'100644',sha:b.sha}]});a.match(t.sha,HEX);
 const x=api(p+'/git/commits','POST',{message:'Подписанный комплект этапа 6',parents:[r.source],tree:t.sha});a.match(x.sha,HEX);
 const actual=api(p+'/git/blobs/'+b.sha);a.equal(actual.encoding,'base64');a.ok(Buffer.from(actual.content,'base64').equals(content));
 const ref='refs/tags/'+tag(r),v=api(p+'/git/refs','POST',{ref,sha:x.sha});a.equal(v.ref,ref);a.equal(v.object.sha,x.sha);
 return x.sha;
}
function client(token,readOnly=true){
 a.ok(token);return (endpoint,method='GET',body)=>{
  if(readOnly)a.equal(method,'GET');
  return JSON.parse(execFileSync('/usr/bin/gh',['api','--method',method,endpoint,...(body?['--input','-']:[])],{
   encoding:'utf8',timeout:60000,maxBuffer:24000000,stdio:['pipe','pipe','pipe'],input:body?JSON.stringify(body):undefined,
   env:{PATH:'/usr/bin:/bin',HOME:process.env.HOME,GH_TOKEN:token}
  }));
 };
}
if(require.main===module)try{
 const [mode,...args]=process.argv.slice(2),env=process.env,r=request(fs.readFileSync(FILE));
 if(mode==='confirmation'){a.equal(args.length,1);console.log(confirmation(r,args[0]));}
 else{
  a.ok((['audit','sign'].includes(mode)&&args.length===1)||(mode==='locate'&&args.length===0));authorize(r,env);
  const git=(...xs)=>execFileSync('/usr/bin/git',xs,{encoding:'utf8',maxBuffer:4096});
  a.equal(git('rev-parse','HEAD').trim(),env.GITHUB_SHA);
  a.match(git('diff','--name-status','--no-renames','HEAD^1','HEAD'),/^[AM]\tstage6-request[.]json\n?$/u);
  if(mode==='locate'){fs.appendFileSync(env.GITHUB_OUTPUT,`run=${r.testRun}\n`);return;}
  const state=gate(r,client(env.PRIVATE_RELEASE_TOKEN),client(env.SIGNER_AUDIT_TOKEN),env.GITHUB_SHA);
  const input=validate(r,fs.readFileSync(args[0]));
  if(mode==='sign'){
   a.equal(env.SIGNING_ENABLED,'true');
   console.log('Опубликован подписанный комплект: '+publish(client(env.PRIVATE_RELEASE_TOKEN,false),state,r,
    seal(input,env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY)));
  }else console.log('Точный комплект этапа №6 проверен без ключа подписи.');
 }
}catch{console.error('Подписание этапа №6 заблокировано.');process.exitCode=1;}
module.exports={request,tag,authorize,confirmation,gate,androidGate,validate,seal,publish};
