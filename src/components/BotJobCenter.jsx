import {useEffect,useState} from 'react';
import {supabase} from '../lib/supabase';

const STATES=['queued','running','completed','failed','blocked'];
const DEFAULT_INSTRUCTIONS='Review the current task records relevant to your role. Identify the most important findings, explain why they matter, and give me a short ordered action plan. Clearly identify anything that needs my approval.';
export default function BotJobCenter({userId,bots=[],tasks=[],onAddLog}){
 const [jobs,setJobs]=useState([]);
 const [loading,setLoading]=useState(true);
 const [selected,setSelected]=useState(bots[0]?.name||'Boss Bot');
 const [taskId,setTaskId]=useState('');
 const [title,setTitle]=useState('Review my assigned work and recommend the next actions');
 const [instructions,setInstructions]=useState(DEFAULT_INSTRUCTIONS);
 const [notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false);
 useEffect(()=>{let active=true;const load=async()=>{if(!userId||!supabase){setLoading(false);setNotice('Sign in and configure the database before using tracked jobs.');return;}const {data,error}=await supabase.from('bot_jobs').select('*').eq('user_id',userId).order('created_at',{ascending:false}).limit(40);if(!active)return;if(error)setNotice('Job database is not ready. Apply the proposed BotSpot migration first.');else{setJobs(data||[]);setNotice('Saved job history connected.');}setLoading(false);};load();return()=>{active=false};},[userId]);
 const execute=async()=>{
  if(!userId||!supabase||busy)return;
  const bot=bots.find(item=>item.name===selected);
  if(!bot||!title.trim()||!instructions.trim()){setNotice('Choose a bot and provide a job title and instructions.');return;}
  const linkedTask=tasks.find(task=>String(task.id)===taskId);
  const jobInstructions=[instructions.trim(),linkedTask?'\nLinked task (read-only context): '+linkedTask.title+'\nTask status: '+linkedTask.status+'\nPriority: '+(linkedTask.priority||'not set')+'\nAssigned to: '+(linkedTask.assigned_to||'unassigned')+'\nTask notes: '+(linkedTask.notes||'none'):'','\nReturn concrete findings and a verifiable next-step checklist. State any limits; do not claim to have changed records or completed external actions.'].join('');
  setBusy(true);let job;
  try{
   const {data,error}=await supabase.from('bot_jobs').insert({user_id:userId,bot_name:bot.name,title:title.trim(),instructions:jobInstructions,expected_result:'A role-specific AI response with findings, recommendations, and a verifiable next-step checklist.',linked_task_id:linkedTask?.id||null,linked_task_title:linkedTask?.title||null}).select().single();
   if(error)throw error;job=data;setJobs(prev=>[job,...prev]);setNotice(bot.name+' accepted the job. Starting AI execution…');
   const {data:running,error:runError}=await supabase.from('bot_jobs').update({status:'running',started_at:new Date().toISOString(),attempt_count:1}).eq('id',job.id).eq('user_id',userId).select().single();
   if(runError)throw runError;setJobs(prev=>prev.map(item=>item.id===job.id?running:item));
   const {data:thread,error:threadError}=await supabase.from('bot_conversations').insert({user_id:userId,bot_name:bot.name,title:'BotSpot job: '+title.trim().slice(0,100)}).select().single();
   if(threadError)throw threadError;
   const {data:userMessage,error:userError}=await supabase.from('bot_messages').insert({user_id:userId,conversation_id:thread.id,sender_type:'owner',sender_name:'BotSpot Job Runner',body:jobInstructions}).select().single();
   if(userError)throw userError;
   const {data:aiData,error:aiError}=await supabase.functions.invoke('integrity-bot-chat',{body:{conversation_id:thread.id,bot_name:bot.name}});
   if(aiError){
    let detail=aiData?.error;
    try{const context=aiError.context;if(!detail&&context&&typeof context.clone==='function'){const parsed=await context.clone().json();detail=parsed?.error||parsed?.message;}}catch{}
    throw new Error(detail||aiError.message||'AI service could not complete this job.');
   }
   if(aiData?.error)throw new Error(aiData.error);
   const result=String(aiData?.reply||'').trim();
   if(!result)throw new Error('The AI service returned an empty result.');
   const {data:botMessage,error:botMessageError}=await supabase.from('bot_messages').insert({user_id:userId,conversation_id:thread.id,sender_type:'bot',sender_name:bot.name,body:result}).select().single();
   if(botMessageError)throw botMessageError;
   await supabase.from('bot_conversations').update({updated_at:new Date().toISOString()}).eq('id',thread.id).eq('user_id',userId);
   const evidence=[{type:'ai_job_result',bot_name:bot.name,recorded_at:new Date().toISOString(),conversation_id:thread.id,user_message_id:userMessage.id,bot_message_id:botMessage.id,model:aiData.model||'Gemini',linked_task_id:linkedTask?.id||null}];
   const {data:completed,error:completeError}=await supabase.from('bot_jobs').update({status:'completed',finished_at:new Date().toISOString(),result_summary:result,evidence}).eq('id',job.id).eq('user_id',userId).select().single();
   if(completeError)throw completeError;setJobs(prev=>prev.map(item=>item.id===job.id?completed:item));setNotice(bot.name+' completed the AI job. Result and conversation evidence saved.');
   if(onAddLog){try{await onAddLog('🤖 '+bot.name+' completed AI job: '+job.title+'.');}catch(logError){setNotice(bot.name+' completed the AI job and saved its result. The daily-log entry could not be saved: '+(logError?.message||'unknown logging error'));}}
  }catch(error){
   if(job){const {data:failed}=await supabase.from('bot_jobs').update({status:'failed',finished_at:new Date().toISOString(),failure_reason:error.message||'Unknown failure'}).eq('id',job.id).eq('user_id',userId).select().single();if(failed)setJobs(prev=>prev.map(item=>item.id===job.id?failed:item));}
   setNotice('Job failed: '+(error.message||'Unknown error')+'. The job remains recorded for troubleshooting.');
  }finally{setBusy(false);}
 };
 return <section className="bot-job-center">
  <div className="bot-section-heading"><div><p className="bot-kicker">BOTSPOT · ACCOUNTABILITY</p><h2>Tracked bot jobs</h2></div><span className="bot-status">{jobs.length} saved jobs</span></div>
  <p>Give a specialist bot a job. It uses your saved task data and approved memory, then saves its AI response and evidence. Bots can analyze and prepare work; sensitive changes and external actions still need your approval.</p>
  <div className="bot-job-runner">
   <label>Choose a bot<select value={selected} onChange={event=>setSelected(event.target.value)}>{bots.map(bot=><option key={bot.name} value={bot.name}>{bot.name}</option>)}</select></label>
   <label>Job title<input value={title} onChange={event=>setTitle(event.target.value)} maxLength={240}/></label>
   <label>Link a task (optional)<select value={taskId} onChange={event=>setTaskId(event.target.value)}><option value="">Use the bot's relevant task data</option>{tasks.map(task=><option key={task.id} value={task.id}>{task.title}</option>)}</select></label>
   <label>Instructions<textarea rows="4" value={instructions} onChange={event=>setInstructions(event.target.value)} maxLength={12000}/></label>
   <button type="button" className="gold" disabled={busy||!userId||!title.trim()||!instructions.trim()} onClick={execute}>{busy?'Bot is working…':'Assign AI job to '+selected}</button>
  </div>
  <div className="bot-job-status-summary">{STATES.map(status=><span key={status}>{status}: <strong>{jobs.filter(job=>job.status===status).length}</strong></span>)}</div>
  {loading?<p>Loading saved jobs…</p>:jobs.length?<div className="bot-job-list">{jobs.slice(0,12).map(job=><article key={job.id}><div><strong>{job.bot_name}</strong><p>{job.title}</p>{job.linked_task_title&&<small>Task: {job.linked_task_title}</small>}<small>{new Date(job.created_at).toLocaleString()}</small>{job.result_summary&&<details><summary>Open saved AI result</summary><pre>{job.result_summary}</pre><small>{job.evidence?.length||0} evidence record(s)</small></details>}{job.failure_reason&&<p>{job.failure_reason}</p>}</div><span className={'bot-job-status '+job.status}>{job.status}</span></article>)}</div>:<p>No jobs have been run yet.</p>}
  <p role="status">{notice}</p>
 </section>;
}
