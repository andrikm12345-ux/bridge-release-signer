'use strict';
// Independent signer: target repo bytes are data only; never import or execute them.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {keys,signPayload}=require('./sign-helper-release-48.cjs');
const REPO='andrikm12345-ux/gpt-termux-bridge',OLD='851e1139cb24e6542e0800554dd0c71fa539f27b',NEXT='5006bca516caa73e75c045127ff0bc5c80cda071';
const OLD_SOURCE='0453021bc0ba4f907c462fd8a63eec99fcac1408',TARGET_SOURCE='0c980b0cea9a6a7772b2ce21f5a59a13b0d8e94f',TARGET_CI=49530237201,RETAINED_SOURCE='23e3be6d845169ba7475a56fbce79562cd3c6cce';
const TAG='bridge-release57-kit-v2',OUT='release57-kit-v2.json';
const SIGNER='andrikm12345-ux/bridge-release-signer',OWNER='andrikm12345-ux',OWNER_ID='282589609';
const REQUEST='release57-kit-v2-request.json',WORKFLOW='.github/workflows/sign-release57-kit-v2.yml';
const OLD_TAG='bridge-release57-kit-v1',OLD_TAG_COMMIT='29466db921291f7dd2a67e09c7bc9c6a82ca0025';
const V1='bridge-release56-kit-v2',V1_COMMIT='71fde9a06bb28d290d7e44556afcd6231c9ced1c',V1_SOURCE='4be4ac7bf3b13a9b902fe17698e7ee3cb237cc3c';
const groups={boot:['ctl.cjs','native-launcher.sh','runtime.cjs','supervisor.cjs','termux-boot-hook.sh','trust.cjs'],qa:['physical-adb.cjs','physical-adb-policy.cjs','physical-adb-transport.cjs','physical-adb-fixture.cjs'],native:['native-health.cjs','native-startup.cjs','native-boot-hook.sh']};
const targetNames=['worker-release.cjs',...Object.entries(groups).flatMap(([c,ns])=>ns.map(n=>c+'/'+n))];
const kitNames=['boot/runtime.cjs','boot/trust.cjs','boot55/runtime.cjs','native/release57-local-installer.cjs','tools/component-format-54.cjs','tools/component-preflight-54.cjs','tools/component-release-54.cjs','tools/offline-preflight-55.cjs','tools/release57-legacy-drain.py',...['coordinator','drain-journal','envelope','file-adapter','guest-installer','idle-drain','legacy-drain','local-binding','maintenance-approval','maintenance-guard','material','recovery-material','runtime-handoff','stop-owner','transaction'].map(n=>'tools/release57-'+n+'.cjs')].sort();
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),blob=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const hex=/^[a-f0-9]{40}$/,own=(o,ks)=>assert.deepEqual(Object.keys(o).sort(),ks.slice().sort());
const encode=x=>Buffer.from(JSON.stringify(x)+'\n');
function ownerChallenge(raw,requestSha,expires){
 assert.ok(Buffer.isBuffer(raw)&&raw.length>0&&raw.length<=16384,'request-size');
 const req=JSON.parse(raw);
 assert.match(requestSha,hex);assert.match(req.commit,hex);assert.ok(Number.isSafeInteger(req.testRun)&&req.testRun>0);
 assert.match(expires,/^\d{10}$/);
 return encode({kind:'gpt-bridge-owner-sign-v1',ownerId:OWNER_ID,signer:SIGNER,workflow:WORKFLOW,
  requestSha,requestSha256:sha(raw),bridge:REPO,bridgeSha:req.commit,bridgeCI:req.testRun,tag:TAG,expires:Number(expires)});
}
function authorize(raw,env,now=Math.floor(Date.now()/1000)){
 assert.equal(env.GITHUB_REPOSITORY,SIGNER);assert.equal(env.GITHUB_REF,'refs/heads/main');
 assert.equal(env.GITHUB_WORKFLOW_REF,`${SIGNER}/${WORKFLOW}@refs/heads/main`);
 assert.equal(env.GITHUB_REF_PROTECTED,'true');assert.equal(env.GITHUB_EVENT_NAME,'workflow_dispatch');
 assert.equal(env.GITHUB_RUN_ATTEMPT,'1');assert.equal(env.GITHUB_ACTOR,OWNER);
 assert.equal(env.GITHUB_ACTOR_ID,OWNER_ID);assert.equal(env.GITHUB_TRIGGERING_ACTOR,OWNER);
 assert.equal(env.OWNER_REQUEST_SHA,env.GITHUB_SHA);
 const message=ownerChallenge(raw,env.OWNER_REQUEST_SHA,env.OWNER_EXPIRES);
 const {expires}=JSON.parse(message);
 assert.ok(Number.isSafeInteger(now)&&expires>now&&expires<=now+3600,'owner-authorization-expired-or-too-far');
 assert.match(env.OWNER_SIGNATURE??'',/^[A-Za-z0-9+/]{86}==$/);
 const signature=Buffer.from(env.OWNER_SIGNATURE,'base64');
 assert.equal(signature.toString('base64'),env.OWNER_SIGNATURE);
 const key=crypto.createPublicKey(env.RELEASE57_OWNER_PUBLIC_KEY);
 assert.equal(key.asymmetricKeyType,'ed25519');
 const releaseKey=crypto.createPublicKey(env.BRIDGE_PUBLIC_KEY);
 assert.equal(releaseKey.asymmetricKeyType,'ed25519');
 const der=k=>k.export({format:'der',type:'spki'});
 assert.ok(!der(releaseKey).equals(der(key)),'owner-key-must-be-separate');
 assert.ok(crypto.verify(null,message,key,signature),'owner-authorization-invalid');
 return JSON.parse(raw);
}
function signerCI(api,sha){
 assert.match(sha,hex);
 const p='repos/'+SIGNER,branch=api(p+'/branches/main');
 assert.equal(branch.protected,true);assert.equal(branch.commit?.sha,sha);
 const workflow='.github/workflows/check-release57-kit-v2.yml';
 const {workflow_runs:runs}=api(`${p}/actions/workflows/check-release57-kit-v2.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=30`);
 assert.ok(Array.isArray(runs)&&runs.length>0,'signer-exact-main-ci-missing');
 const r=runs[0];
 assert.equal(r.path,workflow);assert.equal(r.head_sha,sha);assert.equal(r.head_branch,'main');assert.equal(r.event,'push');
 assert.equal(r.status,'completed');assert.equal(r.conclusion,'success');
 assert.equal(r.repository?.full_name,SIGNER);assert.equal(r.head_repository?.full_name,SIGNER);
 assert.ok(Number.isSafeInteger(r.id)&&r.id>0&&Number.isSafeInteger(r.run_attempt)&&r.run_attempt>0);
 const jobs=api(`${p}/actions/runs/${r.id}/attempts/${r.run_attempt}/jobs?per_page=100`);
 assert.equal(jobs.total_count,1);assert.equal(jobs.jobs.length,1);
 const j=jobs.jobs[0];assert.equal(j.name,'check');assert.equal(j.head_sha,sha);
 assert.equal(j.run_id,r.id);assert.equal(j.run_attempt,r.run_attempt);assert.equal(j.status,'completed');assert.equal(j.conclusion,'success');
 assert.equal(j.steps.filter(s=>s.name==='Audit and test signer policy'&&s.status==='completed'&&s.conclusion==='success').length,1);
}
function ci(api,source,id,installer=false){
 const p='repos/'+REPO,run=api(p+'/actions/runs/'+id);
 assert.equal(run.id,id);assert.equal(run.head_sha,source);assert.equal(run.head_branch,'main');assert.equal(run.event,'push');assert.equal(run.path,'.github/workflows/bridge-tooling-checks.yml');
 assert.equal(run.status,'completed');assert.equal(run.conclusion,'success');assert.equal(run.repository?.full_name,REPO);assert.equal(run.head_repository?.full_name,REPO);
 assert.ok(Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0);
 const js=api(p+'/actions/runs/'+id+'/attempts/'+run.run_attempt+'/jobs?per_page=100');assert.equal(js.total_count,1);assert.equal(js.jobs.length,1);
 const j=js.jobs[0];assert.equal(j.name,'check');assert.equal(j.head_sha,source);assert.equal(j.run_id,id);assert.equal(j.run_attempt,run.run_attempt);assert.equal(j.status,'completed');assert.equal(j.conclusion,'success');
 for(const n of ['Worker JavaScript syntax','Release55 monotonic recovery regressions','Core53 and terminal unit regressions','Nested tmux real terminal fixture','Remaining bridge regression tests','Chromium form smoke test (mobile viewport)'])assert.equal(j.steps.filter(s=>s.name===n&&s.status==='completed'&&s.conclusion==='success').length,1);
 if(installer)for(const n of ['Release57 offline transition and installer kit','Release57 controlled reboot safety and recovery'])
  assert.equal(j.steps.filter(s=>s.name===n&&s.status==='completed'&&s.conclusion==='success').length,1);
 const cmp=api(p+'/compare/'+source+'...main');assert.ok(['identical','ahead'].includes(cmp.status)&&cmp.merge_base_commit?.sha===source);
 if(installer)assert.equal(api(p+'/branches/main').commit?.sha,source,'bridge-main-moved');
}
function sourceFor(n){const native=n.startsWith('native/'),worker=n==='worker-release.cjs';
 return [worker?TARGET_SOURCE:native?OLD_SOURCE:RETAINED_SOURCE,native?n.replace(/\.(cjs|sh)$/,'-55-detached.$1'):['boot/ctl.cjs','boot/runtime.cjs','boot/supervisor.cjs'].includes(n)?n.replace('boot/','boot55/'):n];
}
function publicationSlot(api,p){
 const previous=api(p+'/git/ref/tags/'+V1);assert.equal(previous.ref,'refs/tags/'+V1);assert.equal(previous.object.sha,V1_COMMIT);
 const original=api(p+'/git/ref/tags/'+OLD_TAG);assert.equal(original.ref,'refs/tags/'+OLD_TAG);assert.equal(original.object.type,'commit');assert.equal(original.object.sha,OLD_TAG_COMMIT);
 assert.ok(!api(p+'/git/matching-refs/tags/'+TAG).some(x=>x.ref==='refs/tags/'+TAG),'kit-v2-already-exists');
}
function audit(req,env,api){
 own(req,['version','commit','testRun','helpers','target']);assert.equal(req.version,57);assert.match(req.commit,hex);assert.notEqual(req.commit,V1_SOURCE);assert.notEqual(req.commit,TARGET_SOURCE);assert.ok(Number.isSafeInteger(req.testRun)&&req.testRun>0);
 own(req.helpers,kitNames);own(req.target,targetNames);for(const x of [...Object.values(req.helpers),...Object.values(req.target)])assert.match(x,hex);
 assert.equal(env.BRIDGE_TARGET_REPO,REPO);ci(api,req.commit,req.testRun,true);ci(api,TARGET_SOURCE,TARGET_CI);
 const p='repos/'+REPO,read=(c,n,pin)=>{
  const f=api(p+'/contents/'+n+'?ref='+c);assert.equal(f.type,'file');assert.equal(f.path,n);assert.equal(f.encoding,'base64');
  const b=Buffer.from(f.content,'base64');assert.ok(b.length>0&&b.length<=1000000);assert.equal(blob(b),f.sha);assert.equal(f.sha,pin);return b;
 };
 const oldTag=api(p+'/git/ref/tags/bridge-bundle-release-55');assert.equal(oldTag.object.sha,'2eab3d21860ccf4d213562dff8babdf6492b2454');
 const nativeTag=api(p+'/git/ref/tags/bridge-native55-detached-v1');assert.equal(nativeTag.object.sha,'44cbab6ff219624d98f4ffb560763ca07edd0f37');
 publicationSlot(api,p);
 assert.equal(blob(read(OLD_SOURCE,'worker-release.cjs',OLD)),OLD);
 const target=Object.fromEntries(targetNames.map(n=>{const [c,f]=sourceFor(n);return [n,read(c,f,req.target[n])];}));
 assert.equal(blob(target['worker-release.cjs']),NEXT);
 const helpers=Object.fromEntries(kitNames.map(n=>[n,read(req.commit,n,req.helpers[n])]));
 const tree=api(p+'/git/commits/'+req.commit);assert.equal(tree.sha,req.commit);assert.match(tree.tree.sha,hex);
 return {p,source:req.commit,tree:tree.tree.sha,target,helpers,testRun:req.testRun};
}
function seal({p,source,tree,target,helpers,testRun},env){
 const pins=Object.fromEntries(targetNames.map(n=>[n,sha(target[n])])),group=c=>Object.fromEntries(groups[c].map(n=>[n,pins[c+'/'+n]]));
 const {key,pub}=keys(env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY),sign=v=>signPayload(v,key,pub);
 const signatures={
 worker:sign({repo:REPO,path:'worker-release.cjs',blob:NEXT,sequence:57}),
 cold:sign({repo:REPO,kind:'bridge-cold-boot-v1',workerBlob:NEXT,sequence:57,files:group('boot')}),
 qa:sign({repo:REPO,kind:'bridge-physical-adb-v1',workerBlob:NEXT,sequence:57,files:group('qa')}),
 native:sign({repo:REPO,kind:'bridge-native-control-v1',workerBlob:NEXT,sequence:57,source:TARGET_SOURCE,testRun:TARGET_CI,files:group('native')})};
 const index=sign({repo:REPO,kind:'bridge-core-transition-v1',previousSequence:56,previousBlob:OLD,sequence:57,workerBlob:NEXT,source:TARGET_SOURCE,testRun:TARGET_CI,files:pins});
 const targetJson=encode({files:Object.fromEntries(targetNames.map(n=>[n,target[n].toString('base64')])),index,signatures});
 const files={...helpers,'target.json':targetJson};
 const manifest=sign({repo:REPO,kind:'bridge-release57-installer-kit-v1',sequence:57,source,testRun,workerBlob:NEXT,indexDigest:sha(Buffer.from(JSON.stringify(index))),files:Object.fromEntries([...kitNames,'target.json'].map(n=>[n,sha(files[n])]))});
 const content=encode({manifest,files:Object.fromEntries([...kitNames,'target.json'].map(n=>[n,files[n].toString('base64')]))});
 assert.ok(content.length<=16000000);
 return {p,source,tree,content};
}
function publish(s,api){
 const b=api(s.p+'/git/blobs','POST',{content:s.content.toString('base64'),encoding:'base64'});assert.equal(b.sha,blob(s.content));
 const t=api(s.p+'/git/trees','POST',{base_tree:s.tree,tree:[{path:OUT,mode:'100644',type:'blob',sha:b.sha}]});assert.match(t.sha,hex);
 const c=api(s.p+'/git/commits','POST',{message:'Independently signed Release57 installer kit v2',tree:t.sha,parents:[s.source]});assert.match(c.sha,hex);
 const actual=api(s.p+'/git/blobs/'+b.sha);assert.equal(actual.encoding,'base64');assert.ok(Buffer.from(actual.content,'base64').equals(s.content));
 const ref='refs/tags/'+TAG,result=api(s.p+'/git/refs','POST',{ref,sha:c.sha});assert.equal(result.ref,ref);assert.equal(result.object.sha,c.sha);return c.sha;
}
function client(token,{readOnly=false}={}){
 assert.ok(typeof token==='string'&&token.length>0,'api-token-required');
 return (endpoint,method='GET',body)=>{
 if(readOnly)assert.equal(method,'GET');
 const args=['api','--method',method,endpoint];if(body!==undefined)args.push('--input','-');
 return JSON.parse(execFileSync('gh',args,{env:{PATH:process.env.PATH,HOME:process.env.HOME,GH_TOKEN:token},input:body===undefined?undefined:JSON.stringify(body),encoding:'utf8',timeout:60000,maxBuffer:24000000,stdio:['pipe','pipe','pipe']}));
};}
if(require.main===module)try{
 const [mode,...args]=process.argv.slice(2);
 if(mode==='challenge'){
  assert.equal(args.length,3);process.stdout.write(ownerChallenge(fs.readFileSync(args[0]),args[1],args[2]));
 }else{
  assert.ok(['audit','sign'].includes(mode)&&args.length===0);
  const env=process.env,raw=fs.readFileSync(REQUEST),req=authorize(raw,env);
  const api=client(env.RELEASE57_BRIDGE_AUDIT_TOKEN,{readOnly:true}),signerApi=client(env.SIGNER_AUDIT_TOKEN,{readOnly:true});
  signerCI(signerApi,env.GITHUB_SHA);
  const material=audit(req,env,api);
  if(mode==='audit')console.log('Release57 exact-main audit passed');
  else{
   assert.equal(env.SIGNING_ENABLED,'true');
   authorize(raw,env);signerCI(signerApi,env.GITHUB_SHA);publicationSlot(api,'repos/'+REPO);
   console.log('signed Release57 kit: '+publish(seal(material,env),client(env.PRIVATE_RELEASE_TOKEN)));
  }
 }
}catch{console.error('release57-kit-signing-blocked');process.exitCode=1;}
module.exports={audit,publish,ci,sourceFor,publicationSlot,ownerChallenge,authorize,signerCI,kitNames,targetNames,REPO,SIGNER,OWNER,OWNER_ID,WORKFLOW,TARGET_SOURCE,TARGET_CI,OLD_SOURCE,RETAINED_SOURCE,OLD,NEXT,TAG,OUT};
