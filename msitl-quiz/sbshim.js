// Bridge: gives the quiz page the same small API it used inside Claude (claude.use('db'|'user'|'downloads'|'assets')),
// backed by Supabase. Participants need no login: each browser gets its own id and secret. The host signs in with a password.
(function(){
  const CFG=window.QUIZ_CFG;
  const sb=window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:false}});
  const LS=(k,v)=>{try{if(v===undefined)return localStorage.getItem(k);if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v)}catch(e){return null}};
  // participant identity (per browser)
  let pid=LS('mq.pid'),psec=LS('mq.psec');
  const rnd=n=>{const a=new Uint8Array(n);crypto.getRandomValues(a);return [...a].map(b=>b.toString(16).padStart(2,'0')).join('')};
  if(!pid){pid='p_'+rnd(10);LS('mq.pid',pid)}
  if(!psec){psec=rnd(16);LS('mq.psec',psec)}
  // host password (kept in this browser only after a successful sign-in)
  let hostPw=LS('mq.hostpw')||'';
  const cache=new Map();           // path -> data (public docs)
  const subs=new Set();            // {match(path), fire()}
  const notify=path=>subs.forEach(s=>{if(s.match(path))s.fire()});
  // public docs: one initial load + realtime for every change
  let loaded=false;const ready=(async()=>{
    const {data,error}=await sb.from('quiz_docs').select('path,data');
    if(error)throw error;
    (data||[]).forEach(r=>cache.set(r.path,r.data));loaded=true;
    sb.channel('quiz_docs').on('postgres_changes',{event:'*',schema:'public',table:'quiz_docs'},p=>{
      const row=p.new&&p.new.path?p.new:p.old;if(!row||!row.path)return;
      if(p.eventType==='DELETE')cache.delete(row.path);else cache.set(row.path,p.new.data);
      notify(row.path);
    }).subscribe();
    // safety net: refresh every 20 s in case a realtime message was missed
    setInterval(async()=>{const {data}=await sb.from('quiz_docs').select('path,data');if(!data)return;const seen=new Set();
      data.forEach(r=>{seen.add(r.path);if(JSON.stringify(cache.get(r.path))!==JSON.stringify(r.data)){cache.set(r.path,r.data);notify(r.path)}});
      [...cache.keys()].forEach(k=>{if(!seen.has(k)){cache.delete(k);notify(k)}})},20000);
  })();
  // host-only docs (questions, quizzes, reports): read through a password-checked function
  const hcache=new Map();
  async function hostLoad(prefix){if(!hostPw)return;const {data,error}=await sb.rpc('quiz_host_get',{pw:hostPw,prefix});if(error)throw error;
    [...hcache.keys()].filter(k=>k.startsWith(prefix)).forEach(k=>hcache.delete(k));(data||[]).forEach(r=>hcache.set(r.path,r.data))}
  const isHostPath=p=>p.startsWith('host/');
  const snapDoc=(p,d)=>({exists:d!==undefined&&d!==null,data:()=>d,id:p.split('/').pop(),metadata:{fromCache:false}});
  const db={
    doc(path){return{
      onSnapshot(cb,err){
        const fire=()=>cb(snapDoc(path,isHostPath(path)?hcache.get(path):cache.get(path)));
        const s={match:p=>p===path,fire};subs.add(s);
        (isHostPath(path)?hostLoad(path):ready).then(fire,e=>err&&err(e));
        return()=>subs.delete(s)},
      async get(){if(isHostPath(path))await hostLoad(path);else await ready;return snapDoc(path,isHostPath(path)?hcache.get(path):cache.get(path))},
      async set(v){
        const data=JSON.parse(JSON.stringify(v));
        if(path==='players/'+pid){const {error}=await sb.rpc('quiz_player_put',{pid,secret:psec,payload:data});if(error)throw error;cache.set(path,data);notify(path);return}
        if(!hostPw)throw new Error('Host seidauk tama');
        const {error}=await sb.rpc('quiz_host_put',{pw:hostPw,p:path,payload:data});if(error)throw error;
        if(isHostPath(path))hcache.set(path,data);else cache.set(path,data);notify(path);
      },
      async delete(){if(!hostPw)throw new Error('Host seidauk tama');const {error}=await sb.rpc('quiz_host_delete',{pw:hostPw,p:path});if(error)throw error;cache.delete(path);hcache.delete(path);notify(path)}
    }},
    collection(c){const pre=c+'/';return{
      onSnapshot(cb,err){
        const src=()=>isHostPath(pre)?hcache:cache;
        const fire=()=>cb({docs:[...src().entries()].filter(([k])=>k.startsWith(pre)&&!k.slice(pre.length).includes('/')).map(([k,d])=>({id:k.slice(pre.length),data:()=>d,exists:true}))});
        const s={match:p=>p.startsWith(pre),fire};subs.add(s);
        (isHostPath(pre)?hostLoad(pre):ready).then(fire,e=>err&&err(e));
        if(isHostPath(pre))s.poll=setInterval(()=>hostLoad(pre).then(fire,()=>{}),15000);
        return()=>{subs.delete(s);clearInterval(s.poll)}}
    }}
  };
  // host sign-in screen (opened with #host, or automatically on the display if this browser already signed in)
  async function check(pw){const {data,error}=await sb.rpc('quiz_host_check',{pw});return !error&&data===true}
  let hostOk=null;
  function hostState(){
    if(hostOk)return hostOk;
    hostOk=(async()=>{
      if(hostPw&&await check(hostPw))return true;
      if(hostPw){hostPw='';LS('mq.hostpw',null)}
      if(location.hash!=='#host')return false;
      return await new Promise(res=>{
        const o=document.createElement('div');o.id='hostLogin';
        o.innerHTML=`<div class="hl-box"><img src="logo.png" alt="MSI" style="height:80px"><h2>Tama nu'udar host</h2><p>Hakerek password host.</p>
          <input type="password" id="hlPw" autocomplete="current-password" placeholder="Password host"><p id="hlMsg" class="hl-msg"></p>
          <div class="hl-row"><button type="button" id="hlNo" class="hl-ghost">Tama nu'udar partisipante</button><button type="button" id="hlGo">Tama</button></div></div>`;
        document.body.appendChild(o);const i=o.querySelector('#hlPw');i.focus();
        const go=async()=>{const pw=i.value;o.querySelector('#hlMsg').textContent='Verifika hela…';
          if(await check(pw)){hostPw=pw;LS('mq.hostpw',pw);o.remove();res(true)}else o.querySelector('#hlMsg').textContent='Password sala. Koko fali.'};
        o.querySelector('#hlGo').onclick=go;i.addEventListener('keydown',e=>{if(e.key==='Enter')go()});
        o.querySelector('#hlNo').onclick=()=>{o.remove();history.replaceState(null,'',location.pathname);res(false)};
      });
    })();
    return hostOk;
  }
  window.quizHostLogout=()=>{LS('mq.hostpw',null);location.hash='';location.reload()};
  const user={id:async()=>pid,me:async()=>({id:pid}),canEdit:async()=>!!(await hostState()),isOwner:async()=>!!(await hostState()),can:async()=>true};
  const downloads={save:async({filename,data})=>{const b=data instanceof Blob?data:new Blob([data]);const u=URL.createObjectURL(b);const a=document.createElement('a');a.href=u;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000);return{status:'saved'}}};
  window.claude={use:async n=>n==='db'?db:n==='user'?user:n==='downloads'?downloads:null};
})();
