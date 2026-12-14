'use strict';
// Candidate helper only. Call after the complete-bundle signer independently
// validates main CI, sequence, source, all byte pins, and reviewer approval.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {signPayload}=require('./sign-helper-release-48.cjs');
const REPO='andrikm12345-ux/gpt-termux-bridge';
const mapping=Object.freeze({
 'native-health.cjs':'native/native-health-53.cjs',
 'native-startup.cjs':'native/native-startup-53.cjs',
 'native-boot-hook.sh':'native/native-boot-hook-53.sh',
});
function makeNativeManifest(req,read,key,pub){
 assert.match(req.commit,/^[a-f0-9]{40}$/);assert.match(req.blob,/^[a-f0-9]{40}$/);
 assert.ok(Number.isSafeInteger(req.sequence)&&req.sequence===53);
 assert.ok(Number.isSafeInteger(req.testRun)&&req.testRun>0);
 const files={};
 for(const [name,p] of Object.entries(mapping)){
  const bytes=read(p);assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=128000);
  const h=crypto.createHash('sha256').update(bytes).digest('hex');
  assert.equal(h,req.files[p]);files[name]=h;
 }
 return signPayload({repo:REPO,kind:'bridge-native-control-v1',workerBlob:req.blob,sequence:req.sequence,source:req.commit,testRun:req.testRun,files},key,pub);
}
module.exports={mapping,makeNativeManifest};
