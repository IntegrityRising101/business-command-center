import BotChat from './BotChat';
import {supabase} from '../lib/supabase';
import {useEffect,useState} from 'react';

const bots=[
 {name:'Boss Bot',emoji:'👑',role:'Team Manager & Job Distributor',description:'Leads the bot team, reviews the business task board, recommends the right specialist for each job, monitors saved bot-job results and blockers, verifies reported outcomes, and briefs Christina. Boss Bot coordinates work but does not bypass owner approval.',focus:'Team leadership and job coordination',color:'gold',responsibilities:['Review open tasks and identify the highest-priority work','Recommend one accountable specialist bot for each suitable job','Monitor saved bot-job statuses, failures, and blockers','Check that reported completions have supporting task or report evidence','Escalate security, privacy, spending, publishing, external communication, permissions, and major data changes for Christina’s approval','Prepare a clear owner briefing with priorities and next actions'],assignment:'All business workstreams; coordinates specialist bots'},
 {name:'Tasky',emoji:'📋',role:'Task Management Coordinator',description:'Keeps the task board organized, identifies missing owners and due dates, checks task status, and prepares clear next-step recommendations for Boss Bot and Christina.',focus:'Task creation, assignment records, and task quality',color:'teal',responsibilities:['Review saved tasks for clear titles, project, status, priority, expected outcome, and due date','Identify unassigned tasks and recommend the best accountable specialist bot','Flag missing or unclear task details before work is started','Track open, blocked, and completed task statuses using saved records','Check for duplicate or overly broad tasks and recommend smaller actionable steps','Escalate sensitive or high-impact tasks for Christina’s approval','Never claim a task was saved, assigned, or completed unless the saved task record confirms it'],assignment:'Task board and routine task coordination'},
 {name:'Deadline Bot',emoji:'⏰',role:'Deadline & Milestone Monitor',description:'Monitors saved task due dates, highlights overdue and at-risk work, and gives Christina and Boss Bot clear deadline summaries.',focus:'Due dates, overdue work, and milestones',color:'blue',responsibilities:['Identify overdue tasks using their saved due dates and current statuses','Highlight deadlines approaching soon and group work by urgency','Flag open tasks that have no due date or unclear timing','Identify blocked tasks that may put a deadline at risk','Prepare concise daily and weekly deadline summaries from saved records','Recommend which deadlines need owner attention or a revised plan','Never change due dates, mark work complete, or claim a reminder was sent unless an authorized action and saved result confirm it'],assignment:'All task deadlines, milestones, and schedule risks'},
 {name:'Doc Bot',emoji:'📁',role:'Document organizer',description:'Builds a practical filing plan and identifies document-related work without moving or deleting files.',focus:'Documents',color:'gold',responsibilities:['Identify document and publishing tasks','Suggest a consistent folder structure','Flag document tasks that need an owner'],assignment:'Document and Media Center'},
 {name:'Scout',emoji:'🔎',role:'Opportunity researcher',description:'Prepares a focused research queue and records what evidence needs to be collected.',focus:'Growth research',color:'teal',responsibilities:['Identify research and growth questions','Prepare a source-collection checklist','Separate verified findings from ideas'],assignment:'Research tasks'},
 {name:'Brainy',emoji:'📊',role:'Business analyst',description:'Analyzes your current task-board mix and points out gaps using saved workspace data.',focus:'Business analysis',color:'blue',responsibilities:['Summarize project workload','Spot missing owners and due dates','Recommend evidence-based planning improvements'],assignment:'Planning and analysis'},
 {name:'Maily',emoji:'💌',role:'Outreach assistant',description:'Creates editable email drafts for your review. It never sends messages.',focus:'Email drafts',color:'gold',responsibilities:['Prepare a reusable outreach draft','Keep tone professional and human','Require owner approval before any sending integration'],assignment:'Email workspace'},
 {name:'Cheer Bot',emoji:'🎉',role:'Celebration captain',description:'Creates a personal celebration for each completed task using its title and project, then adds the message to the Wall of Wins.',focus:'Wall of wins',color:'teal',responsibilities:['Celebrate completed tasks','Show recorded wins','Encourage progress, not perfection'],assignment:'Completed tasks and daily log'},
 {name:'Program Manager Bot',emoji:'🛠️',role:'Software project manager',description:'Reviews software-related tasks, testing needs, and release risks. It proposes fixes but does not change code or deploy.',focus:'Build and release health',color:'blue',responsibilities:['Triage software and testing tasks','Identify release blockers and missing checks','Request approval before risky changes or deployment'],assignment:'Software and app work'},
 {name:'Build Secretary',emoji:'🗂️',role:'Executive build secretary',description:'Keeps build work organized with meeting notes, decision records, action-item follow-ups, milestone summaries, and owner-ready status updates.',focus:'Build records and follow-ups',color:'gold',responsibilities:['Prepare build meeting agendas and concise progress notes','Track decisions, action items, owners, and due dates from approved task data','Prepare follow-up reminders and owner-ready status summaries','Keep records organized; never send messages or change tasks without approval'],assignment:'Build notes, decisions, and follow-up tasks'},
 {name:'Secretary Bot',emoji:'🗂️',role:'Verified reporting secretary',description:'Prepares daily and weekly accomplishment reports from saved task records, flags missing completion evidence, and keeps owner-ready updates organized.',focus:'Verified reports',color:'gold',responsibilities:['Report completed tasks only when a saved completion timestamp exists','Flag Done tasks with missing timestamps for owner verification','Separate in-progress, overdue, approval, and unassigned work','Prepare report summaries without sending messages or changing records'],assignment:'Owner Office reports'},
 {name:'Security & Policy Monitor',emoji:'🔐',role:'Read-only security and policy coordinator',description:'Reviews saved security and policy tasks, highlights owner-approval items, and prepares an evidence-aware review checklist. It does not scan secrets or change security settings.',focus:'Security, privacy, and policy readiness',color:'blue',responsibilities:['Triage saved security, privacy, access, backup, and policy tasks','Highlight overdue, high-priority, and owner-approval items','Separate task-board evidence from checks that still need direct verification','Prepare a safe owner review checklist without changing permissions or settings'],assignment:'Security, privacy, and policy tasks'}
];

const botPortraitStyle=index=>({backgroundImage:"url('/business-command-center/images/bot-squad-portraits.svg')",backgroundSize:'300% 300%',backgroundPosition:`${(index%3)*50}% ${Math.floor((index%9)/3)*50}%`});
const today=()=>new Date().toISOString().slice(0,10);
const isOpen=t=>t.status!=='Done';
const priorityRank=t=>({high:0,medium:1,low:2}[String(t.priority||'').toLowerCase()]??3);
const dueLabel=t=>t.due_date||'No due date';
const includes=(t,re)=>re.test([t.title,t.category,t.notes].filter(Boolean).join(' '));

export default function BotTeam({tasks=[],logs=[],userId,onOpenTasks,onAddLog,onApplyAssignments}){
 const [selectedBot,setSelectedBot]=useState(null);
 const [report,setReport]=useState(null);
 const [draft,setDraft]=useState('');
 const [draftRecipient,setDraftRecipient]=useState('');
 const [draftPurpose,setDraftPurpose]=useState('Introduce Integrity Rising and invite a conversation');
 const [message,setMessage]=useState('');
 const [posterAvailable,setPosterAvailable]=useState(true);
 const [voiceMessage,setVoiceMessage]=useState('');
 const [recentJobs,setRecentJobs]=useState([]);
 const [proposals,setProposals]=useState([]);
 const [proposalBusy,setProposalBusy]=useState(false);
 const [jobBusy,setJobBusy]=useState(false);
 const [executionStopped,setExecutionStopped]=useState(false);
 const [executionControlReady,setExecutionControlReady]=useState(false);
 const [executionStopBusy,setExecutionStopBusy]=useState(false);
 useEffect(()=>{if(!userId){setExecutionControlReady(false);return;}let active=true;supabase.functions.invoke('bot-execution-control',{body:{action:'status'}}).then(({data,error})=>{if(!active)return;if(error||!data?.control){setExecutionControlReady(false);setMessage('Emergency Stop status is unavailable. Server-side execution remains protected by database controls.');return;}setExecutionStopped(!!data.control.is_stopped);setExecutionControlReady(true);});return()=>{active=false;};},[userId]);
 const changeExecutionStop=async()=>{if(!userId||executionStopBusy)return;setExecutionStopBusy(true);const action=executionStopped?'resume':'stop';try{const {data,error}=await supabase.functions.invoke('bot-execution-control',{body:{action,reason:action==='stop'?'Owner activated the Business Command Center Emergency Stop.':null}});if(error||!data?.ok||!data?.control)throw new Error(data?.error||error?.message||'The execution control could not be saved.');setExecutionStopped(!!data.control.is_stopped);setExecutionControlReady(true);setMessage(action==='stop'?'Emergency Stop is active. Bot execution is blocked server-side.':'Emergency Stop released. Owner-approved execution may resume.');}catch(error){setMessage(String(error?.message||'Emergency Stop update failed.'));}finally{setExecutionStopBusy(false);}};

 useEffect(()=>{if(!userId)return;let active=true;supabase.from('bot_jobs').select('id,bot_name,title,status,result,error,created_at,completed_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(12).then(({data,error})=>{if(active&&!error)setRecentJobs(data||[]);});return()=>{active=false;};},[userId]);
 const refreshProposals=async()=>{if(!userId)return;const {data,error}=await supabase.from('bot_proposals').select('id,requesting_bot,action_type,title,explanation,risk_level,target_task_id,status,expires_at,decided_at,decision_reason,job_id,created_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(20);if(!error)setProposals(data||[]);};
 useEffect(()=>{refreshProposals();},[userId]);
 const approveProposal=async proposal=>{if(!userId||proposalBusy)return;setProposalBusy(true);try{const {error}=await supabase.from('bot_proposals').update({status:'approved',decided_at:new Date().toISOString(),decided_by:userId,decision_reason:'Approved by owner in Bot Team workspace.'}).eq('id',proposal.id).eq('user_id',userId).eq('status','pending');if(error)throw error;setMessage('Proposal approved. The assignment job is queued, but the task is not assigned until you choose Execute.');await refreshProposals();}catch(error){setMessage('Approval was not saved: '+String(error?.message||error));}finally{setProposalBusy(false);}};
 const rejectProposal=async proposal=>{if(!userId||proposalBusy)return;setProposalBusy(true);try{const {error}=await supabase.from('bot_proposals').update({status:'rejected',decided_at:new Date().toISOString(),decided_by:userId,decision_reason:'Rejected by owner in Bot Team workspace.'}).eq('id',proposal.id).eq('user_id',userId).eq('status','pending');if(error)throw error;setMessage('Proposal rejected. No assignment was made.');await refreshProposals();}catch(error){setMessage('Rejection was not saved: '+String(error?.message||error));}finally{setProposalBusy(false);}};
 const executeProposal=async proposal=>{if(!userId||proposalBusy||executionStopped)return;setProposalBusy(true);setMessage('Executing the approved assignment…');try{const {data,error}=await supabase.functions.invoke('bot-proposal-execute',{body:{proposal_id:proposal.id}});if(error||data?.error)throw new Error(data?.error||error?.message||'Execution could not complete.');setMessage('Approved assignment executed. '+(data?.result?.assigned_to||'The task assignment was saved')+'.');await refreshProposals();const {data:jobs}=await supabase.from('bot_jobs').select('id,bot_name,title,status,result,error,created_at,completed_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(12);setRecentJobs(jobs||[]);}catch(error){setMessage('Execution did not complete: '+String(error?.message||error)+'. The approved proposal remains available for review.');await refreshProposals();}finally{setProposalBusy(false);}};
 useEffect(()=>()=>{if('speechSynthesis' in window)window.speechSynthesis.cancel();},[selectedBot]);
 const open=tasks.filter(isOpen);
 const done=tasks.filter(t=>t.status==='Done');
 const overdue=open.filter(t=>t.due_date&&t.due_date<today());
 const wins=logs.filter(l=>String(l.text||'').includes('🏆')).slice(0,8);
 const assigned=tasks.filter(t=>t.assigned_to).length;
 const unassigned=open.filter(t=>!t.assigned_to).length;
 const approvalNeeded=open.filter(t=>t.approval_required).length;

 const getAssigned=bot=>{
   const explicit=tasks.filter(t=>t.assigned_to===bot.name);
   if(explicit.length)return explicit;
   if(bot.name==='Boss Bot'||bot.name==='Program Manager Bot')return tasks.filter(t=>bot.name==='Boss Bot'||includes(t,/app|software|code|github|supabase|deploy|bug|test|release/i));
   if(bot.name==='Tasky')return open;
   if(bot.name==='Deadline Bot')return tasks;
   if(bot.name==='Doc Bot')return tasks.filter(t=>includes(t,/document|media|file|drive|book|publish|workbook|pdf/i));
   if(bot.name==='Scout')return tasks.filter(t=>includes(t,/research|resource|marketing|funding|prospect|partner|opportunity/i));
   if(bot.name==='Brainy')return tasks;
   if(bot.name==='Maily')return tasks.filter(t=>includes(t,/email|gmail|outreach|customer/i));
   if(bot.name==='Build Secretary')return tasks.filter(t=>includes(t,/build|meeting|agenda|minutes|decision|action item|follow.?up|status report|milestone|release|launch|documentation/i));
   if(bot.name==='Secretary Bot')return tasks;
   if(bot.name==='Security & Policy Monitor')return tasks.filter(t=>includes(t,/security|privacy|permission|access control|authentication|auth|secret|credential|backup|recovery|policy|terms|compliance|row.level security|rls|database isolation/i));
   return done;
 };

 const buildReport=bot=>{
   const relevant=getAssigned(bot);
   const botOpen=relevant.filter(isOpen);
   const botDone=relevant.filter(t=>t.status==='Done');
   const missingDue=botOpen.filter(t=>!t.due_date);
   const missingOwner=botOpen.filter(t=>!t.assigned_to);
   let lines=[];
   switch(bot.name){
    case 'Secretary Bot': {
      const verified=tasks.filter(t=>t.status==='Done'&&t.completed_at);
      const needsReview=tasks.filter(t=>t.status==='Done'&&!t.completed_at);
      const lastSeven=Date.now()-7*24*60*60*1000;
      const weekly=verified.filter(t=>Date.parse(t.completed_at)>=lastSeven);
      lines=['SECRETARY BOT · VERIFIED ADMINISTRATIVE REPORT',`Verified completed tasks on record: ${verified.length}`,`Verified completions in the last 7 days: ${weekly.length}`,`Marked Done but missing completion timestamp: ${needsReview.length}`,`Open work: ${open.length} · Overdue: ${overdue.length} · Owner approvals: ${approvalNeeded}`,'Verified recent completions:',...(weekly.length?weekly.slice(0,8).map(t=>`• ${t.title} — ${t.category||'General'} · ${t.assigned_to||'No assignee'} · ${t.completed_at}`):['No verified completions in the last 7 days.']),'Verification queue:',...(needsReview.length?needsReview.slice(0,8).map(t=>`• ${t.title} — completion date needs owner verification`):['No missing completion timestamps found.']),'This report uses saved task records only. It does not invent completion dates, evidence, approvals, or deliverables.'];break;
    }
    case 'Boss Bot': {
      const top=[...open].sort((a,b)=>priorityRank(a)-priorityRank(b)||(a.due_date||'9999').localeCompare(b.due_date||'9999')).slice(0,3);
      lines=['OWNER BRIEFING',`Open tasks: ${open.length} · Completed: ${done.length} · Overdue: ${overdue.length}`,`Owner approvals flagged: ${approvalNeeded} · Unassigned open tasks: ${unassigned}`,'Top priorities:',...(top.length?top.map((t,i)=>`${i+1}. ${t.title} — ${t.priority||'normal'} · ${dueLabel(t)}`):['No open tasks right now.']),'Recommended owner action: review the highest-priority item and confirm its next step.'];break;
    }
    case 'Tasky': {
      const queue=[...open].sort((a,b)=>priorityRank(a)-priorityRank(b)).slice(0,5);
      lines=['TASK BOARD CHECK',`Open tasks: ${open.length} · Unassigned: ${unassigned}`,`Open tasks without due dates: ${missingDue.length}`,'Suggested work queue:',...(queue.length?queue.map((t,i)=>`${i+1}. ${t.title} — ${t.status} · ${t.priority||'normal'}`):['Nothing waiting in the queue.']),'Next step: assign an owner and due date to the most important unassigned task.'];break;
    }
    case 'Deadline Bot': {
      const upcoming=open.filter(t=>t.due_date&&t.due_date>=today()).sort((a,b)=>a.due_date.localeCompare(b.due_date)).slice(0,5);
      lines=['DEADLINE SCAN',`Overdue: ${overdue.length} · Upcoming dated tasks: ${upcoming.length} · Open tasks missing due dates: ${open.filter(t=>!t.due_date).length}`,'Scope: all open tasks on the Task Board.','Overdue:',...(overdue.length?overdue.map(t=>`${t.title} — due ${t.due_date}`):['None.']),'Coming up:',...(upcoming.length?upcoming.map(t=>`${t.title} — ${t.due_date}`):['No upcoming dated tasks.'])];break;
    }
    case 'Doc Bot': {
      const docs=tasks.filter(t=>includes(t,/document|media|file|drive|book|publish|workbook|pdf/i));
      lines=['DOCUMENT ORGANIZATION CHECK',`Related tasks found: ${docs.length} · Open: ${docs.filter(isOpen).length}`,'Suggested folder structure:','1. Business Plans & Policies','2. Books & Publishing','3. Academy Courses & Workbooks','4. Marketing & Brand Assets','5. Finance & Administration','6. Completed & Archived','No files were moved, renamed, shared, or deleted.'];break;
    }
    case 'Scout': {
      const research=tasks.filter(t=>includes(t,/research|resource|marketing|funding|prospect|partner|opportunity/i));
      lines=['RESEARCH QUEUE PREPARED',`Related tasks: ${research.length} · Open: ${research.filter(isOpen).length}`,'For each research task, collect:','• Source name and direct link','• Date checked and key finding','• Price or free-plan limits, if relevant','• Why it may help Integrity Rising','• Recommended next step','This test prepares the research plan; it has not fetched or verified external sources.'];break;
    }
    case 'Brainy': {
      const categories=[...new Set(tasks.map(t=>t.category||'General'))];
      const summary=categories.map(c=>`${c}: ${tasks.filter(t=>(t.category||'General')===c&&isOpen(t)).length} open`);
      lines=['WORKSPACE ANALYSIS',`Total tasks: ${tasks.length} · Open: ${open.length} · Completed: ${done.length}`,`Open tasks missing an owner: ${open.filter(t=>!t.assigned_to).length} · Missing a due date: ${open.filter(t=>!t.due_date).length}`,'Scope: all open tasks on the Task Board.','Open work by project:',...(summary.length?summary:['No project categories yet.']),'Recommendation: resolve overdue and unassigned high-priority tasks before adding more projects.','This analysis uses only saved task-board data; it is not market or competitor research.'];break;
    }
    case 'Maily': {
      lines=['EMAIL DRAFT WORKSPACE','Use the draft builder below to prepare an editable message.','Safety: this workspace does not connect to Gmail and cannot send email. Every future send action must require your approval.'];break;
    }
    case 'Cheer Bot': {
      lines=['WALL OF WINS',`Completed tasks: ${done.length} · Recorded celebrations: ${wins.length}`,'Recent wins:',...(wins.length?wins.slice(0,5).map(w=>String(w.text).replace(/^🏆\s*/,'')):['Your next completed task will add a celebration.']),'You are making progress one step at a time. Keep rising!'];break;
    }
    case 'Program Manager Bot': {
      // Coordinator scope is software/app delivery only. Boss Bot remains the
      // general business assignment coordinator; this report never writes data.
      const software=tasks.filter(t=>includes(t,/app|software|code|github|supabase|deploy|bug|test|release|edge function|workflow|security checklist/i));
      const softwareOpen=software.filter(isOpen);
      const highPriority=softwareOpen.filter(t=>String(t.priority||'').toLowerCase()==='high');
      const missingDates=softwareOpen.filter(t=>!t.due_date);
      const missingOwners=softwareOpen.filter(t=>!t.assigned_to);
      const approval=softwareOpen.filter(t=>t.approval_required);
      const classify=t=>{
        const value=[t.title,t.category,t.notes].filter(Boolean).join(' ').toLowerCase();
        if(/security|privacy|permission|auth|authentication|secret|credential|policy|schema|database access/.test(value))return 'Security & owner decisions';
        if(/supabase|database|edge function|api|backend|integration|workflow/.test(value))return 'Backend & integrations';
        if(/bug|test|testing|qa|quality|verify|verification/.test(value))return 'Testing & verification';
        if(/deploy|deployment|release|launch|publish|production/.test(value))return 'Release readiness';
        if(/design|layout|navigation|mobile|interface|frontend|page|screen/.test(value))return 'Frontend & experience';
        return 'Planning & coordination';
      };
      const lanes=['Security & owner decisions','Backend & integrations','Frontend & experience','Testing & verification','Release readiness','Planning & coordination'];
      const laneLines=lanes.map(lane=>{
        const items=softwareOpen.filter(t=>classify(t)===lane);
        return `• ${lane}: ${items.length} open${items.length?' — '+items.slice(0,2).map(t=>t.title).join('; '):''}`;
      });
      const queue=[...softwareOpen].sort((a,b)=>priorityRank(a)-priorityRank(b)||(a.due_date||'9999').localeCompare(b.due_date||'9999')).slice(0,6);
      lines=[
        'PROGRAM MANAGER — SOFTWARE DELIVERY COORDINATION',
        `Scope: software, app, website, integrations, testing, and release-related tasks only.`,
        `Related tasks: ${software.length} · Open: ${softwareOpen.length} · Completed: ${software.length-softwareOpen.length}`,
        `Risk indicators: ${highPriority.length} high priority · ${missingDates.length} missing due dates · ${missingOwners.length} missing owners · ${approval.length} flagged for owner approval`,
        'WORKSTREAM HEALTH:',
        ...laneLines,
        'RECOMMENDED BOT HANDOFFS:',
        '• Boss Bot: coordinate general task ownership and priorities; existing assignments stay unchanged unless the owner approves.',
        '• Deadline Bot: review missing dates, overdue items, and milestone timing.',
        '• Brainy: compare workload and identify planning gaps using saved task data.',
        '• Scout: gather source-backed research for unresolved technical or tool choices; label unverified ideas.',
        '• Doc Bot / Build Secretary: organize technical notes, release records, decisions, and follow-ups.',
        '• Owner: review security, privacy, authentication, permissions, database/schema, secrets, spending, and production-release decisions.',
        'NEXT SOFTWARE QUEUE:',
        ...(queue.length?queue.map((t,i)=>`${i+1}. ${t.title} — ${t.priority||'normal'} priority · ${t.assigned_to||'No owner'} · ${dueLabel(t)}`):['No open software-related tasks found.']),
        'RELEASE GATE:',
        '• Automated build/checks pass and the exact commit is identified.',
        '• The owner verifies the live user-facing behavior.',
        '• Security, data, and permission changes receive explicit owner review.',
        '• Deployment status and rollback/known limitations are recorded.',
        'BOUNDARIES: This is a read-only coordination report. It does not assign work, edit code, change data or permissions, contact bots, spend money, or deploy.'
      ];
      break;
    }
    case 'Security & Policy Monitor': {
      const securityTasks=tasks.filter(t=>includes(t,/security|privacy|permission|access control|authentication|auth|secret|credential|backup|recovery|policy|terms|compliance|row.level security|rls|database isolation/i));
      const securityOpen=securityTasks.filter(isOpen);
      const securityDone=securityTasks.filter(t=>t.status==='Done');
      const overdueSecurity=securityOpen.filter(t=>t.due_date&&t.due_date<today());
      const ownerReview=securityOpen.filter(t=>t.approval_required);
      const highRisk=securityOpen.filter(t=>String(t.priority||'').toLowerCase()==='high');
      const checklist=[
        '• Authentication, sign-in, account recovery, and session handling — verify directly in the deployed app.',
        '• Database Row Level Security and user-to-user isolation — inspect policies and test with separate accounts.',
        '• Storage privacy and file access — verify bucket policies and signed/public URL behavior.',
        '• Secrets and API credentials — inspect server-side configuration; never paste secret values into chat or task notes.',
        '• Backups and recovery — confirm backup schedule, retention, and a tested restore procedure.',
        '• Privacy notice, terms, support contacts, and data-retention practices — owner review required.',
        '• Bot permissions and approval gates — confirm bots cannot independently change access, publish, spend, or deploy.'
      ];
      lines=[
        'SECURITY & POLICY MONITOR — READ-ONLY REVIEW',
        `Matching saved tasks: ${securityTasks.length} · Open: ${securityOpen.length} · Marked Done: ${securityDone.length}`,
        `Overdue: ${overdueSecurity.length} · High priority: ${highRisk.length} · Owner approval flagged: ${ownerReview.length}`,
        'TASK-BOARD FINDINGS:',
        ...(securityTasks.length?securityTasks.slice(0,10).map(t=>`• ${t.title} — ${t.status} · ${t.priority||'normal'} priority · ${t.assigned_to||'No owner'} · ${dueLabel(t)}`):['No matching security or policy tasks were found in the saved task board.']),
        'OWNER REVIEW QUEUE:',
        ...(ownerReview.length?ownerReview.map(t=>`• ${t.title} — owner approval is flagged`):['No matching open task is currently flagged for approval.']),
        'DIRECT VERIFICATION CHECKLIST:',
        ...checklist,
        'IMPORTANT LIMITATION: This report reads saved task records only. It has NOT inspected live Supabase policies, authentication settings, storage rules, backups, deployed code, legal compliance, or secret exposure. A task marked Done is not proof that a control passed.',
        'SAFETY BOUNDARY: Read-only recommendations only. No permissions, policies, secrets, database records, settings, or deployments are changed.'
      ];
      break;
    }
    case 'Build Secretary': {
      const buildTasks=tasks.filter(t=>includes(t,/build|meeting|agenda|minutes|decision|action item|follow.?up|status report|milestone|release|launch|documentation/i));
      const buildOpen=buildTasks.filter(isOpen);
      const undated=buildOpen.filter(t=>!t.due_date);
      const unassignedBuild=buildOpen.filter(t=>!t.assigned_to);
      const next=[...buildOpen].sort((a,b)=>priorityRank(a)-priorityRank(b)||(a.due_date||'9999').localeCompare(b.due_date||'9999')).slice(0,5);
      lines=['BUILD SECRETARY — DAILY ORGANIZATION',`Build-related records: ${buildTasks.length} · Open action items: ${buildOpen.length} · Completed: ${buildTasks.length-buildOpen.length}`,`Missing due dates: ${undated.length} · Missing owners: ${unassignedBuild.length}`,'Priority follow-ups:',...(next.length?next.map((t,i)=>`${i+1}. ${t.title} — ${t.priority||'normal'} · ${t.assigned_to||'Owner not assigned'} · ${dueLabel(t)}`):['No matching open build action items found.']),'Secretary checklist:','• Record meeting date, attendees, decisions, and unresolved questions.','• Convert each approved decision into an action item with an owner and due date.','• Prepare follow-up reminders for the owner to review.','• Keep build notes and status summaries organized.','This workspace reads saved task data and prepares records only. It does not send messages or change tasks.'];break;
    }
   }
   return lines.join('\n');
 };

 const getBossRecommendations=()=>open.filter(task=>!task.assigned_to).map(task=>{
  const text=[task.title,task.category,task.notes].filter(Boolean).join(' ').toLowerCase();
  const sensitive=/(security|privacy|permission|auth|authentication|database|schema|billing|payment|spend|purchase|monetization|financial|finance|income|expense|fundrais|donation|grant|revenue|email|outreach|communication|send|publish|publishing|deployment|deploy|legal|policy|lulu)/i.test(text);
  if(task.approval_required||sensitive)return {task,bot:null,blocked:true,reason:task.approval_required?'Owner approval is already required.':'Sensitive or high-impact work stays with the owner for review.'};
  let suggestedBot='Tasky',reason='Routine coordination and follow-up work.';
  if(/wellness app|software|github|supabase|code|bug|test|release|website|navigation|mobile app/.test(text)){suggestedBot='Program Manager Bot';reason='Software, app, website, or testing work fits development coordination.';}
  else if(/book|document|file|workbook|course catalog|academy|publishing workspace/.test(text)){suggestedBot='Doc Bot';reason='Document organization and course-material work fit Doc Bot.';}
  else if(/research|resource|prospect|competitor|funding|partner|opportunity/.test(text)){suggestedBot='Scout';reason='Research and opportunity discovery fit Scout.';}
  else if(/social|marketing|content calendar|campaign|merch|storefront/.test(text)){suggestedBot='Tasky';reason='Routine marketing and storefront coordination; publishing remains owner-reviewed.';}
  return {task,bot:suggestedBot,blocked:false,reason};
 });
 const bossRecommendations=selectedBot?.name==='Boss Bot'?getBossRecommendations():[];
 const eligibleBossRecommendations=bossRecommendations.filter(item=>!item.blocked&&item.bot);
 const applySafeAssignments=async()=>{if(!onApplyAssignments||!eligibleBossRecommendations.length)return;setMessage('Boss Bot is saving eligible routine assignments…');const results=await onApplyAssignments(eligibleBossRecommendations);const succeeded=results.filter(item=>item.ok).length;const failed=results.length-succeeded;setMessage(succeeded+' routine assignment proposal(s) submitted for your approval.'+(failed?' '+failed+' proposal(s) could not be submitted.':''));};
 const runBot=async bot=>{
   if(executionStopped){setMessage('Emergency Stop is active. Bot jobs cannot be started.');return;}

   if(!userId){setMessage('Sign in before running and saving bot jobs.');return;}
   setJobBusy(true);setMessage(`${bot.name} is starting its workspace job…`);
   let jobId=null;
   try{
     const title=`${bot.name} — workspace review`;
     const {data:job,error:createError}=await supabase.from('bot_jobs').insert({user_id:userId,bot_name:bot.name,title,instructions:`Run the ${bot.name} rule-based workspace review against the owner's currently loaded task and activity data. Do not change tasks, permissions, files, send messages, or spend money.`,status:'queued',priority:'medium'}).select('id').single();
     if(createError)throw createError;
     jobId=job.id;
     const {error:startError}=await supabase.from('bot_jobs').update({status:'working',started_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',jobId).eq('user_id',userId);
     if(startError)throw startError;
     const resultText=buildReport(bot);
     const {error:finishError}=await supabase.from('bot_jobs').update({status:'completed',result:resultText,completed_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',jobId).eq('user_id',userId);
     if(finishError)throw finishError;
     setReport({name:bot.name,text:resultText,at:new Date().toLocaleString()});
     setMessage(`${bot.name} completed its workspace review and saved the result to Bot Job Center.`);
     if(onAddLog)await onAddLog(`🤖 ${bot.name} completed a saved workspace review — ${resultText.split('\n')[1]||'Report prepared.'}`);
     const {data}=await supabase.from('bot_jobs').select('id,bot_name,title,status,result,error,created_at,completed_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(12);
     setRecentJobs(data||[]);
   }catch(error){
     const detail=String(error?.message||'Unknown save error').slice(0,1000);
     if(jobId)await supabase.from('bot_jobs').update({status:'failed',error:detail,updated_at:new Date().toISOString()}).eq('id',jobId).eq('user_id',userId);
     setMessage(`${bot.name} could not save or finish the job: ${detail}`);
   }finally{setJobBusy(false);}
 };
 const speakBot=()=>{
   const spoken=report?.name===selectedBot?.name?report.text:`Hello! I’m ${selectedBot?.name}. ${selectedBot?.description||'I am ready to help.'}`;
   if(!('speechSynthesis' in window)){setVoiceMessage('Voice is not available in this browser.');return;}
   window.speechSynthesis.cancel();
   const utterance=new SpeechSynthesisUtterance(spoken);
   utterance.rate=0.96; utterance.pitch=1.08;
   utterance.onend=()=>setVoiceMessage('Finished speaking.');
   utterance.onerror=()=>setVoiceMessage('Voice playback could not finish.');
   window.speechSynthesis.speak(utterance);
   setVoiceMessage('Speaking…');
 };
 const stopBotVoice=()=>{if('speechSynthesis' in window)window.speechSynthesis.cancel();setVoiceMessage('Voice stopped.');};
 const makeDraft=()=>{
   const recipient=draftRecipient.trim()||'there';
   const body=`Subject: A quick introduction to Integrity Rising\n\nHello ${recipient},\n\nI’m reaching out to introduce Integrity Rising, a community and learning platform focused on personal growth, accountability, leadership, and helping people move forward with purpose.\n\n${draftPurpose.trim()||'I would love to connect and explore whether there may be a helpful opportunity to work together.'}\n\nIf this sounds relevant, I’d be glad to share more information or learn about your work.\n\nThank you,\nChristina\nIntegrity Rising\nUnited by Truth, Driven by Purpose`;
   setDraft(body);setMessage('Maily prepared an editable draft. Nothing was sent.');
 };
 const copyDraft=async()=>{
   try{await navigator.clipboard.writeText(draft);setMessage('Draft copied. It has not been sent.')}
   catch{setMessage('Copy is unavailable in this browser. Select the draft text to copy it.')}
 };

 return <div className="bot-team">
  <section className="bot-welcome"><div className="bot-crown">👑</div><div><p className="bot-kicker">YOUR FRIENDLY AI MANAGEMENT TEAM</p><h2>Meet the Bot Squad!</h2><p>Run a test in each workspace and see what your helpers can do with saved business data.</p></div><div className="boss-message"><strong>Boss Bot says:</strong><br/>“Let's turn the plan into progress—one verified step at a time!”</div></section>
  <section className="bot-execution-stop" style={{border:'2px solid #b08b43',borderRadius:14,padding:16,margin:'16px 0',background:'#f8f6ef',color:'#183b3b'}}>
   <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}>
    <div><p className="bot-kicker" style={{margin:'0 0 4px'}}>OWNER CONTROL</p><h3 style={{margin:'0 0 4px'}}>🛑 Bot Execution Emergency Stop</h3><p style={{margin:0}}>{!executionControlReady?'Checking the server control…':executionStopped?'STOPPED — new bot jobs and task assignments are blocked.':'RUNNING — approved bot actions may proceed through their safeguards.'}</p></div>
    <button type="button" className="gold" disabled={!executionControlReady||executionStopBusy||!userId} onClick={changeExecutionStop} style={{minWidth:150}}>{executionStopBusy?'Saving…':executionStopped?'Resume Bot Execution':'STOP ALL BOT EXECUTION'}</button>
   </div>
   <small style={{display:'block',marginTop:8}}>This control is owner-authenticated and enforced by the database. It does not delete jobs or change task records.</small>
  </section>
  <section className="bot-original-art" aria-label="Original Integrity Rising AI Bot Team artwork">
   {posterAvailable&&<img src="/business-command-center/images/bot-squad-portraits.svg" alt="Integrity Rising AI Bot Squad: individual teal and gold robot portraits" onError={()=>setPosterAvailable(false)}/>}
   {!posterAvailable&&<div className="bot-art-pending"><span>🤖 ✨</span><strong>Our original AI Bot Team artwork</strong><p>The exact team poster will appear here when its image file is added to the app assets. All current bot workspaces remain available.</p></div>}
  </section>
  <section className="bot-proposal-panel" style={{border:'1px solid #c6b58b',borderRadius:14,padding:16,margin:'16px 0',background:'#fffdf7',color:'#183b3b'}}>
   <div className="bot-section-heading"><div><p className="bot-kicker">OWNER APPROVAL QUEUE</p><h2>Bot Assignment Proposals</h2></div><span className="bot-status">{proposals.filter(p=>p.status==='pending').length} pending</span></div>
   <p>Review each request before it becomes an execution job. Approving queues the job; execution requires a separate click. Emergency Stop remains active.</p>
   {proposals.length?<div className="bot-assigned-list">{proposals.map(proposal=><article key={proposal.id} style={{padding:'12px 0',borderBottom:'1px solid #e8e0cf'}}>
    <div style={{display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}><strong>{proposal.title}</strong><small>{proposal.status.toUpperCase()} · {new Date(proposal.created_at).toLocaleString()}</small></div>
    <p style={{margin:'6px 0'}}>{proposal.explanation}</p>
    <small>Requested by {proposal.requesting_bot} · {proposal.action_type} · Risk: {proposal.risk_level}</small>
    {proposal.status==='pending'&&<div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:10}}><button type="button" className="gold" disabled={proposalBusy} onClick={()=>approveProposal(proposal)}>{proposalBusy?'Saving…':'Approve proposal'}</button><button type="button" disabled={proposalBusy} onClick={()=>rejectProposal(proposal)}>Reject</button></div>}
    {proposal.status==='approved'&&<div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',marginTop:10}}><span>Approved · {proposal.job_id?'Job queued':'Waiting for job record'}</span><button type="button" className="gold" disabled={proposalBusy||executionStopped||!executionControlReady||!proposal.job_id} onClick={()=>executeProposal(proposal)}>{proposalBusy?'Working…':'Execute approved assignment'}</button></div>}
    {['rejected','executed','failed','expired','cancelled'].includes(proposal.status)&&<small>Decision/result: {proposal.status}{proposal.decision_reason?' · '+proposal.decision_reason:''}</small>}
   </article>)}</div>:<p className="bot-no-assignments">No assignment proposals yet. Boss Bot can submit one for owner review.</p>}
  </section>
  <div className="bot-summary"><div><small>Open tasks</small><strong>{open.length}</strong></div><div><small>Completed</small><strong>{done.length}</strong></div><div><small>Overdue</small><strong>{overdue.length}</strong></div><div><small>Celebrated wins</small><strong>{wins.length}</strong></div><div><small>Assigned</small><strong>{assigned}</strong></div><div><small>Unassigned open</small><strong>{unassigned}</strong></div><div><small>Approval flagged</small><strong>{approvalNeeded}</strong></div></div>
  <div className="bot-section-heading"><div><p className="bot-kicker">THE CREW</p><h2>Meet your assistants</h2></div><span className="bot-status">{bots.length} testable workspaces · MVP mode</span></div>
  <div className="bot-grid">{bots.map((bot,i)=><button type="button" className={'bot-card '+bot.color+' bot-card-button'} key={bot.name} onClick={()=>{setSelectedBot(bot);setReport(null);setMessage('')}} aria-label={'Open '+bot.name+' workspace'}>
   <div className="bot-card-top"><div className="bot-avatar bot-avatar-art" style={botPortraitStyle(i)} aria-hidden="true" /><span className="bot-number">BOT {String(i+1).padStart(2,'0')}</span></div><h3>{bot.name}</h3><strong className="bot-role">{bot.role}</strong><p>{bot.description}</p><div className="bot-focus"><span>FOCUS</span>{bot.focus}</div><span className="bot-state">Testable workspace</span><span className="bot-open-hint">Open & run test →</span>
  </button>)}</div>
  <section className="bot-wall"><div className="bot-section-heading"><div><p className="bot-kicker">EVERY STEP COUNTS</p><h2>🏆 Wall of Accomplishments</h2></div><button className="gold" onClick={onOpenTasks}>View tasks</button></div><p className="bot-wall-intro">We celebrate progress, not perfection. Every recorded win deserves recognition.</p>{wins.length?<div className="bot-wins">{wins.map((w,i)=><article key={w.id||i}><span>🏅</span><div><strong>{String(w.text).replace(/^🏆\s*/,'')}</strong><small>{w.date||'Achievement recorded'}</small></div></article>)}</div>:<div className="bot-empty"><span>✨</span><strong>Your first celebration is waiting!</strong><p>Complete a task and Cheer Bot will add your win here.</p></div>}</section>
  <p className="bot-footnote">Important: these are testable, rule-based assistant workspaces using your saved task and activity data—not independent background AI agents yet. Scout prepares research checklists but does not fetch sources in this version. Maily creates drafts but cannot send. Doc Bot does not move files. Program Manager Bot does not edit code or deploy. Paid services and higher-risk actions remain behind owner approval.</p>
  {selectedBot&&<div className="bot-workspace-shade" role="presentation" onClick={()=>setSelectedBot(null)}><section className="bot-workspace" role="dialog" aria-modal="true" aria-labelledby="bot-workspace-title" onClick={e=>e.stopPropagation()}>
   <div className="bot-workspace-heading"><div className="bot-avatar bot-avatar-art" style={botPortraitStyle(bots.findIndex(bot=>bot.name===selectedBot.name))} aria-hidden="true" /><div><p className="bot-kicker">ASSISTANT WORKSPACE</p><h2 id="bot-workspace-title">{selectedBot.name}</h2><strong>{selectedBot.role}</strong></div><button type="button" className="bot-close" onClick={()=>setSelectedBot(null)} aria-label="Close workspace">×</button></div>
   <p className="bot-workspace-description">{selectedBot.description}</p>
   <div className="bot-workspace-stats"><div><small>Related tasks</small><strong>{getAssigned(selectedBot).length}</strong></div><div><small>Open tasks</small><strong>{getAssigned(selectedBot).filter(isOpen).length}</strong></div><div><small>Completed</small><strong>{getAssigned(selectedBot).filter(t=>t.status==='Done').length}</strong></div></div>
   <h3>Responsibilities</h3><ul>{selectedBot.responsibilities.map(item=><li key={item}>{item}</li>)}</ul>
   <div className="bot-job-history"><h3>Bot Job Center</h3><p>Saved execution records for your assistants. A completed status means this rule-based workspace review ran and its report was saved; it does not mean outside actions were taken.</p>{recentJobs.length?<div className="bot-assigned-list">{recentJobs.slice(0,6).map(job=><article key={job.id}><span><strong>{job.bot_name}</strong> — {job.title}</span><small>{job.status.replace('_',' ')} · {new Date(job.created_at).toLocaleString()}</small></article>)}</div>:<p className="bot-no-assignments">No saved bot jobs yet. Run a workspace test to create the first record.</p>}</div>
   <BotChat userId={userId} bot={selectedBot} tasks={tasks} bots={bots}/>
   <h3>Current assignments</h3><p className="bot-assignment-label">{selectedBot.assignment}</p>
   {getAssigned(selectedBot).length?<div className="bot-assigned-list">{getAssigned(selectedBot).slice(0,6).map(task=><article key={task.id}><span>{task.title}</span><small>{task.status} · {task.priority||'normal'} priority</small></article>)}</div>:<p className="bot-no-assignments">No matching tasks yet. Run a workspace check to see general recommendations.</p>}
   {selectedBot.name==='Boss Bot'&&<section className="boss-assignment-panel">
    <div className="boss-assignment-heading"><div><p className="bot-kicker">ASSIGNMENT COORDINATION</p><h3>Boss Bot's task recommendations</h3><p>Review suggested helpers for open, unassigned work. Submitting a request does not assign the task; Christina must approve it first.</p></div><span className="boss-assignment-count">{eligibleBossRecommendations.length} eligible</span></div>
    <div className="boss-assignment-guardrail"><strong>Owner approval stays in control.</strong> Tasks already flagged for approval and sensitive work (security, privacy, permissions, database/schema, spending, external messages, publishing, or deployment) are held for your decision.</div>
    {bossRecommendations.length?<div className="boss-recommendation-list">{bossRecommendations.map(item=><article className="boss-recommendation" key={item.task.id}><div className="boss-recommendation-main"><strong>{item.task.title}</strong><small>{item.task.category||'General'} · {item.task.priority||'normal'} priority{item.task.due_date?' · Due '+item.task.due_date:''}</small><p>{item.blocked?'🔒 Owner review required — '+item.reason:'Suggested: '+item.bot+' — '+item.reason}</p></div>{!item.blocked&&<button type="button" className="gold" disabled={!onApplyAssignments||executionStopped} onClick={async()=>{setMessage('Saving assignment…');const result=await onApplyAssignments([item]);setMessage(result.some(x=>x.ok)?item.task.title+' proposal submitted for owner approval. The task is not assigned yet.':'No proposal was submitted. '+(result[0]?.error||''));}} >Request approval</button>}</article>)}</div>:<p className="bot-no-assignments">No unassigned open tasks need a recommendation. 🎉</p>}
    {eligibleBossRecommendations.length>1&&<button type="button" className="gold boss-assign-all" disabled={!onApplyAssignments||executionStopped} onClick={applySafeAssignments}>Submit {eligibleBossRecommendations.length} proposals for approval</button>}
    <small className="boss-assignment-note">Submitting creates a pending proposal only. Approval and execution are separate owner actions; no task is assigned before execution succeeds.</small>
   </section>}
   {selectedBot.name==='Maily'&&<div className="bot-test-panel"><h3>Draft a test email</h3><label>Recipient name (optional)<input value={draftRecipient} onChange={e=>setDraftRecipient(e.target.value)} placeholder="Name or organization"/></label><label>Purpose<textarea rows="2" value={draftPurpose} onChange={e=>setDraftPurpose(e.target.value)}/></label><button type="button" className="gold" onClick={makeDraft}>Create email draft</button>{draft&&<><label>Editable draft<textarea rows="12" value={draft} onChange={e=>setDraft(e.target.value)}/></label><button type="button" onClick={copyDraft}>Copy draft</button></>}</div>}
   <div className="bot-workspace-actions"><button type="button" disabled={jobBusy||executionStopped} onClick={()=>runBot(selectedBot)}>{jobBusy?'Running and saving…':'Run workspace test'}</button><button type="button" onClick={()=>{setSelectedBot(null);onOpenTasks?.()}}>Open task board</button><button type="button" className="gold" onClick={()=>setSelectedBot(null)}>Close</button></div>
   <div className="bot-voice-controls"><button type="button" onClick={speakBot}>🔊 Speak {selectedBot.name}</button><button type="button" onClick={stopBotVoice}>Stop voice</button><small aria-live="polite">{voiceMessage||'Voice plays only when you press Speak.'}</small></div>
   {report?.name===selectedBot.name&&<div className="bot-run-report"><div><strong>{selectedBot.name} report</strong><small>{report.at}</small></div><pre>{report.text}</pre></div>}
   {message&&<p className="bot-test-message" role="status">{message}</p>}
  </section></div>}
 </div>;
}
