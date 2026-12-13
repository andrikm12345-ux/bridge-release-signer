'use strict';
// Fixed release-48 auxiliary bundle only. Never execute target-repo files.
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const REPO='andrikm12345-ux/gpt-termux-bridge';
const COMMIT='77c309ab17893ebdf388c8ea9e01492792c116e5';
const SIGNED='1a6fb2dbd1d82c7a06aa87a07774a6a22e152838';
const WORKER='c68f345aa0388178c17cf1e3fb5965e901f4f300';
const CI=49162294754, SEQUENCE=48, TAG='bridge-helper-release-48';
const GROUPS=[
 ['bridge-physical-adb-v1','physical-adb.sig.json','qa',{
 'physical-adb.cjs':'00f9526c0f9b414604e405113471e5ba879aada9e3b19044c026e8abffc8fb13',
 'physical-adb-policy.cjs':'afdcc5b92dd22f55d7f11ce31e72d76c26886d4f21597194bf421b1506d3e50e',
 'physical-adb-transport.cjs':'83088c076681ab65e19e4dec4faadd7af87f4adc724ef8bed0df21ba4286f92c',
 'physical-adb-fixture.cjs':'48691bd7cba9b9717d2c26e93bdcae499008aa426812b7f1488f20c9b7d21723'}],
 ['bridge-cold-boot-v1','cold-boot.sig.json','boot',{
 'ctl.cjs':'36130c1635f74a41b9bba8bb6624ad202fae2e8186a780a7b8658eecb49f53fc',
 'native-launcher.sh':'7738b086a45bf293a99bcc683ed8b83033c322cf84109af0032f8210a6b2a142',
 'runtime.cjs':'00203cd7cd51521551d9d3e110d3ea8014cd9ccd0c7933522ba5f7f998f95f29',
 'supervisor.cjs':'c451b2c2e91fd7da1628b0b84c7e60ee43d3e2d69e5f55e80313da7f3435680c',
 'termux-boot-hook.sh':'c36fb02f32539305017345de0ee8c94458ecc509339dedb96db1ce49c1cd551f',
 'trust.cjs':'4981d7e9c5f79a828966a45c27da56d4e3a2b38f52dfdd275855001050556d97'}]
];
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const gitBlob=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const json=b=>JSON.parse(b.toString('utf8'));
const req={release:SEQUENCE,signedCommit:SIGNED,testRun:CI};
function validateRequest(value){assert.deepEqual(value,req);}
function keys(privatePem,publicPem){
 const key=crypto.createPrivateKey(privatePem),pub=crypto.createPublicKey(publicPem);
 assert.equal(key.asymmetricKeyType,'ed25519');assert.equal(pub.asymmetricKeyType,'ed25519');
 assert.ok(crypto.createPublicKey(key).export({format:'der',type:'spki'}).equals(pub.export({format:'der',type:'spki'})));
 return {key,pub};
}
function signPayload(payload,key,pub){
 const bytes=Buffer.from(JSON.stringify(payload)),signature=crypto.sign(null,bytes,key);
 assert.ok(crypto.verify(null,bytes,pub,signature));return {...payload,signature:signature.toString('base64')};
}
function verifyWorker(m,pub){
 const payload={repo:REPO,path:'worker-release.cjs',blob:WORKER,sequence:SEQUENCE};
 assert.deepEqual(Object.keys(m).sort(),[...Object.keys(payload),'signature'].sort());
 for(const k of Object.keys(payload))assert.equal(m[k],payload[k]);
 assert.match(m.signature,/^[A-Za-z0-9+/]{86}==$/);
 assert.ok(crypto.verify(null,Buffer.from(JSON.stringify(payload)),pub,Buffer.from(m.signature,'base64')));
}
function makeManifest(group,read,key,pub){
 const [kind,,dir,pins]=group,files={};
 for(const [name,pin] of Object.entries(pins)){
   const bytes=read(dir+'/'+name);assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=128000);
   const digest=sha(bytes);assert.equal(digest,pin,'Auxiliary file does not match release pin');files[name]=digest;
 }
 return signPayload({repo:REPO,kind,workerBlob:WORKER,sequence:SEQUENCE,files},key,pub);
}
function prepare(request,env,api){
 validateRequest(request);assert.equal(env.BRIDGE_TARGET_REPO,REPO);
 const {key,pub}=keys(env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY);
 const p='repos/'+REPO;
 const run=api(p+'/actions/runs/'+CI);assert.equal(run.id,CI);assert.equal(run.head_sha,COMMIT);assert.equal(run.head_branch,'main');
 assert.equal(run.event,'push');assert.equal(run.path,'.github/workflows/bridge-tooling-checks.yml');assert.equal(run.status,'completed');assert.equal(run.conclusion,'success');
 const jobs=api(p+'/actions/runs/'+CI+'/jobs?per_page=100');assert.ok(jobs.jobs.some(j=>j.name==='check'&&j.conclusion==='success'));
 const signed=api(p+'/git/commits/'+SIGNED);assert.equal(signed.sha,SIGNED);assert.equal(signed.parents.length,1);assert.equal(signed.parents[0].sha,COMMIT);
 const read=name=>{const f=api(p+'/contents/'+name+'?ref='+SIGNED);assert.equal(f.type,'file');assert.equal(f.path,name);assert.equal(f.encoding,'base64');const b=Buffer.from(f.content,'base64');assert.equal(gitBlob(b),f.sha);return b;};
 const worker=read('worker-release.cjs');assert.equal(gitBlob(worker),WORKER);verifyWorker(json(read('worker-release.sig.json')),pub);
 const manifests=GROUPS.map(g=>({path:g[1],content:JSON.stringify(makeManifest(g,read,key,pub),null,2)+'\n'}));
 return {p,tree:signed.tree.sha,manifests};
}
function publish(prepared,api){
 const {p,tree,manifests}=prepared;
 const rows=manifests.map(m=>({path:m.path,mode:'100644',type:'blob',sha:api(p+'/git/blobs','POST',{content:m.content,encoding:'utf-8'}).sha}));
 const result=api(p+'/git/trees','POST',{base_tree:tree,tree:rows});
 const commit=api(p+'/git/commits','POST',{message:'Independently signed auxiliary release 48',tree:result.sha,parents:[SIGNED]});
 assert.match(commit.sha,/^[a-f0-9]{40}$/);
 api(p+'/git/refs','POST',{ref:'refs/tags/'+TAG,sha:commit.sha}); // Never overwrite an existing tag.
 for(const m of manifests){const f=api(p+'/contents/'+m.path+'?ref='+commit.sha);assert.equal(Buffer.from(f.content,'base64').toString('utf8'),m.content);}
 return commit.sha;
}
function api(endpoint,method='GET',body){
 const args=['api','--method',method,endpoint];if(body!==undefined)args.push('--input','-');
 const env={PATH:process.env.PATH,HOME:process.env.HOME,GH_TOKEN:process.env.PRIVATE_RELEASE_TOKEN};
 try{return JSON.parse(execFileSync('gh',args,{env,input:body===undefined?undefined:JSON.stringify(body),encoding:'utf8',maxBuffer:4000000,timeout:30000,stdio:['pipe','pipe','pipe']}));}
 catch{throw Error('Private API operation failed: '+method);}
}
if(require.main===module){try{
 if(process.env.SIGNING_ENABLED!=='true')throw Error('Signing disabled');
 const request=json(fs.readFileSync('helper-release-48-request.json'));const prepared=prepare(request,process.env,api);
 const commit=publish(prepared,api);console.log('Auxiliary release 48 published: '+commit+'; local installation not verified.');
 }catch{console.error('Helper release rejected or publication failed; inspect state before retry.');process.exitCode=1;}}
module.exports={validateRequest,keys,signPayload,verifyWorker,makeManifest,prepare,publish,req,sha};
