// Prototype release gate: inputs must be authenticated by a trusted host.
export function releaseGate(policy,candidate,evidence,now) {
 const deny=reason=>({allowed:false,reason});
 const id=v=>typeof v==="string"&&v.length>0;
 const hash=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
 if(!policy||!candidate||!evidence||!Number.isFinite(now))return deny("INVALID_INPUT");
 if(!id(policy.owner)||!id(policy.workspace)||!id(policy.worker)||!id(policy.database)||!Array.isArray(policy.forbiddenDatabases)||policy.forbiddenDatabases.includes(policy.database))return deny("INVALID_POLICY");
 if(candidate.owner!==policy.owner||candidate.workspace!==policy.workspace||candidate.worker!==policy.worker)return deny("SCOPE_MISMATCH");
 if(!id(candidate.previousVersion)||!id(candidate.version)||candidate.version===candidate.previousVersion||!hash(candidate.digest))return deny("INVALID_VERSION");
 if(!Array.isArray(candidate.bindings)||!Array.isArray(policy.bindings))return deny("INVALID_BINDINGS");
 const normalize=rows=>rows.map(b=>{if(!b||!id(b.name)||!id(b.type))throw Error("binding");return JSON.stringify([b.name,b.type,b.resourceId??null]);}).sort();
 try{if(new Set(candidate.bindings.map(b=>b.name)).size!==candidate.bindings.length||JSON.stringify(normalize(candidate.bindings))!==JSON.stringify(normalize(policy.bindings)))return deny("BINDINGS_CHANGED");}catch{return deny("INVALID_BINDINGS");}
 const db=candidate.bindings.filter(b=>b.type==="d1");
 if(db.length!==1||db[0].resourceId!==policy.database||policy.forbiddenDatabases.includes(db[0].resourceId))return deny("DATABASE_MISMATCH");
 const same=e=>e&&e.verified===true&&e.owner===candidate.owner&&e.workspace===candidate.workspace&&e.worker===candidate.worker&&e.version===candidate.version&&e.digest===candidate.digest&&Number.isFinite(e.expiresAt)&&e.expiresAt>now;
 if(!same(evidence.tests)||evidence.tests.syntheticOnly!==true||!Array.isArray(evidence.tests.checks)||!evidence.tests.checks.length||evidence.tests.checks.some(c=>!c||c.passed!==true))return deny("TESTS_REQUIRED");
 if(!same(evidence.rollback)||evidence.rollback.versionToRestore!==candidate.previousVersion||evidence.rollback.currentVersion!==candidate.previousVersion||evidence.rollback.compatible!==true)return deny("ROLLBACK_REQUIRED");
 if(!same(evidence.approval)||evidence.approval.consumed!==false||!id(evidence.approval.id))return deny("OWNER_APPROVAL_REQUIRED");
 return {allowed:true,requiresAtomicApprovalConsumption:true,requiresFinalLivePreflight:true};
}
export function selfTests(){
 const now=1000,digest="a".repeat(64);
 const scope={owner:"owner-a",workspace:"workspace-a",worker:"worker-a"};
 const policy={...scope,database:"db-a",forbiddenDatabases:["db-b","db-dev"],bindings:[{name:"DB",type:"d1",resourceId:"db-a"},{name:"KEY",type:"secret_text"}]};
 const candidate={...scope,version:"v2",previousVersion:"v1",digest,bindings:policy.bindings};
 const att={...scope,version:"v2",digest,verified:true,expiresAt:2000};
 const evidence={tests:{...att,syntheticOnly:true,checks:[{passed:true}]},rollback:{...att,versionToRestore:"v1",currentVersion:"v1",compatible:true},approval:{...att,id:"approval-a",consumed:false}};
 const run=(p=policy,c=candidate,e=evidence)=>releaseGate(p,c,e,now).allowed;
 return {valid:run(),crossOwner:!run(policy,{...candidate,owner:"owner-b"}),crossWorkspace:!run(policy,{...candidate,workspace:"workspace-b"}),wrongWorker:!run(policy,{...candidate,worker:"worker-b"}),wrongDatabase:!run(policy,{...candidate,bindings:[{name:"DB",type:"d1",resourceId:"db-b"},policy.bindings[1]]}),sharedDatabasePolicy:!run({...policy,forbiddenDatabases:["db-a"]}),extraBinding:!run(policy,{...candidate,bindings:[...candidate.bindings,{name:"EXTRA",type:"service",resourceId:"other"}]}),missingSecret:!run(policy,{...candidate,bindings:[candidate.bindings[0]]}),duplicateBinding:!run(policy,{...candidate,bindings:[...candidate.bindings,candidate.bindings[0]]}),missingTests:!run(policy,candidate,{...evidence,tests:null}),failedTest:!run(policy,candidate,{...evidence,tests:{...evidence.tests,checks:[{passed:false}]}}),nonSyntheticTest:!run(policy,candidate,{...evidence,tests:{...evidence.tests,syntheticOnly:false}}),staleRollback:!run(policy,candidate,{...evidence,rollback:{...evidence.rollback,currentVersion:"v0"}}),missingApproval:!run(policy,candidate,{...evidence,approval:null}),consumedApproval:!run(policy,candidate,{...evidence,approval:{...evidence.approval,consumed:true}}),wrongApprovalDigest:!run(policy,candidate,{...evidence,approval:{...evidence.approval,digest:"b".repeat(64)}}),expiredApproval:!run(policy,candidate,{...evidence,approval:{...evidence.approval,expiresAt:now}}),unverifiedEvidence:!run(policy,candidate,{...evidence,approval:{...evidence.approval,verified:false}})};
}