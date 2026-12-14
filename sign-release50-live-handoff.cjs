'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {gitBlob}=require('./sign-release.cjs');
const {keys,signPayload}=require('./sign-helper-release-48.cjs');
const REPO='andrikm12345-ux/gpt-termux-bridge',FILE='tools/release50-live-handoff.cjs',MANIFEST='release50-live-handoff.sig.json';
const REF='refs/tags/bridge-release50-live-handoff-v1',KIND='bridge-local-release50-handoff-v1';
const hex=/^[a-f0-9]{40}$/,hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function validate(req){
 assert.deepEqual(Object.keys(req).sort(),['commit','sha256','testRun','version']);
 assert.equal(req.version,1);assert.match(req.commit,hex);assert.match(req.sha256,/^[a-f0-9]{64}$/);
 assert.ok(Number.isSafeInteger(req.testRun)&&req.testRun>0);
}
function read(api,prefix,commit,name){
 const f=api(prefix+'/contents/'+name+'?ref='+commit);
 assert.equal(f.type,'file');assert.equal(f.path,name);assert.equal(f.encoding,'base64');
 const b=Buffer.from(f.content,'base64');assert.ok(b.length&&b.length<=128000);assert.equal(gitBlob(b),f.sha);
 return b;
}
function prepare(req,env,api){
 validate(req);assert.equal(env.BRIDGE_TARGET_REPO,REPO);
 const p='repos/'+REPO;
 const run=api(p+'/actions/runs/'+req.testRun);
 assert.equal(run.id,req.testRun);assert.equal(run.head_sha,req.commit);assert.equal(run.head_branch,'main');
 assert.equal(run.event,'push');assert.equal(run.path,'.github/workflows/bridge-tooling-checks.yml');
 assert.equal(run.status,'completed');assert.equal(run.conclusion,'success');
 const jobs=api(p+'/actions/runs/'+req.testRun+'/jobs?per_page=100');
 assert.ok(jobs.jobs.some(j=>j.name==='check'&&j.conclusion==='success'));
 const commit=api(p+'/git/commits/'+req.commit);assert.equal(commit.sha,req.commit);assert.match(commit.tree.sha,hex);
 const ancestry=api(p+'/compare/'+req.commit+'...main');
 assert.ok(['identical','ahead'].includes(ancestry.status)&&ancestry.merge_base_commit?.sha===req.commit);
 const refs=api(p+'/git/matching-refs/tags/bridge-release50-live-handoff-v1');
 assert.ok(Array.isArray(refs)&&!refs.some(r=>r.ref===REF));
 const body=read(api,p,req.commit,FILE);assert.equal(hash(body),req.sha256);
 const {key,pub}=keys(env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY);
 const payload={repo:REPO,kind:KIND,source:req.commit,testRun:req.testRun,purpose:'live-auto-handoff',release:50,sha256:req.sha256};
 const manifest=Buffer.from(JSON.stringify(signPayload(payload,key,pub),null,2)+'\n');
 return {prefix:p,source:req.commit,tree:commit.tree.sha,body,manifest};
}
function publish(s,api){
 const tree=api(s.prefix+'/git/trees','POST',{base_tree:s.tree,tree:[{path:MANIFEST,mode:'100644',type:'blob',content:s.manifest.toString('utf8')}]});
 assert.match(tree.sha,hex);
 const commit=api(s.prefix+'/git/commits','POST',{message:'Independently signed local Release50 live handoff capsule',tree:tree.sha,parents:[s.source]});
 assert.match(commit.sha,hex);
 assert.ok(read(api,s.prefix,commit.sha,FILE).equals(s.body));
 assert.ok(read(api,s.prefix,commit.sha,MANIFEST).equals(s.manifest));
 const tag=api(s.prefix+'/git/refs','POST',{ref:REF,sha:commit.sha});
 assert.equal(tag.ref,REF);assert.equal(tag.object.sha,commit.sha);
 return commit.sha;
}
function api(endpoint,method='GET',body){
 const args=['api','--method',method,endpoint];if(body!==undefined)args.push('--input','-');
 const env={PATH:process.env.PATH,HOME:process.env.HOME,GH_TOKEN:process.env.PRIVATE_RELEASE_TOKEN};
 return JSON.parse(execFileSync('gh',args,{env,input:body===undefined?undefined:JSON.stringify(body),encoding:'utf8',timeout:30000,maxBuffer:4000000,stdio:['pipe','pipe','pipe']}));
}
if(require.main===module){try{
 assert.equal(process.env.SIGNING_ENABLED,'true');assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch');assert.equal(process.env.GITHUB_REF,'refs/heads/main');
 const req=JSON.parse(fs.readFileSync('release50-live-handoff-request.json','utf8'));
 console.log('signed local recovery capsule: '+publish(prepare(req,process.env,api),api));
}catch{console.error('recovery-capsule-signing-blocked');process.exitCode=1;}}
module.exports={prepare,publish,validate};
