'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {validateRequest,keys,signPayload,verifyWorker,makeManifest,prepare,publish,req,sha}=require('./sign-helper-release-48.cjs');
const pair=()=>{const k=crypto.generateKeyPairSync('ed25519');return {privatePem:k.privateKey.export({format:'pem',type:'pkcs8'}),publicPem:k.publicKey.export({format:'pem',type:'spki'})};};
const fixture=pair();
const REPO='andrikm12345-ux/gpt-termux-bridge';
const payload={repo:REPO,path:'worker-release.cjs',blob:'c68f345aa0388178c17cf1e3fb5965e901f4f300',sequence:48};
test('only exact release request is accepted',()=>{
 validateRequest({...req});for(const r of [{...req,release:49},{...req,testRun:1},{...req,extra:true}])assert.throws(()=>validateRequest(r));
});
test('worker signature binds key, sequence and blob',()=>{
 const {key,pub}=keys(fixture.privatePem,fixture.publicPem),m=signPayload(payload,key,pub);
 verifyWorker(m,pub);assert.throws(()=>verifyWorker({...m,sequence:47},pub));
 assert.throws(()=>verifyWorker({...m,blob:'a'.repeat(40)},pub));assert.throws(()=>keys(fixture.privatePem,pair().publicPem));
});
test('auxiliary manifest is canonical, pinned and rejects tampered bytes',()=>{
 const {key,pub}=keys(fixture.privatePem,fixture.publicPem);
 const bytes=Buffer.from('test only'),group=['fixture','manifest.json','boot',{'one.cjs':sha(bytes)}];
 const m=makeManifest(group,p=>{assert.equal(p,'boot/one.cjs');return bytes;},key,pub);
 const {signature,...body}=m;
 assert.deepEqual(Object.keys(body),['repo','kind','workerBlob','sequence','files']);
 assert.ok(crypto.verify(null,Buffer.from(JSON.stringify(body)),pub,Buffer.from(signature,'base64')));
 assert.throws(()=>makeManifest(group,()=>Buffer.from('modified'),key,pub));
});
test('failed exact main CI cannot reach target writes',()=>{
 const calls=[];const env={BRIDGE_TARGET_REPO:REPO,BRIDGE_SIGNING_KEY:fixture.privatePem,BRIDGE_PUBLIC_KEY:fixture.publicPem};
 assert.throws(()=>prepare(req,env,(p,m)=>{calls.push([p,m]);return {id:req.testRun,head_sha:'77c309ab17893ebdf388c8ea9e01492792c116e5',head_branch:'main',event:'push',path:'.github/workflows/bridge-tooling-checks.yml',status:'completed',conclusion:'failure'};}));
 assert.equal(calls.length,1);assert.equal(calls[0][1],undefined);
 assert.throws(()=>prepare(req,{...env,BRIDGE_TARGET_REPO:'other/repo'},()=>assert.fail('unexpected API call')));
});
test('publishes one immutable auxiliary tag; no worker update issue or main ref mutation',()=>{
 const p='repos/'+REPO,commit='a'.repeat(40),manifest={path:'physical-adb.sig.json',content:'fixture\n'},calls=[];
 const api=(endpoint,method,body)=>{calls.push({endpoint,method,body});if(endpoint.endsWith('/git/blobs'))return {sha:'b'.repeat(40)};if(endpoint.endsWith('/git/trees'))return {sha:'c'.repeat(40)};if(endpoint.endsWith('/git/commits'))return {sha:commit};if(endpoint.endsWith('/git/refs'))return {ref:body.ref};if(endpoint.includes('/contents/'))return {content:Buffer.from(manifest.content).toString('base64')};assert.fail('unexpected API');};
 assert.equal(publish({p,tree:'d'.repeat(40),manifests:[manifest]},api),commit);
 const ref=calls.find(x=>x.endpoint.endsWith('/git/refs'));assert.deepEqual(ref.body,{ref:'refs/tags/bridge-helper-release-48',sha:commit});
 assert.ok(!calls.some(x=>x.endpoint.includes('/issues')||x.method==='PATCH'));
});
