'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {prepare,publish,REPO,MAP,PATHS,INSTALLER,TAG,NATIVE,BOOTSTRAP}=require('./sign-native55-detached.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),blob=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const head='a'.repeat(40),tree='b'.repeat(40),signed='c'.repeat(40),prefix='repos/'+REPO;
function fixture(){
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
 const env={BRIDGE_TARGET_REPO:REPO,BRIDGE_SIGNING_KEY:privateKey.export({type:'pkcs8',format:'pem'}),BRIDGE_PUBLIC_KEY:publicKey.export({type:'spki',format:'pem'})};
 const core=Buffer.from('fixture core'),files=Object.fromEntries(PATHS.map(p=>[p,Buffer.from('fixture '+p)]));
 const req={version:1,commit:head,testRun:41,files:Object.fromEntries(PATHS.map(p=>[p,hash(files[p])]))};
 const run={id:41,head_sha:head,path:'.github/workflows/bridge-tooling-checks.yml',head_branch:'main',event:'push',status:'completed',conclusion:'success',repository:{full_name:REPO},head_repository:{full_name:REPO},run_attempt:1};
 const steps=['Detached notification boot isolation','Detached notifier health evidence','Native55 detached migration','Release55 monotonic recovery regressions','Remaining bridge regression tests'].map(name=>({name,status:'completed',conclusion:'success'}));
 const calls=[],stored={},config={};
 const file=(p,b)=>({type:'file',path:p,encoding:'base64',sha:blob(b),content:b.toString('base64')});
 function api(url,method='GET',body){
  calls.push({url,method,body});
  if(url===prefix+'/actions/runs/41')return run;
  if(url===prefix+'/actions/runs/41/attempts/1/jobs?per_page=100')return {total_count:1,jobs:[{name:'check',head_sha:head,run_id:41,run_attempt:1,status:'completed',conclusion:'success',steps}]};
  if(url===prefix+'/compare/'+head+'...main')return {status:'ahead',merge_base_commit:{sha:head}};
  if(url===prefix+'/contents/worker-release.cjs?ref='+head)return file('worker-release.cjs',core);
  for(const p of PATHS)if(url===prefix+'/contents/'+p+'?ref='+head)return file(p,files[p]);
  if(url===prefix+'/git/ref/tags/bridge-bundle-release-55')return {ref:'refs/tags/bridge-bundle-release-55',object:{sha:'2eab3d21860ccf4d213562dff8babdf6492b2454'}};
  if(url===prefix+'/git/ref/tags/bridge-notifier-boot-55-v1')return {ref:'refs/tags/bridge-notifier-boot-55-v1',object:{sha:config.badPrior?'f'.repeat(40):'584153ceea4f7b7270ef98bc129cc5c9080aea3f'}};
  if(url===prefix+'/git/matching-refs/tags/'+TAG)return config.duplicate?[{ref:'refs/tags/'+TAG}]:[];
  if(url===prefix+'/git/commits/'+head)return {sha:head,tree:{sha:tree}};
  if(url===prefix+'/git/trees'&&method==='POST'){assert.equal(body.base_tree,tree);assert.deepEqual(body.tree.map(x=>x.path).sort(),[NATIVE,BOOTSTRAP].sort());for(const x of body.tree)stored[x.path]=x.content;return {sha:tree};}
  if(url===prefix+'/git/commits'&&method==='POST'){assert.deepEqual(body.parents,[head]);return {sha:signed};}
  for(const p of [NATIVE,BOOTSTRAP])if(url===prefix+'/contents/'+p+'?ref='+signed)return file(p,Buffer.from(config.tamper?'bad':stored[p]));
  if(url===prefix+'/git/refs'&&method==='POST')return {ref:body.ref,object:{sha:signed}};
  assert.fail('unexpected endpoint '+url);
 }
 return {api,req,env,run,steps,calls,config,publicKey,core};
}
function verified(text,pub){const {signature,...payload}=JSON.parse(text);assert.ok(crypto.verify(null,Buffer.from(JSON.stringify(payload)),pub,Buffer.from(signature,'base64')));return payload;}
test('sign exact native mapping and bind bootstrap to manifest, then publish fixed tag',()=>{
 const f=fixture(),s=prepare(f.req,f.env,f.api,blob(f.core)),n=verified(s.manifests[NATIVE],f.publicKey),b=verified(s.manifests[BOOTSTRAP],f.publicKey);
 assert.deepEqual(n.files,Object.fromEntries(Object.entries(MAP).map(([k,p])=>[k,f.req.files[p]])));
 assert.equal(n.sequence,55);assert.equal(b.coreSequence,55);assert.equal(b.installerPath,INSTALLER);assert.equal(b.installerSha256,f.req.files[INSTALLER]);assert.equal(b.nativeManifestSha256,hash(Buffer.from(s.manifests[NATIVE])));
 assert.ok(f.calls.every(x=>x.method==='GET'));assert.equal(publish(s,f.api),signed);assert.equal(f.calls.at(-1).body.ref,'refs/tags/'+TAG);
});
test('wrong branch, test step, file digest, prior addon and duplicate tag fail before writes',()=>{
 for(const mode of ['branch','step','hash','prior','duplicate','extra']){
  const f=fixture();
  if(mode==='branch')f.run.head_branch='candidate/x';
  if(mode==='step')f.steps[2].conclusion='skipped';
  if(mode==='hash')f.req.files[INSTALLER]='d'.repeat(64);
  if(mode==='prior')f.config.badPrior=true;
  if(mode==='duplicate')f.config.duplicate=true;
  if(mode==='extra')f.req.files['worker-release.cjs']='d'.repeat(64);
  assert.throws(()=>prepare(f.req,f.env,f.api,blob(f.core)));assert.ok(f.calls.every(x=>x.method==='GET'));
 }
});
test('readback mismatch prevents publication of tag',()=>{
 const f=fixture(),s=prepare(f.req,f.env,f.api,blob(f.core));f.config.tamper=true;
 assert.throws(()=>publish(s,f.api));assert.ok(!f.calls.some(x=>x.url.endsWith('/refs')));
});
