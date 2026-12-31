import React, { useState } from 'react';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
export function BuyerCase({ paymentId, amountPi, onSaved }: { paymentId:string; amountPi:string; onSaved:()=>void }) {
 const [kind,setKind]=useState('DISPUTE'),[reason,setReason]=useState(''),[amount,setAmount]=useState(amountPi),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [key]=useState(()=>`case_${crypto.randomUUID()}`);
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();setBusy(true);setMessage('');
  try{ await api('/api/buyer/cases',{method:'POST',body:{paymentId,kind,reason,amountPi:amount,requestKey:key}});setMessage('Request recorded. No Pi has been transferred.');onSaved(); }
  catch{setMessage('Could not record the request. Check existing requests and try again.');}
  finally{setBusy(false);}
 };
 return <details className="ev-trail"><summary>{t('Dispute or request a refund')}</summary>
 <form onSubmit={e=>void submit(e)}>
  <p>{t('A request does not cancel unpaid installments or guarantee a refund. The payment receiver reviews it; only a confirmed Pi transfer completes a live refund.')}</p>
  <label>{t('Request type')}<select value={kind} onChange={e=>setKind(e.target.value)} disabled={busy}><option value="DISPUTE">{t('Dispute')}</option><option value="REFUND">{t('Request a refund')}</option></select></label>
  {kind==='REFUND' && <label>{t('Refund amount in Pi')}<input type="text" inputMode="decimal" required value={amount} onChange={e=>setAmount(e.target.value)} disabled={busy}/></label>}
  <label>{t('Reason for the request')}<textarea required maxLength={300} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy}/></label>
  <button type="submit" className="btn btn-ghost" disabled={busy||!reason.trim()}>{t(busy?'Saving…':'Submit request')}</button>
  {message && <p role="status">{t(message)}</p>}
 </form></details>;
}
