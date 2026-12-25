import { useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'

const HEADERS = ['title','category','status','priority','start_date','due_date','expected_outcome','assigned_to','approval_required','notes','steps']
// Separate multiple task steps with a vertical bar (|) in the CSV steps column.
const SAMPLE = [
  ['Test the new task import','Operations','Planned','high','','2026-12-10','Sample task and steps appear on the Task Board','', 'false','Testing only — safe to delete after verification','Download the template|Upload the CSV|Review the imported task steps'],
  ['Prepare a sample project plan','Operations','Planned','medium','','2026-12-12','A short project plan is saved','', 'false','Second sample task for testing','Write the project outline|Review the outline'],
]

function parseCSV(text) {
  const rows=[]; let row=[]; let cell=''; let quoted=false
  for(let i=0;i<text.length;i++){
    const ch=text[i]
    if(quoted){if(ch==='"'&&text[i+1]==='"'){cell+='"';i++}else if(ch==='"')quoted=false;else cell+=ch}
    else if(ch==='"')quoted=true
    else if(ch===','){row.push(cell);cell=''}
    else if(ch==='\n'){row.push(cell);rows.push(row);row=[];cell=''}
    else if(ch!=='\r')cell+=ch
  }
  row.push(cell); if(row.some(v=>v.trim()))rows.push(row)
  return rows
}
function statusValue(value){
  const v=String(value||'Planned').trim().toLowerCase()
  if(['done','complete','completed'].includes(v))return 'Done'
  if(['in progress','in-progress','doing','active'].includes(v))return 'In Progress'
  if(['blocked','waiting','on hold'].includes(v))return 'Blocked'
  return 'Planned'
}
function boolValue(value){return ['true','yes','1','required'].includes(String(value||'').trim().toLowerCase())}

export default function TaskImportModal({tasks,userId,onClose,onImported}){
  const [rows,setRows]=useState([])
  const [fileName,setFileName]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const existing=useMemo(()=>new Set(tasks.map(t=>String(t.title||'').trim().toLowerCase()+'::'+String(t.category||'').trim().toLowerCase())),[tasks])
  const prepared=useMemo(()=>rows.map((row,index)=>{
    const item={...row,_line:index+2}
    const key=String(item.title||'').trim().toLowerCase()+'::'+String(item.category||'Operations').trim().toLowerCase()
    item._issue=!String(item.title||'').trim()?'Missing task title':existing.has(key)?'Already exists on Task Board':null
    return item
  }),[rows,existing])
  const valid=prepared.filter(r=>!r._issue)
  const downloadTemplate=()=>{
    const csv=[HEADERS.join(','),...SAMPLE.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(','))].join('\r\n')
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
    const a=document.createElement('a');a.href=url;a.download='integrity-rising-task-import-template.csv';a.click();URL.revokeObjectURL(url)
  }
  const loadFile=async e=>{
    const file=e.target.files?.[0];if(!file)return
    setError('');setMessage('');setRows([]);setFileName(file.name)
    if(!file.name.toLowerCase().endsWith('.csv')){setError('Please save your Excel or Google Sheets file as CSV, then upload the .csv file.');return}
    try{
      const parsed=parseCSV(await file.text())
      if(parsed.length<2){setError('The file needs a header row and at least one task row.');return}
      const headers=parsed[0].map(h=>h.trim().toLowerCase().replace(/^\ufeff/,''))
      if(!headers.includes('title')){setError('A required “title” column is missing. Download the template to see the supported columns.');return}
      const data=parsed.slice(1).filter(r=>r.some(v=>v.trim())).map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]??''])))
      setRows(data)
    }catch(err){setError('The CSV could not be read: '+err.message)}
  }
  const importTasks=async()=>{
    if(!valid.length||busy)return
    setBusy(true);setError('');setMessage('Importing tasks securely into your workspace…')
    const payload=valid.map(r=>{
      const status=statusValue(r.status)
      return {user_id:userId,title:String(r.title).trim(),category:String(r.category||'Operations').trim(),status,priority:['high','medium','low'].includes(String(r.priority||'medium').trim().toLowerCase())?String(r.priority||'medium').trim().toLowerCase():'medium',start_date:r.start_date||null,due_date:r.due_date||null,expected_outcome:r.expected_outcome||null,assigned_to:r.assigned_to||null,approval_required:boolValue(r.approval_required),approval_status:boolValue(r.approval_required)?'pending':'not_required',notes:r.notes||'',completed_at:status==='Done'?new Date().toISOString():null}
    })
    const {data,error:dbError}=await supabase.from('tasks').insert(payload).select()
    if(dbError){setBusy(false);setError('Import failed. No tasks were added. '+dbError.message);setMessage('');return}
    const stepRows=[]
    ;(data||[]).forEach((task,index)=>{
      const titles=String(valid[index]?.steps||'').split('|').map(x=>x.trim()).filter(Boolean)
      titles.forEach((title,sort_order)=>stepRows.push({id:crypto.randomUUID(),task_id:task.id,title,status:'Planned',sort_order,depends_on_step_id:null,updated_at:new Date().toISOString()}))
    })
    if(stepRows.length){
      const {error:stepError}=await supabase.from('task_steps').insert(stepRows)
      if(stepError){setBusy(false);setError('Tasks were imported, but their steps could not be saved: '+stepError.message+' The tasks are on your board; reopen them to add steps.');setMessage('');onImported(data||[]);return}
    }
    setBusy(false)
    setMessage('')
    onImported(data||[])
  }
  return <div className="shade" onClick={onClose}><section className="modal task-import-modal" role="dialog" aria-modal="true" aria-labelledby="task-import-title" onClick={e=>e.stopPropagation()}>
    <div className="paneltop"><div><p className="eyebrow">TASK BOARD</p><h2 id="task-import-title">Import tasks</h2><p className="muted">Bring an existing task list into your private workspace.</p></div><button type="button" onClick={onClose}>Close ✕</button></div>
    <div className="email-notice"><strong>Start with the CSV template</strong><p>Download it, open it in Excel or Google Sheets, add your tasks, then save or download as CSV.</p><button type="button" onClick={downloadTemplate}>↓ Download task import template</button></div>
    <label className="task-import-file">Choose CSV file<input type="file" accept=".csv,text/csv" onChange={loadFile}/></label>
    {fileName&&<p className="muted">Selected file: {fileName}</p>}
    <p className="muted">Required: title. Optional columns: category, status, priority, start_date, due_date, expected_outcome, assigned_to, approval_required, notes, steps. In the steps column, separate steps with |. Existing matching title + category pairs are skipped.</p>
    {error&&<p className="document-status" role="alert">{error}</p>}
    {message&&<p className="document-status" role="status">{message}</p>}
    {prepared.length>0&&<><div className="stats"><div><small>Rows found</small><strong>{prepared.length}</strong></div><div><small>Ready to import</small><strong>{valid.length}</strong></div><div><small>Skipped</small><strong>{prepared.length-valid.length}</strong></div></div><div className="task-import-preview"><table><thead><tr><th>Task</th><th>Project</th><th>Status</th><th>Import check</th></tr></thead><tbody>{prepared.slice(0,50).map(r=><tr key={r._line}><td>{r.title||'—'}</td><td>{r.category||'Operations'}</td><td>{statusValue(r.status)}</td><td>{r._issue||'Ready'}</td></tr>)}</tbody></table>{prepared.length>50&&<p className="muted">Showing first 50 rows. All valid rows will be imported.</p>}</div></>}
    <div className="modalbuttons"><button type="button" onClick={onClose} disabled={busy}>Cancel</button><button type="button" className="gold" onClick={importTasks} disabled={!valid.length||busy}> {busy?'Importing…':`Import ${valid.length} tasks`}</button></div>
  </section></div>
}
