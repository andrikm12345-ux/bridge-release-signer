'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {prepare,publish,REPO,CORE,PATH,TAG,MANIFEST}=require('./sign-detached-notifier-boot.cjs');
const head='a'.repeat(40),tree='b'.repeat(40),signed='c'.repeat(40),prefix='repos/'+REPO;
const hook=Buffer.from('fixture boot hook');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const blob=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const fixtureCore=Buffer.from('fixture core');
function fixture(){
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
 const env={BRIDGE_TARGET_REPO:REPO,BRIDGE_SIGNING_KEY:privateKey.export({type:'pkcs8',format:'pem'}),BRIDGE_PUBLIC_KEY:publicKey.export({type:'spki',format:'pem'})};
 const req={version:1,commit:head,testRun:41,hookSha256:hash(hook)};
 const run={id:41,head_sha:head,path:'.github/workflows/bridge-tooling-checks.yml',head_branch:'main',event:'push',status:'completed',conclusion:'success',repository:{full_name:REPO},head_repository:{full_name:REPO},run_attempt:1};
 const steps=['Detached notification boot isolation','Release55 monotonic recovery regressions','Remaining bridge regression tests'].map(name=>({name,status:'completed',conclusion:'success'}));
 const calls=[];let stored;const config={};
 function api(url,method='GET',body){
  calls.push({url,method,body});
  if(url===prefix+'/actions/runs/41')return run;
  if(url===prefix+'/actions/runs/41/attempts/1/jobs?per_page=100')return {total_count:1,jobs:[{name:'check',head_sha:head,run_id:41,run_attempt:1,status:'completed',conclusion:'success',steps}]};
  if(url===prefix+'/compare/'+head+'...main')return {status:'ahead',merge_base_commit:{sha:head}};
  if(url===prefix+'/contents/worker-release.cjs?ref='+head){const bytes=fixtureCore;return {type:'file',path:'worker-release.cjs',encoding:'base64',sha:blob(bytes),content:bytes.toString('base64')};}
  if(url===prefix+'/contents/'+PATH+'?ref='+head)return {type:'file',path:PATH,encoding:'base64',sha:blob(hook),content:hook.toString('base64')};
  if(url===prefix+'/git/ref/tags/bridge-bundle-release-55')return {ref:'refs/tags/bridge-bundle-release-55',object:{sha:config.badPrior?'f'.repeat(40):'2eab3d21860ccf4d213562dff8babdf6492b2454'}};
  if(url===prefix+'/git/matching-refs/tags/'+TAG)return config.duplicate?[{ref:'refs/tags/'+TAG}]:[];
  if(url===prefix+'/git/commits/'+head)return {sha:head,tree:{sha:tree}};
  if(url===prefix+'/git/trees'&&method==='POST'){assert.equal(body.base_tree,tree);assert.equal(body.tree.length,1);assert.equal(body.tree[0].path,MANIFEST);stored=body.tree[0].content;return {sha:tree};}
  if(url===prefix+'/git/commits'&&method==='POST'){assert.deepEqual(body.parents,[head]);return {sha:signed};}
  if(url===prefix+'/contents/'+MANIFEST+'?ref='+signed)return {type:'file',path:MANIFEST,encoding:'base64',content:Buffer.from(config.tamper?'bad':stored).toString('base64')};
  if(url===prefix+'/git/refs'&&method==='POST')return {ref:body.ref,object:{sha:signed}};
  assert.fail('unexpected endpoint '+url);
 }
 return {api,req,env,run,steps,calls,config,privateKey,publicKey};
}
test('reject candidate-only, wrong CI, skipped test and wrong fixed core before writes',()=>{
 for(const mode of ['branch','sha','step','core','extra']){
  const f=fixture();
  if(mode==='branch')f.run.head_branch='candidate/notifier';
  if(mode==='sha')f.run.head_sha='d'.repeat(40);
  if(mode==='step')f.steps[0].conclusion='skipped';
  if(mode==='extra')f.req.path='worker-release.cjs';
  assert.throws(()=>prepare(f.req,f.env,f.api));
  assert.ok(f.calls.every(x=>x.method==='GET'));
 }
});
test('publish only one manifest, verify readback and fixed tag',()=>{
 const f=fixture(),payload={repo:REPO,kind:'bridge-detached-notifier-boot-v1',coreSequence:55,workerBlob:CORE,source:head,testRun:41,path:PATH,sha256:hash(hook)};
 const signature=crypto.sign(null,Buffer.from(JSON.stringify(payload)),f.privateKey).toString('base64');
 const manifest=JSON.stringify({...payload,signature},null,2)+'\n';
 assert.equal(publish({prefix,source:head,tree,manifest},f.api),signed);
 assert.equal(f.calls.at(-1).body.ref,'refs/tags/'+TAG);
 assert.ok(crypto.verify(null,Buffer.from(JSON.stringify(payload)),f.publicKey,Buffer.from(signature,'base64')));
});
test('tampered readback never publishes tag',()=>{
 const f=fixture();f.config.tamper=true;
 assert.throws(()=>publish({prefix,source:head,tree,manifest:'fixture'},f.api));
 assert.ok(!f.calls.some(x=>x.url.endsWith('/refs')));
});

test('prepare signs exact reviewed hook and publishes one manifest',()=>{
 const f=fixture(),s=prepare(f.req,f.env,f.api,blob(fixtureCore));
 const {signature,...payload}=JSON.parse(s.manifest);
 assert.equal(payload.sha256,hash(hook));assert.equal(payload.workerBlob,blob(fixtureCore));assert.equal(payload.path,PATH);
 assert.ok(crypto.verify(null,Buffer.from(JSON.stringify(payload)),f.publicKey,Buffer.from(signature,'base64')));
 assert.ok(f.calls.every(x=>x.method==='GET'));
 assert.equal(publish(s,f.api),signed);
});
test('reject changed hook digest, prior tag and duplicate tag',()=>{
 for(const mode of ['hash','prior','duplicate']){
  const f=fixture();if(mode==='hash')f.req.hookSha256='d'.repeat(64);
  if(mode==='prior')f.config.badPrior=true;if(mode==='duplicate')f.config.duplicate=true;
  assert.throws(()=>prepare(f.req,f.env,f.api,blob(fixtureCore)));
  assert.ok(f.calls.every(x=>x.method==='GET'));
 }
});
