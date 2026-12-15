'use strict';
// Independent signer: target repo bytes are data only; never import or execute them.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {keys,signPayload}=require('./sign-helper-release-48.cjs');
const REPO='andrikm12345-ux/gpt-termux-bridge',OLD='9ac64f2d041dcaf3ddd1baf74d5615c121b4afa3',NEXT='851e1139cb24e6542e0800554dd0c71fa539f27b';
const OLD_SOURCE='23e3be6d845169ba7475a56fbce79562cd3c6cce',TARGET_SOURCE='0453021bc0ba4f907c462fd8a63eec99fcac1408',TARGET_CI=49502920106;
const TAG='bridge-release56-kit-v2',OUT='release56-kit.json';
const V1='bridge-release56-kit-v1',V1_COMMIT='679ed05f8274a9205105e4c46b21f739f89e875e',V1_SOURCE='dabf071399b5d1b0d85ce378039783b74db87f97';
const groups={boot:['ctl.cjs','native-launcher.sh','runtime.cjs','supervisor.cjs','termux-boot-hook.sh','trust.cjs'],qa:['physical-adb.cjs','physical-adb-policy.cjs','physical-adb-transport.cjs','physical-adb-fixture.cjs'],native:['native-health.cjs','native-startup.cjs','native-boot-hook.sh']};
const targetNames=['worker-release.cjs',...Object.entries(groups).flatMap(([c,ns])=>ns.map(n=>c+'/'+n))];
const kitNames=['boot/runtime.cjs','boot/trust.cjs','boot55/runtime.cjs','native/release56-local-installer.cjs','tools/component-format-54.cjs','tools/component-preflight-54.cjs','tools/component-release-54.cjs','tools/offline-preflight-55.cjs',...['coordinator','drain-journal','envelope','file-adapter','guest-installer','idle-drain','local-binding','maintenance-approval','maintenance-guard','material','recovery-material','runtime-handoff','stop-owner','transaction'].map(n=>'tools/release56-'+n+'.cjs')].sort();
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),blob=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const hex=/^[a-f0-9]{40}$/,own=(o,ks)=>assert.deepEqual(Object.keys(o).sort(),ks.slice().sort());
const encode=x=>Buffer.from(JSON.stringify(x)+'\n');
function ci(api,source,id){
 const p='repos/'+REPO,run=api(p+'/actions/runs/'+id);
 assert.equal(run.id,id);assert.equal(run.head_sha,source);assert.equal(run.head_branch,'main');assert.equal(run.event,'push');assert.equal(run.path,'.github/workflows/bridge-tooling-checks.yml');
 assert.equal(run.status,'completed');assert.equal(run.conclusion,'success');assert.equal(run.repository?.full_name,REPO);assert.equal(run.head_repository?.full_name,REPO);
 assert.ok(Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0);
 const js=api(p+'/actions/runs/'+id+'/attempts/'+run.run_attempt+'/jobs?per_page=100');assert.equal(js.total_count,1);assert.equal(js.jobs.length,1);
 const j=js.jobs[0];assert.equal(j.name,'check');assert.equal(j.head_sha,source);assert.equal(j.run_id,id);assert.equal(j.run_attempt,run.run_attempt);assert.equal(j.status,'completed');assert.equal(j.conclusion,'success');
 for(const n of ['Worker JavaScript syntax','Release55 monotonic recovery regressions','Core53 and terminal unit regressions','Nested tmux real terminal fixture','Remaining bridge regression tests','Chromium form smoke test (mobile viewport)'])assert.equal(j.steps.filter(s=>s.name===n&&s.status==='completed'&&s.conclusion==='success').length,1);
 const cmp=api(p+'/compare/'+source+'...main');assert.ok(['identical','ahead'].includes(cmp.status)&&cmp.merge_base_commit?.sha===source);
}
function sourceFor(n){const native=n.startsWith('native/'),worker=n==='worker-release.cjs';
 return [worker||native?TARGET_SOURCE:OLD_SOURCE,native?n.replace(/\.(cjs|sh)$/,'-55-detached.$1'):['boot/ctl.cjs','boot/runtime.cjs','boot/supervisor.cjs'].includes(n)?n.replace('boot/','boot55/'):n];
}
function publicationSlot(api,p){
 const previous=api(p+'/git/ref/tags/'+V1);assert.equal(previous.ref,'refs/tags/'+V1);assert.equal(previous.object.sha,V1_COMMIT);
 assert.ok(!api(p+'/git/matching-refs/tags/'+TAG).some(x=>x.ref==='refs/tags/'+TAG),'kit-v2-already-exists');
}
function prepare(req,env,api){
 own(req,['version','commit','testRun','helpers','target']);assert.equal(req.version,56);assert.match(req.commit,hex);assert.notEqual(req.commit,V1_SOURCE);assert.ok(Number.isSafeInteger(req.testRun)&&req.testRun>0);
 own(req.helpers,kitNames);own(req.target,targetNames);for(const x of [...Object.values(req.helpers),...Object.values(req.target)])assert.match(x,hex);
 assert.equal(env.BRIDGE_TARGET_REPO,REPO);ci(api,req.commit,req.testRun);ci(api,TARGET_SOURCE,TARGET_CI);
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
 const pins=Object.fromEntries(targetNames.map(n=>[n,sha(target[n])])),group=c=>Object.fromEntries(groups[c].map(n=>[n,pins[c+'/'+n]]));
 const {key,pub}=keys(env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY),sign=v=>signPayload(v,key,pub);
 const signatures={
 worker:sign({repo:REPO,path:'worker-release.cjs',blob:NEXT,sequence:56}),
 cold:sign({repo:REPO,kind:'bridge-cold-boot-v1',workerBlob:NEXT,sequence:56,files:group('boot')}),
 qa:sign({repo:REPO,kind:'bridge-physical-adb-v1',workerBlob:NEXT,sequence:56,files:group('qa')}),
 native:sign({repo:REPO,kind:'bridge-native-control-v1',workerBlob:NEXT,sequence:56,source:TARGET_SOURCE,testRun:TARGET_CI,files:group('native')})};
 const index=sign({repo:REPO,kind:'bridge-core-transition-v1',previousSequence:55,previousBlob:OLD,sequence:56,workerBlob:NEXT,source:TARGET_SOURCE,testRun:TARGET_CI,files:pins});
 const targetJson=encode({files:Object.fromEntries(targetNames.map(n=>[n,target[n].toString('base64')])),index,signatures});
 const files={...helpers,'target.json':targetJson};
 const manifest=sign({repo:REPO,kind:'bridge-release56-installer-kit-v1',sequence:56,source:req.commit,testRun:req.testRun,workerBlob:NEXT,indexDigest:sha(Buffer.from(JSON.stringify(index))),files:Object.fromEntries([...kitNames,'target.json'].map(n=>[n,sha(files[n])]))});
 const content=encode({manifest,files:Object.fromEntries([...kitNames,'target.json'].map(n=>[n,files[n].toString('base64')]))});
 assert.ok(content.length<=16000000);
 const tree=api(p+'/git/commits/'+req.commit);assert.equal(tree.sha,req.commit);assert.match(tree.tree.sha,hex);
 return {p,source:req.commit,tree:tree.tree.sha,content};
}
function publish(s,api){
 const b=api(s.p+'/git/blobs','POST',{content:s.content.toString('base64'),encoding:'base64'});assert.equal(b.sha,blob(s.content));
 const t=api(s.p+'/git/trees','POST',{base_tree:s.tree,tree:[{path:OUT,mode:'100644',type:'blob',sha:b.sha}]});assert.match(t.sha,hex);
 const c=api(s.p+'/git/commits','POST',{message:'Independently signed Release56 installer kit',tree:t.sha,parents:[s.source]});assert.match(c.sha,hex);
 const actual=api(s.p+'/git/blobs/'+b.sha);assert.equal(actual.encoding,'base64');assert.ok(Buffer.from(actual.content,'base64').equals(s.content));
 const ref='refs/tags/'+TAG,result=api(s.p+'/git/refs','POST',{ref,sha:c.sha});assert.equal(result.ref,ref);assert.equal(result.object.sha,c.sha);return c.sha;
}
function api(endpoint,method='GET',body){
 const args=['api','--method',method,endpoint];if(body!==undefined)args.push('--input','-');
 return JSON.parse(execFileSync('gh',args,{env:{PATH:process.env.PATH,HOME:process.env.HOME,GH_TOKEN:process.env.PRIVATE_RELEASE_TOKEN},input:body===undefined?undefined:JSON.stringify(body),encoding:'utf8',timeout:60000,maxBuffer:24000000,stdio:['pipe','pipe','pipe']}));
}
if(require.main===module)try{
 assert.equal(process.env.SIGNING_ENABLED,'true');assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch');assert.equal(process.env.GITHUB_REF,'refs/heads/main');
 const req=JSON.parse(fs.readFileSync('release56-kit-request.json','utf8'));console.log('signed Release56 kit: '+publish(prepare(req,process.env,api),api));
}catch{console.error('release56-kit-signing-blocked');process.exitCode=1;}
module.exports={prepare,publish,ci,sourceFor,publicationSlot,kitNames,targetNames,REPO,TARGET_SOURCE,TARGET_CI,OLD_SOURCE,OLD,NEXT,TAG,OUT};
