'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {gitBlob,sign}=require('./sign-release.cjs');
const {keys,signPayload}=require('./sign-helper-release-48.cjs');
const {mapping,makeNativeManifest}=require('./sign-native-control-53.cjs');
const oldRelease=require('./bundle-release-52-request.json');
const REPO='andrikm12345-ux/gpt-termux-bridge',WORKFLOW='.github/workflows/bridge-tooling-checks.yml';
const hex=/^[a-f0-9]{40}$/,sha256=/^[a-f0-9]{64}$/;
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const groups=[
 ['bridge-cold-boot-v1','cold-boot.sig.json','boot',['ctl.cjs','native-launcher.sh','runtime.cjs','supervisor.cjs','termux-boot-hook.sh','trust.cjs']],
 ['bridge-physical-adb-v1','physical-adb.sig.json','qa',['physical-adb.cjs','physical-adb-policy.cjs','physical-adb-transport.cjs','physical-adb-fixture.cjs']],
];
const local=['tools/install-release-bundle-183.cjs','tools/install-control-178.cjs','tools/control-178-pins.json','tools/rollout-168-pins.json',
 'dashboard/state-proot-178.cjs','dashboard/view-178.cjs','termux-sidecars-178.sh','tools/plus-quota-dashboard-181.cjs'];
const sourceFor=(dir,n)=>dir==='boot'&&['ctl.cjs','runtime.cjs'].includes(n)?'boot52/'+n:dir+'/'+n;
const expectedFiles=[...groups.flatMap(([, ,dir,files])=>files.map(x=>sourceFor(dir,x))),...local,'termux-sidecars-51.sh','tools/install-release-bundle-53.cjs','tools/recover-checkpoint-346.cjs',...Object.values(mapping),'native/install-native-bundle-53.cjs'];
const own=(o,fields)=>assert.deepEqual(Object.keys(o).sort(),[...fields].sort());
function validate(req){
 own(req,['version','commit','blob','testRun','sequence','files']);
 assert.equal(req.version,53);assert.match(req.commit,hex);assert.match(req.blob,hex);
 assert.ok(Number.isSafeInteger(req.testRun)&&req.testRun>0);
 assert.equal(req.sequence,53);
 own(req.files,expectedFiles);for(const v of Object.values(req.files))assert.match(v,sha256);
}
function prepare(req,env,api,old=oldRelease){
 validate(req);assert.equal(env.BRIDGE_TARGET_REPO,REPO);
 const prefix='repos/'+REPO;
 const run=api(prefix+'/actions/runs/'+req.testRun);
 assert.equal(run.id,req.testRun);assert.equal(run.head_sha,req.commit);assert.equal(run.path,WORKFLOW);
 assert.equal(run.head_branch,'main');assert.equal(run.event,'push');
 assert.equal(run.status,'completed');assert.equal(run.conclusion,'success');
 const jobs=api(prefix+'/actions/runs/'+req.testRun+'/jobs?per_page=100');
 assert.ok(jobs.jobs.some(j=>j.name==='check'&&j.conclusion==='success'));
 const source=api(prefix+'/git/commits/'+req.commit);
 assert.equal(source.sha,req.commit);assert.match(source.tree.sha,hex);
 const compare=api(prefix+'/compare/'+req.commit+'...main');
 assert.ok(['identical','ahead'].includes(compare.status)&&compare.merge_base_commit?.sha===req.commit);
 const tags=api(prefix+'/git/matching-refs/tags/bridge-');
 assert.ok(Array.isArray(tags));
 const numbers=tags.map(t=>/^refs\/tags\/bridge-(?:release|helper-release|bundle-release)-(\d+)$/.exec(t.ref))
  .filter(Boolean).map(m=>Number(m[1]));
 assert.ok(numbers.length&&numbers.every(Number.isSafeInteger)&&req.sequence===Math.max(...numbers)+1);
 const read=name=>{
  const file=api(prefix+'/contents/'+name+'?ref='+req.commit);
  assert.equal(file.type,'file');assert.equal(file.path,name);assert.equal(file.encoding,'base64');
  const bytes=Buffer.from(file.content,'base64');assert.ok(bytes.length&&bytes.length<=1000000);
  assert.equal(gitBlob(bytes),file.sha);return bytes;
 };
 const worker=read('worker-release.cjs');assert.equal(gitBlob(worker),req.blob);
 assert.ok(worker.includes(Buffer.from('const BRIDGE_PLUS_QUOTA_181 = 1;')));
 for(const name of expectedFiles)assert.equal(hash(read(name)),req.files[name],name);
 assert.ok(worker.includes(Buffer.from('const BRIDGE_PLUS_QUOTA_PANEL_181 = "'+req.files['tools/plus-quota-dashboard-181.cjs']+'";')));
 const pins=JSON.parse(read('tools/control-178-pins.json'));
 for(const name of ['tools/install-control-178.cjs','dashboard/state-proot-178.cjs','dashboard/view-178.cjs','termux-sidecars-178.sh'])
  assert.equal(pins.sha256[name],req.files[name],name);
 assert.equal(old.sequence,52);assert.notEqual(req.blob,old.blob);
 for(const name of expectedFiles)if(Object.hasOwn(old.files,name))assert.equal(req.files[name],old.files[name],name);
 // The versioned installer independently verifies the old worker, source index and every new byte.
 const installer=read('tools/install-release-bundle-53.cjs').toString('utf8');
 assert.ok(installer.includes("const oldWorker='"+old.blob+"';"));
 assert.ok(installer.includes("const expectedWorker=m.workerBlob;"));
 const {key,pub}=keys(env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY);
 const workerSignature=sign(REPO,worker,req.sequence,env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY);
 const payloads=groups.map(([kind,name,dir,files])=>[name,signPayload({repo:REPO,kind,workerBlob:req.blob,
  sequence:req.sequence,files:Object.fromEntries(files.map(file=>[file,req.files[sourceFor(dir,file)]]))},key,pub)]);
 const native=makeNativeManifest(req,read,key,pub);
 const index=signPayload({repo:REPO,kind:'bridge-complete-bundle-v2',source:req.commit,testRun:req.testRun,
  workerBlob:req.blob,sequence:req.sequence,files:req.files},key,pub);
 return {prefix,source:req.commit,tree:source.tree.sha,sequence:req.sequence,rows:[
  ['worker-release.sig.json',workerSignature],...payloads,['native-control.sig.json',native],['release-bundle.sig.json',index],
 ].map(([path,object])=>({path,content:JSON.stringify(object,null,2)+'\n'}))};
}
function publish(staged,api){
 const {prefix,source,tree,sequence,rows}=staged;
 const signedTree=api(prefix+'/git/trees','POST',{base_tree:tree,tree:rows.map(row=>({path:row.path,mode:'100644',type:'blob',content:row.content}))});
 assert.match(signedTree.sha,hex);
 const commit=api(prefix+'/git/commits','POST',{message:'Independently signed complete Bridge bundle '+sequence,tree:signedTree.sha,parents:[source]});
 assert.match(commit.sha,hex);
 // Check every byte before publishing the tag. A failed check leaves no installable ref.
 for(const row of rows){
  const saved=api(prefix+'/contents/'+row.path+'?ref='+commit.sha);
  assert.equal(saved.type,'file');assert.equal(saved.path,row.path);assert.equal(saved.encoding,'base64');
  assert.equal(Buffer.from(saved.content,'base64').toString('utf8'),row.content);
 }
 const ref='refs/tags/bridge-bundle-release-'+sequence;
 const result=api(prefix+'/git/refs','POST',{ref,sha:commit.sha});
 assert.equal(result.ref,ref);assert.equal(result.object.sha,commit.sha);
 return commit.sha;
}
function api(endpoint,method='GET',body){
 const args=['api','--method',method,endpoint];
 if(body!==undefined)args.push('--input','-');
 const env={PATH:process.env.PATH,HOME:process.env.HOME,GH_TOKEN:process.env.PRIVATE_RELEASE_TOKEN};
 return JSON.parse(execFileSync('gh',args,{env,input:body===undefined?undefined:JSON.stringify(body),
  encoding:'utf8',timeout:30000,maxBuffer:4000000,stdio:['pipe','pipe','pipe']}));
}
if(require.main===module){try{
 assert.equal(process.env.SIGNING_ENABLED,'true','signing-disabled');
 assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch','manual-dispatch-required');
 assert.equal(process.env.GITHUB_REF,'refs/heads/main','protected-main-required');
 const req=JSON.parse(fs.readFileSync('bundle-release-53-request.json','utf8'));
 const staged=prepare(req,process.env,api);
 console.log('signed release 53: '+publish(staged,api));
}catch{console.error('release-53-signing-blocked');process.exitCode=1;}}
module.exports={prepare,publish,expectedFiles,groups};
