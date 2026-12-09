import {useRef,useState} from 'react';
import {categories} from './data.js';
import {BackendResult} from './backend-result.jsx';
import {api} from '../api.js';
import {strings} from '../strings.js';
import {categoryLabel} from './ui.jsx';
export function Operations({user}){
 const t=strings(document.documentElement.lang||'en');
 const [result,setResult]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[form,setForm]=useState({ward:'',category:'Roads & Potholes',dept:'',officer:'',supervisor:'',reason:''}),[confirmed,setConfirmed]=useState(false);
 const supervisor=user?.role==='supervisor';const lock=useRef(false);const run=async(fn)=>{if(lock.current)return;lock.current=true;setBusy(true);setError('');setResult(null);try{setResult(await fn());}catch(e){setError(e.message);}finally{lock.current=false;setBusy(false);}};
 const set=k=>e=>{setForm(f=>({...f,[k]:e.target.value}));setConfirmed(false);};
 return <section className="card form-card"><h1>{t.insightsTitle}</h1><p>{t.insightsLead}</p>{error&&<p role="alert">{error}</p>}<div className="btn-row">{['/stats/public','/stats/comparison',...(supervisor?['/audit','/stats/workload','/stats/hotspots','/stats/predictive-risk','/impact']:[])].map(path=><button className="btn" key={path} disabled={busy} onClick={()=>run(()=>api(path))}>{({'/stats/public':t.publicSummary,'/stats/comparison':t.deptComparison,'/audit':t.activityLog,'/stats/workload':t.staffWorkload,'/stats/hotspots':t.hotspots,'/stats/predictive-risk':t.delayRisk,'/impact':t.impactObs})[path]}</button>)}</div>{busy&&<p role="status">{t.loadingDetails}</p>}{result&&<BackendResult value={result}/>}{supervisor&&<details><summary>{t.configureRoute}</summary><p>{t.configureRouteLead}</p>{['ward','dept','officer','supervisor','reason'].map(k=><label key={k} className="field">{({ward:t.routeWard,dept:t.routeDept,officer:t.routeOfficer,supervisor:t.routeSupervisor,reason:t.routeReason})[k]}<input value={form[k]} onChange={set(k)}/></label>)}<label className="field">{t.routeCategory}<select value={form.category} onChange={set('category')}>{categories.map(x=><option key={x} value={x}>{categoryLabel(x)}</option>)}</select></label><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {t.routeConfirm}</label><button className="btn" disabled={busy||!confirmed||Object.values(form).some(x=>!x.trim())||form.reason.trim().length<5} onClick={()=>run(()=>api('/routes',{method:'POST',body:form}))}>{t.saveRoute}</button></details>}<p>{t.retentionNote}</p></section>;
}
