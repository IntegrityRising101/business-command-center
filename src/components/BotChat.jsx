import {useEffect,useMemo,useState} from 'react';
import {supabase} from '../lib/supabase';

const TEAM='Team Inbox';
const WB_BOTS=['Academy Bot','Doc Bot','Boss Bot'];
export default function BotChat({userId,bot,tasks=[],bots=[]}){
 const [tab,setTab]=useState('chat');
 const [conversations,setConversations]=useState([]);
 const [conversation,setConversation]=useState(null);
 const [messages,setMessages]=useState([]);
 const [memories,setMemories]=useState([]);
 const [text,setText]=useState('');
 const [remember,setRemember]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState('Loading private conversations…');
 const [candidate,setCandidate]=useState('');
 const [recipient,setRecipient]=useState('Whole team');
 const [workbooks,setWorkbooks]=useState([]);
 const [wbTopic,setWbTopic]=useState('');
 const [wbAudience,setWbAudience]=useState('');
 const [wbBusy,setWbBusy]=useState(false);
 const [wbBot,setWbBot]=useState(WB_BOTS.includes(bot?.name)?bot.name:'Academy Bot');
 const [openWb,setOpenWb]=useState(null);
 const activeBot=bot?.name||TEAM;
 const currentName=tab==='team'?TEAM:activeBot;
 const approved=useMemo(()=>memories.filter(m=>m.status==='approved'&&(m.bot_name===currentName||m.bot_name===TEAM)),[memories,currentName]);
 const pending=useMemo(()=>memories.filter(m=>m.status==='pending'),[memories]);
 const draftCount=useMemo(()=>workbooks.filter(w=>w.status==='draft').length,[workbooks]);

 useEffect(()=>{
  if(WB_BOTS.includes(activeBot))setWbBot(activeBot);
 },[activeBot]);

 const loadAll=async()=>{
  if(!userId)return;
  setNotice('Loading private conversations…');
  const [c,m,w]=await Promise.all([
   supabase.from('bot_conversations').select('*').eq('user_id',userId).order('updated_at',{ascending:false}),
   supabase.from('bot_memories').select('*').eq('user_id',userId).order('created_at',{ascending:false}),
   supabase.from('workbook_drafts').select('*').eq('user_id',userId).order('created_at',{ascending:false}).limit(50)
  ]);
  if(c.error||m.error){setNotice('Chat tables are not ready yet. Apply the Supabase migration, then refresh.');return;}
  setConversations(c.data||[]);setMemories(m.data||[]);
  setWorkbooks(w.error?[]:(w.data||[]));
  setNotice(w.error?'Private workspace connected. Workbooks need the workbook_drafts migration applied.':'Private workspace connected. Conversations, memory, and workbook drafts are owner-controlled.');
 };
 useEffect(()=>{loadAll();},[userId]);
 useEffect(()=>{
  const found=conversations.find(c=>c.bot_name===currentName);
  setConversation(found||null);
 },[conversations,currentName]);
 useEffect(()=>{
  let active=true;
  const loadMessages=async()=>{
   if(!conversation){setMessages([]);return;}
   const {data,error}=await supabase.from('bot_messages').select('*').eq('user_id',userId).eq('conversation_id',conversation.id).order('created_at',{ascending:true});
   if(!active)return;
   if(error){setNotice('Could not load this conversation: '+error.message);return;}
   setMessages(data||[]);
  };
  loadMessages();
  return()=>{active=false};
 },[conversation?.id,userId]);

 const getOrCreate=async()=>{
  if(conversation)return conversation;
  const {data,error}=await supabase.from('bot_conversations').insert({user_id:userId,bot_name:currentName,title:currentName===TEAM?'Team Inbox':currentName+' Chat'}).select().single();
  if(error)throw error;
  setConversations(prev=>[data,...prev]);setConversation(data);return data;
 };
 const send=async e=>{
  e?.preventDefault();const body=text.trim();if(!body||busy)return;
  setBusy(true);setNotice('Saving your message…');
  let userMessageSaved=false;
  try{
   const thread=await getOrCreate();
   const {data:userMessage,error:userError}=await supabase.from('bot_messages').insert({user_id:userId,conversation_id:thread.id,sender_type:'owner',sender_name:'You',body}).select().single();
   if(userError)throw userError;
   userMessageSaved=true;
   setMessages(prev=>[...prev,userMessage]);setText('');
   if(remember){
    const {data:mem,error:memError}=await supabase.from('bot_memories').insert({user_id:userId,bot_name:currentName,content:body,status:'pending',source_message_id:userMessage.id}).select().single();
    if(memError)throw memError;
    setMemories(prev=>[mem,...prev]);setNotice('Message saved. Memory suggestion is waiting for your approval.');
   }
   setNotice('Gemini is generating a response…');
   const respondingBot=currentName===TEAM&&recipient!=='Whole team'?recipient:currentName;
   const {data:{session},error:sessionError}=await supabase.auth.getSession();
   if(sessionError||!session?.access_token)throw new Error('Your sign-in session has expired. Please sign out and sign back in.');
   const {data:geminiData,error:geminiError}=await supabase.functions.invoke('integrity-bot-chat',{
    body:{conversation_id:thread.id,bot_name:respondingBot}
   });
   if(geminiError){
    let functionMessage=geminiData?.error;
    try{
     const context=geminiError.context;
     if(!functionMessage&&context&&typeof context.clone==='function'){
      const detail=await context.clone().json();
      functionMessage=detail?.error||detail?.message;
     }
    }catch{}
    if(!functionMessage&&/failed to send a request|failed to fetch|networkerror|load failed/i.test(geminiError.message||'')){
     throw new Error('The Supabase integrity-bot-chat function could not be reached. Check GitHub Actions → Deploy Integrity Bot Chat and confirm the latest deployment succeeded.');
    }
    throw new Error(functionMessage||geminiError.message||'Gemini connection failed.');
   }
   if(geminiData?.error)throw new Error(geminiData.error);
   const response=String(geminiData?.reply||'').trim();
   if(!response)throw new Error('Gemini returned an empty response. Please try again.');
   const {data:botMessage,error:botError}=await supabase.from('bot_messages').insert({user_id:userId,conversation_id:thread.id,sender_type:'bot',sender_name:respondingBot===TEAM?'Gemini · Team Coordinator':'Gemini · '+respondingBot,body:response}).select().single();
   if(botError)throw botError;
   setMessages(prev=>[...prev,botMessage]);
   await supabase.from('bot_conversations').update({updated_at:new Date().toISOString()}).eq('id',thread.id).eq('user_id',userId);
   setConversations(prev=>prev.map(c=>c.id===thread.id?{...c,updated_at:new Date().toISOString()}:c));
   setRemember(false);setNotice('Gemini response received and saved to your private conversation.');
  }catch(err){setNotice(userMessageSaved?'Your message is saved, but Gemini did not reply: '+(err.message||'Please try again.'):'Message was not saved: '+(err.message||'Please try again.'))}
  finally{setBusy(false)}
 };
 const approve=async memory=>{
  const {data,error}=await supabase.from('bot_memories').update({status:'approved',approved_at:new Date().toISOString()}).eq('id',memory.id).eq('user_id',userId).eq('status','pending').select().single();
  if(error){setNotice('Memory was not approved: '+error.message);return}
  setMemories(prev=>prev.map(m=>m.id===data.id?data:m));setNotice('Memory approved. It is now available to '+data.bot_name+'.');
 };
 const reject=async memory=>{
  const {data,error}=await supabase.from('bot_memories').update({status:'rejected'}).eq('id',memory.id).eq('user_id',userId).in('status',['pending','approved']).select().single();
  if(error){setNotice('Memory was not changed: '+error.message);return}
  setMemories(prev=>prev.map(m=>m.id===data.id?data:m));setNotice('Memory suggestion dismissed or revoked.');
 };
 const suggest=async()=>{
  const value=candidate.trim();if(!value)return;
  const {data,error}=await supabase.from('bot_memories').insert({user_id:userId,bot_name:currentName,content:value,status:'pending'}).select().single();
  if(error){setNotice('Could not save memory suggestion: '+error.message);return}
  setMemories(prev=>[data,...prev]);setCandidate('');setNotice('Memory suggestion saved for your approval.');
 };

 // The selected bot creates a private draft; this action never publishes or sends it.
 const createWorkbook=async()=>{
  const topic=wbTopic.trim();if(!topic||wbBusy)return;
  setWbBusy(true);setNotice(wbBot+' is drafting your workbook. This can take up to a minute…');
  try{
   const {data,error}=await supabase.functions.invoke('create-workbook-draft',{
    body:{bot_name:wbBot,topic,audience:wbAudience.trim()||'general readers'}
   });
   if(error){
    let msg=data?.error;
    try{
     const ctx=error.context;
     if(!msg&&ctx&&typeof ctx.clone==='function'){const d=await ctx.clone().json();msg=d?.error||d?.message;}
    }catch{}
    if(!msg&&/failed to send a request|failed to fetch|networkerror|load failed/i.test(error.message||'')){
     msg='The create-workbook-draft function could not be reached. Make sure it has been deployed in Supabase.';
    }
    throw new Error(msg||error.message||'Workbook request failed.');
   }
   if(data?.error)throw new Error(data.error);
   if(data?.ok!==true||!data?.id)throw new Error('The function did not confirm that a workbook draft was saved. No draft was added to this list.');
   const {data:row,error:rowError}=await supabase.from('workbook_drafts').select('*').eq('id',data.id).eq('user_id',userId).single();
   if(rowError)throw rowError;
   setWorkbooks(prev=>[row,...prev.filter(w=>w.id!==row.id)]);setOpenWb(row.id);setWbTopic('');setWbAudience('');
   setNotice('Draft saved: '+row.title+'. Review it below. Nothing is approved or published yet.');
  }catch(err){setNotice('Workbook was not created: '+(err.message||'Please try again.'))}
  finally{setWbBusy(false)}
 };
 const setWbStatus=async(wb,status)=>{
  if(!['approved','rejected'].includes(status)){setNotice('Invalid workbook review action.');return;}
  const {data,error}=await supabase.from('workbook_drafts').update({status}).eq('id',wb.id).eq('user_id',userId).eq('status','draft').select().single();
  if(error){setNotice('Workbook was not updated: '+error.message);return}
  setWorkbooks(prev=>prev.map(w=>w.id===data.id?data:w));
  setNotice(status==='approved'?'Workbook marked approved. It has not been published or sent anywhere.':'Workbook draft rejected.');
 };
 const copyWorkbook=async wb=>{
  try{await navigator.clipboard.writeText(wb.content);setNotice('Workbook text copied.');}
  catch{setNotice('Could not copy automatically. Open the workbook and select the text to copy it.');}
 };

 return <section className="bot-chat-panel">
  <div className="bot-chat-tabs">
   <button className={tab==='chat'?'active':''} onClick={()=>setTab('chat')}>💬 {activeBot} Chat</button>
   <button className={tab==='team'?'active':''} onClick={()=>setTab('team')}>🤝 Team Inbox</button>
   <button className={tab==='workbooks'?'active':''} onClick={()=>setTab('workbooks')}>📘 Workbooks ({draftCount} to review)</button>
   <button className={tab==='memory'?'active':''} onClick={()=>setTab('memory')}>🧠 Approved Memory ({approved.length})</button>
  </div>
  {tab==='team'&&<div className="bot-chat-teambar"><strong>Team Inbox</strong><span>Shared owner-visible thread for team requests and handoff planning</span><label>Address this message to<select value={recipient} onChange={e=>setRecipient(e.target.value)}><option>Whole team</option>{bots.map(b=><option key={b.name}>{b.name}</option>)}</select></label></div>}
  {tab==='memory'?<div className="bot-memory-view">
   <h3>Owner-controlled memory</h3><p>Only approved notes are available as context to this bot. New suggestions never become permanent automatically.</p>
   <label className="bot-memory-add">Suggest a memory for {currentName}<textarea rows="3" value={candidate} onChange={e=>setCandidate(e.target.value)} placeholder="Example: Keep reports concise and include a clear next action."/></label><button className="gold" disabled={!candidate.trim()} onClick={suggest}>Submit for owner approval</button>
   <h4>Pending approval ({pending.length})</h4>
   {pending.map(m=><article className="bot-memory-item" key={m.id}><div><strong>{m.bot_name}</strong><p>{m.content}</p><small>Suggested {new Date(m.created_at).toLocaleString()}</small></div><div><button className="gold" onClick={()=>approve(m)}>Approve</button><button onClick={()=>reject(m)}>Dismiss</button></div></article>)}
   <h4>Approved memories ({memories.filter(m=>m.status==='approved').length})</h4>
   {memories.filter(m=>m.status==='approved').map(m=><article className="bot-memory-item" key={m.id}><div><strong>{m.bot_name}</strong><p>{m.content}</p><small>Approved {m.approved_at?new Date(m.approved_at).toLocaleString():'by owner'}</small></div><button onClick={()=>reject(m)}>Revoke</button></article>)}
   {!memories.length&&<p className="muted">No memory notes yet. You decide what gets saved.</p>}
  </div>:tab==='workbooks'?<div className="bot-memory-view">
   <h3>Workbook drafts</h3><p>A selected bot writes a draft with Gemini and saves it here. Drafts are private to you. Nothing is published, sent, or sold until you do that yourself.</p>
   <label className="bot-memory-add">Create draft with<select value={wbBot} onChange={e=>setWbBot(e.target.value)}>{WB_BOTS.map(name=><option key={name} value={name}>{name}</option>)}</select></label>
   <label className="bot-memory-add">Workbook topic<textarea rows="2" value={wbTopic} onChange={e=>setWbTopic(e.target.value)} placeholder="Example: Setting healthy boundaries"/></label>
   <label className="bot-memory-add">Who is it for? (optional)<input value={wbAudience} onChange={e=>setWbAudience(e.target.value)} placeholder="Example: adults rebuilding trust after hard seasons"/></label>
   <button className="gold" disabled={!wbTopic.trim()||wbBusy} onClick={createWorkbook}>{wbBusy?'Drafting…':'Create workbook draft'}</button>
   <h4>Your drafts ({workbooks.length})</h4>
   {workbooks.map(w=><article className="bot-memory-item" key={w.id} style={{display:'block'}}>
    <div><strong>{w.title}</strong> <small>· {w.status} · {w.bot_name} · {new Date(w.created_at).toLocaleString()}</small></div>
    <div style={{marginTop:8}}>
     <button onClick={()=>setOpenWb(openWb===w.id?null:w.id)}>{openWb===w.id?'Hide':'Read'}</button>
     <button onClick={()=>copyWorkbook(w)}>Copy text</button>
     {w.status==='draft'&&<><button className="gold" onClick={()=>setWbStatus(w,'approved')}>Approve</button><button onClick={()=>setWbStatus(w,'rejected')}>Reject</button></>}
    </div>
    {openWb===w.id&&<pre style={{whiteSpace:'pre-wrap',wordBreak:'break-word',marginTop:10,font:'inherit'}}>{w.content}</pre>}
   </article>)}
   {!workbooks.length&&<p className="muted">No workbook drafts yet.</p>}
  </div>:<div className="bot-chat-thread">
   <div className="bot-chat-security">🔒 Private to your signed-in account · AI connected through a secure server function · Owner approval required for saved memory and consequential actions.</div>
   {messages.map(m=><article className={'bot-chat-message '+(m.sender_type==='owner'?'owner':'bot')} key={m.id}><strong>{m.sender_name}</strong><p>{m.body}</p><small>{new Date(m.created_at).toLocaleString()}</small>{m.sender_type==='owner'&&<button onClick={()=>{setCandidate(m.body);setTab('memory')}}>Suggest as memory</button>}</article>)}
   {!messages.length&&<div className="bot-chat-empty"><span>💬</span><strong>Start a conversation with {currentName===TEAM?'the team':currentName}</strong><p>Ask a question, request help planning a task, or share feedback.</p></div>}
   <form onSubmit={send} className="bot-chat-compose"><label className="bot-chat-remember"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/> Also submit this message as a memory suggestion for owner approval</label><textarea rows="3" value={text} onChange={e=>setText(e.target.value)} placeholder={'Message '+(currentName===TEAM?'the team':currentName)+'…'}/><div><small>Messages are saved to your private workspace. Responses are generated by Gemini through a secure server function.</small><button className="gold" disabled={!text.trim()||busy}>{busy?'Sending…':'Send message'}</button></div></form>
  </div>}
  <p className="bot-chat-status" role="status">{notice}</p>
 </section>;
}
