/* Feedback outside Claude: the page's own claude.use('db'|'user'|'downloads') calls are answered by Supabase.
   Participants need no login: each phone keeps a random id + secret (only that phone can read or change its answer).
   #admin asks for the host password (same as Quiz/Music) to read all answers and change the settings. */
(function(){
  const CFG = window.QUIZ_CFG, sb = supabase.createClient(CFG.url, CFG.key, {auth:{persistSession:false}});
  const ls = {get:k=>{try{return localStorage.getItem(k)}catch(e){return null}}, set:(k,v)=>{try{v==null?localStorage.removeItem(k):localStorage.setItem(k,v)}catch(e){}}};
  const hex = n=>[...crypto.getRandomValues(new Uint8Array(n))].map(b=>b.toString(16).padStart(2,'0')).join('');
  let pid = ls.get('fb.pid'), secret = ls.get('fb.secret');
  if(!/^p_[a-f0-9]{20}$/.test(pid||'') || !secret){ pid='p_'+hex(10); secret=hex(16); ls.set('fb.pid',pid); ls.set('fb.secret',secret); }
  let pw = ls.get('mq.hostpw') || '', admin = false;

  async function checkAdmin(){ if(!pw) return false; const {data} = await sb.rpc('quiz_host_check', {pw}); admin = data===true; if(!admin){ pw=''; ls.set('mq.hostpw',null);} return admin; }

  /* poll-based snapshots: config every 10 s, own answer once, all answers (admin) every 8 s */
  function snap(exists, data){ return {exists, data:()=>data}; }
  function poll(fn, ms, cb, err){ let stop=false; const run=async()=>{ if(stop) return; try{ await fn(cb); }catch(e){ err&&err(e); } if(ms&&!stop) setTimeout(run, ms); }; run(); return ()=>{stop=true}; }

  const db = {
    doc(path){
      return {
        onSnapshot(cb, err){
          if(path==='config/main') return poll(async cb=>{ const {data,error}=await sb.from('fb_docs').select('data').eq('path','config/main').maybeSingle(); if(error) throw error; cb(snap(!!data, data&&data.data)); }, 10000, cb, err);
          if(path==='responses/'+pid) return poll(async cb=>{ const {data,error}=await sb.rpc('fb_get',{pid,secret}); if(error) throw error; cb(snap(!!data, data)); }, 0, cb, err);
          return ()=>{};
        },
        async set(value){
          if(path==='responses/'+pid){ const {error}=await sb.rpc('fb_put',{pid,secret,payload:value}); if(error) throw new Error(/closed/.test(error.message)?'Feedback taka ona':'La konsege haruka. Koko fali.'); return; }
          if(path==='config/main'){ const {data,error}=await sb.rpc('fb_admin_put',{pw,payload:value}); if(error||data!==true) throw new Error('Password host la loos'); return; }
          throw new Error('not allowed');
        }
      };
    },
    collection(path){
      return { onSnapshot(cb, err){
        if(path!=='responses'||!admin) return ()=>{};
        return poll(async cb=>{ const {data,error}=await sb.rpc('fb_admin_list',{pw}); if(error) throw error;
          const o=data||{}; cb({docs:Object.keys(o).map(id=>({id, data:()=>o[id]}))}); }, 8000, cb, err);
      }};
    }
  };
  const user = { id: async()=>pid, canEdit: async()=>admin };
  const downloads = { save: async({filename, data, mimeType})=>{
    const blob = data instanceof Blob ? data : new Blob([data], {type: mimeType||'application/octet-stream'});
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=filename; document.body.appendChild(a); a.click();
    setTimeout(()=>{URL.revokeObjectURL(a.href); a.remove();}, 4000); } };

  /* host login for #admin, shown before the page asks claude.use */
  function gate(){ return new Promise(res=>{
    const o=document.createElement('div'); o.className='fbgate';
    o.innerHTML='<form class="fbgbox"><h2>🔐 Admin feedback</h2><p>Hatama password host (hanesan Quiz no Music).</p><input type="password" autocomplete="current-password" required aria-label="Password"><div class="r"><button type="submit">Tama</button><a href="#">Ba formuláriu</a></div><p class="e"></p></form>';
    document.body.appendChild(o); const f=o.querySelector('form'), i=o.querySelector('input'); i.focus();
    o.querySelector('a').onclick=e=>{ e.preventDefault(); o.remove(); location.hash=''; res(false); };
    f.onsubmit=async e=>{ e.preventDefault(); pw=i.value; if(await checkAdmin()){ ls.set('mq.hostpw',pw); o.remove(); res(true);} else o.querySelector('.e').textContent='Password la loos.'; };
  }); }
  const ready = (async()=>{ await checkAdmin(); if(location.hash==='#admin' && !admin) await gate(); })();

  window.claude = { use: async name=>{ await ready; return name==='db'?db:name==='user'?user:name==='downloads'?downloads:null; } };
  addEventListener('hashchange', async()=>{ if(location.hash==='#admin' && !admin){ if(await gate()) location.reload(); } });
})();
