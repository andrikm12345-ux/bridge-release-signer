'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {gitBlob}=require('./sign-release.cjs');
const {prepare,publish}=require('./sign-local-recovery-305-v1.cjs');
const repo='andrikm12345-ux/gpt-termux-bridge',p='repos/'+repo,file='tools/recover-checkpoint-305.cjs',manifest='recovery-305-v1.sig.json';
const source='a'.repeat(40),tree='b'.repeat(40),tagged='c'.repeat(40),ref='refs/tags/bridge-recovery-305-v1';
function fixture(){
 const body=Buffer.from('fixture recovery'),req={version:1,commit:source,testRun:7,sha256:crypto.createHash('sha256').update(body).digest('hex')};
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519'),env={BRIDGE_TARGET_REPO:repo,BRIDGE_SIGNING_KEY:privateKey.export({format:'pem',type:'pkcs8'}),BRIDGE_PUBLIC_KEY:publicKey.export({format:'pem',type:'spki'})};
 const run={id:7,head_sha:source,head_branch:'main',event:'push',path:'.github/workflows/bridge-tooling-checks.yml',status:'completed',conclusion:'success'};
 const calls=[],config={existing:false,corrupt:false,ancestry:true},saved={};
 const content=(name,b)=>({type:'file',path:name,encoding:'base64',sha:gitBlob(b),content:b.toString('base64')});
 function api(url,method='GET',input){
  calls.push({url,method,input});
  if(url===p+'/actions/runs/7')return run;
  if(url===p+'/actions/runs/7/jobs?per_page=100')return {jobs:[{name:'check',conclusion:'success'}]};
  if(url===p+'/git/commits/'+source)return {sha:source,tree:{sha:tree}};
  if(url===p+'/compare/'+source+'...main')return {status:'ahead',merge_base_commit:{sha:config.ancestry?source:tagged}};
  if(url===p+'/git/matching-refs/tags/bridge-recovery-305-v1')return config.existing?[{ref}]:[];
  if(url===p+'/contents/'+file+'?ref='+source)return content(file,body);
  if(url===p+'/git/trees'&&method==='POST'){assert.equal(input.base_tree,tree);assert.equal(input.tree.length,1);assert.equal(input.tree[0].path,manifest);saved.manifest=Buffer.from(input.tree[0].content);return {sha:tree};}
  if(url===p+'/git/commits'&&method==='POST'){assert.deepEqual(input.parents,[source]);return {sha:tagged};}
  if(url===p+'/contents/'+file+'?ref='+tagged)return content(file,config.corrupt?Buffer.from('tampered'):body);
  if(url===p+'/contents/'+manifest+'?ref='+tagged)return content(manifest,saved.manifest);
  if(url===p+'/git/refs'&&method==='POST'){assert.equal(input.ref,ref);return {ref,object:{sha:tagged}};}
  assert.fail('unexpected endpoint '+url);
 }
 return {req,env,api,run,config,calls,publicKey};
}
test('only exact pinned main CI helper is signed; no install issue or release tag',()=>{
 const f=fixture(),s=prepare(f.req,f.env,f.api),{signature,...payload}=JSON.parse(s.manifest);
 assert.equal(payload.checkpoint,305);assert.equal(payload.release,51);assert.equal(payload.worker,'9c7d7a625c825e20e8bc5688f767bf66986c6a2c');assert.equal(payload.kind,'bridge-local-recovery-305-v1');assert.equal(payload.sha256,f.req.sha256);
 assert.ok(crypto.verify(null,Buffer.from(JSON.stringify(payload)),f.publicKey,Buffer.from(signature,'base64')));
 assert.ok(f.calls.every(c=>c.method==='GET'));assert.equal(publish(s,f.api),tagged);
 assert.equal(f.calls.at(-1).input.ref,ref);assert.ok(!f.calls.some(c=>c.url.endsWith('/issues')));
});
test('reject branch-only CI, wrong hash, existing tag or unrelated commit before writes',()=>{
 for(const reason of ['branch','hash','tag','ancestry']){
  const f=fixture();if(reason==='branch')f.run.head_branch='candidate';if(reason==='hash')f.req.sha256='0'.repeat(64);
  if(reason==='tag')f.config.existing=true;if(reason==='ancestry')f.config.ancestry=false;
  assert.throws(()=>prepare(f.req,f.env,f.api));assert.ok(f.calls.every(c=>c.method==='GET'));
 }
});
test('readback mismatch blocks tag publication',()=>{
 const f=fixture(),s=prepare(f.req,f.env,f.api);f.config.corrupt=true;
 assert.throws(()=>publish(s,f.api));assert.ok(!f.calls.some(c=>c.url.endsWith('/git/refs')));
});
