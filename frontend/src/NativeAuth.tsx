import React, {useEffect, useState} from 'react';
import './auth.css';
import { UserCircle } from '@phosphor-icons/react/dist/csr/UserCircle';
import { CaretDown } from '@phosphor-icons/react/dist/csr/CaretDown';
import { Key } from '@phosphor-icons/react/dist/csr/Key';
import { SignOut } from '@phosphor-icons/react/dist/csr/SignOut';
import { Package } from '@phosphor-icons/react/dist/csr/Package';
import { Truck } from '@phosphor-icons/react/dist/csr/Truck';
import { MapPin } from '@phosphor-icons/react/dist/csr/MapPin';
import { ArrowRight } from '@phosphor-icons/react/dist/csr/ArrowRight';
import './login.css';
import {browserRememberedEmail, rememberBrowserEmail} from './rememberedEmail';

export type AdminSection = {active:boolean; open:()=>void; close:()=>void; content:React.ReactNode};

type User = {id:string; name:string; email:string; role:string; status:string};
export function NativeAuth({apiBase, children}:{apiBase:string;children:(user:User,csrf:string,controls:React.ReactNode,administration?:AdminSection)=>React.ReactNode}) {
  const [session,setSession]=useState<{user:User;csrf:string}|null>(null);
  const [loading,setLoading]=useState(true);
  const [register,setRegister]=useState(false);
  const [email,setEmail]=useState(browserRememberedEmail);
  const [remember,setRemember]=useState(()=>Boolean(browserRememberedEmail()));
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [admin,setAdmin]=useState(false);
  const [passwordOpen,setPasswordOpen]=useState(false);
  const [users,setUsers]=useState<User[]>([]);
  const [filter,setFilter]=useState('pending');
  const [query,setQuery]=useState('');
  const [usersLoading,setUsersLoading]=useState(false);
  async function call(path:string,body?:unknown) {
    const response=await fetch(`${apiBase}/api/auth${path}`,{method:body===undefined?'GET':'POST',credentials:'include',
      headers:{'Content-Type':'application/json',...(session?{'X-CSRF-Token':session.csrf}:{})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
    let data;
    try {data=await response.json();}
    catch {throw new Error('The sign-in service is unavailable. Please try again shortly.');}
    if(!response.ok) throw new Error(typeof data.detail==='string'?data.detail:'Please check your entries and try again.');
    return data;
  }
  useEffect(()=>{call('/me').then(setSession).catch(()=>{}).finally(()=>setLoading(false));},[]);
  useEffect(()=>{
    if(!session)return;
    const timer=window.setInterval(()=>{call('/me').then(setSession).catch(()=>{setSession(null);setError('Your session has ended. Please sign in again.');});},60000);
    return ()=>clearInterval(timer);
  },[session?.user.id]);
  async function submit(e:React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const values:Record<string,string>={}; new FormData(e.currentTarget).forEach((value,key)=>{values[key]=String(value);});
    values.remember_me=String(remember);
    setBusy(true);setError('');setMessage('');
    try {const data=await call(register?'/register':'/login',values);
      if(register){setMessage(data.message);setRegister(false);}else {
        rememberBrowserEmail(data.user.email,remember);
        setEmail(remember?data.user.email:'');
        setSession(data);
      }
    }catch(failure){setError((failure as Error).message);}finally{setBusy(false);}
  }
  async function openAdmin(){setAdmin(true);setUsersLoading(true);setError('');try{setUsers((await call('/users')).users);}catch(failure){setError((failure as Error).message);}finally{setUsersLoading(false);}}
  async function decide(user:User,status:string){setBusy(true);setError('');try{await call(`/users/${user.id}`,{status});setUsers((await call('/users')).users);}catch(failure){setError((failure as Error).message);}finally{setBusy(false);}}
  if(loading)return <main className="auth-page"><p>Opening your workspace…</p></main>;
  if(!session)return <main className="auth-page efl-auth-page"><div className="efl-auth-layout">
    <section className="efl-auth-story" aria-label="EFL operations workspace">
      <div className="efl-login-brand"><img src="/efl-logo.png" alt="EFL"/><span>OPERATIONS WORKSPACE</span></div>
      <div className="efl-story-copy"><span className="efl-kicker">CONNECTED OPERATIONS</span><h2>Every order.<br/><span>Moving forward.</span></h2><p>From customer request to warehouse pick.<br/>One clear workspace for your next move.</p></div>
      <div className="efl-route-visual" aria-hidden="true"><div className="efl-route-track"/><div className="efl-route-stop"><Package size={30} weight="light"/><span>Prepare</span></div><div className="efl-route-stop"><Truck size={32} weight="light"/><span>Allocate</span></div><div className="efl-route-stop"><MapPin size={30} weight="light"/><span>Deliver</span></div></div>
      <div className="efl-story-footer"><span className="efl-live-dot"/>SGL · Warehouse operations</div>
    </section>
    <section className="auth-card efl-login-card">
    <span className="auth-eyebrow">YOUR WORKSPACE, READY</span>
    <h1>{register?'Request an account':'Welcome back'}</h1>
    <p>{register?'Your administrator will review your request before you can access the workspace.':'Sign in to prepare orders and continue your work.'}</p>
    {error&&<p role="alert" className="error">{error}</p>}{message&&<p role="status">{message}</p>}
    <form onSubmit={submit}>
      {register&&<label>Full name<input name="name" autoComplete="name" required maxLength={100}/></label>}
      <label>Email address<input name="email" type="email" autoComplete="username" required maxLength={254} value={email} onChange={event=>setEmail(event.target.value)}/></label>
      <label>Password<input name="password" type="password" autoComplete={register?'new-password':'current-password'} required minLength={1} maxLength={128}/></label>
      {!register && <div className="efl-remember-row"><label><input type="checkbox" checked={remember} onChange={event=>{setRemember(event.target.checked);if(!event.target.checked)rememberBrowserEmail('',false);}}/>Remember me</label><span>30 days on this device</span></div>}
      {!register && <small className="remember-email-help">Remembers your email on this device. Signing out still ends your login session.</small>}
      <button className="efl-sign-in" disabled={busy} type="submit">{busy?'Please wait…':register?'Request access':'Sign in to workspace'}<ArrowRight size={19} aria-hidden="true"/></button>
    </form>
    <button className="auth-switch" type="button" disabled={busy} onClick={()=>{setRegister(!register);setError('');setMessage('');}}>{register?'Already have an account? Sign in':'New here? Request an account'}</button>
    <small>Forgot your password? Contact your administrator.</small>
  </section></div></main>;
  const controls=<details className="account-menu" onKeyDown={event=>{if(event.key==='Escape')event.currentTarget.open=false;}} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))event.currentTarget.open=false;}}>
    <summary aria-label="Account menu"><UserCircle size={30} weight="light" aria-hidden="true"/><span>{session.user.role==='admin'?'Admin':session.user.name}</span><CaretDown size={13} aria-hidden="true"/></summary>
    <div className="account-menu-panel"><strong>{session.user.name}</strong><small>{session.user.email}</small>
      <button type="button" onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');setPasswordOpen(true);setError('');}}><Key size={17} aria-hidden="true"/>Change password</button>
      <button type="button" onClick={async()=>{try{await call('/logout',{});const saved=browserRememberedEmail();setEmail(saved);setRemember(Boolean(saved));setSession(null);setAdmin(false);}catch(failure){setError((failure as Error).message);}}}><SignOut size={17} aria-hidden="true"/>Sign out</button>
    </div>
  </details>;
  const administration:AdminSection|undefined=session.user.role==='admin'?{
    active:admin,open:openAdmin,close:()=>setAdmin(false),content:<section className="administration-page">
      <div className="eyebrow">ADMINISTRATION</div><div className="administration-heading"><div><h1>User management</h1><p>Review account requests and manage workspace access.</p></div><button disabled={busy||usersLoading} onClick={openAdmin}>{usersLoading?'Refreshing…':'Refresh users'}</button></div>
      <div className="admin-stats">{['pending','approved','disabled','rejected'].map(status=><button key={status} className={filter===status?'selected':''} onClick={()=>setFilter(status)}><strong>{users.filter(user=>user.status===status).length}</strong><span>{status==='pending'?'Awaiting approval':status==='approved'?'Active accounts':status==='disabled'?'Access disabled':'Rejected'}</span></button>)}</div>
      <div className="admin-filters"><label>Search users<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Name or email address"/></label><label>Account status<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All accounts</option><option value="pending">Awaiting approval</option><option value="approved">Active</option><option value="disabled">Disabled</option><option value="rejected">Rejected</option></select></label></div>
      {error&&<p role="alert">{error}</p>}
      {usersLoading?<p role="status">Loading accounts…</p>:<div className="auth-user-list">{users.filter(user=>(filter==='all'||user.status===filter)&&`${user.name} ${user.email}`.toLowerCase().includes(query.toLowerCase())).map(user=><article key={user.id}><div><strong>{user.name}</strong><p>{user.email}</p><small>{user.role==='admin'?'Administrator':'Operator'} · {user.status}</small></div>{user.role!=='admin'&&<div className="auth-actions">{user.status!=='approved'&&<button disabled={busy} onClick={()=>decide(user,'approved')}>Approve</button>}{user.status==='pending'&&<button disabled={busy} onClick={()=>decide(user,'rejected')}>Reject</button>}{user.status==='approved'&&<button disabled={busy} onClick={()=>decide(user,'disabled')}>Disable access</button>}</div>}</article>)}{!users.some(user=>(filter==='all'||user.status===filter)&&`${user.name} ${user.email}`.toLowerCase().includes(query.toLowerCase()))&&<div className="admin-empty"><h2>{filter==='pending'&&!query?'No accounts waiting for approval':'No matching accounts'}</h2><p>{filter==='pending'&&!query?'New account requests will appear here.':'Try another search or account status.'}</p></div>}</div>}
    </section>
  }:undefined;
  return <>{children(session.user,session.csrf,controls,administration)}{error&&!admin&&<div role="alert" className="auth-banner">{error}</div>}
    {passwordOpen&&<div className="auth-overlay"><section className="auth-card" role="dialog" aria-modal="true" aria-labelledby="password-title"><h2 id="password-title">Change your password</h2><p>You will sign in again after changing your password.</p>{error&&<p role="alert">{error}</p>}<form onSubmit={async e=>{e.preventDefault();const form=new FormData(e.currentTarget);setBusy(true);setError('');try{await call('/password',{current_password:form.get('current_password'),new_password:form.get('new_password')});setPasswordOpen(false);setSession(null);setMessage('Password changed. Please sign in again.');}catch(failure){setError((failure as Error).message);}finally{setBusy(false);}}}><label>Current password<input type="password" name="current_password" autoComplete="current-password" required maxLength={128}/></label><label>New password<input type="password" name="new_password" autoComplete="new-password" minLength={1} maxLength={128} required/></label><button disabled={busy}>Save password</button></form><button onClick={()=>setPasswordOpen(false)}>Cancel</button></section></div>}

  </>;
}
