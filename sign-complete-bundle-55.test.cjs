'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {gitBlob}=require('./sign-release.cjs');
const old=require('./bundle-release-54-request.json');
const {prepare,publish,expectedFiles,groups,componentFiles,componentSource,requiredSteps}=require('./sign-complete-bundle-55.cjs');
const repo='andrikm12345-ux/gpt-termux-bridge',prefix='repos/'+repo;
const head='a'.repeat(40),tree='b'.repeat(40),tagged='c'.repeat(40);
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function fixture(){
 const bytes=Object.fromEntries(expectedFiles.map(name=>[name,Buffer.from('fixture '+name)]));
 for(const n of ['ctl.cjs','runtime.cjs','supervisor.cjs'])if(!bytes['boot/'+n])bytes['boot/'+n]=Buffer.from('legacy '+n);
 const oldHashes=Object.fromEntries(groups.flatMap(([,,d,ns])=>ns.map(n=>[d+'/'+n,hash(bytes[d+'/'+n])])));
 const panelPin=hash(bytes['tools/plus-quota-dashboard-181.cjs']);
 bytes['worker-release.cjs']=Buffer.from('const BRIDGE_PLUS_QUOTA_181 = 1;\nconst BRIDGE_PLUS_QUOTA_PANEL_181 = "'+panelPin+'";');
 bytes['tools/control-178-pins.json']=Buffer.from(JSON.stringify({sha256:Object.fromEntries([
  'tools/install-control-178.cjs','dashboard/state-proot-178.cjs','dashboard/view-178.cjs','termux-sidecars-178.sh',
 ].map(n=>[n,hash(bytes[n])]))}));
 bytes['tools/rollout-168-pins.json']=Buffer.from(JSON.stringify(oldHashes));
 const prior={...old,files:{...old.files}};
 for(const n of expectedFiles)if(Object.hasOwn(prior.files,n))prior.files[n]=hash(bytes[n]);
 bytes['tools/install-release-bundle-55.cjs']=Buffer.from("const oldWorker='"+prior.blob+"';\nconst m={}; m.sequence===55;");
 const req={version:55,commit:head,blob:gitBlob(bytes['worker-release.cjs']),testRun:41,sequence:55,
  files:Object.fromEntries(expectedFiles.map(n=>[n,hash(bytes[n])]))};
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
 const env={BRIDGE_TARGET_REPO:repo,BRIDGE_SIGNING_KEY:privateKey.export({type:'pkcs8',format:'pem'}),
  BRIDGE_PUBLIC_KEY:publicKey.export({type:'spki',format:'pem'})};
 const run={id:41,head_sha:head,head_branch:'main',event:'push',path:'.github/workflows/bridge-tooling-checks.yml',
  status:'completed',conclusion:'success',repository:{full_name:repo},head_repository:{full_name:repo},run_attempt:1};
 const calls=[],saved={},config={wrongManifest:false,conflictingTag:false};
 function api(url,method='GET',body){
  calls.push({url,method,body});
  if(url===prefix+'/actions/runs/41')return run;
  if(url===prefix+'/actions/runs/41/attempts/1/jobs?per_page=100')return {total_count:1,jobs:[{name:'check',run_id:41,run_attempt:1,head_sha:head,status:'completed',conclusion:'success',steps:requiredSteps.map(name=>({name,status:'completed',conclusion:config.skipStep===name?'skipped':'success'}))}]};
  if(url===prefix+'/git/commits/'+head)return {sha:head,tree:{sha:tree}};
  if(url===prefix+'/compare/'+head+'...main')return {status:'ahead',merge_base_commit:{sha:head}};
  if(url===prefix+'/git/matching-refs/tags/bridge-')return [{ref:'refs/tags/bridge-helper-release-'+(config.conflictingTag?55:54)}];
  if(url===prefix+'/git/trees'&&method==='POST'){
   assert.equal(body.base_tree,tree);
   for(const row of body.tree)saved[row.path]=Buffer.from(row.content);
   return {sha:tree};
  }
  if(url===prefix+'/git/commits'&&method==='POST'){assert.deepEqual(body.parents,[head]);return {sha:tagged};}
  if(url===prefix+'/git/refs'&&method==='POST')return {ref:body.ref,object:{sha:tagged}};
  if(url.startsWith(prefix+'/contents/')){
   const [name,ref]=url.slice((prefix+'/contents/').length).split('?ref=');
   const b=ref===head?bytes[name]:config.wrongManifest?Buffer.from('broken'):saved[name];
   assert.ok(b);return {type:'file',path:name,encoding:'base64',sha:gitBlob(b),content:b.toString('base64')};
  }
  assert.fail('unexpected endpoint '+url);
 }
 return {api,bytes,req,env,run,calls,saved,config,publicKey,prior};
}
const stage=f=>prepare(f.req,f.env,f.api,f.prior);

test('complete same-sequence signatures are verified before one private tag, with no install issue',()=>{
 const f=fixture(),staged=stage(f);
 assert.equal(staged.rows.length,6);
 const index=JSON.parse(staged.rows.find(row=>row.path==='release-bundle.sig.json').content);
 assert.equal(index.files['tools/component-bundle-55.cjs'],hash(f.bytes['tools/component-bundle-55.cjs']));
 for(const {content} of staged.rows){
  const {signature,...payload}=JSON.parse(content);
  assert.equal(payload.sequence,55);
  if(payload.kind==='bridge-component-release-v1'){
   assert.equal(payload.previousSequence,54);
   for(const [component,names] of Object.entries(componentFiles)){
    const files=Object.fromEntries(names.map(n=>[n,f.bytes[componentSource(component,n)].toString('base64')]));
    assert.equal(payload.components[component].sha256,hash(Buffer.from(JSON.stringify({version:1,component,files}))));
   }
  }else assert.equal(payload.workerBlob??payload.blob,f.req.blob);
  assert.ok(crypto.verify(null,Buffer.from(JSON.stringify(payload)),f.publicKey,Buffer.from(signature,'base64')));
 }
 assert.ok(f.calls.every(c=>c.method==='GET'));
 assert.equal(publish(staged,f.api),tagged);
 assert.equal(f.calls.at(-1).body.ref,'refs/tags/bridge-bundle-release-55');
 assert.ok(!f.calls.some(c=>c.url.endsWith('/issues')));
});

test('reject wrong SHA, candidate-only CI, changed pins and duplicate sequence before any write',()=>{
 for(const type of ['sha','ci','pin','sequence','previous-release','component-helper']){
  const f=fixture();
  if(type==='sha')f.req.blob='d'.repeat(40);
  if(type==='ci')f.run.head_branch='candidate/plus-quota-181';
  if(type==='component-helper')delete f.req.files['tools/component-bundle-55.cjs'];
  if(type==='pin')f.bytes['boot55/ctl.cjs']=Buffer.from('different');
  if(type==='sequence')f.config.conflictingTag=true;
  if(type==='previous-release')f.prior.files['boot/trust.cjs']='d'.repeat(64);
  assert.throws(()=>stage(f));
  assert.ok(f.calls.every(c=>c.method==='GET'));
 }
});

test('corrupt stored manifest prevents publishing any tag or issue',()=>{
 const f=fixture(),staged=stage(f);
 f.config.wrongManifest=true;
 assert.throws(()=>publish(staged,f.api));
 assert.ok(!f.calls.some(c=>c.method==='POST'&&/\/(refs|issues)$/.test(c.url)));
});

test('native manifest matches complete index, source, sequence and CI, and native tamper blocks publication',()=>{
 const f=fixture(),staged=stage(f);
 const native=JSON.parse(staged.rows.find(r=>r.path==='native-control.sig.json').content);
 const index=JSON.parse(staged.rows.find(r=>r.path==='release-bundle.sig.json').content);
 assert.equal(index.kind,'bridge-complete-bundle-v2');
 assert.equal(native.workerBlob,index.workerBlob);assert.equal(native.sequence,index.sequence);assert.equal(native.source,index.source);assert.equal(native.testRun,index.testRun);
 assert.equal(native.files['native-health.cjs'],index.files['native/native-health-55.cjs']);
 f.bytes['native/native-health-55.cjs']=Buffer.from('edited');
 assert.throws(()=>stage(f));
 assert.ok(f.calls.every(c=>c.method==='GET'));
});

test('exact CI attempt and mandatory migration steps cannot be substituted',()=>{
 const f=fixture();f.config.skipStep='Release55 monotonic recovery regressions';assert.throws(()=>stage(f));
 const g=fixture();g.run.head_repository={full_name:'foreign/repo'};assert.throws(()=>stage(g));
 assert.ok([...f.calls,...g.calls].every(c=>c.method==='GET'));
});
