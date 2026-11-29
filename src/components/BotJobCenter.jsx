import {useEffect,useState} from 'react';
import {supabase} from '../lib/supabase';

const STATES=['queued','running','completed','failed','blocked'];
export default function BotJobCenter({userId,bots=[],runJob,onAddLog}){
 const [jobs,setJobs]=useState([]);
 const [loading,setLoading]=useState(true);
 const [selected,setSelected]=useState(bots[0]?.name||'Boss Bot');
 const [notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false);
 useEffect(()=>{let active=true;const load=async()=>{if(!userId||!supabase){setLoading(false);setNotice('Sign in and configure the database before using tracked jobs.');return;}const {data,error}=await supabase.from('bot_jobs').select('*').eq('user_id',userId).order('created_at',{ascending:false}).limit(40);if(!active)return;if(error)setNotice('Job database is not ready. Apply the proposed BotSpot migration first.');else{setJobs(data||[]);setNotice('Saved job history connected.');}setLoading(false);};load();return()=>{active=false};},[userId]);
 const execute=async()=>{
  if(!userId||!supabase||busy){setNotice('Sign in and configure the database before starting a tracked job.');return;}
  const bot=bots.find(item=>item.name===selected);if(!bot||!runJob)return;
  setBusy(true);let job;
  try{
   const {data,error}=await supabase.from('bot_jobs').insert({user_id:userId,bot_name:bot.name,title:bot.name+' workspace verification',instructions:'Run the existing read-only workspace check against saved task data. Preserve the report and state limitations.'}).select().single();
   if(error)throw error;job=data;setJobs(prev=>[job,...prev]);setNotice('Job queued for '+bot.name+'.');
   const {data:running,error:runError}=await supabase.from('bot_jobs').update({status:'running',started_at:new Date().toISOString(),attempt_count:1}).eq('id',job.id).eq('user_id',userId).select().single();
   if(runError)throw runError;setJobs(prev=>prev.map(item=>item.id===job.id?running:item));
   const output=await runJob(bot);
   const report=typeof output==='string'?output:output?.text||JSON.stringify(output);
   const evidence=[{type:'workspace_report',bot_name:bot.name,recorded_at:new Date().toISOString(),first_lines:report.split('\n').slice(0,5)}];
   const {data:completed,error:completeError}=await supabase.from('bot_jobs').update({status:'completed',finished_at:new Date().toISOString(),result_summary:report,evidence}).eq('id',job.id).eq('user_id',userId).select().single();
   if(completeError)throw completeError;setJobs(prev=>prev.map(item=>item.id===job.id?completed:item));setNotice(bot.name+' completed. Report and evidence saved.');
   if(onAddLog)await onAddLog('🤖 '+bot.name+' completed tracked job '+job.id+'.');
  }catch(error){
   if(job){const {data:failed}=await supabase.from('bot_jobs').update({status:'failed',finished_at:new Date().toISOString(),failure_reason:error.message||'Unknown failure'}).eq('id',job.id).eq('user_id',userId).select().single();if(failed)setJobs(prev=>prev.map(item=>item.id===job.id?failed:item));}
   setNotice('Job failed: '+(error.message||'Unknown error'));
  }finally{setBusy(false);}
 };
 return <section className="bot-job-center">
  <div className="bot-section-heading"><div><p className="bot-kicker">BOTSPOT · ACCOUNTABILITY</p><h2>Tracked bot jobs</h2></div><span className="bot-status">{jobs.length} saved jobs</span></div>
  <p>Run a real, on-demand workspace check and save the bot, status, result, and evidence. This first runner executes the existing rule-based checks; it does not claim background AI work.</p>
  <div className="bot-job-runner"><label>Choose a bot<select value={selected} onChange={event=>setSelected(event.target.value)}>{bots.map(bot=><option key={bot.name} value={bot.name}>{bot.name}</option>)}</select></label><button type="button" className="gold" disabled={busy||!userId} onClick={execute}>{busy?'Running and recording…':'Run tracked test'}</button></div>
  <div className="bot-job-status-summary">{STATES.map(status=><span key={status}>{status}: <strong>{jobs.filter(job=>job.status===status).length}</strong></span>)}</div>
  {loading?<p>Loading saved jobs…</p>:jobs.length?<div className="bot-job-list">{jobs.slice(0,12).map(job=><article key={job.id}><div><strong>{job.bot_name}</strong><p>{job.title}</p><small>{new Date(job.created_at).toLocaleString()}</small>{job.result_summary&&<details><summary>Open saved report</summary><pre>{job.result_summary}</pre><small>{job.evidence?.length||0} evidence record(s)</small></details>}{job.failure_reason&&<p>{job.failure_reason}</p>}</div><span className={'bot-job-status '+job.status}>{job.status}</span></article>)}</div>:<p>No jobs have been run yet.</p>}
  <p role="status">{notice}</p>
 </section>;
}
