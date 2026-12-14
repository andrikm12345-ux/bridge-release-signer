'use strict';
const {test}=require('node:test');
const a=require('node:assert/strict');
const c=require('node:crypto');
const {publish,gitBlob,resolveTestRun}=require('./sign-release.cjs');
function fixture(fault){
  const pair=c.generateKeyPairSync('ed25519');
  const bytes=Buffer.from(fault==='completeBundle'?'const BRIDGE_PLUS_QUOTA_181 = 1;':'synthetic fixture; not a worker');
  const req={commit:'a'.repeat(40),blob:gitBlob(bytes),testRun:123};
  const env={BRIDGE_TARGET_REPO:'example/private',PRIVATE_RELEASE_TOKEN:'fixture-not-a-token',GITHUB_RUN_NUMBER:'2',BRIDGE_SIGNING_KEY:pair.privateKey.export({type:'pkcs8',format:'pem'}),BRIDGE_PUBLIC_KEY:pair.publicKey.export({type:'spki',format:'pem'})};
  const calls=[];let manifest;
  const response={type:'file',path:'worker-release.cjs',encoding:'base64',content:bytes.toString('base64'),sha:req.blob};
  function api(path,method='GET',body){
    calls.push({path,method,body});
    if(path.endsWith('/actions/runs/123'))return {head_sha:fault==='wrongCommit'?'b'.repeat(40):req.commit,status:'completed',conclusion:fault==='failedTests'?'failure':'success',path:'.github/workflows/bridge-tooling-checks.yml',event:'push',head_branch:'main'};
    if(path.includes('/jobs?'))return {jobs:[{name:'check',conclusion:fault==='badJob'?'failure':'success'}]};
    if(path.includes('/contents/worker-release.cjs?'))return fault==='tampered'&&path.endsWith(req.commit)?{...response,content:Buffer.from('tampered').toString('base64')}:response;
    if(path.endsWith('/git/commits/'+req.commit))return {tree:{sha:'b'.repeat(40)}};
    if(path.endsWith('/git/blobs')&&method==='POST'){manifest=JSON.parse(body.content);return {sha:'c'.repeat(40)};}
    if(path.endsWith('/git/trees')&&method==='POST')return {sha:'d'.repeat(40)};
    if(path.endsWith('/git/commits')&&method==='POST')return {sha:'e'.repeat(40)};
    if(path.endsWith('/git/refs')&&method==='POST')return {};
    if(path.includes('/contents/worker-release.sig.json?'))return {content:Buffer.from(JSON.stringify(fault==='badManifest'?{...manifest,sequence:99}:manifest)).toString('base64')};
    if(path.endsWith('/issues')&&method==='POST')return {number:1};
    throw Error('Unexpected test API path');
  }
  return {req,env,calls,api,pair,getManifest:()=>manifest};
}
test('exact tested bytes are signed and published before installation is requested',()=>{
  const f=fixture();
  const result=publish(f.req,f.env,f.api);
  a.equal(result.sequence,3);
  const {signature,...data}=f.getManifest();
  a.equal(data.blob,f.req.blob);
  a.ok(c.verify(null,Buffer.from(JSON.stringify(data)),f.pair.publicKey,Buffer.from(signature,'base64')));
  const last=f.calls.at(-1);
  a.equal(last.path,'repos/example/private/issues');
  a.equal(last.body.title,'BRIDGE: supervisor-update '+result.commit+' '+f.req.blob);
});
for(const fault of ['wrongCommit','failedTests','badJob','tampered','completeBundle']){
  test('rejects '+fault+' before publishing',()=>{
    const f=fixture(fault);a.throws(()=>publish(f.req,f.env,f.api));
    a.ok(f.calls.every(x=>x.method==='GET'));
  });
}
test('does not request installation if published manifest differs',()=>{
  const f=fixture('badManifest');a.throws(()=>publish(f.req,f.env,f.api));
  a.ok(!f.calls.some(x=>x.path.endsWith('/issues')));
});

test('early explicit request resolves exact push CI only, waiting without writes',async()=>{
 const f=fixture(),req={...f.req,testRun:null};let reads=0,lists=0,waits=0;
 const run={id:123,head_sha:req.commit,path:'.github/workflows/bridge-tooling-checks.yml',event:'push',head_branch:'main',status:'in_progress',conclusion:null};
 const result=await resolveTestRun(req,f.env,(path)=>{
  if(path.includes('/workflows/')){a.ok(path.includes('head_sha='+req.commit));return {workflow_runs:++lists===1?[]:[run]};}
  a.ok(path.endsWith('/runs/123'));return ++reads===1?run:{...run,status:'completed',conclusion:'success'};
 },async()=>{waits++;},5);
 a.equal(result.testRun,123);a.equal(waits,2);
});
test('early request fails closed on wrong or failed CI and timeout',async()=>{
 const f=fixture(),req={...f.req,testRun:null};
 const run={id:123,head_sha:req.commit,path:'.github/workflows/bridge-tooling-checks.yml',event:'push',head_branch:'main',status:'completed',conclusion:'failure'};
 await a.rejects(resolveTestRun(req,f.env,()=>({workflow_runs:[run,run]}),async()=>{},2),/Ambiguous/);
 await a.rejects(resolveTestRun(req,f.env,p=>p.includes('/workflows/')?{workflow_runs:[run]}:run,async()=>{},2));
 await a.rejects(resolveTestRun(req,f.env,()=>({workflow_runs:[]}),async()=>{},2),/bounded wait/);
 await a.rejects(resolveTestRun({...req,testRun:123},f.env,()=>({...run,head_sha:'b'.repeat(40)}),async()=>{},2));
});
