'use strict';
// Sign only an explicitly authorized release request from the trusted signing branch.
// Never run code fetched from the target repository in this process.
const fs=require('node:fs');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const hex=/^[a-f0-9]{40}$/;
function gitBlob(bytes){return crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');}
function sign(repo,bytes,sequence,privatePem,publicPem){
  assert.match(repo,/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  assert.ok(bytes.length>0&&bytes.length<=1000000);
  assert.ok(Number.isSafeInteger(sequence)&&sequence>1);
  const key=crypto.createPrivateKey(privatePem), pub=crypto.createPublicKey(publicPem);
  assert.equal(key.asymmetricKeyType,'ed25519');
  assert.equal(pub.asymmetricKeyType,'ed25519');
  const m={repo,path:'worker-release.cjs',blob:gitBlob(bytes),sequence};
  const msg=Buffer.from(JSON.stringify(m));
  const signature=crypto.sign(null,msg,key);
  assert.ok(crypto.verify(null,msg,pub,signature));
  return {...m,signature:signature.toString('base64')};
}
function api(endpoint,method='GET',body){
  const args=['api','--method',method,endpoint];
  if(body!==undefined)args.push('--input','-');
  const env={...process.env,GH_TOKEN:process.env.PRIVATE_RELEASE_TOKEN};
  delete env.BRIDGE_SIGNING_KEY;
  delete env.BRIDGE_PUBLIC_KEY;
  try{return JSON.parse(execFileSync('gh',args,{env,input:body===undefined?undefined:JSON.stringify(body),encoding:'utf8',maxBuffer:4000000,timeout:30000,stdio:['pipe','pipe','pipe']}));}
  catch{throw new Error('Private repository API request failed: '+method);}
}
// An explicit protected-branch request can precede its exact main push CI.
async function resolveTestRun(req,env,request,sleep=ms=>new Promise(r=>setTimeout(r,ms)),attempts=36){
  assert.match(req.commit,hex);assert.match(req.blob,hex);
  assert.ok(req.testRun==null||(Number.isSafeInteger(req.testRun)&&req.testRun>0));
  assert.match(env.BRIDGE_TARGET_REPO||'',/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  const prefix='repos/'+env.BRIDGE_TARGET_REPO;
  const workflow='.github/workflows/bridge-tooling-checks.yml';
  let id=req.testRun??null;
  for(let i=0;i<attempts;i++){
    if(id===null){
      const rows=request(prefix+'/actions/workflows/bridge-tooling-checks.yml/runs?event=push&branch=main&head_sha='+req.commit+'&per_page=100').workflow_runs;
      assert.ok(Array.isArray(rows));
      const matches=rows.filter(r=>r.head_sha===req.commit&&r.path===workflow&&r.event==='push'&&r.head_branch==='main');
      assert.ok(matches.length<=1,'Ambiguous CI run');
      if(matches.length){id=matches[0].id;assert.ok(Number.isSafeInteger(id)&&id>0);}
    }
    if(id!==null){
      const r=request(prefix+'/actions/runs/'+id);
      assert.equal(r.head_sha,req.commit);assert.equal(r.path,workflow);
      assert.equal(r.event,'push');assert.equal(r.head_branch,'main');
      if(r.status==='completed'){assert.equal(r.conclusion,'success');return {...req,testRun:id};}
      assert.ok(['queued','in_progress','waiting','requested','pending'].includes(r.status),'Unexpected CI status');
    }
    if(i+1<attempts)await sleep(5000);
  }
  throw Error('Exact CI did not complete within the bounded wait');
}
function publish(req,env,request){
  const repo=env.BRIDGE_TARGET_REPO;
  assert.match(repo||'',/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  assert.ok(env.PRIVATE_RELEASE_TOKEN);
  assert.match(req.commit,hex);assert.match(req.blob,hex);
  assert.ok(Number.isSafeInteger(req.testRun)&&req.testRun>0);
  const sequence=Number(env.GITHUB_RUN_NUMBER)+1;
  assert.ok(Number.isSafeInteger(sequence)&&sequence>1);
  const prefix='repos/'+repo;
  const run=request(prefix+'/actions/runs/'+req.testRun);
  assert.equal(run.head_sha,req.commit);
  assert.equal(run.status,'completed');
  assert.equal(run.conclusion,'success');
  assert.equal(run.path,'.github/workflows/bridge-tooling-checks.yml');
  assert.equal(run.event,'push');assert.equal(run.head_branch,'main');
  const jobs=request(prefix+'/actions/runs/'+req.testRun+'/jobs?per_page=100');
  assert.ok(jobs.jobs.some(j=>j.name==='check'&&j.conclusion==='success'));
  const file=request(prefix+'/contents/worker-release.cjs?ref='+req.commit);
  assert.equal(file.type,'file');assert.equal(file.path,'worker-release.cjs');assert.equal(file.encoding,'base64');
  const bytes=Buffer.from(file.content,'base64');
  assert.equal(gitBlob(bytes),req.blob);assert.equal(file.sha,req.blob);
  assert.ok(!bytes.includes(Buffer.from('const BRIDGE_PLUS_QUOTA_181 = 1;')), 'This worker requires a complete bundle, without automatic install');
  const signature=sign(repo,bytes,sequence,env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY);
  const base=request(prefix+'/git/commits/'+req.commit);
  const manifest=request(prefix+'/git/blobs','POST',{content:JSON.stringify(signature,null,2)+'\n',encoding:'utf-8'});
  const tree=request(prefix+'/git/trees','POST',{base_tree:base.tree.sha,tree:[{path:'worker-release.sig.json',mode:'100644',type:'blob',sha:manifest.sha}]});
  const commit=request(prefix+'/git/commits','POST',{message:'Signed bridge release '+sequence,tree:tree.sha,parents:[req.commit]});
  assert.match(commit.sha,hex);
  request(prefix+'/git/refs','POST',{ref:'refs/tags/bridge-release-'+sequence,sha:commit.sha});
  const signed=request(prefix+'/contents/worker-release.cjs?ref='+commit.sha);
  assert.equal(signed.sha,req.blob);
  const published=request(prefix+'/contents/worker-release.sig.json?ref='+commit.sha);
  assert.deepEqual(JSON.parse(Buffer.from(published.content,'base64').toString('utf8')),signature);
  // A trusted supervisor still verifies the signature and monotonic sequence on the phone.
  request(prefix+'/issues','POST',{title:'BRIDGE: supervisor-update '+commit.sha+' '+req.blob,body:'Authorized signed release '+sequence+'. Candidate verification and publication completed.'});
  return {commit:commit.sha,sequence,blob:req.blob};
}
async function main(){
  const req=await resolveTestRun(JSON.parse(fs.readFileSync('release-request.json','utf8')),process.env,api);
  publish(req,process.env,api);
  console.log('Signed release published to private repository; installation not yet verified.');
}
module.exports={gitBlob,sign,publish,resolveTestRun};
if(require.main===module){
if(process.argv.includes('--self-test')){
  const pair=crypto.generateKeyPairSync('ed25519'), other=crypto.generateKeyPairSync('ed25519');
  const pem=pair.privateKey.export({type:'pkcs8',format:'pem'});
  const pub=pair.publicKey.export({type:'spki',format:'pem'});
  const bytes=Buffer.from('test fixture only');
  const m=sign('example/private',bytes,2,pem,pub);
  const {signature,...data}=m;
  assert.ok(crypto.verify(null,Buffer.from(JSON.stringify(data)),pub,Buffer.from(signature,'base64')));
  assert.throws(()=>sign('example/private',bytes,2,pem,other.publicKey.export({type:'spki',format:'pem'})));
  assert.throws(()=>sign('example/private',bytes,1,pem,pub));
  assert.equal(sign('example/private',Buffer.alloc(1000000),2,pem,pub).blob,gitBlob(Buffer.alloc(1000000)));
  assert.throws(()=>sign('example/private',Buffer.alloc(1000001),2,pem,pub));
  assert.ok(!crypto.verify(null,Buffer.from(JSON.stringify({...data,blob:gitBlob(Buffer.from('modified'))})),pub,Buffer.from(signature,'base64')));
  console.log('Signer fixture checks passed.');
}else{
  main().catch(()=>{console.error('Release rejected or publication failed. No key material printed. Inspect private release state before retrying.');process.exitCode=1;});
}
}
