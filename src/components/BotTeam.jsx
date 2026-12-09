import BotChat from './BotChat';
import {supabase} from '../lib/supabase';
import {useEffect,useState} from 'react';

// Bot metadata must remain plain, valid JavaScript objects.
// Keep the roster entries free of unterminated quotes or missing object braces.
const bots=[
 {name:'Boss Bot',emoji:'👑',role:'Team Manager & Job Distributor',description:'Leads the bot team, reviews the business task board, recommends the right specialist for each job, monitors saved bot-job results and blockers, verifies reported outcomes, and briefs Christina. Boss Bot coordinates work but does not bypass owner approval.',focus:'Team leadership and job coordination',color:'gold',responsibilities:['Review open tasks and identify the highest-priority work','Recommend one accountable specialist bot for each suitable job','Monitor saved bot-job statuses, failures, and blockers','Check that reported completions have supporting task or report evidence','Escalate security, privacy, spending, publishing, external communication, permissions, and major data changes for Christina’s approval','Prepare a clear owner briefing with priorities and next actions'],assignment:'All business workstreams; coordinates specialist bots'},
