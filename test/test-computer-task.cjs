'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parseComputerTask,validateDecision,describeControls,runComputerTask,TOOL,SCHEMA}=require('../electron/automation/computerTask.cjs');
const {validateToolRequest}=require('../electron/automation/requestValidation.cjs');
const {planOfflineSequence,validateProposal}=require('../electron/automation/localActionPlanner.cjs');
const {validateStructuredModelOutput}=require('../electron/automation/actionRegistry.cjs');
const decision=(action,control=0,target=0,text='')=>JSON.stringify({action,control,target,text});
const req='Computer task across window "Study", browser: enter "lecture notes" in the notes field then search for "quantum computing"';
const task=parseComputerTask(req);
const observation={context:'study',controls:[{number:1,label:'Notes',role:'Edit',ops:['type']},{number:2,label:'Ready',role:'CheckBox',ops:['click']}]};
const allow=async()=>true;
function fixture({outcomes=[],observations=[observation],decisions=[],confirm=allow,signal=new AbortController().signal}={}){
  const calls=[],prompts=[],progress=[];
  let index=0;
  const adapter={
    bind:async s=>({...s,label:s.window||'browser'}),
    observe:async s=>{calls.push(['observe',s.label]);return observations[Math.min(index++,observations.length-1)];},
    perform:async(s,step,approve,signal)=>{
      if(signal.aborted||!await approve('Review action',step.label))return {success:false,verified:false,error:'Action cancelled.'};
      calls.push(['perform',s.label,step.action,step.control,step.text]);return outcomes.shift()||{success:true,verified:true};
    },
    clear:async()=>calls.push(['clear'])
  };
  return {calls,prompts,progress,run:()=>runComputerTask(task,{adapter,confirm,signal,progress:u=>progress.push(u),decide:async o=>{prompts.push(JSON.parse(o.prompt));return decisions.shift();}})};
}
test('only explicit scoped computer tasks enter the reviewed native agent route',()=>{
  assert.equal(task.scopes.length,2);
  assert.deepEqual(task.scopes.map(s=>s.kind),['window','browser']);
  assert.match(task.goal,/then search/);
  assert.equal(parseComputerTask('How do I use computer task?'),null);
  assert.equal(planOfflineSequence({query:req}).steps[0].tool,TOOL);
  assert.equal(planOfflineSequence({query:req}).requiresConfirmation,true);
  for(const s of ['Computer task: do anything','Computer task in browser, window "Study": search','Computer task across browser, browser: search','Computer task in browser: send a message','Computer task in window "Study": run PowerShell','Computer task in browser: enter a password']){
    assert.equal(planOfflineSequence({query:s}).success,false,s);
  }
  assert.equal(validateToolRequest({toolName:TOOL,params:{request:req,runId:'plan_123'}}).success,true);
  assert.equal(validateToolRequest({toolName:TOOL,params:{request:req,selector:'body'}}).success,false);
  assert.throws(()=>validateProposal(JSON.stringify({steps:[{tool:TOOL,params:{request:req}}]})));
  assert.equal(validateStructuredModelOutput({request_type:'action',reaction_id:'happy',conversation_response:'x',clarification:null,actions:[{tool:TOOL,params:{request:req}}]},'Do a task').ok,false);
});
test('one model decision can only select a current authorized control and literal text',()=>{
  const args={goal:task.goal,observation,scopeCount:2,current:0};
  assert.equal(validateDecision(decision('type',1,0,'lecture notes'),args).label,'Notes');
  assert.equal(validateDecision(decision('switch',0,2),args).target,2);
  for(const d of [decision('click',1),decision('type',2,0,'lecture notes'),decision('type',1,0,'invented'),decision('click',99),decision('switch',0,3),decision('switch',0,1),decision('click',2,1),decision('finish',0,0,'extra'),'{"action":"run","control":1,"target":0,"text":"shell"}',decision('click',2)+' extra']) assert.throws(()=>validateDecision(d,args),undefined,d);
});
test('observation filters unnamed and protected actions, cross-origin links, and never exposes values',()=>{
  const controls=[
    {name:'Search',role:'Edit',ops:['type'],value:'private value',runtime:'secret handle'},
    {name:'Send',role:'Button',ops:['click']},
    {name:'Other site',href:'https://other.example/',role:'link',ops:['click']},
    {name:'Results',href:'https://example.org/results',role:'link',ops:['click']},
    {name:'',role:'button',ops:['click']},
    {name:'Password',role:'Edit',ops:['type']}
  ];
  const filtered=describeControls(controls,'https://example.org');
  assert.deepEqual(filtered.map(c=>c.number),[1,4]);
  assert.doesNotMatch(JSON.stringify(filtered),/private value|secret handle|https:\/\//);
});
test('agent observes, performs, switches approved apps, observes again and asks user to confirm completion',async()=>{
  const browser={context:'browser',controls:[{number:3,label:'Search',role:'input',ops:['type']}]};
  const f=fixture({observations:[observation,observation,browser,browser],decisions:[decision('type',1,0,'lecture notes'),decision('switch',0,2),decision('type',3,0,'quantum computing'),decision('finish')]});
  const out=await f.run();
  assert.equal(out.verified,true,JSON.stringify(out));
  assert.equal(out.userConfirmed,true);
  assert.equal(out.receipts.length,2);
  assert.deepEqual(f.calls.map(c=>c[0]),['observe','perform','observe','observe','perform','observe','clear']);
  assert.equal(f.prompts[2].currentTarget,2);
  assert.equal(f.prompts[2].verifiedActions.length,1);
  assert.equal(f.progress.at(-1).stage,'reviewing completion');
});
test('stale pre-action failure permits one fresh replan, unknown outcomes and cancellations never retry',async()=>{
  const f=fixture({decisions:[decision('click',2),decision('type',1,0,'lecture notes'),decision('finish')],outcomes:[{success:false,verified:false,retrySafe:true,error:'stale'}, {success:true,verified:true}]});
  assert.equal((await f.run()).verified,true);
  assert.match(f.prompts[1].correction,/control changed/);
  const uncertain=fixture({decisions:[decision('click',2),decision('click',2)],outcomes:[{success:false,verified:false,error:'Effect unknown'}]});
  const out=await uncertain.run();assert.equal(out.verified,false);assert.equal(uncertain.calls.filter(c=>c[0]==='perform').length,1);
  let approvals=0;const declined=fixture({decisions:[decision('click',2)],confirm:async()=>++approvals===1});
  assert.equal((await declined.run()).success,false);assert.equal(declined.calls.filter(c=>c[0]==='perform').length,0);
});
test('invalid proposals are repaired once, repeated actions are not executed, finish is human-verified',async()=>{
  const invalid=fixture({decisions:[decision('click',99),decision('click',99),decision('click',2)]});
  assert.equal((await invalid.run()).success,false);assert.equal(invalid.calls.filter(c=>c[0]==='perform').length,0);assert.equal(invalid.prompts.length,2);
  const duplicate=fixture({decisions:[decision('click',2),decision('click',2),decision('finish')]});
  const d=await duplicate.run();assert.equal(d.success,false);assert.equal(d.receipts.length,1);assert.match(d.error,/repeated/);
  const premature=fixture({decisions:[decision('finish')]});assert.equal((await premature.run()).verified,false);
  let approvals=0;const unconfirmed=fixture({decisions:[decision('click',2),decision('finish')],confirm:async()=>++approvals<3});
  const out=await unconfirmed.run();assert.equal(out.verified,false);assert.equal(out.receipts.length,1);
});
test('cancellation stops all later observations, model proposals and actions',async()=>{
  const controller=new AbortController();
  const f=fixture({signal:controller.signal,decisions:[decision('click',2),decision('finish')],confirm:async()=>{controller.abort();return true;}});
  const out=await f.run();assert.equal(out.success,false);assert.equal(f.prompts.length,0);assert.deepEqual(f.calls,[['clear']]);
});

test('the reply format never offers an unsupported or already verified operation',()=>{
  const {schemaFor}=require('../electron/automation/computerTask.cjs');
  const controls=[{number:1,label:'Search',ops:['type']},{number:2,label:'Go',ops:['click']}];
  const offered=receipts=>schemaFor(controls,1,0,receipts).json_schema.schema.anyOf
    .map(b=>b.properties.action.enum[0]+':'+b.properties.control.enum.join(','));
  assert.deepEqual(offered([]),['click:2','type:1','stop:0']);
  assert.deepEqual(offered([{targetIndex:0,action:'type',label:'Search'}]),['click:2','finish:0']);
});
