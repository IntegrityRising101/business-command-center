import BotChat from './BotChat';
import {supabase} from '../lib/supabase';
import {useEffect,useState} from 'react';
import {BOT_NAMES} from '../lib/botRegistry';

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
].filter(bot=>BOT_NAMES.includes(bot.name));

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
 const [jobBusy,setJobBusy]=useState(false);
 const [executionStopped,setExecutionStopped]=useState(false);
 const [executionControlReady,setExecutionControlReady]=useState(false);
 const [executionStopBusy,setExecutionStopBusy]=useState(false);
 useEffect(()=>{if(!userId){setExecutionControlReady(false);setExecutionStopped(true);return;}let active=true;setExecutionControlReady(false);supabase.functions.invoke('bot-execution-control',{body:{action:'status'}}).then(({data,error})=>{if(!active)return;if(error||!data?.control){setExecutionControlReady(false);setExecutionStopped(true);setMessage('Emergency Stop status could not be verified. Bot jobs and assignments are disabled until the server status is available.');return;}setExecutionStopped(!!data.control.is_stopped);setExecutionControlReady(true);});return()=>{active=false;};},[userId]);
 const changeExecutionStop=async()=>{if(!userId||executionStopBusy)return;setExecutionStopBusy(true);const action=executionStopped?'resume':'stop';try{const {data,error}=await supabase.functions.invoke('bot-execution-control',{body:{action,reason:action==='stop'?'Owner activated the Business Command Center Emergency Stop.':null}});if(error||!data?.ok||!data?.control)throw new Error(data?.error||error?.message||'The execution control could not be saved.');setExecutionStopped(!!data.control.is_stopped);setExecutionControlReady(true);setMessage(action==='stop'?'Emergency Stop is active. Bot execution is blocked server-side.':'Emergency Stop released. Owner-approved execution may resume.');}catch(error){setMessage(String(error?.message||'Emergency Stop update failed.'));}finally{setExecutionStopBusy(false);}};

 useEffect(()=>{if(!userId)return;let active=true;supabase.from('bot_jobs').select('id,bot_name,title,status,result,error,created_at,completed_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(12).then(({data,error})=>{if(active&&!error)setRecentJobs(data||[]);});return()=>{active=false;};},[userId]);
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
      const openByPriority=[...open].sort((a,b)=>priorityRank(a)-priorityRank(b)||(a.due_date||'9999').localeCompare(b.due_date||'9999')).slice(0,8);
      const dateStamp=new Date().toISOString().slice(0,10);
      lines=[
        'SECRETARY BOT — DAILY OFFICE PACKET',
        `Prepared: ${dateStamp}`,
        '',
        '1. VERIFIED COMPLETION REGISTER',
        `Verified completed tasks on record: ${verified.length}`,
        `Verified completions in the last 7 days: ${weekly.length}`,
        ...(weekly.length?weekly.map((t,i)=>`${i+1}. ${t.title} | ${t.category||'General'} | Owner: ${t.assigned_to||'Not recorded'} | Completed: ${t.completed_at}`):['No verified completions in the last 7 days.']),
        '',
        '2. COMPLETION VERIFICATION QUEUE',
        `Done status without completion timestamp: ${needsReview.length}`,
        ...(needsReview.length?needsReview.map((t,i)=>`${i+1}. ${t.title} | Verify actual completion date and evidence with owner`):['No records awaiting completion-date verification.']),
        '',
        '3. OPEN WORK REGISTER',
        `Open: ${open.length} | Overdue: ${overdue.length} | Owner approvals: ${approvalNeeded} | Unassigned: ${unassigned}`,
        ...(openByPriority.length?openByPriority.map((t,i)=>`${i+1}. ${t.title} | ${t.priority||'Normal'} | Owner: ${t.assigned_to||'Unassigned'} | Due: ${dueLabel(t)}${t.approval_required?' | OWNER APPROVAL REQUIRED':''}`):['No open tasks.']),
        '',
        '4. OWNER FOLLOW-UP LIST',
        ...(needsReview.length?needsReview.map(t=>`• Verify completion record: ${t.title}`):[]),
        ...(overdue.length?overdue.map(t=>`• Review overdue item: ${t.title}`):[]),
        ...(approvalNeeded?open.filter(t=>t.approval_required).map(t=>`• Owner decision required: ${t.title}`):[]),
        '5. RECORD INTEGRITY NOTE',
        'Only saved task fields are reported. Missing dates are not guessed; completion is not treated as verified without a saved completion timestamp. This packet does not change task records or send messages.'
      ];break;
    }
    case 'Boss Bot': {
      const sorted=[...open].sort((a,b)=>priorityRank(a)-priorityRank(b)||(a.due_date||'9999').localeCompare(b.due_date||'9999'));
      const top=sorted.slice(0,5);
      const approvalQueue=open.filter(t=>t.approval_required);
      const unowned=open.filter(t=>!t.assigned_to);
      const missingDates=open.filter(t=>!t.due_date);
      const completedRecent=done.filter(t=>t.completed_at&&Date.parse(t.completed_at)>=Date.now()-7*24*60*60*1000);
      lines=[
        'BOSS BOT — OWNER DECISION & OPERATIONS BRIEF',
        `Prepared: ${new Date().toISOString().slice(0,10)}`,
        '',
        '1. BUSINESS SNAPSHOT',
        `Open: ${open.length} | Completed: ${done.length} | Overdue: ${overdue.length}`,
        `Completed in last 7 days (with saved timestamp): ${completedRecent.length}`,
        `Owner decisions pending: ${approvalQueue.length} | Unassigned: ${unowned.length} | Missing due dates: ${missingDates.length}`,
        '',
        '2. PRIORITY ACTION REGISTER',
        ...(top.length?top.map((t,i)=>`${i+1}. ${t.title} | ${t.priority||'Normal'} | Owner: ${t.assigned_to||'Unassigned'} | Due: ${dueLabel(t)}${t.approval_required?' | OWNER DECISION REQUIRED':''}`):['No open work currently appears on the board.']),
        '',
        '3. OWNER DECISION QUEUE',
        ...(approvalQueue.length?approvalQueue.map((t,i)=>`${i+1}. ${t.title} — review request and approve or decline before action`):['No open tasks are currently flagged for owner approval.']),
        '',
        '4. OPERATIONS GAPS',
        ...(unowned.length?unowned.slice(0,8).map(t=>`• Assign an accountable owner: ${t.title}`):['• No unassigned open tasks found.']),
        ...(missingDates.length?missingDates.slice(0,8).map(t=>`• Set a realistic due date: ${t.title}`):['• No open tasks are missing due dates.']),
        '',
        '5. RECOMMENDED OWNER SEQUENCE',
        '• Resolve any overdue high-priority work.',
        '• Review the owner decision queue before any gated action.',
        '• Confirm owners and dates for the highest-impact open tasks.',
        '• Re-run the briefing after task updates to measure progress.',
        'BOUNDARIES: This is a saved read-only owner brief. It recommends decisions but does not approve requests, assign tasks, change records, send messages, spend money, or deploy.'
      ];break;
    }
    case 'Tasky': {
      // Tasky reports on the entire board, not only tasks currently assigned to Tasky.
      // Keep these totals aligned with Deadline Bot and the dashboard.
      const boardMissingDue=open.filter(t=>!t.due_date);
      const boardMissingOwner=open.filter(t=>!t.assigned_to);
      const queue=[...open].sort((a,b)=>priorityRank(a)-priorityRank(b)||(a.due_date||'9999').localeCompare(b.due_date||'9999')).slice(0,5);
      const breakdown=queue.slice(0,3).flatMap((task,index)=>[
        `TASK ${index+1}: ${task.title}`,
        task.notes? `Existing notes to use: ${String(task.notes).slice(0,280)}` : 'Starting point: write one sentence describing the finished result.',
        '1. Confirm the outcome and what “done” means.',
        '2. List the smallest next actions and any materials or people needed.',
        '3. Complete the first action, then check it against the expected result.',
        '4. Record the outcome and the next owner-approved step.'
      ]);
      lines=['TASK BOARD CHECK',`Open tasks: ${open.length} · Unassigned: ${boardMissingOwner.length}`,`Open tasks without due dates: ${boardMissingDue.length}`,'Suggested work queue:',...(queue.length?queue.map((t,i)=>`${i+1}. ${t.title} — ${t.status} · ${t.priority||'normal'} · ${dueLabel(t)}`):['Nothing waiting in the queue.']),'TASK BREAKDOWN — FIRST THREE PRIORITIES:',...(breakdown.length?breakdown:['No open tasks to break down.']),'Next step: review the first breakdown, confirm the owner, and set a realistic due date.','This is a proposed plan only; Tasky has not edited the task board.'];break;
    }
    case 'Deadline Bot': {
      const dated=open.filter(t=>t.due_date).sort((a,b)=>a.due_date.localeCompare(b.due_date));
      const overdueItems=dated.filter(t=>t.due_date<today());
      const dueToday=dated.filter(t=>t.due_date===today());
      const nextSeven=dated.filter(t=>t.due_date>today()&&t.due_date<=new Date(Date.now()+7*24*60*60*1000).toISOString().slice(0,10));
      const later=dated.filter(t=>t.due_date>new Date(Date.now()+7*24*60*60*1000).toISOString().slice(0,10));
      const missing=open.filter(t=>!t.due_date);
      const format=t=>`${t.title} — due ${t.due_date} · ${t.priority||'normal'} priority · ${t.assigned_to||'No owner'}`;
      lines=[
        'DEADLINE BOT — PRIORITIZED DEADLINE AUDIT',
        `Open tasks: ${open.length} · Overdue: ${overdueItems.length} · Due today: ${dueToday.length} · Due in 7 days: ${nextSeven.length} · Missing dates: ${missing.length}`,
        'Scope: every open task on the Task Board. Date buckets use the current workspace date.',
        'OVERDUE — OWNER ATTENTION:',
        ...(overdueItems.length?overdueItems.map(format):['None.']),
        'DUE TODAY:',
        ...(dueToday.length?dueToday.map(format):['None.']),
        'NEXT 7 DAYS:',
        ...(nextSeven.length?nextSeven.map(format):['None.']),
        'LATER DATED WORK:',
        ...(later.length?later.slice(0,5).map(format):['None.']),
        'MISSING DUE DATES — SET A REALISTIC DATE:',
        ...(missing.length?missing.slice(0,8).map(t=>`${t.title} — ${t.priority||'normal'} priority · ${t.assigned_to||'No owner'}`):['None.']),
        'RECOMMENDED NEXT STEP: resolve overdue high-priority items first, then confirm dates and owners for work due soon.',
        'This is an audit and recommendation only. Deadline Bot has not changed task dates, owners, or statuses.'
      ];break;
    }
    case 'Doc Bot': {
      const docs=tasks.filter(t=>includes(t,/document|media|file|drive|book|publish|workbook|pdf|course|brand|logo|policy|business plan|invoice|receipt/i));
      const lanes=[
        {name:'Business Plans & Policies',test:/business plan|strategy|policy|procedure|terms|privacy|governance/},
        {name:'Books & Publishing',test:/book|memoir|lulu|publishing|manuscript|chapter|audio/},
        {name:'Academy Courses & Workbooks',test:/academy|course|lesson|workbook|journal|module|quiz|training/},
        {name:'Marketing & Brand Assets',test:/marketing|social|brand|logo|merch|media|campaign|post|image|video/},
        {name:'Finance & Administration',test:/finance|invoice|receipt|budget|tax|contract|admin|email/},
        {name:'Software & Product Records',test:/app|software|github|supabase|website|technical|release|bug|test/}
      ];
      const grouped=lanes.map(lane=>({name:lane.name,items:docs.filter(t=>lane.test.test([t.title,t.category,t.notes].filter(Boolean).join(' ')))}));
      const unclassified=docs.filter(t=>!lanes.some(lane=>lane.test.test([t.title,t.category,t.notes].filter(Boolean).join(' '))));
      const openDocs=docs.filter(isOpen);
      const approvalDocs=openDocs.filter(t=>t.approval_required);
      const missingOwner=openDocs.filter(t=>!t.assigned_to);
      const missingDate=openDocs.filter(t=>!t.due_date);
      const priority=[...openDocs].sort((a,b)=>priorityRank(a)-priorityRank(b)||(a.due_date||'9999').localeCompare(b.due_date||'9999')).slice(0,5);
      lines=[
        'DOC BOT — DOCUMENT & RECORDS WORK PLAN',
        `Related records/tasks: ${docs.length} · Open: ${openDocs.length} · Completed: ${docs.length-openDocs.length}`,
        `Owner approval flagged: ${approvalDocs.length} · Missing owner: ${missingOwner.length} · Missing due date: ${missingDate.length}`,
        'PROPOSED FOLDER MAP:',
        ...grouped.map((group,i)=>`${i+1}. ${group.name} — ${group.items.length} matching task(s)`),
        `7. Needs Classification — ${unclassified.length} matching task(s)`,
        'DOCUMENT WORK QUEUE:',
        ...(priority.length?priority.map((t,i)=>`${i+1}. ${t.title} — ${t.priority||'normal'} · ${t.assigned_to||'No owner'} · ${dueLabel(t)}${t.approval_required?' · OWNER APPROVAL FLAGGED':''}`):['No open document-related tasks found.']),
        'RECORD-KEEPING CHECKLIST:',
        '• Keep one approved master copy; label drafts with version and date.',
        '• Record the document owner, intended audience, status, and next review date.',
        '• Keep signed/final records separate from working drafts.',
        '• Check sharing permissions before any external distribution.',
        'NEXT STEP: review the proposed categories and confirm where each important source document belongs.',
        'SAFETY: This report uses task titles, categories, and notes only. It has not accessed Google Drive or inspected actual files. It does not move, rename, share, publish, or delete anything; any such action requires your explicit approval.'
      ];break;
    }
    case 'Scout': {
      const research=tasks.filter(t=>includes(t,/research|resource|marketing|funding|prospect|partner|opportunity|grant|sponsor|donation|tool|platform/i));
      const lanes=[
        {name:'Funding & grants',test:/fund|grant|sponsor|donat|budget|financial support/},
        {name:'Partners & community',test:/partner|community|nonprofit|organization|collaborat|volunteer|outreach/},
        {name:'Marketing & audience',test:/marketing|social|audience|content|campaign|growth|promotion/},
        {name:'Tools & resources',test:/tool|platform|software|resource|app|service|website/}
      ];
      const grouped=lanes.map(lane=>({name:lane.name,items:research.filter(t=>lane.test.test([t.title,t.category,t.notes].filter(Boolean).join(' ')))}));
      const unclassified=research.filter(t=>!lanes.some(lane=>lane.test.test([t.title,t.category,t.notes].filter(Boolean).join(' '))));
      const openResearch=research.filter(isOpen);
      const queue=[...openResearch].sort((a,b)=>priorityRank(a)-priorityRank(b)||(a.due_date||'9999').localeCompare(b.due_date||'9999')).slice(0,6);
      const brief=t=>{
        const value=[t.title,t.category,t.notes].filter(Boolean).join(' ').toLowerCase();
        if(/fund|grant|sponsor|donat/.test(value))return 'Check eligibility, application deadline, award size, required documents, and reporting obligations.';
        if(/partner|community|collaborat|volunteer/.test(value))return 'Identify mission fit, named contact, mutual benefit, safeguarding expectations, and a no-pressure first step.';
        if(/marketing|social|audience|content|campaign|growth/.test(value))return 'Compare target audience, organic reach, accessibility, effort, and measurable outcomes.';
        if(/tool|platform|software|resource|app|service|website/.test(value))return 'Compare free-tier limits, privacy, data export, accessibility, setup effort, and total cost before adoption.';
        return 'Define the decision question, evidence needed, source quality, and next owner-approved step.';
      };
      lines=[
        'SCOUT — OPPORTUNITY & RESEARCH QUEUE',
        `Research-related tasks: ${research.length} · Open: ${openResearch.length} · Completed: ${research.length-openResearch.length}`,
        'RESEARCH LANES:',
        ...grouped.map(group=>`• ${group.name}: ${group.items.length} task(s)`),
        `• Needs a research lane: ${unclassified.length} task(s)`,
        'PRIORITIZED RESEARCH BRIEFS:',
        ...(queue.length?queue.map((t,i)=>`${i+1}. ${t.title} — ${t.priority||'normal'} priority · ${t.assigned_to||'No owner'} · ${dueLabel(t)}\n   Research brief: ${brief(t)}`):['No open research tasks found.']),
        'EVIDENCE STANDARD FOR EVERY FINDING:',
        '• Primary/official source first; include direct URL and date checked.',
        '• Separate verified facts, estimates, opinions, and unanswered questions.',
        '• Record eligibility, geographic limits, deadlines, and free-plan/cost details where relevant.',
        '• Explain the benefit to Integrity Rising and the effort or risk involved.',
        '• Recommend a next step; do not contact anyone or sign up for anything.',
        'FREE-FIRST RULE: compare credible no-cost options before recommending paid tools or services.',
        'LIMITATION: This run prepares research briefs from saved task data. It has not searched the web or verified current opportunities, prices, or deadlines.'
      ];break;
    }
    case 'Brainy': {
      const categories=[...new Set(tasks.map(t=>t.category||'General'))];
      const summary=categories.map(c=>`${c}: ${tasks.filter(t=>(t.category||'General')===c&&isOpen(t)).length} open`);
      const priorityCounts=['high','medium','low'].map(level=>`${level}: ${open.filter(t=>String(t.priority||'').toLowerCase()===level).length}`);
      const ownerNames=[...new Set(open.map(t=>t.assigned_to).filter(Boolean))];
      const ownerLoad=ownerNames.map(owner=>({owner,count:open.filter(t=>t.assigned_to===owner).length})).sort((a,b)=>b.count-a.count);
      const noOwner=open.filter(t=>!t.assigned_to);
      const noDate=open.filter(t=>!t.due_date);
      const highNoDate=open.filter(t=>String(t.priority||'').toLowerCase()==='high'&&!t.due_date);
      const highNoOwner=open.filter(t=>String(t.priority||'').toLowerCase()==='high'&&!t.assigned_to);
      const next=[...open].sort((a,b)=>priorityRank(a)-priorityRank(b)||(a.due_date||'9999').localeCompare(b.due_date||'9999')).slice(0,5);
      lines=[
        'BRAINY — BUSINESS WORKLOAD & PRIORITY ANALYSIS',
        `Total tasks: ${tasks.length} · Open: ${open.length} · Completed: ${done.length} · Overdue: ${overdue.length}`,
        `Priority mix — ${priorityCounts.join(' · ')}`,
        `Open tasks missing an owner: ${noOwner.length} · Missing a due date: ${noDate.length}`,
        `High-priority gaps: ${highNoOwner.length} without an owner · ${highNoDate.length} without a due date`,
        'OPEN WORK BY PROJECT:',
        ...(summary.length?summary:['No project categories yet.']),
        'ASSIGNED WORKLOAD:',
        ...(ownerLoad.length?ownerLoad.map(item=>`${item.owner}: ${item.count} open tasks`):['No open tasks are assigned.']),
        'TOP PRIORITY QUEUE:',
        ...(next.length?next.map((t,i)=>`${i+1}. ${t.title} — ${t.priority||'normal'} · ${t.assigned_to||'No owner'} · ${dueLabel(t)}`):['No open work.']),
        'RECOMMENDED OWNER ACTIONS:',
        ...(highNoOwner.length?[`• Assign an owner to high-priority work: ${highNoOwner.slice(0,3).map(t=>t.title).join('; ')}`]:['• No high-priority task is currently missing an owner.']),
        ...(highNoDate.length?[`• Set realistic due dates for: ${highNoDate.slice(0,3).map(t=>t.title).join('; ')}`]:['• No high-priority task is currently missing a due date.']),
        'Recommendation: clear urgent workload gaps before creating additional projects.',
        'This analysis uses saved task-board data only. It does not infer staff capacity, change assignments, or edit task records.'
      ];break;
    }
    case 'Maily': {
      lines=['EMAIL DRAFT WORKSPACE','Use the draft builder below to prepare an editable message.','Safety: this workspace does not connect to Gmail and cannot send email. Every future send action must require your approval.'];break;
    }
    case 'Cheer Bot': {
      const recent=[...wins].slice(0,8);
      const doneRecent=done.filter(t=>t.completed_at&&Date.parse(t.completed_at)>=Date.now()-7*24*60*60*1000);
      const byCategory={};
      done.forEach(t=>{const key=t.category||'General';byCategory[key]=(byCategory[key]||0)+1;});
      const categories=Object.entries(byCategory).sort((a,b)=>b[1]-a[1]).slice(0,5);
      lines=[
        'CHEER BOT — PROGRESS & CELEBRATION BOARD',
        `Prepared: ${new Date().toISOString().slice(0,10)}`,
        '',
        '1. PROGRESS SNAPSHOT',
        `Completed tasks on board: ${done.length} | Completions with timestamps in last 7 days: ${doneRecent.length}`,
        `Recorded celebration notes available: ${wins.length}`,
        '',
        '2. RECENT WALL OF WINS',
        ...(recent.length?recent.map((w,i)=>`${i+1}. ${String(w.text).replace(/^🏆\\s*/,'')}`):['No celebration notes have been recorded yet.']),
        '',
        '3. AREAS OF PROGRESS',
        ...(categories.length?categories.map(([category,count])=>`• ${category}: ${count} completed task(s)`):['No completed task categories are available yet.']),
        '',
        '4. NEXT MOMENTUM MOVES',
        ...(open.length?open.slice(0,3).map(t=>`• A manageable next win: ${t.title}`):['• The open task board is clear — take a moment to recognize the progress.']),
        '',
        '5. ENCOURAGEMENT',
        'Progress is built through honest, repeatable steps. Celebrate what is genuinely complete, ask for help where needed, and keep moving with purpose.',
        'BOUNDARIES: Counts and celebrations come from saved task and daily-log records only. This board does not invent achievements, change task status, or send messages.'
      ];break;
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
      const buildDone=buildTasks.filter(t=>t.status==='Done');
      const undated=buildOpen.filter(t=>!t.due_date);
      const unassignedBuild=buildOpen.filter(t=>!t.assigned_to);
      const approvals=buildOpen.filter(t=>t.approval_required);
      const next=[...buildOpen].sort((a,b)=>priorityRank(a)-priorityRank(b)||(a.due_date||'9999').localeCompare(b.due_date||'9999')).slice(0,8);
      const stamp=new Date().toISOString().slice(0,10);
      lines=[
        'BUILD SECRETARY — BUILD STATUS & DECISION PACK',
        `Prepared: ${stamp}`,
        '',
        '1. BUILD STATUS SNAPSHOT',
        `Related records: ${buildTasks.length} | Open: ${buildOpen.length} | Done: ${buildDone.length}`,
        `Missing owners: ${unassignedBuild.length} | Missing due dates: ${undated.length} | Owner approval flags: ${approvals.length}`,
        '',
        '2. PRIORITIZED ACTION REGISTER',
        ...(next.length?next.map((t,i)=>`${i+1}. ${t.title} | Priority: ${t.priority||'Normal'} | Owner: ${t.assigned_to||'Unassigned'} | Due: ${dueLabel(t)}${t.approval_required?' | OWNER APPROVAL REQUIRED':''}`):['No matching open build action items.']),
        '',
        '3. MILESTONE & RELEASE CHECKLIST',
        '• Confirm the intended outcome and acceptance criteria for each milestone.',
        '• Link the exact commit, build, test result, or artifact when one exists.',
        '• Record unresolved blockers, dependencies, and rollback considerations.',
        '• Do not mark a release ready until required checks and owner review are complete.',
        '',
        '4. MEETING MINUTES TEMPLATE',
        'Date/time: [add meeting date and time]',
        'Attendees: [add attendees]',
        'Purpose: [state the decision or milestone under review]',
        'Decisions approved: [record only decisions actually made]',
        'Open questions / blockers: [record unresolved items]',
        '',
        '5. DECISION REGISTER',
        'No new decisions are inferred from task records. Add each decision with date, decision owner, rationale, and approval evidence.',
        '',
        '6. FOLLOW-UP REGISTER',
        ...(next.length?next.map(t=>`• ${t.title} — owner: ${t.assigned_to||'unassigned'} — due: ${dueLabel(t)}`):['No follow-ups currently identified from matching tasks.']),
        'BOUNDARIES: This is a saved planning artifact built from task data plus clearly labeled templates. It does not claim a meeting occurred, invent decisions, send reminders, change tasks, or approve a release.'
      ];break;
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
 const applySafeAssignments=async()=>{if(!executionControlReady||executionStopped){setMessage('Emergency Stop is active or unavailable. Assignments are disabled.');return;}if(!onApplyAssignments||!eligibleBossRecommendations.length)return;setMessage('Boss Bot is saving eligible routine assignments…');const results=await onApplyAssignments(eligibleBossRecommendations);const succeeded=results.filter(item=>item.ok).length;const failed=results.length-succeeded;setMessage(succeeded+' routine task assignment(s) saved.'+(failed?' '+failed+' task(s) were skipped and remain for review.':''));};
 const runBot=async bot=>{
   if(!executionControlReady||executionStopped){setMessage('Emergency Stop is active or cannot be verified. Bot jobs are disabled.');return;}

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
 const downloadJobProduct=job=>{
   if(!job?.result){setMessage('This bot job has no saved product to download.');return;}
   const safeName=String(job.title||job.bot_name||'bot-product').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,72)||'bot-product';
   const blob=new Blob([String(job.result)],{type:'text/plain;charset=utf-8'});
   const url=URL.createObjectURL(blob);
   const link=document.createElement('a');link.href=url;link.download=`${safeName}.txt`;
   document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
   setMessage(`Downloaded ${job.bot_name||'bot'} product as a text file.`);
 };
 const makeDraft=async()=>{
   const recipient=draftRecipient.trim()||'there';
   const body=`Subject: A quick introduction to Integrity Rising\n\nHello ${recipient},\n\nI’m reaching out to introduce Integrity Rising, a community and learning platform focused on personal growth, accountability, leadership, and helping people move forward with purpose.\n\n${draftPurpose.trim()||'I would love to connect and explore whether there may be a helpful opportunity to work together.'}\n\nIf this sounds relevant, I’d be glad to share more information or learn about your work.\n\nThank you,\nChristina\nIntegrity Rising\nUnited by Truth, Driven by Purpose`;
   setDraft(body);
   if(!userId){setMessage('Draft prepared. Sign in to save it to Bot Job Center. Nothing was sent.');return;}
   if(!executionControlReady||executionStopped){setMessage('Emergency Stop is active or cannot be verified. The draft is ready here but was not saved.');return;}
   setMessage('Maily is saving your editable email draft…');
   try{
     const now=new Date().toISOString();
     const {error}=await supabase.from('bot_jobs').insert({user_id:userId,bot_name:'Maily',title:'Maily — Integrity Rising introduction email draft',instructions:'Editable email draft prepared for owner review. Draft only; never send.',status:'completed',priority:'low',result:body,completed_at:now,updated_at:now});
     if(error)throw error;
     const {data}=await supabase.from('bot_jobs').select('id,bot_name,title,status,result,error,created_at,completed_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(12);
     if(data)setRecentJobs(data);
     setMessage('Maily saved the editable email draft to Bot Job Center. Nothing was sent.');
   }catch(error){setMessage('Maily prepared the draft, but could not save it: '+String(error?.message||'Unknown save error').slice(0,400));}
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
   <div className="bot-job-history"><h3>Bot Job Center</h3><p>Saved execution records for your assistants. A completed status means this rule-based workspace review ran and its report was saved; it does not mean outside actions were taken.</p>{recentJobs.length?<div className="bot-assigned-list">{recentJobs.slice(0,6).map(job=><article key={job.id}><span><strong>{job.bot_name}</strong> — {job.title}</span><small>{job.status.replace('_',' ')} · {new Date(job.created_at).toLocaleString()}</small><button type="button" className="bot-job-download" onClick={()=>downloadJobProduct(job)} disabled={!job.result}>Download product</button></article>)}</div>:<p className="bot-no-assignments">No saved bot jobs yet. Run a workspace test to create the first record.</p>}</div>
   <BotChat userId={userId} bot={selectedBot} tasks={tasks} bots={bots}/>
   <h3>Current assignments</h3><p className="bot-assignment-label">{selectedBot.assignment}</p>
   {getAssigned(selectedBot).length?<div className="bot-assigned-list">{getAssigned(selectedBot).slice(0,6).map(task=><article key={task.id}><span>{task.title}</span><small>{task.status} · {task.priority||'normal'} priority</small></article>)}</div>:<p className="bot-no-assignments">No matching tasks yet. Run a workspace check to see general recommendations.</p>}
   {selectedBot.name==='Boss Bot'&&<section className="boss-assignment-panel">
    <div className="boss-assignment-heading"><div><p className="bot-kicker">ASSIGNMENT COORDINATION</p><h3>Boss Bot's task recommendations</h3><p>Review suggested helpers for open, unassigned work. Existing assignments are never changed.</p></div><span className="boss-assignment-count">{eligibleBossRecommendations.length} eligible</span></div>
    <div className="boss-assignment-guardrail"><strong>Owner approval stays in control.</strong> Tasks already flagged for approval and sensitive work (security, privacy, permissions, database/schema, spending, external messages, publishing, or deployment) are held for your decision.</div>
    {bossRecommendations.length?<div className="boss-recommendation-list">{bossRecommendations.map(item=><article className="boss-recommendation" key={item.task.id}><div className="boss-recommendation-main"><strong>{item.task.title}</strong><small>{item.task.category||'General'} · {item.task.priority||'normal'} priority{item.task.due_date?' · Due '+item.task.due_date:''}</small><p>{item.blocked?'🔒 Owner review required — '+item.reason:'Suggested: '+item.bot+' — '+item.reason}</p></div>{!item.blocked&&<button type="button" className="gold" disabled={!onApplyAssignments||executionStopped} onClick={async()=>{if(!executionControlReady||executionStopped){setMessage('Emergency Stop is active or cannot be verified. Assignment blocked.');return;}setMessage('Saving assignment…');const result=await onApplyAssignments([item]);setMessage(result.some(x=>x.ok)?item.task.title+' assigned to '+item.bot+'.':'No change made. '+(result[0]?.error||''));}}>Assign</button>}</article>)}</div>:<p className="bot-no-assignments">No unassigned open tasks need a recommendation. 🎉</p>}
    {eligibleBossRecommendations.length>1&&<button type="button" className="gold boss-assign-all" disabled={!onApplyAssignments||executionStopped} onClick={applySafeAssignments}>Assign all {eligibleBossRecommendations.length} eligible routine tasks</button>}
    <small className="boss-assignment-note">Assignments update only the selected task's Assigned To field. They do not start work, change status, alter due dates, or grant execution permissions.</small>
   </section>}
   {selectedBot.name==='Maily'&&<div className="bot-test-panel"><h3>Draft a test email</h3><label>Recipient name (optional)<input value={draftRecipient} onChange={e=>setDraftRecipient(e.target.value)} placeholder="Name or organization"/></label><label>Purpose<textarea rows="2" value={draftPurpose} onChange={e=>setDraftPurpose(e.target.value)}/></label><button type="button" className="gold" onClick={makeDraft}>Create email draft</button>{draft&&<><label>Editable draft<textarea rows="12" value={draft} onChange={e=>setDraft(e.target.value)}/></label><button type="button" onClick={copyDraft}>Copy draft</button></>}</div>}
   <div className="bot-workspace-actions"><button type="button" disabled={jobBusy||!executionControlReady||executionStopped} onClick={()=>runBot(selectedBot)}>{jobBusy?'Running and saving…':'Run workspace test'}</button><button type="button" onClick={()=>{setSelectedBot(null);onOpenTasks?.()}}>Open task board</button><button type="button" className="gold" onClick={()=>setSelectedBot(null)}>Close</button></div>
   <div className="bot-voice-controls"><button type="button" onClick={speakBot}>🔊 Speak {selectedBot.name}</button><button type="button" onClick={stopBotVoice}>Stop voice</button><small aria-live="polite">{voiceMessage||'Voice plays only when you press Speak.'}</small></div>
   {report?.name===selectedBot.name&&<div className="bot-run-report"><div><strong>{selectedBot.name} report</strong><small>{report.at}</small></div><pre>{report.text}</pre></div>}
   {message&&<p className="bot-test-message" role="status">{message}</p>}
  </section></div>}
 </div>;
}
