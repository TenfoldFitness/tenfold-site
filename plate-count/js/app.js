/* Plate Count — Tenfold Method client portal app.
   Local-first: everything saves on the device instantly and syncs to Supabase
   (plate_days / plate_profile, row-level security per user) when online. */
(function(){
"use strict";

var ADMIN_EMAIL = "tenfoldfunctional@gmail.com";
var DEV = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /[?&]dev=1/.test(location.search);
var FOODS = window.FOODS || [];
var MEALS = ["Breakfast","Lunch","Dinner","Snacks"];
var DEF_TARGETS = {k:1900,p:160,c:189,f:56};
var uid = null, userEmail = "";
var ENT = null;   /* what this client is entitled to see; null = no limits (dev) */
var TRACK = "";   /* "starter" = coach-provisioned account on the 3-cycle starter program (set from app_metadata at sign-in) */
var META = {};    /* the signed-in user's user_metadata (first_name, must_change_password) */
function isStarter(){ return TRACK==="starter"; }
/* Two ways onto the starter program: a coach-provisioned account (PROVISIONED, fixed at sign-in), or a member
   who chose it themselves (S.profile.plan). The coach-only extras, shared music and the workout buddy, stay with PROVISIONED. */
var PROVISIONED = false;
function canChoosePlan(){ return !PROVISIONED&&userEmail!==ADMIN_EMAIL&&!!(window.STARTER_PHASES&&window.STARTER_PHASES.length); }
/* Every client can send the coach a question; the coach's own account has nobody to ask. */
function canAskCoach(){ return !!userEmail&&userEmail!==ADMIN_EMAIL; }
function firstName(){
  var n=(META.first_name||S.profile.name||userEmail.split("@")[0]||"").toString().trim();
  return n?n.charAt(0).toUpperCase()+n.slice(1):"there";
}

/* Warm color drift: --warm goes from 0 (top of the page) to 1 (bottom) as you scroll; the stylesheet blends the backdrop colors with it. */
(function(){
  var queued=false;
  function update(){ queued=false; var max=Math.max(1,document.documentElement.scrollHeight-window.innerHeight);
    document.documentElement.style.setProperty("--warm",Math.min(1,Math.max(0,window.scrollY/max)).toFixed(3)); }
  window.addEventListener("scroll",function(){ if(!queued){ queued=true; requestAnimationFrame(update); } },{passive:true});
  window.addEventListener("resize",update); update();
})();

/* ================= tiny helpers ================= */
function $(id){ return document.getElementById(id); }
function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];}); }
function pad(n){ return n<10?"0"+n:""+n; }
function keyOf(d){ return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate()); }
function todayKey(){ return keyOf(new Date()); }
function parseKey(k){ var p=k.split("-"); return new Date(+p[0],+p[1]-1,+p[2]); }
function shiftKey(k,n){ var d=parseKey(k); d.setDate(d.getDate()+n); return keyOf(d); }
function daysBetween(a,b){ var pa=a.split("-"),pb=b.split("-"); return Math.round((Date.UTC(+pb[0],+pb[1]-1,+pb[2])-Date.UTC(+pa[0],+pa[1]-1,+pa[2]))/86400000); }
function wdIndex(k){ return (parseKey(k).getDay()+6)%7; }
function mondayOf(k){ return shiftKey(k,-wdIndex(k)); }
function prettyDate(k,opt){ return parseKey(k).toLocaleDateString(undefined,opt||{weekday:"long",month:"short",day:"numeric"}); }
function r0(n){ return Math.round(n); }
function r1(n){ return Math.round(n*10)/10; }
function slug(x){ return String(x).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,""); }
function num(v){ var n=parseFloat(v); return isNaN(n)?null:n; }
function safe(fn){ try{ fn(); }catch(e){ console.error(e); showErr(e); } }
var errTimer=0;
function showErr(e){
  var t=$("toast"); t.innerHTML="<span>Something went wrong: "+esc((e&&e.message)||e)+"</span><button type='button' id='toastX'>OK</button>";
  t.hidden=false; $("toastX").onclick=function(){t.hidden=true;};
  clearTimeout(errTimer); errTimer=setTimeout(function(){t.hidden=true;},8000);
}
window.addEventListener("unhandledrejection",function(ev){ console.error(ev.reason); });

/* ================= state ================= */
var S = {
  date: todayKey(), tab: "fuel",
  days: {}, normalized: {},
  /* programStart is set to the client's own first day (see start()); it is never a shared default. */
  profile: {targets:Object.assign({},DEF_TARGETS), programStart:"", programIdx:0, plyoLevel:0, custom:[], updatedAt:0},
  openEx: null, dirty:{days:{},profile:false}, pulled:false, syncOff:false
};

function normDay(d){
  if(!d||typeof d!=="object") d={};
  var out={entries:[],weight:null,sets:{},period:!!d.period,updatedAt:+d.updatedAt||0,exSwaps:{},wd:null,cardio:{done:false,miles:null,minutes:null,type:""},extras:[]};
  (Array.isArray(d.extras)?d.extras:[]).forEach(function(e){
    if(e&&typeof e.name==="string"&&e.name.trim()) out.extras.push({id:String(e.id||slug(e.name)),name:e.name.trim().slice(0,60),s:Math.max(1,Math.min(10,+e.s||3))});
  });
  (Array.isArray(d.entries)?d.entries:[]).forEach(function(e){
    if(!e||typeof e!=="object") return;
    out.entries.push({name:String(e.name==null?"":e.name),amt:String(e.amt==null?"":e.amt),
      meal:MEALS.indexOf(e.meal)<0?"Snacks":e.meal,k:+e.k||0,p:+e.p||0,c:+e.c||0,f:+e.f||0});
  });
  if(d.sets&&typeof d.sets==="object") Object.keys(d.sets).forEach(function(kk){
    var v=d.sets[kk]; if(v&&typeof v==="object") out.sets[kk]={w:v.w==null?null:v.w,reps:v.reps==null?null:v.reps,done:!!v.done};
  });
  if(d.weight!=null&&d.weight!==""){ var w=parseFloat(d.weight); if(!isNaN(w)) out.weight=w; }
  if(d.exSwaps&&typeof d.exSwaps==="object") Object.keys(d.exSwaps).forEach(function(kk){ if(typeof d.exSwaps[kk]==="string") out.exSwaps[kk]=d.exSwaps[kk]; });
  /* Paired exercises from the original app: kept as-is so no logged data is ever lost. */
  out.pairs={};
  if(d.pairs&&typeof d.pairs==="object") Object.keys(d.pairs).forEach(function(kk){
    var v=d.pairs[kk]; if(v&&typeof v==="object"&&typeof v.n==="string") out.pairs[kk]={n:v.n,bodyPart:typeof v.bodyPart==="string"?v.bodyPart:""};
  });
  if(typeof d.wd==="number"&&d.wd>=0&&d.wd<7) out.wd=d.wd;
  out.free=!!d.free;   /* "Freestyle": you did your own workout instead of the planned one */
  if(d.cardio&&typeof d.cardio==="object"){
    out.cardio.done=!!d.cardio.done; out.cardio.miles=num(d.cardio.miles); out.cardio.minutes=num(d.cardio.minutes);
    out.cardio.type=typeof d.cardio.type==="string"?d.cardio.type:"";
  }
  return out;
}
/* A date's object is normalized once, then stays the same object, so edits made
   anywhere are always what gets saved. */
function day(k){
  if(!S.days[k]||!S.normalized[k]){ S.days[k]=normDay(S.days[k]); S.normalized[k]=true; }
  return S.days[k];
}
function cur(){ return day(S.date); }

/* ================= local save + cloud sync ================= */
function lsKey(){ return "platecount2:"+uid; }
var lsBroken=false;
function lsSave(){
  try{
    localStorage.setItem(lsKey(),JSON.stringify({d:S.days,p:S.profile,dirty:S.dirty}));
    if(lsBroken){ lsBroken=false; showSync(); }
  }catch(e){
    /* This device could not keep the entry. Say so plainly: the cloud copy may be the only copy. */
    if(!lsBroken){ lsBroken=true; showSync(); toast("Couldn’t save on this device. Storage may be full or blocked."); }
  }
}
function lsLoad(){
  try{
    var o=JSON.parse(localStorage.getItem(lsKey())||"null"); if(!o) return;
    if(o.d) Object.keys(o.d).forEach(function(k){ if(/^\d{4}-\d{2}-\d{2}$/.test(k)) S.days[k]=normDay(o.d[k]); });
    if(o.p) mergeProfile(o.p,true);
    if(o.dirty&&o.dirty.days) S.dirty=o.dirty;
    migrateProfile();
  }catch(e){}
}
function mergeProfile(p,force){
  if(!p||typeof p!=="object") return;
  if(!force&&(+p.updatedAt||0)<=(S.profile.updatedAt||0)){
    /* keep ours, but never lose custom foods that exist only on the other side */
    unionCustom(p.custom); return;
  }
  var t=p.targets||{}, d=S.profile;
  d.targets={k:+t.k||DEF_TARGETS.k,p:+t.p||DEF_TARGETS.p,c:+t.c||DEF_TARGETS.c,f:+t.f||DEF_TARGETS.f};
  if(/^\d{4}-\d{2}-\d{2}$/.test(p.programStart)) d.programStart=p.programStart;
  if(typeof p.programIdx==="number") d.programIdx=p.programIdx;
  if(typeof p.plyoLevel==="number") d.plyoLevel=p.plyoLevel;
  d.proteinPerLb=(typeof p.proteinPerLb==="number"&&p.proteinPerLb>=0)?p.proteinPerLb:null;
  if(typeof p.onboarded==="boolean") d.onboarded=p.onboarded;
  if(p.goal==="lose"||p.goal==="maintain"||p.goal==="build") d.goal=p.goal;
  ["goalWeight","bf","goalBfLo","goalBfHi"].forEach(function(f){ d[f]=(typeof p[f]==="number"&&isFinite(p[f]))?p[f]:null; });
  d.cardioBump=(typeof p.cardioBump==="number"&&p.cardioBump>0)?Math.min(p.cardioBump,60):0;
  d.bonusEx=(typeof p.bonusEx==="number"&&p.bonusEx>0)?Math.min(Math.round(p.bonusEx),2):0;
  ["calAdjAt","cardioBumpAt","planDismissAt","bonusAt","goalDate"].forEach(function(f){ d[f]=/^\d{4}-\d{2}-\d{2}$/.test(p[f])?p[f]:null; });
  /* Exercises swapped out because they were skipped two weeks running: original name -> replacement, the date, and names already rejected. */
  d.exReplace={}; d.exReplaceAt={}; d.exRejected={};
  if(p.exReplace&&typeof p.exReplace==="object") Object.keys(p.exReplace).slice(0,80).forEach(function(n){
    if(typeof p.exReplace[n]!=="string") return; d.exReplace[n.slice(0,80)]=p.exReplace[n].slice(0,80);
    var at=p.exReplaceAt&&p.exReplaceAt[n]; if(/^\d{4}-\d{2}-\d{2}$/.test(at)) d.exReplaceAt[n.slice(0,80)]=at;
  });
  if(p.exRejected&&typeof p.exRejected==="object") Object.keys(p.exRejected).slice(0,80).forEach(function(n){
    if(Array.isArray(p.exRejected[n])) d.exRejected[n.slice(0,80)]=p.exRejected[n].filter(function(x){ return typeof x==="string"; }).slice(0,12).map(function(x){ return x.slice(0,80); });
  });
  if(p.mig1900===true) d.mig1900=true;
  /* Scale: whether a key is on, and the newest reading already copied in (never goes backwards, so old readings are not re-applied). */
  if(typeof p.scaleOn==="boolean") d.scaleOn=p.scaleOn;
  d.scaleAt=Math.max(+d.scaleAt||0,+p.scaleAt||0);
  d.xset=(p.xset&&typeof p.xset==="object"&&typeof p.xset.m==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(p.xset.at)&&/^\d{4}-\d{2}-\d{2}$/.test(p.xset.until))?{m:p.xset.m.slice(0,20),at:p.xset.at,until:p.xset.until}:null;
  if(p.plan==="starter"||p.plan==="full") d.plan=p.plan;   /* the program a member chose for themselves */
  /* Exercises the client starred as favourites, and a note left by the last phase change until it is dismissed. */
  d.favs=(Array.isArray(p.favs)?p.favs:[]).filter(function(x){ return typeof x==="string"&&x; }).slice(0,60).map(function(x){ return x.slice(0,80); });
  d.phaseNote=(p.phaseNote&&typeof p.phaseNote==="object"&&typeof p.phaseNote.from==="string"&&typeof p.phaseNote.to==="string")?{from:p.phaseNote.from.slice(0,12),to:p.phaseNote.to.slice(0,12)}:null;
  if(p.injuries&&typeof p.injuries==="object") d.injuries={
    areas:(Array.isArray(p.injuries.areas)?p.injuries.areas:[]).filter(function(a){ return typeof a==="string"; }).slice(0,12).map(function(a){ return a.slice(0,30); }),
    notes:typeof p.injuries.notes==="string"?p.injuries.notes.slice(0,500):""};
  ["name","email","track"].forEach(function(f){ if(typeof p[f]==="string") d[f]=p[f].slice(0,120); });
  d.updatedAt=+p.updatedAt||0;
  unionCustom(p.custom);
}
/* One-time move to 1900 kcal and a fixed 160 g protein, plus the June 1, 2027 goal (135 lb, 18% body fat).
   Runs once, only on a self-programmed account (no coach-set goal), and never overwrites a goal that is already set. */
function migrateProfile(){
  var P=S.profile; if(P.mig1900||P.goal||isStarter()||userEmail!==ADMIN_EMAIL) return;
  P.mig1900=true;
  if(P.targets.k===2100) P.targets={k:1900,p:160,c:189,f:56};
  else if(P.targets.p<160) P.targets.p=160;
  P.proteinPerLb=0;   /* hold 160 g flat instead of 1 g per lb of bodyweight */
  if(P.goalWeight==null) P.goalWeight=135;
  if(P.goalBfLo==null&&P.goalBfHi==null){ P.goalBfLo=18; P.goalBfHi=18; }
  if(!P.goalDate) P.goalDate="2027-06-01";
  if(P.bf==null) P.bf=22;   /* current body fat per the Nov 2026 projection; update it under Edit goal */
  P.updatedAt=Date.now(); S.dirty.profile=true;
}
function unionCustom(list){
  if(!Array.isArray(list)) return;
  var have={}; S.profile.custom.forEach(function(c){ have[c.n.toLowerCase()]=1; });
  list.forEach(function(c){ if(c&&typeof c.n==="string"&&!have[c.n.toLowerCase()]){ S.profile.custom.push(c); have[c.n.toLowerCase()]=1; } });
  S.profile.custom=S.profile.custom.slice(0,300);
}
var flushTimer=0, retryTimer=0, retryDelay=0;
function persistDay(k){
  if(roBlocked()) return;
  var d=day(k); d.updatedAt=Date.now(); S.dirty.days[k]=true; lsSave(); queueFlush();
  if(!autoMoving) maybeAutoMove(k);
  if(k===todayKey()) pmSync();
}
/* ---- A missed workout done the next day moves itself onto the day it was really done ----
   When the first set (or cardio) is logged on YESTERDAY while today has no training yet, the
   workout is moved onto today, so it counts against today's food. The rest of this week moves
   back a day (Sunday's rest day is used), the same as "Move the rest of this week". Undoable. */
var autoMoving=false;
function trainCount(k){
  var d=S.days[k]; if(!d) return 0;
  var n=Object.keys(d.sets||{}).filter(function(x){ return d.sets[x].done; }).length;
  return n+((d.cardio&&d.cardio.done)?1:0);
}
function maybeAutoMove(k){
  var t=todayKey();
  if(k!==shiftKey(t,-1)||S.date!==k||trainCount(k)!==1) return;     /* only the first log on yesterday's page */
  if(wdIndex(t)===0||!weekShiftOK(t)) return;                        /* needs yesterday in the same week and a free rest of week */
  if(day(k).free) return;
  var pd=daysFor(PROGRAMS[programPos(k).idx]||program(),k);
  if(pd.length<7) return;
  setTimeout(function(){ autoMoveWorkout(k,t); },0);                 /* after the tap or field finishes updating */
}
/* Yesterday already has a logged workout and today is still free: it can be moved onto today by hand. */
function canMoveToToday(rd){
  var t=todayKey();
  return rd===shiftKey(t,-1)&&wdIndex(t)>0&&trainCount(rd)>0&&!day(rd).free&&weekShiftOK(t);
}
function autoMoveWorkout(k,t,force){
  if(trainCount(k)<1||(!force&&trainCount(k)!==1)||!weekShiftOK(t)) return;
  var F=["sets","pairs","cardio","extras","exSwaps","free"], dk=day(k), dt=day(t), end=shiftKey(mondayOf(t),6);
  var snap={k:{},t:{},wd:[]}, srcWd=workoutIdx(k), old={};
  F.forEach(function(f){ snap.k[f]=JSON.parse(JSON.stringify(dk[f]===undefined?null:dk[f])); snap.t[f]=JSON.parse(JSON.stringify(dt[f]===undefined?null:dt[f])); });
  for(var d=k; d<=end; d=shiftKey(d,1)) old[d]=workoutIdx(d);
  for(var d2=t; d2<=end; d2=shiftKey(d2,1)){ snap.wd.push([d2,day(d2).wd]); var src=old[shiftKey(d2,-1)]; day(d2).wd=(src===wdIndex(d2))?null:src; }
  F.forEach(function(f){ if(dk[f]!==undefined) dt[f]=JSON.parse(JSON.stringify(dk[f])); });
  dk.sets={}; dk.pairs={}; dk.cardio={done:false,miles:null,minutes:null,type:""}; dk.extras=[]; dk.exSwaps={}; dk.free=false;
  autoMoving=true;
  for(var d3=k; d3<=end; d3=shiftKey(d3,1)) persistDay(d3);
  autoMoving=false;
  S.date=t; S.openEx=null; renderAll(); window.scrollTo(0,0);
  var nm=prettyDate(k,{weekday:"long"});
  toast("Moved "+nm+"’s workout to today so it counts for today","Undo",function(){
    F.forEach(function(f){ if(snap.k[f]===null) delete dk[f]; else dk[f]=snap.k[f]; if(snap.t[f]===null) delete dt[f]; else dt[f]=snap.t[f]; });
    snap.wd.forEach(function(u){ day(u[0]).wd=u[1]; });
    autoMoving=true; for(var d4=k; d4<=end; d4=shiftKey(d4,1)) persistDay(d4); autoMoving=false;
    S.date=k; renderAll();
  });
}
function persistProfile(){
  if(roBlocked()) return;
  S.profile.updatedAt=Date.now(); S.dirty.profile=true; lsSave(); queueFlush();
}
function pendingCount(){ return Object.keys(S.dirty.days).length+(S.dirty.profile?1:0); }
function queueFlush(){
  if(DEV||!uid) return;
  if(S.syncOff){ setSync("off","Saved on this device (cloud backup isn’t set up yet)"); return; }
  if(!navigator.onLine){ setSync("off","Offline — saved on this device"); return; }
  setSync("busy","Saving…");
  clearTimeout(flushTimer); flushTimer=setTimeout(flush,900);
}
/* The pill says, in words, whether what you just entered is saved. */
var syncState={state:"busy",title:""};
function setSync(state,title){ syncState={state:state,title:title||""}; showSync(); }
function showSync(){
  var state=lsBroken?"bad":syncState.state;
  var title=lsBroken?"Couldn’t save on this device. Storage may be full or blocked.":syncState.title;
  var el=$("syncdot"); el.className="syncdot "+state; el.title=title; el.setAttribute("aria-label","Save status: "+(title||state));
  var f=$("syncNote"); if(f) f.textContent=title;
  var t=$("synctext"), p=$("syncpill"), n=pendingCount(), txt;
  if(state==="ok") txt="Saved";
  else if(state==="busy") txt=/Sync/.test(title)?"Syncing…":(title?"Saving…":"");
  else if(state==="bad") txt="Not saved";
  else if(/Offline/.test(title)) txt=n?("Offline · "+n+" waiting"):"Offline · saved";
  else txt=n?(n+" waiting to back up"):"Saved on device";
  if(t) t.textContent=txt;
  if(p){ p.className="syncpill "+state; p.title=title; }
}
function flush(){
  if(DEV||!uid||S.syncOff||!S.pulled) return Promise.resolve();
  if(!navigator.onLine){ setSync("off","Offline — saved on this device"); return Promise.resolve(); }
  var keys=Object.keys(S.dirty.days), prof=S.dirty.profile;
  if(!keys.length&&!prof){ setSync("ok","Saved and backed up"); return Promise.resolve(); }
  setSync("busy","Saving…");
  var jobs=[];
  if(keys.length){
    var rows=keys.map(function(k){ return {user_id:uid,day:k,data:JSON.parse(JSON.stringify(day(k))),updated_at:new Date().toISOString()}; });
    jobs.push(supabaseClient.from("plate_days").upsert(rows,{onConflict:"user_id,day"}).then(function(r){
      if(r.error) throw r.error; keys.forEach(function(k){ delete S.dirty.days[k]; });
    }));
  }
  if(prof){
    jobs.push(supabaseClient.from("plate_profile").upsert({user_id:uid,data:JSON.parse(JSON.stringify(S.profile)),updated_at:new Date().toISOString()},{onConflict:"user_id"}).then(function(r){
      if(r.error) throw r.error; S.dirty.profile=false;
    }));
  }
  return Promise.all(jobs).then(function(){
    retryDelay=0; clearTimeout(retryTimer); lsSave();
    if(pendingCount()){ setSync("busy","Saving…"); queueFlush(); } else setSync("ok","Saved and backed up");
  }).catch(function(e){
    console.warn("sync failed",e); setSync("off","Saved on this device — will back up when connected");
    /* keep trying quietly while online, backing off up to a minute */
    clearTimeout(retryTimer); retryDelay=Math.min(60000,(retryDelay||2000)*2); retryTimer=setTimeout(flush,retryDelay);
  });
}
function setScore(v){ return (v&&v.w!=null?1:0)+(v&&v.reps!=null?1:0)+(v&&v.done?1:0); }
function mergeSets(a,b){
  var out={}; a=a||{}; b=b||{};
  Object.keys(a).concat(Object.keys(b)).forEach(function(k){
    if(k in out) return; var av=a[k], bv=b[k];
    out[k]= !av?bv : !bv?av : (setScore(bv)>=setScore(av)?bv:av);
  });
  return out;
}
function acceptIncoming(k,data){
  var inc=normDay(data), ex=S.days[k];
  if(!ex){ S.days[k]=inc; S.normalized[k]=true; return; }
  ex=day(k);
  var newer=inc.updatedAt>(ex.updatedAt||0), win=newer?inc:ex;
  win.sets=mergeSets(ex.sets,inc.sets);
  if(!win.entries.length){
    if(newer&&ex.entries.length) win.entries=ex.entries; else if(!newer&&inc.entries.length) win.entries=inc.entries;
  }
  S.days[k]=win; S.normalized[k]=true;
}
function pull(){
  if(DEV||!uid) { S.pulled=true; return Promise.resolve(); }
  setSync("busy","Syncing…");
  return Promise.all([
    supabaseClient.from("plate_days").select("day,data").eq("user_id",uid).order("day",{ascending:false}).limit(400),
    supabaseClient.from("plate_profile").select("data").eq("user_id",uid).maybeSingle()
  ]).then(function(res){
    var dr=res[0], pr=res[1];
    var missing=function(e){ return e&&(e.code==="42P01"||e.code==="PGRST205"||/does not exist|schema cache/i.test(e.message||"")); };
    if(missing(dr.error)||missing(pr.error)){ S.syncOff=true; S.pulled=true; setSync("off","Saved on this device (cloud backup isn’t set up yet)"); return; }
    if(dr.error||pr.error) throw (dr.error||pr.error);
    (dr.data||[]).forEach(function(row){ if(row&&/^\d{4}-\d{2}-\d{2}$/.test(row.day)) acceptIncoming(row.day,row.data); });
    if(pr.data&&pr.data.data) mergeProfile(pr.data.data,false); else S.dirty.profile=true;
    migrateProfile();
    S.pulled=true; lsSave(); softRender(); return flush();
  }).catch(function(e){
    console.warn("pull failed",e); setSync("off","Offline — saved on this device");
  });
}
window.addEventListener("online",function(){ (S.pulled?flush():pull()); });
window.addEventListener("offline",function(){ if(!DEV&&uid) setSync("off","Offline — saved on this device"); });
/* Tap the pill for the plain-words detail, and to back up right now */
var syncPill=$("syncpill");
if(syncPill) syncPill.onclick=function(){
  var n=pendingCount();
  if(lsBroken){ toast("This device couldn’t keep your latest entry. Free up some space or turn off private browsing, then try again."); return; }
  if(S.syncOff){ toast("Everything is saved on this device. Cloud backup isn’t set up yet."); return; }
  if(!navigator.onLine){ toast(n?"You’re offline. "+n+" change"+(n>1?"s":"")+" will back up when you’re online.":"You’re offline. Everything is saved on this device."); return; }
  toast("Checking…");
  (S.pulled?flush():pull()).then(function(){ toast(pendingCount()?"Not backed up yet. We’ll keep trying.":"All changes are saved and backed up."); });
};

/* ================= programs ================= */
var PROGRAMS=[];
(window.PHASES||[]).forEach(function(ph){ PROGRAMS.push({id:ph.id,name:ph.name,sub:ph.sub,note:ph.note,phase:ph,metric:{label:"Weight",ph:"lb"},days:((ph.id==="ph1"?window.DAYS:(window.DAYS_V2||window.DAYS))||[])}); });
PROGRAMS.push({
  id:"plyo1",name:"Plyo 1",note:"Warm up first with a complete dynamic or hurdle warm-up. 20 to 30 seconds rest between sets.",
  metric:{label:"Box / load",ph:"in or lb"},levels:[{name:"Level 1",s:2,r:"3"},{name:"Level 2",s:2,r:"5"}],
  days:[{name:"Plyo 1",title:"Plyo 1",ex:[
    {n:"Squat Jump Pause",cue:"Pause in the bottom, then jump. No countermovement out of the pause."},
    {n:"Tuck Jump",cue:"Knees to chest, land quietly."},
    {n:"Power Step Up",cue:"Drive through the top leg, full hip extension."},
    {n:"Relaxed Box Jump",cue:"Relaxed take-off. Land soft, do not crash the landing."},
    {n:"Speed Skater For Distance",cue:"Lateral bound for distance. Can be done with or without the boxes, on the ground."}]}]
},{
  id:"shock",name:"Total Body Shock",
  note:"Do this before strength or conditioning work, never after. Emphasize RESISTING the impact, not absorbing it. Two rounds through the five. 20 to 30 seconds rest between depth drop reps.",
  metric:{label:"Box / load",ph:"in or lb"},
  days:[{name:"Two rounds",title:"Two rounds",ex:[
    {n:"Depth Drop",s:2,r:"3",cue:"Round 1 and round 2. Rest 20 to 30 seconds between reps."},
    {n:"Clap Push Up",s:2,r:"5",cue:"Stiff through the trunk. Catch and resist."},
    {n:"Bicep Curl Shock",s:2,r:"5",cue:"Absorb the drop with the elbow flexors, then reverse it fast."},
    {n:"Speed Glute Ham Drops",s:2,r:"5",cue:"Resist the fall, do not free-fall into it."},
    {n:"Pull Up Drop",s:2,r:"5",cue:"Catch at the top position and resist the drop."}]}]
});
var MAIN_PROGRAMS=PROGRAMS.slice();
/* The starter track replaces the whole program list with the 3 starter cycles. */
function useStarterPrograms(){
  PROGRAMS.length=0;
  (window.STARTER_PHASES||[]).forEach(function(ph){ PROGRAMS.push({id:ph.id,name:ph.name,sub:ph.sub,note:ph.note,phase:ph,metric:{label:"Weight",ph:"lb"},days:window.STARTER_DAYS}); });
}
function useMainPrograms(){ PROGRAMS.length=0; MAIN_PROGRAMS.forEach(function(x){ PROGRAMS.push(x); }); }
/* Puts a member on the program they chose. Safe to call again after a sync brings the choice in from another device. */
function applyPlan(){
  if(PROVISIONED||!canChoosePlan()) return;
  var want=S.profile.plan==="starter";
  if(want&&!isStarter()){ TRACK="starter"; useStarterPrograms(); }
  else if(!want&&isStarter()){ TRACK=""; useMainPrograms(); }
  if(!PROGRAMS[S.profile.programIdx]) S.profile.programIdx=0;
  if(isLockedProgram(S.profile.programIdx)) S.profile.programIdx=lastUnlockedIdx();
}
var DEF_FOCUS={ph1:"h",ph2:"h",ph3:"s",ph4:"h",ph5:"s",ph6:"s"};
function program(){ return PROGRAMS[S.profile.programIdx]||PROGRAMS[0]; }
/* The Phase 2 to 6 weekly split changed. Days before this date keep the split they were logged under,
   so numbers entered on the old site still sit under the right workout. */
var NEW_SPLIT_FROM="2026-10-26";
function daysFor(p,dateKey){
  var X=personal(p,dateKey); if(X) return X.days;
  return (p.days===window.DAYS_V2&&window.DAYS&&dateKey<NEW_SPLIT_FROM)?window.DAYS:p.days;
}
/* Personal override (programs.js: window.PERSONAL): the coach login only, on the listed phases, between its dates.
   Everyone else, and every other date, gets the shared program. */
function personal(p,dateKey){
  if(userEmail!==ADMIN_EMAIL||!p) return null;
  /* PERSONAL_BLOCKS: several date and phase ranges, first match wins. Older programs.js has only PERSONAL. */
  var L=window.PERSONAL_BLOCKS||(window.PERSONAL?[window.PERSONAL]:[]);
  for(var i=0;i<L.length;i++){ var X=L[i]; if(X&&X.phases.indexOf(p.id)>=0&&dateKey>=X.from&&dateKey<=X.until) return X; }
  return null;
}
/* Deload: a fixed date range (PX.deload), or a week of the phase (PX.deloadWeek, counted from the program start). */
function inDeload(PX,p,rdate){
  if(!PX||!p) return false;
  if(PX.deload&&rdate>=PX.deload.from&&rdate<=PX.deload.to) return true;
  if(PX.deloadWeek&&S.profile.programStart){ var pos=programPosRaw(rdate), q=PROGRAMS[pos.idx]; return !!(q&&q.id===p.id&&pos.week===PX.deloadWeek); }
  return false;
}
function phaseTargets(p,dateKey){
  var X=personal(p,dateKey||todayKey());
  return X&&X.targets?X.targets:(p&&p.phase&&p.phase.targets);
}
function cardioCfg(k){ var X=personal(program(),k||todayKey()); return X&&X.cardio?X.cardio:null; }
function cardioSessions(){ var c=cardioCfg(); return c?c.sessions:4; }

/* ---- PM session reminder (coach login only: programs.js PERSONAL.pm) ----
   When every set of the morning lift is ticked and no cardio is logged, a "Next up" card shows and a reminder is saved
   to plate_reminders (reminders-setup.sql). A scheduled Supabase function (send-pm-reminders) sends it to this phone as a
   push notification once it is due. Logging the cardio cancels it. Nothing here touches anyone else's account. */
var VAPID_PUBLIC="BJgNqk58L2i_mHRAMfBE2XJ72wE-4eMqna5LHSUcM1LxUfFUJWNPuBleCmkVPFpco_qy8gjo35EZ7as-6MbDQrc";   /* PUBLIC key from `npx web-push generate-vapid-keys`. The private key lives only in Supabase secrets. */
var pm={on:false,sig:"",due:null};
function pmCfg(k){
  var X=personal(PROGRAMS[programPos(k).idx]||program(),k);
  /* Before the personal plan starts, the coach login can still switch reminders on, so the phone can be set up ahead of day one. */
  if(!X&&userEmail===ADMIN_EMAIL&&window.PERSONAL&&k<window.PERSONAL.from) X=window.PERSONAL;
  return (X&&X.pm)?X.pm:null;
}
function pmSupported(){ return !DEV&&"serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window; }
function cardioLogged(k){ var c=(S.days[k]||{}).cardio; return !!(c&&(c.done||c.minutes)); }
/* Same rule as the "Workout logged" message: every planned set is ticked. */
function workoutComplete(k){
  var pos=programPos(k), p=PROGRAMS[pos.idx]; if(!p||!p.phase) return false;
  var pd=daysFor(p,k); if(pd.length<7||day(k).free) return false;
  var wd=workoutIdx(k), d=pd[Math.min(wd,pd.length-1)]; if(!d||d.rest||!(d.ex||[]).length) return false;
  var items=buildItems(p,d,wd,k), sets=day(k).sets||{}, total=0, done=0;
  items.forEach(function(it){ for(var i=0;i<it.s;i++){ total++; if((sets[it.key+"|"+i]||{}).done) done++; } });
  return total>0&&done===total;
}
/* Due: delayMin after the lift, never sooner than 30 minutes from now, and not later than `latest` today. */
function pmDueAt(cfg){
  var now=Date.now(), t=now+(cfg.delayMin||240)*60000, hm=String(cfg.latest||"19:30").split(":"), lim=new Date();
  lim.setHours(+hm[0]||19,+hm[1]||0,0,0);
  return new Date(Math.max(now+30*60000,Math.min(t,lim.getTime())));
}
function pmRefresh(){ if(S.tab==="train"&&!typing()) renderTrain(); }
function pmSync(){
  var td=todayKey(); if(!uid||!pm.on||!pmSupported()) return;
  var cfg=pmCfg(td); if(!cfg) return;
  var done=workoutComplete(td), cl=cardioLogged(td), sig=td+"|"+done+"|"+cl; if(sig===pm.sig) return; pm.sig=sig;
  var tbl=supabaseClient.from("plate_reminders");
  if(done&&!cl){
    var cc=cardioCfg(td), due=pmDueAt(cfg);
    tbl.upsert({user_id:uid,day:td,due_at:due.toISOString(),title:"Time for your PM session",
      body:(cc?cc.perSession+" incline walk. ":"")+"Log it in Plate Count when you finish."},{onConflict:"user_id,day",ignoreDuplicates:true}).then(function(r){
      if(r.error){ console.warn(r.error); return; }
      supabaseClient.from("plate_reminders").select("due_at,sent_at").eq("user_id",uid).eq("day",td).maybeSingle().then(function(q){
        pm.due=(q.data&&!q.data.sent_at)?q.data.due_at:null; pmRefresh();
      });
    });
  } else if(cl){
    pm.due=null; tbl.delete().eq("user_id",uid).eq("day",td).is("sent_at",null).then(function(r){ if(r.error) console.warn(r.error); });
  }
}
function pmInit(){
  if(!pmSupported()||!VAPID_PUBLIC||!pmCfg(todayKey())) return;
  navigator.serviceWorker.ready.then(function(reg){ return reg.pushManager.getSubscription(); }).then(function(sub){
    pm.on=!!sub&&Notification.permission==="granted"; pm.sig=""; pmSync(); pmRefresh();
  }).catch(function(){});
}
function b64ToU8(s){ var p="=".repeat((4-s.length%4)%4), b=(s+p).replace(/-/g,"+").replace(/_/g,"/"), r=atob(b), o=new Uint8Array(r.length); for(var i=0;i<r.length;i++) o[i]=r.charCodeAt(i); return o; }
function pmEnable(){
  if(!VAPID_PUBLIC){ toast("Reminders aren’t set up on the server yet."); return; }
  Notification.requestPermission().then(function(perm){
    if(perm!=="granted"){ toast("Notifications are blocked. Allow them for Plate Count in your phone’s settings, then try again."); return; }
    return navigator.serviceWorker.ready.then(function(reg){
      return reg.pushManager.getSubscription().then(function(s){ return s||reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64ToU8(VAPID_PUBLIC)}); });
    }).then(function(sub){
      var j=sub.toJSON();
      return supabaseClient.from("plate_push_subs").upsert({user_id:uid,endpoint:j.endpoint,p256dh:j.keys.p256dh,auth:j.keys.auth,ua:String(navigator.userAgent).slice(0,200)},{onConflict:"endpoint"});
    }).then(function(r){
      if(r.error) throw r.error;
      pm.on=true; pm.sig=""; toast("Phone reminders are on"); pmSync(); pmRefresh();
    });
  }).catch(function(e){ showErr(e); });
}
function pmDisable(){
  navigator.serviceWorker.ready.then(function(reg){ return reg.pushManager.getSubscription(); }).then(function(sub){
    if(!sub) return;
    var ep=sub.endpoint; return sub.unsubscribe().then(function(){ return supabaseClient.from("plate_push_subs").delete().eq("endpoint",ep); });
  }).then(function(){ pm.on=false; pm.due=null; toast("Phone reminders are off"); pmRefresh(); }).catch(function(e){ showErr(e); });
}
function pmCard(rd){
  if(rd!==todayKey()||isStarter()||!pmCfg(rd)) return "";
  var done=workoutComplete(rd), cl=cardioLogged(rd), c=day(rd).cardio||{}, cc=cardioCfg(rd), h="";
  if(done&&cl) h+="<div class='card' style='margin-top:12px'><p style='margin:0'><b>PM session done.</b> "+(c.minutes?esc(String(c.minutes))+" min logged. ":"")+"Both sessions are in for today.</p></div>";
  else if(done){
    var when=pm.on&&pm.due?new Date(pm.due).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"}):"";
    h+="<div class='card' style='margin-top:12px;border:2px solid var(--accent)'><p style='margin:0 0 4px'><b>Next up: PM session</b></p>"+
       "<p class='small' style='margin:0 0 8px'>"+esc(cc?cc.perSession:"Cardio")+" incline walk, a few hours from now."+(when?" Reminder set for "+esc(when)+".":"")+"</p>"+
       "<button class='btn ghost sm' id='pmOpen'>Open cardio log</button></div>";
  }
  if(!cl){
    if(pmSupported()&&VAPID_PUBLIC){
      h+=pm.on?"<p class='muted small' style='margin:10px 4px 0'>Phone reminders are on. <button class='linkbtn' id='pmOff'>Turn off</button></p>"
              :"<div class='card' style='margin-top:12px'><p style='margin:0 0 8px'><b>Get a phone reminder for your PM session</b></p><p class='small muted' style='margin:0 0 8px'>You’ll get one notification a few hours after you finish your morning lift.</p><button class='btn sm' id='pmOn'>Turn on reminders</button></div>";
    } else if(/iphone|ipad/i.test(navigator.userAgent)&&!window.navigator.standalone){
      h+="<p class='muted small' style='margin:10px 4px 0'>For phone reminders on iPhone, add Plate Count to your Home Screen and open it from there.</p>";
    }
  }
  return h;
}
function pmWire(){
  var o=$("pmOpen"); if(o) o.onclick=function(){ var t=$("cTick"), f=t&&t.closest("details"); if(f){ f.open=true; f.scrollIntoView({behavior:"smooth",block:"center"}); } };
  var on=$("pmOn"); if(on) on.onclick=pmEnable;
  var off=$("pmOff"); if(off) off.onclick=pmDisable;
}

/* Phase and week are COMPUTED from one fixed start date. */
function programPosRaw(dateKey){
  var elapsed=Math.max(0,daysBetween(S.profile.programStart,dateKey)), weeksIn=Math.floor(elapsed/7), acc=0, last=0;
  for(var i=0;i<PROGRAMS.length;i++){
    if(!PROGRAMS[i].phase) break; last=i;
    var wk=PROGRAMS[i].phase.weeks||4;
    if(weeksIn<acc+wk) return {idx:i,week:weeksIn-acc+1,weeks:wk,done:false};
    acc+=wk;
  }
  var w=PROGRAMS[last].phase.weeks||4; return {idx:last,week:w,weeks:w,done:true};
}
/* ---- Entitlements ---- */
function phaseCount(){ var n=0; for(var i=0;i<PROGRAMS.length;i++) if(PROGRAMS[i].phase) n++; return n; }
function isLockedProgram(i){ return !!(ENT&&PROGRAMS[i]&&PROGRAMS[i].phase&&i>=ENT.allowed); }
function lastUnlockedIdx(){ return Math.max(0,Math.min(phaseCount(),ENT?ENT.allowed:phaseCount())-1); }
function fmtDate(ms){ return new Date(ms).toLocaleDateString(undefined,{month:"short",day:"numeric"}); }
function programPos(dateKey){
  var r=programPosRaw(dateKey);
  if(ENT&&r.idx>=ENT.allowed){
    var idx=lastUnlockedIdx(), w=PROGRAMS[idx].phase.weeks||4;
    return {idx:idx,week:w,weeks:w,done:false,held:true};
  }
  return r;
}
function unlockNote(){
  if(!ENT) return "";
  if(ENT.readOnly) return "<p class='muted small' style='margin:8px 0 0'>Your membership has ended. You can still read everything you had, but you can’t log new days.</p>";
  if(ENT.nextUnlock) return "<p class='muted small' style='margin:8px 0 0'>Phase "+(ENT.allowed+1)+" unlocks on "+fmtDate(ENT.nextUnlock)+(ENT.kind==="subscription"?" if you keep your membership":"")+".</p>";
  return "";
}
var roToastAt=0;
function roBlocked(){
  if(!(ENT&&ENT.readOnly)) return false;
  if(Date.now()-roToastAt>4000){ roToastAt=Date.now(); toast("Your membership has ended, so Plate Count is read-only."); }
  return true;
}
function renderEntBar(){
  var el=$("entbar");
  if(!el){ el=document.createElement("div"); el.id="entbar"; el.className="entbar"; el.hidden=true; var m=document.querySelector("main"); if(m) m.insertAdjacentElement("afterbegin",el); else return; }
  var msg="", pos=programPos(todayKey());
  if(ENT&&ENT.readOnly){
    msg="<b>Read-only.</b> Your membership has ended. Everything you logged is still here. <a href='../membership.html'>Renew to keep logging</a>.";
  } else if(ENT&&ENT.nextUnlock&&pos.held){
    msg="You’ve finished your unlocked weeks. Phase "+(ENT.allowed+1)+" unlocks on "+fmtDate(ENT.nextUnlock)+(ENT.kind==="subscription"?" if you keep your membership":"")+".";
  } else if(pos.done&&!pos.held&&(!ENT||ENT.allowed>=phaseCount())){
    msg=isStarter()?(PROVISIONED?"You finished all 3 cycles. Amazing work! Your coach will set up what comes next. Keep logging in the meantime.":"You finished all 3 cycles. Amazing work! The full six-day program is there when you want it: tap the cycle name on the Train tab, then Change program."):"You’ve finished all six phases. The next cycle of workouts is being written. Keep logging in the meantime.";
  }
  el.innerHTML=msg; el.hidden=!msg;
}
/* ---- Move the rest of this week one day later ---- */
function weekShiftOK(k){
  if(wdIndex(k)===0||k>todayKey()) return false;          /* nothing earlier this week to have missed */
  var end=shiftKey(mondayOf(k),6);
  /* Only logged training blocks the move. Food already eaten today stays on today, so it must not hide this option. */
  for(var d=k; d<=end; d=shiftKey(d,1)) if(hasTraining(d)) return false;
  return true;
}
/* Yesterday's planned workout if it was skipped and today is still free, so it can be done today and count for today. */
function missedYesterday(rd){
  if(rd!==todayKey()||!weekShiftOK(rd)) return null;
  var yk=shiftKey(rd,-1), pd=daysFor(PROGRAMS[programPos(yk).idx]||program(),yk);
  if(S.profile.programStart&&yk<S.profile.programStart) return null;   /* nothing was missed before the program began */
  if(pd.length<7) return null;
  var y=pd[Math.min(workoutIdx(yk),pd.length-1)];
  return (y&&!y.rest&&!trained(yk))?y:null;
}
function shiftOption(){
  if(!weekShiftOK(S.date)) return "";
  /* The shift works by using up Sunday's rest day. A plan that trains on Sunday would silently lose that workout. */
  var sd=daysFor(program(),S.date); if(sd.length<7||!sd[6]||!sd[6].rest) return "";
  var prevName=prettyDate(shiftKey(S.date,-1),{weekday:"long"});
  return "<p class='eyebrow' style='margin:18px 0 8px'>Missed a day?</p>"+
    "<button class='btn ghost sm' id='shiftWeek'>Move the rest of this week one day later</button>"+
    "<p class='muted small' style='margin:8px 0 0'>Did "+esc(prevName)+"’s workout on "+esc(prettyDate(S.date,{weekday:"long"}))+"? This moves every workout from here to Sunday back a day, so Sunday’s rest day is used. You can undo it.</p>";
}
function shiftWeekFrom(k){
  if(!weekShiftOK(k)) return;
  var end=shiftKey(mondayOf(k),6), old={}, undo=[];
  for(var d=shiftKey(k,-1); d<=end; d=shiftKey(d,1)) old[d]=workoutIdx(d);
  for(var d2=k; d2<=end; d2=shiftKey(d2,1)){
    var src=old[shiftKey(d2,-1)], dd=day(d2);
    undo.push([d2,dd.wd]);
    dd.wd=(src===wdIndex(d2))?null:src;
    persistDay(d2);
  }
  S.openEx=null; closeSheet();
  toast("Moved the rest of this week one day later","Undo",function(){
    undo.forEach(function(u){ day(u[0]).wd=u[1]; persistDay(u[0]); }); renderAll();
  });
}
function sameTargets(a,b){ return a&&b&&a.k===b.k&&a.p===b.p&&a.c===b.c&&a.f===b.f; }
function maybeAdvance(){
  var cp=PROGRAMS[S.profile.programIdx]; if(!cp||!cp.phase) return;
  var pos=programPos(todayKey()); if(pos.idx===S.profile.programIdx) return;
  var prevIdx=S.profile.programIdx, prevT=Object.assign({},S.profile.targets);
  var from=cp.phase, to=PROGRAMS[pos.idx].phase;
  S.profile.programIdx=pos.idx;
  S.profile.phaseNote={from:cp.id,to:PROGRAMS[pos.idx].id};   /* shown on Train until dismissed, so the change is explained and not just flashed */
  /* A client who set their own goal keeps their own targets; phase targets only auto-apply to legacy profiles. */
  var toT=phaseTargets(PROGRAMS[pos.idx]), fromT=phaseTargets(cp);
  var retarget=!S.profile.goal&&toT&&!sameTargets(fromT,toT);
  if(retarget) S.profile.targets={k:toT.k,p:toT.p,c:toT.c,f:toT.f};
  persistProfile(); softRender();
  toast("Moved to "+PROGRAMS[pos.idx].name+(retarget?" — targets now "+S.profile.targets.k+" kcal":""),"Undo",function(){
    S.profile.programIdx=prevIdx; S.profile.targets=prevT; S.profile.phaseNote=null; persistProfile(); renderAll();
  });
}
function workoutIdx(k){ var d=day(k); return d.wd!=null?d.wd:wdIndex(k); }

/* ================= toast, sheet, rest timer ================= */
var toastTimer=0;
function toast(msg,label,fn){
  if(ENT&&ENT.readOnly&&/saved|logged|added|set\b|updated|removed/i.test(msg)){ msg="Your membership has ended, so Plate Count is read-only."; label=null; }
  if(lsBroken&&/saved|logged|added|set\b/i.test(msg)){ msg="Couldn’t save on this device. Storage may be full or blocked."; label=null; }
  var t=$("toast"); clearTimeout(toastTimer);
  t.innerHTML="<span>"+esc(msg)+"</span>"+(label?"<button type='button' id='toastBtn'>"+esc(label)+"</button>":"");
  t.hidden=false;
  if(label) $("toastBtn").onclick=function(){ clearTimeout(toastTimer); t.hidden=true; fn&&fn(); };
  toastTimer=setTimeout(function(){ t.hidden=true; },label?5500:2200);
}
var sheetBack=null;
function openSheet(title,body,foot){
  $("shTitle").textContent=title; $("shBody").innerHTML=body;
  var f=$("shFoot"); if(foot){ f.innerHTML=foot; f.hidden=false; } else { f.innerHTML=""; f.hidden=true; }
  $("scrim").hidden=false; $("shBody").scrollTop=0;
}
function closeSheet(){ $("scrim").hidden=true; $("shBody").innerHTML=""; $("shFoot").innerHTML=""; sheetBack=null; renderAll(); }
$("shClose").onclick=closeSheet;
$("scrim").onclick=function(e){ if(e.target===$("scrim")) closeSheet(); };
document.addEventListener("keydown",function(e){ if(e.key==="Escape"&&!$("scrim").hidden) closeSheet(); });

var rest={end:0,timer:0};
function parseRest(s){
  var n=(String(s||"").match(/\d+/g)||[]).map(Number); if(!n.length) return 90;
  var v=n.length>1?(n[0]+n[1])/2:n[0]; return /min/i.test(s)?v*60:v;
}
function startRest(sec){
  if(!sec) return; rest.end=Date.now()+sec*1000; clearInterval(rest.timer);
  rest.timer=setInterval(tickRest,500); tickRest();
}
function tickRest(){
  var p=$("restpill"), left=Math.ceil((rest.end-Date.now())/1000);
  if(left<=0){ clearInterval(rest.timer); p.hidden=true; try{ navigator.vibrate&&navigator.vibrate([200,100,200]); }catch(e){} return; }
  p.hidden=false; p.innerHTML="<span class='sr'>Rest</span><b>"+Math.floor(left/60)+":"+pad(left%60)+"</b><button type='button' id='restSkip'>Skip</button>";
  $("restSkip").onclick=function(){ clearInterval(rest.timer); p.hidden=true; };
}

/* ================= totals + burn ================= */
function totals(k){ var t={k:0,p:0,c:0,f:0}; day(k).entries.forEach(function(e){ t.k+=e.k;t.p+=e.p;t.c+=e.c;t.f+=e.f; }); return t; }
var MET_CARDIO=6.5, MET_LIFT=5, MIN_PER_SET=2.5;
var CARDIO_TYPES=[["Treadmill",6.5],["Elliptical",5],["Bike",6.8],["Stair climber",8],["Rowing",7],["Walk outdoors",3.8],["Run outdoors",9],["Swim",6],["Other",5]];
function cardioMET(t){ for(var i=0;i<CARDIO_TYPES.length;i++) if(CARDIO_TYPES[i][0]===t) return CARDIO_TYPES[i][1]; return MET_CARDIO; }
function lastWeightLb(){
  var ks=Object.keys(S.days).filter(function(k){ return S.days[k]&&S.days[k].weight!=null; }).sort();
  return ks.length?S.days[ks[ks.length-1]].weight:150;
}
/* ---- Protein by bodyweight: grams per lb of bodyweight, set from the Saturday weigh-in before each Monday-to-Sunday week ---- */
function weeklyWeight(k){
  var sat=shiftKey(mondayOf(k),-2), ks=Object.keys(S.days).filter(function(x){ return S.days[x]&&S.days[x].weight!=null; }).sort();
  if(!ks.length) return null;
  var pick=null; ks.forEach(function(x){ if(x<=sat) pick=x; });   /* Saturday itself, else the latest weigh-in before it */
  return S.days[pick||ks[0]].weight;
}
/* Protein follows bodyweight by default (1 g per lb). 0 means "use my fixed number instead". */
function perLb(){ var v=S.profile.proteinPerLb; return v===0?0:(v>0?v:1); }
function targetsBase(k){
  var P=S.profile, t=P.targets, pl=perLb(); if(!pl) return t;
  var wt=weeklyWeight(k); if(!wt) return t;
  var p=Math.ceil(wt*pl-0.0001), c=Math.max(0,Math.round((t.k-p*4-t.f*9)/4/5)*5);
  return {k:t.k,p:p,c:c,f:t.f};
}
/* Personal override (programs.js: PERSONAL.cycle, PERSONAL.taper): calories shift by workout day with the weekly
   average unchanged, carbs absorb the change; the final days add protein. Everyone else gets targetsBase as is. */
function targetsFor(k){
  var t=targetsBase(k), X=personal(PROGRAMS[programPos(k).idx]||program(),k); if(!X) return t;
  var wi=(S.days[k]&&S.days[k].wd!=null)?S.days[k].wd:wdIndex(k);
  var adj=X.cycle?(X.cycle[wi]||0):0, xp=(X.taper&&k>=X.taper.from)?(X.taper.protein||0):0;
  if(!adj&&!xp) return t;
  var kc=t.k+adj, p=t.p+xp, c=Math.max(0,Math.round((kc-p*4-t.f*9)/4/5)*5);
  return {k:kc,p:p,c:c,f:t.f};
}
function kcalMET(met,min,kg){ return met*3.5*kg/200*min; }
function estBurn(k){
  var d=day(k), kg=lastWeightLb()/2.20462, burn=0, c=d.cardio, sets=0;
  if(c&&c.minutes) burn+=kcalMET(cardioMET(c.type),c.minutes,kg);
  Object.keys(d.sets).forEach(function(x){ if(d.sets[x].done) sets++; });
  if(sets) burn+=kcalMET(MET_LIFT,sets*MIN_PER_SET,kg);
  return {kcal:burn,cardioMin:(c&&c.minutes)||0,sets:sets};
}
function hasTraining(k){
  var d=S.days[k]; if(!d) return false;
  if(d.cardio&&(d.cardio.done||d.cardio.minutes)) return true;
  return Object.keys(d.sets||{}).some(function(x){ return d.sets[x].done; });
}
function hasActivity(k){
  var d=S.days[k]; if(!d) return false;
  if(d.entries&&d.entries.length) return true;
  if(d.cardio&&(d.cardio.done||d.cardio.minutes)) return true;
  return Object.keys(d.sets||{}).some(function(x){ return d.sets[x].done; });
}

/* ================= week strip ================= */
function renderWeek(){
  var mon=mondayOf(S.date), t=todayKey(), h="";
  var L=["M","T","W","T","F","S","S"];
  h+="<button class='wk-nav' id='wkPrev' aria-label='Previous week'>&#8249;</button>";
  for(var i=0;i<7;i++){
    var k=shiftKey(mon,i), fut=k>t;
    h+="<button class='wk-day"+(k===t?" today":"")+(hasActivity(k)?" has":"")+"' data-k='"+k+"' aria-pressed='"+(k===S.date)+"' "+(fut?"disabled":"")+
       " aria-label='"+esc(prettyDate(k))+"'><span class='l'>"+L[i]+"</span><span class='n'>"+parseKey(k).getDate()+"</span><span class='pip'></span></button>";
  }
  h+="<button class='wk-nav' id='wkNext' aria-label='Next week'"+(shiftKey(mon,7)>t?" disabled":"")+">&#8250;</button>";
  $("week").innerHTML=h;
  $("subtitle").textContent=(S.date===t?"Today · ":"")+prettyDate(S.date,{weekday:"short",month:"short",day:"numeric"});
  $("week").querySelectorAll(".wk-day").forEach(function(b){ b.onclick=function(){ gotoDate(b.dataset.k); }; });
  $("wkPrev").onclick=function(){ gotoDate(shiftKey(S.date,-7)); };
  $("wkNext").onclick=function(){ var n=shiftKey(S.date,7); gotoDate(n>t?t:n); };
}
function gotoDate(k){
  var a=document.activeElement; if(a&&a!==document.body&&a.blur) a.blur();
  S.date=k; S.openEx=null; renderAll(); window.scrollTo(0,0);
}

/* ================= orchestration ================= */
var TABS=["fuel","train","trend"];
function renderActive(){
  if(S.tab==="fuel") safe(renderFuel); else if(S.tab==="train") safe(renderTrain); else safe(renderTrend);
}
function renderAll(){ safe(renderWeek); renderActive(); safe(renderEntBar); }
/* A background sync must never rebuild a screen out from under a field you are typing in. */
var softQueued=false;
function typing(){ var a=document.activeElement; return !!(a&&a.tagName==="INPUT"&&a.closest&&a.closest("main"))||!$("scrim").hidden; }
function softRender(){ if(typing()){ softQueued=true; return; } renderAll(); }
document.addEventListener("focusout",function(){ setTimeout(function(){ if(softQueued&&!typing()){ softQueued=false; renderAll(); } },0); });
TABS.forEach(function(id){
  $("tab-"+id).onclick=function(){
    S.tab=id;
    TABS.forEach(function(o){ $("tab-"+o).setAttribute("aria-selected",o===id?"true":"false"); $("panel-"+o).hidden=(o!==id); });
    renderActive(); window.scrollTo(0,0);
  };
});

/* ================= FUEL ================= */
function statusMsg(t,burn){
  /* Targets already include your training, so burn is never subtracted from the food budget. */
  var TG=targetsFor(S.date), target=TG.k, net=t.k, diff=net-target, pLeft=TG.p-t.p;
  var block=S.profile.goal==="lose"?"cut":((program().phase&&program().phase.block)||"build");
  var dt=diff===0?"On target":(diff>0?"+"+r0(diff)+" kcal over":"−"+r0(-diff)+" kcal under");
  if(t.k===0) return {cls:"mid",msg:"Nothing logged yet. Today's target is "+target+" kcal and "+TG.p+" g protein."};
  var pm=pLeft>12?r0(pLeft)+" g of protein left to cover.":"Protein is covered.";
  /* Today is still in progress, so it gets a plain running total and never a verdict. Verdicts are for days that are over. */
  if(S.date===todayKey()){
    if(diff>0) return {cls:"mid",msg:r0(diff)+" kcal over today’s target. One day doesn’t decide anything; the weekly average is what counts."};
    return {cls:"mid",msg:(diff===0?"Right on today’s target. ":r0(-diff)+" kcal left today. ")+pm};
  }
  if(block==="cut"){
    if(diff>150) return {cls:"mid",msg:dt+" against target. One day over does not undo a week. The weekly average is the number to watch."};
    if(diff>-600) return {cls:"ok",msg:dt+" against target. "+pm};
    return {cls:"mid",msg:dt+". That is a bigger gap than the plan asks for. Eating a little more the next day helps protect your muscle."};
  }
  if(diff<-250) return {cls:"mid",msg:dt+". Eating closer to target is what feeds the training in a building phase. The weekly average is the number to watch."};
  if(diff<=400) return {cls:"ok",msg:dt+" against target. "+pm};
  return {cls:"ok",msg:dt+". Read the weekly average, not any single day."};
}
/* ---- Welcome and goal prompts for coach-provisioned (starter) accounts ---- */
function trained(k){ var s=(S.days[k]||{}).sets||{}; return Object.keys(s).some(function(x){ return s[x].done; }); }
/* Clients without the welcome card still get told when the coach has replied. */
function replyNote(){
  if(isStarter()||!S.coachReply) return "";
  return "<div class='card welcome'><b>Your coach replied to your question.</b> Open the Progress tab to read it.</div>";
}
function welcomeCard(){
  if(!isStarter()||S.welcomeOff||S.date!==todayKey()) return "";
  var t=todayKey(), hr=new Date().getHours(), tod=hr<12?"Good morning":hr<17?"Good afternoon":"Good evening", nm=firstName(), gap=S.visitGap, head;
  if(gap==null) head="Welcome, "+nm+"! I’m so glad you’re here.";
  else if(gap>=2) head="So glad you came back, "+nm+".";
  else head=tod+", "+nm+".";
  var pos=programPos(t), p=PROGRAMS[pos.idx], pd=daysFor(p,t), d=pd[Math.min(workoutIdx(t),pd.length-1)]||pd[0];
  var line=d.rest?"Today is a rest day. Recovery is part of the plan, so enjoy it.":"Today: <b>"+esc(d.title)+"</b>. You’ve got this.";
  var mon=mondayOf(t), done=0, planned=0;
  for(var i=0;i<7;i++){ if(pd[i]&&!pd[i].rest){ planned++; if(trained(shiftKey(mon,i))) done++; } }
  var more=gap!=null&&gap>=2?"Every day you show up counts, and today is a fresh start.":(done?done+" of "+planned+" workouts done this week. Keep it going.":"Your week starts with one workout. That is all it takes.");
  var sp=(window.PCSpotify&&PCSpotify.needsConnect())?"<div style='margin-top:12px'><p class='small' style='margin:0 0 8px'><b>Bring your workout music.</b> Connect Spotify and you and your coach can see what each other is playing while you train.</p><button class='btn sm' id='welcomeSp'>Connect Spotify</button></div>":"";
  var reply=S.coachReply?"<br><b>Your coach replied to your question.</b> Open the Progress tab to read it.":"";
  return "<div class='card welcome'><button class='x' id='welcomeX' aria-label='Dismiss' style='float:right'>&times;</button>"+
    "<div class='eyebrow'>"+esc(p.name)+" · Week "+pos.week+" of "+pos.weeks+"</div>"+
    "<h2 class='h2' style='font-size:24px;margin:4px 0 8px'>"+esc(head)+"</h2>"+
    "<p style='margin:0'>"+line+" <span class='muted'>"+more+"</span>"+reply+"</p>"+sp+"</div>";
}
function fuelGoalCard(){
  if(!isStarter()) return "";
  var g=S.profile.goal;
  if(!g) return "<div class='card'><div class='eyebrow'>Your fuel plan</div><h3 class='h2' style='font-size:18px;margin:4px 0 6px'>Let’s set your daily macros</h3>"+
    "<p class='muted small' style='margin:0 0 12px'>Enter your weight and choose your goal, weight loss or building muscle. Plate Count will work out your calories, protein, carbs and fat for you.</p>"+
    "<button class='btn' id='fuelGoal'>Set my weight &amp; goal</button></div>";
  var T=targetsFor(S.date);
  return "<div class='card'><div class='eyebrow'>Your fuel plan · "+(g==="build"?"Build muscle":"Weight loss")+" · "+r1(lastWeightLb())+" lb</div>"+
    "<div class='tgt4' style='margin-top:10px'><div><b>"+T.k+"</b><span>kcal</span></div><div><b>"+T.p+"</b><span>protein</span></div><div><b>"+T.c+"</b><span>carbs</span></div><div><b>"+T.f+"</b><span>fat</span></div></div>"+
    "<button class='btn ghost sm' id='fuelGoal' style='margin-top:12px'>Update weight &amp; goal</button></div>";
}
function renderFuel(){
  var k=S.date, d=cur(), T=targetsFor(k), t=totals(k), burn=estBurn(k);
  var net=t.k, left=T.k-net, pct=T.k>0?Math.max(0,net)/T.k:0, C=2*Math.PI*56;
  var st=statusMsg(t,burn), sub="";
  if(burn.kcal>1){
    var bp=[]; if(burn.cardioMin) bp.push(r0(burn.cardioMin)+(isStarter()?" min walking":" min cardio")); if(burn.sets) bp.push(burn.sets+" set"+(burn.sets===1?"":"s"));
    sub="<span class='sub'>"+r0(t.k)+" eaten. Today's training (~"+r0(burn.kcal)+" kcal: "+bp.join(" + ")+") is already built into your target.</span>";
  }
  function mac(cls,label,v,tg){
    var p=tg>0?Math.min(100,v/tg*100):0;
    return "<div class='mac "+cls+"'><div class='row1'><span>"+label+"</span><span><b>"+r0(v)+"</b> / "+r0(tg)+" g</span></div><div class='bar'><i style='width:"+p.toFixed(1)+"%'></i></div></div>";
  }
  var h=welcomeCard()+replyNote()+fuelGoalCard()+"<div class='card'><div class='hero'>"+
    "<div class='ring'><svg viewBox='0 0 132 132' aria-hidden='true'><circle class='trk' cx='66' cy='66' r='56' fill='none' stroke-width='12'/>"+
    "<circle class='val' cx='66' cy='66' r='56' fill='none' stroke-width='12' stroke-linecap='round' stroke-dasharray='"+C.toFixed(1)+"' stroke-dashoffset='"+(C*(1-Math.min(pct,1))).toFixed(1)+"'/></svg>"+
    "<div class='mid'><div class='big'>"+(left>=0?r0(left).toLocaleString():"+"+r0(-left).toLocaleString())+"</div><div class='cap'>"+(left>=0?"kcal left":"kcal over")+"</div></div></div>"+
    "<div class='macros'>"+mac("p","Protein",t.p,T.p)+mac("c","Carbs",t.c,T.c)+mac("f","Fat",t.f,T.f)+"</div></div>"+
    "<div class='note "+st.cls+"'>"+esc(st.msg)+sub+"</div></div>";
  MEALS.forEach(function(mn){
    var items=d.entries.filter(function(e){ return e.meal===mn; }), kc=items.reduce(function(a,e){ return a+e.k; },0);
    loadShut();
    var shut=!!(S.mealShut||{})[mn]&&items.length>0;
    h+="<section class='meal"+(shut?" shut":"")+"'><div class='meal-h'>"+
       "<button class='mealtog' data-mt='"+mn+"' aria-expanded='"+!shut+"' aria-label='"+(shut?"Show":"Hide")+" "+mn+" foods'><svg viewBox='0 0 24 24' aria-hidden='true'><path d='M6 9l6 6 6-6'/></svg><h2 class='h2'>"+mn+"</h2></button>"+
       (items.length?"<span class='kc'>"+(shut?items.length+" item"+(items.length===1?"":"s")+" · ":"")+r0(kc)+" kcal</span>":"")+
       "<button class='addbtn' data-meal='"+mn+"' aria-label='Add food to "+mn+"'>+ Add</button></div><div class='entries'"+(shut?" hidden":"")+">";
    if(!items.length){
      /* One tap to log the same meal as yesterday, the most common repeat. */
      var ye=((S.days[shiftKey(S.date,-1)]||{}).entries||[]).filter(function(e){ return e.meal===mn; });
      h+="<div class='empty-meal'>Nothing logged."+(ye.length?" <button class='linkbtn' data-rep='"+mn+"'>Repeat yesterday’s "+mn.toLowerCase()+" ("+ye.length+" item"+(ye.length===1?"":"s")+" · "+r0(ye.reduce(function(a,e){ return a+e.k; },0))+" kcal)</button>":"")+"</div>";
    }
    items.forEach(function(e){
      var i=d.entries.indexOf(e);
      h+="<div class='entry'><div><div class='nm'>"+esc(e.name)+"</div><div class='am'>"+esc(e.amt)+"</div></div>"+
         "<div class='mc'><b>"+r0(e.k)+"</b><span aria-label='"+r0(e.p)+" grams protein, "+r0(e.c)+" carbs, "+r0(e.f)+" fat'>"+r0(e.p)+"g protein · "+r0(e.c)+"c · "+r0(e.f)+"f</span></div>"+
         "<button class='del' data-i='"+i+"' aria-label='Remove "+esc(e.name)+"'>&times;</button></div>";
    });
    h+="</div></section>";
  });
  h+="<p class='foot'>Database values are USDA-derived. Barcode matches also draw on <a href='https://www.opennutrition.app' target='_blank' rel='noopener'>OpenNutrition</a> and <a href='https://world.openfoodfacts.org' target='_blank' rel='noopener'>Open Food Facts</a> contributors (ODbL). Photo and text estimates are approximate.</p>";
  var p=$("panel-fuel"); p.innerHTML=h;
  var fg=$("fuelGoal"); if(fg) fg.onclick=function(){ openOnboarding(!S.profile.onboarded); };
  var wsp=$("welcomeSp"); if(wsp) wsp.onclick=function(){ PCSpotify.connect(); };
  p.querySelectorAll(".mealtog").forEach(function(b){ b.onclick=function(){ loadShut(); S.mealShut[b.dataset.mt]=!S.mealShut[b.dataset.mt]; saveShut(); renderFuel(); }; });
  var wx=$("welcomeX"); if(wx) wx.onclick=function(){ S.welcomeOff=true; renderFuel(); };
  p.querySelectorAll(".addbtn").forEach(function(b){ b.onclick=function(){ openAdd(b.dataset.meal); }; });
  p.querySelectorAll("[data-rep]").forEach(function(b){ b.onclick=function(){
    var mn=b.dataset.rep, k2=S.date, src=((S.days[shiftKey(k2,-1)]||{}).entries||[]).filter(function(e){ return e.meal===mn; });
    if(!src.length) return;
    var copies=src.map(function(e){ return JSON.parse(JSON.stringify(e)); });
    copies.forEach(function(e){ day(k2).entries.push(e); });
    loadShut(); S.mealShut[mn]=false; saveShut(); persistDay(k2); renderFuel(); renderWeek();
    toast("Added yesterday’s "+mn.toLowerCase(),"Undo",function(){
      var a=day(k2).entries; copies.forEach(function(e){ var i=a.indexOf(e); if(i>=0) a.splice(i,1); });
      persistDay(k2); if(S.date===k2){ renderFuel(); renderWeek(); }
    });
  }; });
  p.querySelectorAll(".del").forEach(function(b){
    b.onclick=function(){
      var i=+b.dataset.i, k2=S.date, e=day(k2).entries[i]; day(k2).entries.splice(i,1); persistDay(k2); renderFuel(); renderWeek();
      toast("Removed “"+e.name+"”","Undo",function(){ var a=day(k2).entries; a.splice(Math.min(i,a.length),0,e); persistDay(k2); if(S.date===k2){ renderFuel(); renderWeek(); } });
    };
  });
}
/* Which meals are collapsed is remembered on this device, so it stays collapsed when you come back. */
function loadShut(){
  if(S.mealShutLoaded) return; S.mealShutLoaded=true;
  try{ S.mealShut=JSON.parse(localStorage.getItem("pc_mealshut_"+uid)||"{}")||{}; }catch(e){ S.mealShut={}; }
}
function saveShut(){ try{ localStorage.setItem("pc_mealshut_"+uid,JSON.stringify(S.mealShut||{})); }catch(e){} }
function logEntry(o){ var k=S.date; day(k).entries.push(o); loadShut(); S.mealShut[o.meal]=false; saveShut(); persistDay(k); }

/* ---- search ---- */
function escRe(s){ return s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"); }
function searchFoods(q){
  q=q.toLowerCase().trim(); if(q.length<2) return [];
  var terms=q.split(/\s+/), out=[], wre=new RegExp("\\b"+escRe(q));
  for(var i=0;i<FOODS.length;i++){
    var f=FOODS[i], name=f.n.toLowerCase(), al=f.a||[], s=-1;
    if(name===q) s=1000; else if(al.indexOf(q)>-1) s=950; else if(name.indexOf(q)===0) s=800;
    else if(al.some(function(a){ return a.indexOf(q)===0; })) s=740; else if(wre.test(name)) s=600;
    else if(terms.every(function(t){ return name.indexOf(t)>-1; })) s=300; else continue;
    if(f.k) s+=130; s-=Math.min(name.length,70)*0.5; s-=(name.split(",").length-1)*9; out.push([s,f]);
  }
  out.sort(function(a,b){ return b[0]-a[0]; });
  return out.slice(0,40).map(function(x){ return x[1]; });
}
function customAsFood(c){ return {n:c.n,c:c.c,p:c.p,cb:c.cb,f:c.f,serving:c.sl||"1 serving",custom:true}; }
function saveCustom(name,amount,m,upc){
  var C=S.profile.custom, id=name.toLowerCase();
  for(var i=0;i<C.length;i++) if(C[i].n.toLowerCase()===id){ if(upc&&!C[i].upc){ C[i].upc=upc; persistProfile(); } return; }
  var rec={n:name,sl:amount||"1 serving",c:m.k,p:m.p,cb:m.c,f:m.f}; if(upc) rec.upc=upc;
  C.unshift(rec); S.profile.custom=C.slice(0,300); persistProfile();
}
function normUPC(s){ s=String(s||"").replace(/\D/g,"").replace(/^0+/,""); return s||"0"; }
function findByUPC(code){
  var n=normUPC(code), i, C=S.profile.custom;
  for(i=0;i<C.length;i++) if(C[i].upc&&normUPC(C[i].upc)===n) return customAsFood(C[i]);
  for(i=0;i<FOODS.length;i++) if(FOODS[i].upc&&normUPC(FOODS[i].upc)===n) return FOODS[i];
  return null;
}
var shardCache={};
function loadShard(n){
  var d=n.charAt(0); if(!/^[0-9]$/.test(d)) d="0"; var file="barcodes-"+d+".json";
  if(!shardCache[file]) shardCache[file]=fetch(file).then(function(r){ return r.ok?r.json():[]; }).catch(function(){ return []; });
  return shardCache[file];
}
function findByUPCRemote(code){
  var n=normUPC(code);
  return loadShard(n).then(function(list){
    for(var i=0;i<list.length;i++) if(normUPC(list[i][0])===n){
      var r=list[i], s=[["100 g",100]]; if(r[7]&&Math.round(r[7])!==100) s.unshift([r[6],r[7]]);
      return {n:r[1],c:r[2],p:r[3],cb:r[4],f:r[5],s:s,upc:r[0]};
    }
    return null;
  });
}
function recentEntries(){
  var seen={}, out=[];
  for(var i=0;i<28;i++){
    var d=S.days[shiftKey(todayKey(),-i)]; if(!d) continue;
    d.entries.slice().reverse().forEach(function(e){
      var id=e.name+"|"+e.amt; if(seen[id]){ seen[id].n++; return; } seen[id]={n:1}; out.push({e:e,id:id});
    });
  }
  out.forEach(function(o){ o.n=seen[o.id].n; }); out.sort(function(a,b){ return b.n-a.n; });
  return out.slice(0,12).map(function(o){ return o.e; });
}

/* ---- add-food sheet (meal is fixed by the button you tapped) ---- */
var AS={meal:"Snacks",added:[],query:""};
function openAdd(meal,keep){
  if(!keep){ AS.meal=meal; AS.added=[]; AS.query=""; }
  /* "Recent" is built from what this client actually eats. The bundled foods.js carries a
     personal "daily" flag from the original single-user build; it is deliberately ignored. */
  var daily=[], rec=recentEntries();
  var body="<div class='searchbar'><input class='field' id='q' type='search' placeholder='Search foods…' autocomplete='off' value='"+esc(AS.query)+"' aria-label='Search foods'>"+
    "<button class='iconbtn' id='scanBtn' aria-label='Scan a barcode'><svg viewBox='0 0 24 24'><path d='M4 7V5a1 1 0 0 1 1-1h2M4 17v2a1 1 0 0 0 1 1h2M20 7V5a1 1 0 0 0-1-1h-2M20 17v2a1 1 0 0 1-1 1h-2M7 8v8M10 8v8M12.5 8v8M15 8v8M17.5 8v8'/></svg></button></div>"+
    "<div class='chips scroll' style='margin-top:10px'><button class='chip' id='photoBtn'>Photo of label or meal</button><button class='chip' id='descBtn'>Describe it</button><button class='chip' id='customBtn'>Enter macros</button></div>"+
    "<p class='added' id='addedLine' "+(AS.added.length?"":"hidden")+">"+(AS.added.length?"Added: "+AS.added.map(function(e){ return esc(e.name); }).join(", "):"")+"</p>"+
    "<div id='results'></div>";
  openSheet("Add to "+AS.meal,body,"<button class='btn' id='doneBtn'>Done"+(AS.added.length?" ("+AS.added.length+" added)":"")+"</button>");
  $("doneBtn").onclick=closeSheet;
  var q=$("q"), res=$("results");
  function quickAdd(entry){ entry.meal=AS.meal; logEntry(entry); AS.added.push(entry); openAdd(AS.meal,true); }
  function run(){
    var v=q.value.trim(); AS.query=q.value;
    if(!v){
      var h="";
      if(daily.length){
        h+="<p class='eyebrow' style='margin:16px 0 8px'>Daily — one tap</p><div class='list'>"+daily.map(function(f,i){
          return "<button class='item' data-d='"+i+"'><span class='t'>"+esc(f.sn||f.n)+"<small>"+esc(f.s[0][0])+" · "+r0(f.c*f.s[0][1]/100)+" kcal</small></span><span class='plus'>+</span></button>"; }).join("")+"</div>";
      }
      if(rec.length){
        h+="<p class='eyebrow' style='margin:16px 0 8px'>Recent — tap to log again</p><div class='list'>"+rec.map(function(e,i){
          return "<button class='item' data-r='"+i+"'><span class='t'>"+esc(e.name)+"<small>"+esc(e.amt)+" · "+r0(e.k)+" kcal</small></span><span class='plus'>+</span></button>"; }).join("")+"</div>";
      }
      if(!h) h="<p class='muted small' style='margin-top:16px'>Search above, scan a barcode, or enter macros by hand.</p>";
      res.innerHTML=h;
      res.querySelectorAll("[data-d]").forEach(function(b){ b.onclick=function(){
        var f=daily[+b.dataset.d], g=f.s[0][1], m=g/100; quickAdd({name:f.n,amt:f.s[0][0],k:f.c*m,p:f.p*m,c:f.cb*m,f:f.f*m}); }; });
      res.querySelectorAll("[data-r]").forEach(function(b){ b.onclick=function(){
        var e=rec[+b.dataset.r]; quickAdd({name:e.name,amt:e.amt,k:e.k,p:e.p,c:e.c,f:e.f}); }; });
      return;
    }
    if(!FOODS.length){ res.innerHTML="<p class='err'>The food database did not load. Check your connection and reopen the app.</p>"; return; }
    var mine=S.profile.custom.filter(function(c){ return c.n.toLowerCase().indexOf(v.toLowerCase())>-1; }).map(customAsFood);
    var list=mine.concat(searchFoods(v)).slice(0,40);
    if(!list.length){ res.innerHTML="<p class='muted small' style='margin-top:14px'>No match. Try <b>Describe it</b> or <b>Enter macros</b>.</p>"; return; }
    res.innerHTML="<div class='list'>"+list.map(function(f,i){
      return "<button class='item' data-i='"+i+"'><span class='t'>"+esc(f.n)+"<small>"+r0(f.c)+" kcal · "+r1(f.p)+"p "+r1(f.cb)+"c "+r1(f.f)+"f "+(f.custom?"per serving":"per 100 g")+"</small></span><span class='plus'>›</span></button>"; }).join("")+"</div>";
    res.querySelectorAll(".item").forEach(function(b){ b.onclick=function(){ openPortion(list[+b.dataset.i],function(entry){ AS.added.push(entry); openAdd(AS.meal,true); }); }; });
  }
  q.oninput=run; run();
  if(!keep) setTimeout(function(){ q.focus(); },60);
  $("scanBtn").onclick=function(){ startScan(); };
  $("photoBtn").onclick=function(){ $("photoInput").click(); };
  $("descBtn").onclick=openDescribe;
  $("customBtn").onclick=function(){ openManual(null); };
}
function openPortion(f,onAdded){
  var isC=!!f.custom, ps=isC?[["1 serving",1],["½",0.5],["1½",1.5],["2",2]]:(f.s||[["100 g",100]]), unit=isC?"servings":"grams", base=ps[0][1], step=isC?0.5:10;
  var body=(isC?"<p class='muted small'>Saved from a label — "+esc(f.serving)+" per serving.</p>":"")+
    (f.note?"<p class='note mid'>"+esc(f.note)+"</p>":"")+
    "<div class='chips' id='pchips'>"+ps.map(function(p,i){ return "<button class='chip' data-g='"+p[1]+"' aria-pressed='"+(i===0)+"'>"+esc(p[0])+"</button>"; }).join("")+"</div>"+
    "<div class='stepper'><button id='mn' aria-label='Less'>−</button><input class='field' id='gm' type='number' inputmode='decimal' value='"+base+"' aria-label='Amount in "+unit+"'><button id='pl' aria-label='More'>+</button></div>"+
    "<p class='eyebrow' style='text-align:center;margin:0'>"+unit+"</p><div id='pv' style='text-align:center'></div>";
  openSheet(f.n,body,"<button class='btn ghost' id='bk' style='flex:0 0 38%'>Back</button><button class='btn' id='padd'>Add to "+esc(AS.meal)+"</button>");
  var gm=$("gm");
  function calc(){
    var n=num(gm.value)||0, m=isC?n:n/100, o={k:f.c*m,p:f.p*m,c:f.cb*m,f:f.f*m};
    $("pv").innerHTML="<div class='preview'>"+r0(o.k)+" kcal</div><p class='preview-sub'>"+r1(o.p)+" g protein · "+r1(o.c)+" g carbs · "+r1(o.f)+" g fat</p>"; return o;
  }
  $("pchips").querySelectorAll(".chip").forEach(function(c){ c.onclick=function(){
    $("pchips").querySelectorAll(".chip").forEach(function(o){ o.setAttribute("aria-pressed","false"); }); c.setAttribute("aria-pressed","true"); gm.value=c.dataset.g; calc(); }; });
  $("mn").onclick=function(){ gm.value=Math.max(0,(num(gm.value)||0)-step); calc(); };
  $("pl").onclick=function(){ gm.value=(num(gm.value)||0)+step; calc(); };
  gm.oninput=calc; calc();
  $("bk").onclick=function(){ openAdd(AS.meal,true); };
  $("padd").onclick=function(){
    var o=calc(), n=num(gm.value)||0, amt=isC?(n===1?f.serving:n+" × "+f.serving):r0(n)+" g";
    var e={name:f.n,amt:amt,meal:AS.meal,k:o.k,p:o.p,c:o.c,f:o.f}; logEntry(e); onAdded(e);
  };
}
function openManual(prefill,upc){
  prefill=prefill||{};
  openSheet("Enter macros",
    "<input class='field' id='mn' placeholder='Name' style='margin-bottom:8px' value='"+esc(prefill.name||"")+"'>"+
    "<input class='field' id='ms' placeholder='Serving, e.g. 1 cup' value='"+esc(prefill.amt||"")+"'>"+
    "<div class='grid4'><div><label for='mk'>Kcal</label><input id='mk' type='number' inputmode='decimal'></div><div><label for='mp'>Protein</label><input id='mp' type='number' inputmode='decimal'></div>"+
    "<div><label for='mc'>Carbs</label><input id='mc' type='number' inputmode='decimal'></div><div><label for='mf'>Fat</label><input id='mf' type='number' inputmode='decimal'></div></div>"+
    "<p class='muted small'>Saved to your foods so it is one tap next time.</p>",
    "<button class='btn ghost' id='bk' style='flex:0 0 38%'>Back</button><button class='btn' id='msave'>Save &amp; add</button>");
  $("bk").onclick=function(){ openAdd(AS.meal,true); };
  $("msave").onclick=function(){
    var name=$("mn").value.trim()||"Custom food", amt=$("ms").value.trim()||"1 serving";
    var e={name:name,amt:amt,meal:AS.meal,k:num($("mk").value)||0,p:num($("mp").value)||0,c:num($("mc").value)||0,f:num($("mf").value)||0};
    logEntry(e); saveCustom(name,amt,e,upc); AS.added.push(e); openAdd(AS.meal,true);
  };
}

/* ---- barcode scan (photo of a barcode, decoded on-device) ---- */
function startScan(){
  if(!window.Html5Qrcode){ showErr({message:"Scanner library did not load — check your connection."}); return; }
  $("scanInput").click();
}
$("scanInput").onchange=function(e){ var f=e.target.files&&e.target.files[0]; e.target.value=""; if(f) onScanPhoto(f); };
function onScanPhoto(file){
  openSheet("Reading barcode","<p class='muted'><span class='spin'></span>&nbsp; Looking for a barcode in that photo…</p>");
  try{
    var rd=new window.Html5Qrcode("scanRegion",{formatsToSupport:[window.Html5QrcodeSupportedFormats.EAN_13,window.Html5QrcodeSupportedFormats.EAN_8,window.Html5QrcodeSupportedFormats.UPC_A,window.Html5QrcodeSupportedFormats.UPC_E],verbose:false});
    rd.scanFile(file,false).then(function(code){ try{rd.clear();}catch(e){} onBarcode(code); }).catch(function(){
      try{rd.clear();}catch(e){}
      openSheet("No barcode found","<p class='muted'>Try again with the barcode filling more of the frame, in good light, held steady. Or search by name.</p>","<button class='btn' id='rt'>Try another photo</button>");
      $("rt").onclick=startScan;
    });
  }catch(e){ showErr(e); }
}
function afterPortion(entry){
  openSheet("Added","<p class='added'>Added "+esc(entry.name)+" ("+r0(entry.k)+" kcal).</p>","<button class='btn ghost' id='sa' style='flex:1'>Scan another</button><button class='btn' id='sd' style='flex:1'>Done</button>");
  $("sa").onclick=startScan; $("sd").onclick=closeSheet;
}
function onBarcode(code){
  var f=findByUPC(code);
  if(f){ openPortion(f,afterPortion); return; }
  openSheet("Checking database","<p class='muted'><span class='spin'></span>&nbsp; Checking the barcode database…</p>");
  findByUPCRemote(code).then(function(rf){
    if(rf) openPortion(rf,afterPortion);
    else { openManual({name:"",amt:""},code); $("shTitle").textContent="New product"; }
  });
}

/* ---- AI estimates (photo / text) via the estimate-meal edge function ---- */
function estimate(payload){
  return supabaseClient.auth.getSession().then(function(r){
    var tok=r.data&&r.data.session?r.data.session.access_token:SUPABASE_PUBLISHABLE_KEY;
    return fetch(SUPABASE_URL+"/functions/v1/estimate-meal",{method:"POST",
      headers:{"Authorization":"Bearer "+tok,"apikey":SUPABASE_PUBLISHABLE_KEY,"Content-Type":"application/json"},body:JSON.stringify(payload)});
  }).then(function(r){ return r.json().then(function(j){ if(!r.ok) throw new Error(j.error||"estimate failed"); return j; }); });
}
function showParsed(items,note){
  if(!items||!items.length){ openSheet("Estimate","<p class='err'>Nothing readable came back. Try again, or enter the macros by hand.</p>","<button class='btn' id='bk'>Back</button>"); $("bk").onclick=function(){ openAdd(AS.meal,true); }; return; }
  var h=(note?"<p class='note mid'>"+esc(note)+"</p>":"");
  items.forEach(function(it,i){
    h+="<div class='card' style='margin-top:8px'><b>"+esc(it.name)+"</b> <span class='muted small'>"+esc(it.amount||"")+"</span>"+
      "<div class='grid4'><div><label for='k"+i+"'>Kcal</label><input id='k"+i+"' type='number' value='"+r0(it.kcal)+"'></div><div><label for='p"+i+"'>Prot</label><input id='p"+i+"' type='number' value='"+r0(it.protein_g)+"'></div>"+
      "<div><label for='c"+i+"'>Carb</label><input id='c"+i+"' type='number' value='"+r0(it.carbs_g)+"'></div><div><label for='f"+i+"'>Fat</label><input id='f"+i+"' type='number' value='"+r0(it.fat_g)+"'></div></div></div>";
  });
  h+="<p class='muted small'>Estimates are approximate (±15% on plated meals). Correct anything that looks off.</p>";
  openSheet("Check the numbers",h,"<button class='btn ghost' id='bk' style='flex:0 0 38%'>Back</button><button class='btn' id='pall'>Add "+items.length+" item"+(items.length>1?"s":"")+"</button>");
  $("bk").onclick=function(){ openAdd(AS.meal,true); };
  $("pall").onclick=function(){
    items.forEach(function(it,i){
      var e={name:it.name,amt:it.amount||"",meal:AS.meal,k:num($("k"+i).value)||0,p:num($("p"+i).value)||0,c:num($("c"+i).value)||0,f:num($("f"+i).value)||0};
      logEntry(e); saveCustom(e.name,e.amt,e); AS.added.push(e);
    }); openAdd(AS.meal,true);
  };
}
function aiError(e){
  openSheet("Couldn’t estimate","<p class='err'>That didn’t go through"+(navigator.onLine?"":" — you appear to be offline")+". Try again, or use search or Enter macros.</p>","<button class='btn' id='bk'>Back</button>");
  $("bk").onclick=function(){ openAdd(AS.meal,true); };
}
function openDescribe(){
  openSheet("Describe it","<textarea class='field' id='dt' placeholder='6 oz grilled salmon, a cup of rice, big salad with olive oil'></textarea><p class='muted small'>Plain English. Portions help: “cup”, “6 oz”, “one medium”.</p>",
    "<button class='btn ghost' id='bk' style='flex:0 0 38%'>Back</button><button class='btn' id='dgo'>Work out macros</button>");
  $("bk").onclick=function(){ openAdd(AS.meal,true); }; $("dt").focus();
  $("dgo").onclick=function(){
    var v=$("dt").value.trim(); if(!v) return;
    openSheet("Working it out","<p class='muted'><span class='spin'></span>&nbsp; Estimating…</p>");
    estimate({text:v}).then(function(r){ showParsed(r.items,r.note); }).catch(aiError);
  };
}
$("photoInput").onchange=function(e){
  var f=e.target.files&&e.target.files[0]; e.target.value=""; if(!f) return;
  openSheet("Reading photo","<p class='muted'><span class='spin'></span>&nbsp; Reading it…</p>");
  var img=new Image(), url=URL.createObjectURL(f);
  img.onload=function(){
    var s=Math.min(1,1280/Math.max(img.width,img.height)), c=document.createElement("canvas");
    c.width=Math.round(img.width*s); c.height=Math.round(img.height*s); c.getContext("2d").drawImage(img,0,0,c.width,c.height);
    URL.revokeObjectURL(url);
    estimate({image:c.toDataURL("image/jpeg",0.8).split(",")[1],mediaType:"image/jpeg"}).then(function(r){ showParsed(r.items,r.note); }).catch(aiError);
  };
  img.onerror=function(){ aiError(); }; img.src=url;
};

/* ================= TRAIN ================= */
var prevIdx=null;
function buildPrevIndex(){
  var idx={}, keys=Object.keys(S.days).filter(function(k){ return k<S.date; }).sort().reverse();
  keys.forEach(function(k){
    var d=S.days[k]; if(!d||!d.sets) return;
    Object.keys(d.sets).forEach(function(sk){
      var v=d.sets[sk]; if(!v||(v.w==null&&v.reps==null)) return;
      var p=sk.split("|"); if(p.length<3) return; var pre=p[1]+"|";
      if(!idx[pre]) idx[pre]={date:k,sets:[]};
      if(idx[pre].date===k) idx[pre].sets.push({i:+p[2],w:v.w,reps:v.reps});
    });
  });
  Object.keys(idx).forEach(function(p){ idx[p].sets.sort(function(a,b){ return a.i-b.i; }); });
  return idx;
}
function parseSpec(spec){
  var m=/^(\d+)\s*x\s*(.+)$/i.exec(String(spec||"")); if(!m) return {s:1,reps:[String(spec||"")]};
  var n=+m[1], parts=m[2].split(",").map(function(x){ return x.trim(); }), reps=[];
  for(var i=0;i<n;i++) reps.push(parts.length===1?parts[0]:(parts[i]!=null?parts[i]:parts[parts.length-1])); return {s:n,reps:reps};
}
/* Other exercises for the same workout, taken from every phase's version of that day (same title). */
function exPool(dd,tiers){
  var out=[];
  PROGRAMS.forEach(function(pg){ (pg.days||[]).forEach(function(x){
    if(x.title!==dd.title) return;
    (x.ex||[]).forEach(function(y){ if(tiers&&tiers.indexOf(y.t)<0) return; [y.n].concat(y.sw||[]).forEach(function(n){ if(out.indexOf(n)<0) out.push(n); }); });
  }); });
  return out;
}
function bonusPool(d,items){
  var have={}, rej=S.profile.exRejected||{};
  items.forEach(function(it){ have[it.n.toLowerCase()]=1; have[it.origN.toLowerCase()]=1; });
  Object.keys(rej).forEach(function(k){ rej[k].forEach(function(n){ have[n.toLowerCase()]=1; }); });
  return exPool(d,["iso","sec"]).filter(function(n){ return !have[n.toLowerCase()]; });
}
/* If you did the rest of a workout but skipped one exercise two weeks in a row, you probably dislike it:
   swap it for another exercise for that muscle group. Runs only on your own account, and only after the cloud copy has loaded. */
function checkSkippedExercises(){
  if(isStarter()||roBlocked()||!S.pulled||userEmail!==ADMIN_EMAIL) return;
  var P=S.profile, td=todayKey(), pos=programPos(td), p=PROGRAMS[pos.idx];
  if(!p||!p.phase||!P.programStart||pos.week<3||pos.held) return;
  var phaseStart=shiftKey(P.programStart,7*(Math.floor(Math.max(0,daysBetween(P.programStart,td))/7)-(pos.week-1)));
  var m=mondayOf(td), wk=[shiftKey(m,-14),shiftKey(m,-7)];
  if(daysBetween(phaseStart,wk[0])<0) return;
  var done=wk.map(function(w){
    var s={}; for(var i=0;i<7;i++){ var dd=S.days[shiftKey(w,i)]; if(!dd||!dd.sets) continue;
      Object.keys(dd.sets).forEach(function(k){ var v=dd.sets[k]; if(v&&v.done){ var q=k.split("|"); if(q.length>=3) s[q[1]]=1; } }); }
    return s;
  });
  var rep=P.exReplace=P.exReplace||{}, at=P.exReplaceAt=P.exReplaceAt||{}, rej=P.exRejected=P.exRejected||{}, changed=[];
  daysFor(p,td).forEach(function(dd){
    if(!dd.ex||!dd.ex.length) return;
    var used={}; dd.ex.forEach(function(e){ used[(rep[e.n]||e.n).toLowerCase()]=1; });
    dd.ex.forEach(function(e){
      if(e.only&&e.only.indexOf(p.id)<0) return;              /* not part of this phase, so it cannot have been skipped */
      if(at[e.n]&&daysBetween(at[e.n],wk[0])<0) return;      /* the current exercise has not had two full weeks yet */
      var rj=rej[e.n]||[], names=[e.n].concat(e.sw||[],rep[e.n]?[rep[e.n]]:[]).filter(function(n){ return rj.indexOf(n)<0||n===rep[e.n]; });
      var skipped=done.every(function(dn){
        var others=dd.ex.some(function(x){ return [x.n].concat(x.sw||[]).some(function(n){ return dn[slug(n)]; }); });
        return others&&!names.some(function(n){ return dn[slug(n)]; });
      });
      if(!skipped) return;
      var cur=rep[e.n]||e.n, bad=rj.concat([cur]);
      var alt=(e.sw||[]).concat(exPool(dd,[e.t])).filter(function(n){ return bad.indexOf(n)<0&&!used[n.toLowerCase()]; })[0];
      if(!alt) return;
      rej[e.n]=bad; rep[e.n]=alt; at[e.n]=td; used[alt.toLowerCase()]=1;
      changed.push(cur+" → "+alt);
    });
  });
  if(changed.length){ persistProfile(); toast("Skipped 2 weeks running, so I swapped: "+changed.join("; ")); }
}
/* ---- Favourites: exercises the client starred ----
   A starred exercise is used automatically wherever it is one of a slot's listed swaps, unless that slot's own
   exercise is starred too or the favourite is already somewhere else in the same workout. */
function isFav(n){ var f=S.profile.favs||[], l=String(n).toLowerCase(); return f.some(function(x){ return x.toLowerCase()===l; }); }
function favFor(e,taken){
  if(!(S.profile.favs||[]).length||isFav(e.n)) return null;
  var hit=(e.sw||[]).filter(function(n){ return isFav(n)&&!taken[n.toLowerCase()]; });
  return hit.length?hit[0]:null;
}
function toggleFav(n){
  var f=S.profile.favs=S.profile.favs||[], l=String(n).toLowerCase(), was=isFav(n);
  if(was) S.profile.favs=f.filter(function(x){ return x.toLowerCase()!==l; }); else f.push(String(n).slice(0,80));
  persistProfile(); return !was;
}
/* ---- Phase rotation (programs.js: ROT_FROM, ROT_SET, each exercise's rot) ----
   planEx: the exercises a program actually runs on a date. An exercise marked `only` belongs to the listed phases.
   rotFor: this phase's accessory for a slot, or null. Never before ROT_FROM, and never for a slot whose own exercise is starred. */
function planEx(p,d,rdate){
  var from=window.ROT_FROM||"";
  return (d.ex||[]).filter(function(e){ return !e.only||(e.only.indexOf(p.id)>=0&&rdate>=from); });
}
function rotFor(p,e,rdate){
  var set=(window.ROT_SET||{})[p.id];
  if(!set||!e.rot||!e.rot[set]||rdate<(window.ROT_FROM||"")||isFav(e.n)) return null;
  return e.rot[set];
}
function buildItems(p,d,wd,rdate){
  var sch=p.phase&&p.phase.scheme, focus=(DEF_FOCUS[p.id]||"h"), swaps=day(rdate).exSwaps||{}, items=[];
  var list=planEx(p,d,rdate), taken={};
  list.forEach(function(e){ taken[e.n.toLowerCase()]=1; var r0n=rotFor(p,e,rdate); if(r0n) taken[r0n.toLowerCase()]=1; });
  list.forEach(function(e,ei){
    /* A day that already has sets logged under the slot's own exercise keeps showing it, so a later star, standing swap or rotation never hides old numbers. */
    var pre=wd+"|"+slug(e.n)+"|", had=Object.keys(day(rdate).sets||{}).some(function(k){ return k.indexOf(pre)===0; });
    var fixed=swaps[e.n]||(had?e.n:(S.profile.exReplace||{})[e.n]), fv=fixed?null:favFor(e,taken); if(fv) taken[fv.toLowerCase()]=1;
    /* Order of say: a swap for today, a standing swap, a starred exercise, this phase's rotation, then the slot's own exercise. */
    var planned=rotFor(p,e,rdate)||e.n, active=fixed||fv||planned;
    var it={L:(e.L?String.fromCharCode(65+ei):e.L),n:active,origN:e.n,planned:planned,cue:(active===e.n?e.cue:((window.ROT_CUES||{})[active]||e.cue)),sw:e.sw,key:wd+"|"+slug(active)};
    if(sch&&e.t){
      var tier=sch[e.t]||sch.iso, k=(e.t==="main"&&focus==="s"&&tier.s&&!e.hyp)?tier.s:tier.h;
      it.warm=k.w; it.s=k.s; it.r=k.r; it.rest=k.rest; it.tech=k.tech; it.t=e.t;
      if(e.s) it.s=e.s; if(e.r) it.r=e.r; it.bw=!!e.bw; if(e.rest) it.rest=e.rest; if(e.tech!==undefined) it.tech=e.tech;
      var PX=personal(p,rdate), DL=inDeload(PX,p,rdate);   /* deload week: one set fewer, same weights */
      if(DL&&it.s>2){ it.s=it.s-1; it.tech=(it.tech?it.tech+" ":"")+"Deload week: one set fewer, same weights."; }
      /* Final-days taper: main lifts keep their sets and weights; secondary, isolation and core work drops one set. */
      else if(PX&&PX.taper&&rdate>=PX.taper.from&&e.t!=="main"&&it.s>2){ it.s=it.s-1; it.tech=(it.tech?it.tech+" ":"")+"Taper: one set fewer, heaviest weights stay on the main lifts."; }
      /* Effort target (only exercises that carry e.effort, which only the personal plan sets). Left off in the deload week. */
      if(e.effort&&!DL) it.tech=(it.tech?it.tech+" ":"")+e.effort;
    } else {
      var sp; if(p.levels){ var L=p.levels[S.profile.plyoLevel]||p.levels[0]; sp=parseSpec(L.s+"x"+L.r); } else sp=parseSpec(e.s+"x"+e.r);
      it.s=sp.s; it.r=sp.reps.every(function(r){ return r===sp.reps[0]; })?String(sp.reps[0]):sp.reps.join(", ");
    }
    items.push(it);
  });
  /* Extra set for one muscle (Training check, Progress tab): the first matching accessory gets one more set, for 7 days. */
  var XS=S.profile.xset;
  if(XS&&rdate>=XS.at&&rdate<=XS.until&&!isStarter()){
    for(var xi=0;xi<items.length;xi++){ var xt=items[xi]; if((xt.t==="sec"||xt.t==="iso")&&!xt.bw&&muscleOf(xt.n)===XS.m){ xt.s+=1; xt.tech=(xt.tech?xt.tech+" ":"")+"Extra set this week: "+XS.m.toLowerCase()+" were behind plan."; break; } }
  }
  /* Bonus exercises: longer workouts you accepted from the Progress tab, to burn more without cutting food. */
  var nb=S.profile.bonusEx||0;
  if(nb>0&&!isStarter()&&(d.ex||[]).length) bonusPool(d,items).slice(0,nb).forEach(function(n){
    items.push({L:"+",n:n,origN:n,s:2,r:"12-15",rest:"60 sec",sw:[],key:wd+"|"+slug(n),bonus:true});
  });
  /* Extra exercises added for this one day (an unplanned workout, or a lift added on top). */
  (day(rdate).extras||[]).forEach(function(x){
    items.push({L:"+",n:x.name,origN:x.name,s:x.s,r:"8-12",rest:"90 sec",key:"x|"+x.id,extra:true,xid:x.id});
  });
  return items;
}
function exerciseNames(){
  var seen={}, out=[]; function add(n){ if(n&&typeof n==="string"&&!seen[n.toLowerCase()]){ seen[n.toLowerCase()]=1; out.push(n); } }
  PROGRAMS.forEach(function(pg){ (pg.days||[]).forEach(function(dd){ (dd.ex||[]).forEach(function(e){ add(e.n); (e.sw||[]).forEach(add); }); }); });
  Object.keys(S.days).forEach(function(k){ ((S.days[k]||{}).extras||[]).forEach(function(x){ add(x.name); }); });
  return out.sort();
}
function openAddEx(rd){
  var names=exerciseNames(), nsets=3;
  openSheet("Add an exercise","<p class='muted small' style='margin:0 0 10px'>Adds it to "+esc(rd===todayKey()?"today":prettyDate(rd,{month:"short",day:"numeric"}))+" only. Your sets and weights save like any other exercise.</p>"+
    "<input class='field' id='xn' placeholder='Search or type an exercise…' autocomplete='off'><div class='list' id='xl' style='margin-top:10px'></div>"+
    "<p class='eyebrow' style='margin:14px 0 8px'>Sets</p><div class='chips' id='xs'>"+[1,2,3,4,5,6].map(function(n){ return "<button class='chip' type='button' data-n='"+n+"' aria-pressed='"+(n===nsets)+"'>"+n+"</button>"; }).join("")+"</div>",
    "<button class='btn' id='xa'>"+(day(rd).free?"Add exercise":"Add to workout")+"</button>"+(day(rd).free?" <button class='btn ghost' id='xa2'>Add and add another</button>":""));
  var inp=$("xn");
  /* Common choices: what you added before, then this phase's own exercises. Everything else is grouped by body part. */
  var common=[]; function addC(n){ if(n&&common.length<8&&common.indexOf(n)<0) common.push(n); }
  Object.keys(S.days).sort().reverse().forEach(function(k){ ((S.days[k]||{}).extras||[]).forEach(function(x){ if(common.length<3) addC(x.name); }); });
  (program().days||[]).forEach(function(dd){ (dd.ex||[]).forEach(function(e){ addC(e.n); }); });
  function btn(n){ return "<button class='item' type='button' data-nm='"+esc(n)+"'><span class='t'>"+esc(n)+"</span><span class='plus'>+</span></button>"; }
  function list(){
    var q=inp.value.trim().toLowerCase(), h="";
    if(q){
      var m=names.filter(function(n){ return n.toLowerCase().indexOf(q)>=0; }).slice(0,12);
      h=m.map(btn).join("")||"<p class='muted small' style='margin:4px 0'>Not on the list? No problem, “Add” will use exactly what you typed.</p>";
    } else {
      h="<p class='eyebrow' style='margin:0 0 6px'>Common choices</p><div class='chips' style='margin-bottom:10px;display:flex;flex-wrap:wrap;gap:6px;overflow:visible'>"+common.map(function(n){ return "<button class='chip' type='button' style='white-space:normal;text-align:left' data-nm='"+esc(n)+"'>"+esc(n)+"</button>"; }).join("")+"</div><p class='eyebrow' style='margin:0 0 2px'>Or browse by body part</p>";
      BODY_PARTS.concat(["Other"]).forEach(function(part){
        var arr=names.filter(function(n){ return (guessPart(n)||"Other")===part; });
        if(arr.length) h+="<details class='fold'><summary>"+part+"<span class='r'>"+arr.length+"</span></summary><div class='inner'>"+arr.map(btn).join("")+"</div></details>";
      });
    }
    $("xl").innerHTML=h;
    $("xl").querySelectorAll("[data-nm]").forEach(function(b){ b.onclick=function(){ inp.value=b.dataset.nm; list(); }; });
  }
  inp.oninput=list; list();
  $("xs").querySelectorAll(".chip").forEach(function(b){ b.onclick=function(){ nsets=+b.dataset.n; $("xs").querySelectorAll(".chip").forEach(function(o){ o.setAttribute("aria-pressed",o===b?"true":"false"); }); }; });
  function addIt(more){
    var name=inp.value.trim(); if(!name){ toast("Type or pick an exercise"); return; }
    var dd=day(rd), id=slug(name)||("x"+Date.now());
    if((dd.extras||[]).some(function(x){ return x.id===id; })){ toast("That one is already on this workout"); return; }
    dd.extras=dd.extras||[]; dd.extras.push({id:id,name:name.slice(0,60),s:nsets});
    persistDay(rd); S.openId=id; closeSheet(); toast("Added "+name);
    if(more){ renderTrain(); setTimeout(function(){ openAddEx(rd); },50); }
  }
  $("xa").onclick=function(){ addIt(false); };
  var xa2=$("xa2"); if(xa2) xa2.onclick=function(){ addIt(true); };
}
/* ---- Supersets: a second exercise done back to back with this one, same number of sets ---- */
var BODY_PARTS=["Chest","Back","Shoulders","Biceps","Triceps","Quads","Hamstrings","Glutes","Calves","Core"];
function guessPart(n){
  n=String(n||"").toLowerCase();
  var R=[["Shoulders",/rear delt|reverse fly|reverse pec|face pull|lateral raise|front raise|shoulder|overhead press|upright row|arnold|shrug/],
    ["Biceps",/curl(?!.*(leg|hamstring))/],["Triceps",/tricep|pushdown|pressdown|skull|dip|kickback.*(tri|arm)/],
    ["Calves",/calf|calves/],["Hamstrings",/leg curl|hamstring|romanian|rdl|good morning|glute.?ham/],
    ["Glutes",/glute|hip thrust|bridge|abduct|monster|lateral walk/],["Quads",/squat|leg press|lunge|leg extension|step-?up|hack|sissy/],
    ["Core",/plank|crunch|leg raise|ab wheel|rollout|twist|wiper|sit-?up|core|woodchop/],
    ["Back",/pull-?up|chin-?up|pulldown|row|lat |shrug|pullover|deadlift/],["Chest",/bench|chest|fly|pec|push-?up|press/]];
  for(var i=0;i<R.length;i++) if(R[i][1].test(n)) return R[i][0];
  return "";
}
function pairKey(parent,pr){ return String(parent.key).split("|")[0]+"|"+slug(pr.n); }
function pairItem(parent,pr){ return {key:pairKey(parent,pr),n:pr.n,s:parent.s,r:parent.r,rest:parent.rest,bw:false,pair:true}; }
function pairKcal(done){ return kcalMET(MET_LIFT,done*MIN_PER_SET,lastWeightLb()/2.20462); }
function openPair(it,rd,allItems){
  var names=exerciseNames(), sel={n:"",part:""}, mine=[], seen={};
  var taken={}; (allItems||[]).forEach(function(x){ taken[x.n.toLowerCase()]=1; });
  /* what this exercise was paired with before, newest first */
  Object.keys(S.days).sort().reverse().forEach(function(k){
    var P=(S.days[k]||{}).pairs||{}; Object.keys(P).forEach(function(pk){
      var seg=pk.split("|"); if(seg[1]!==slug(it.n)||!P[pk]||!P[pk].n) return;
      var lk=P[pk].n.toLowerCase(); if(!seen[lk]&&!taken[lk]){ seen[lk]=1; mine.push(P[pk]); }
    });
  });
  openSheet("Pair with another exercise","<p class='muted small' style='margin:0 0 10px'>You do one set of "+esc(it.n)+", then one set of this, back to back. Each keeps its own weights and reps.</p>"+
    (mine.length?"<p class='eyebrow' style='margin:0 0 6px'>Paired before</p><div class='chips' id='pbefore'>"+mine.slice(0,6).map(function(m,i){ return "<button class='chip' type='button' data-b='"+i+"'>"+esc(m.n)+"</button>"; }).join("")+"</div>":"")+
    "<input class='field' id='pn' placeholder='Search or type an exercise…' autocomplete='off' style='margin-top:12px'><div class='list' id='pl' style='margin-top:10px'></div>"+
    "<p class='eyebrow' style='margin:14px 0 8px'>Body part</p><div class='chips' id='pp'>"+BODY_PARTS.map(function(b){ return "<button class='chip' type='button' data-p='"+b+"' aria-pressed='false'>"+b+"</button>"; }).join("")+"</div>",
    "<button class='btn' id='pgo'>Pair them</button>");
  var inp=$("pn");
  function paint(){ $("pp").querySelectorAll(".chip").forEach(function(c){ c.setAttribute("aria-pressed",c.dataset.p===sel.part?"true":"false"); }); }
  function list(){
    var q=inp.value.trim().toLowerCase(), m=names.filter(function(n){ return n.toLowerCase()!==it.n.toLowerCase()&&(!q||n.toLowerCase().indexOf(q)>=0); }).slice(0,6);
    $("pl").innerHTML=m.map(function(n,i){ return "<button class='item' type='button' data-i='"+i+"'><span class='t'>"+esc(n)+"</span><span class='plus'>+</span></button>"; }).join("");
    $("pl").querySelectorAll("[data-i]").forEach(function(b){ b.onclick=function(){ inp.value=m[+b.dataset.i]; sel.part=guessPart(inp.value)||sel.part; paint(); list(); }; });
  }
  inp.oninput=function(){ var g=guessPart(inp.value); if(g&&!sel.touched) sel.part=g; paint(); list(); }; list();
  $("pp").querySelectorAll(".chip").forEach(function(c){ c.onclick=function(){ sel.part=(sel.part===c.dataset.p)?"":c.dataset.p; sel.touched=true; paint(); }; });
  var pb=$("pbefore"); if(pb) pb.querySelectorAll("[data-b]").forEach(function(b){ b.onclick=function(){ var m=mine[+b.dataset.b]; inp.value=m.n; sel.part=m.bodyPart||guessPart(m.n); paint(); list(); }; });
  $("pgo").onclick=function(){
    var name=inp.value.trim().slice(0,60); if(!name){ toast("Type or pick an exercise"); return; }
    if(taken[name.toLowerCase()]||name.toLowerCase()===it.n.toLowerCase()){ toast("That exercise is already on this workout"); return; }
    var dd=day(rd); dd.pairs=dd.pairs||{}; dd.pairs[it.key]={n:name,bodyPart:sel.part||guessPart(name)};
    persistDay(rd); closeSheet(); renderTrain(); toast("Paired with "+name);
  };
}
var CHECK="<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M5 12.5l4.5 4.5L19 7.5'/></svg>";
/* Cardio for the day: pick the machine you actually used, then log minutes and miles. */
function walkCard(rd){
  var c=day(rd).cardio, has=c.done||c.minutes||c.miles;
  return "<details class='fold'"+(has?" open":"")+"><summary>Walk<span class='r'>"+(has?"Logged":"optional")+"</span></summary><div class='inner'>"+
    "<span class='small muted'>Went for a walk? Log it here. It counts toward today’s activity.</span>"+
    "<div class='cardio-row' style='margin-top:12px'><button class='tick' id='cTick' aria-pressed='"+c.done+"' aria-label='Mark walk done'>"+CHECK+"</button>"+
    "<input class='numfield' id='cMin' type='number' inputmode='decimal' placeholder='min' value='"+(c.minutes!=null?c.minutes:"")+"' aria-label='Walk minutes'>"+
    "<input class='numfield' id='cMi' type='number' inputmode='decimal' step='0.1' placeholder='miles' value='"+(c.miles!=null?c.miles:"")+"' aria-label='Walk miles'></div></div></details>";
}
function cardioCard(d,rd,p){
  if(isStarter()){ var wc=day(rd).cardio; if(!wc.type){ wc.type="Walk outdoors"; } return walkCard(rd); }
  var c=day(rd).cardio, cs=cardioStatus(rd), dur=cardioCfg(rd)?cardioCfg(rd).perSession:(p.phase&&p.phase.cardio?p.phase.cardio:""), typ=c.type||"Treadmill", planned=!!d.cardio;
  var types="<p class='eyebrow' style='margin:12px 0 8px'>What did you do?</p><div class='chips' id='cTypes'>"+CARDIO_TYPES.map(function(t){
    return "<button class='chip' type='button' data-ct='"+esc(t[0])+"' aria-pressed='"+(t[0]===typ)+"'>"+esc(t[0])+"</button>"; }).join("")+"</div>";
  return "<details class='fold'"+((planned||c.done||c.minutes)?" open":"")+"><summary>Cardio<span class='r'>"+(c.done?"Done · "+esc(typ):esc(planned?dur:"optional"))+"</span></summary><div class='inner'>"+
    (planned?esc(d.cardio)+(d.cardioSwap?"<br><span class='small'>Swap: "+esc(d.cardioSwap)+"</span>":""):"<span class='small muted'>Log any cardio you did today.</span>")+types+
    "<div class='cardio-row' style='margin-top:12px'><button class='tick' id='cTick' aria-pressed='"+c.done+"' aria-label='Mark cardio done'>"+CHECK+"</button>"+
    "<input class='numfield' id='cMin' type='number' inputmode='decimal' placeholder='min' value='"+(c.minutes!=null?c.minutes:"")+"' aria-label='Cardio minutes'>"+
    "<input class='numfield' id='cMi' type='number' inputmode='decimal' step='0.1' placeholder='miles' value='"+(c.miles!=null?c.miles:"")+"' aria-label='Cardio miles'></div>"+
    "<p class='cardio-note "+cs.cls+"'>"+esc(cs.msg)+"</p></div></details>";
}
/* After a phase change: what changed and why, kept on screen until the client closes it. */
function phaseNoteCard(p){
  var pn=S.profile.phaseNote; if(!pn||!p.phase||p.id!==pn.to) return "";
  var fromP=null; PROGRAMS.forEach(function(x){ if(x.id===pn.from) fromP=x; });
  var rows="", names={main:"Main lifts",sec:"Secondary lifts",iso:"Isolation work"};
  if(fromP&&fromP.phase&&fromP.phase.scheme&&p.phase.scheme) Object.keys(names).forEach(function(t){
    var a=fromP.phase.scheme[t], b=p.phase.scheme[t]; if(!a||!b) return;
    var ka=(t==="main"&&(DEF_FOCUS[fromP.id]||"h")==="s"&&a.s)?a.s:a.h, kb=(t==="main"&&(DEF_FOCUS[p.id]||"h")==="s"&&b.s)?b.s:b.h;
    if(!ka||!kb||(ka.s===kb.s&&ka.r===kb.r&&ka.rest===kb.rest)) return;
    rows+="<li>"+names[t]+": "+kb.s+" sets of "+esc(kb.r)+", rest "+esc(kb.rest)+" <span class='muted'>(was "+ka.s+" of "+esc(ka.r)+")</span></li>";
  });
  var same=!!(fromP&&fromP.days===p.days);
  return "<div class='card' style='margin-top:12px;background:var(--accent-bg)'><p class='eyebrow' style='margin:0 0 6px'>New: "+esc(p.name)+"</p>"+
    "<p style='margin:0 0 8px'>"+(same?((window.ROT_SET||{})[p.id]&&todayKey()>=(window.ROT_FROM||"")?"Your main lifts stay the same on purpose, so your numbers stay comparable. Some of the accessory exercises change this phase. Anything you starred stays.":"The exercises stay the same on purpose, so your numbers stay comparable. What changes is how you do them."):"The weekly split changes in this phase, and so do the sets and reps.")+"</p>"+
    (rows?"<ul class='small' style='margin:0 0 8px;padding-left:18px'>"+rows+"</ul>":"")+
    (p.note?"<p class='small muted' style='margin:0 0 10px'>"+esc(p.note)+"</p>":"")+"<button class='btn ghost sm' id='phaseNoteX'>Got it</button></div>";
}
function renderTrain(){
  checkSkippedExercises();
  var rd=S.date, wd=workoutIdx(rd), p=program(), pos=programPos(todayKey()), isNow=(PROGRAMS[pos.idx]===p);
  prevIdx=buildPrevIndex();
  var pdays=daysFor(p,rd);
  if(pdays.length<7) wd=0;
  var d=pdays[Math.min(wd,pdays.length-1)]||pdays[0];
  var free=!!day(rd).free;
  if(free) d={title:"Freestyle workout",ex:[]};
  var chip="<button class='phasechip' id='phaseBtn' aria-label='Change phase or workout'>"+esc(p.name)+(p.phase&&isNow?" · Wk "+pos.week+"/"+pos.weeks:"")+
    "<svg viewBox='0 0 24 24'><path d='M6 9l6 6 6-6'/></svg></button>";
  var h="";
  if(d.rest){
    if(!(day(rd).extras||[]).length){
      h="<div class='card'><div class='session'><div class='ttl'><div class='eyebrow'>"+esc(prettyDate(rd,{weekday:"long"}))+"</div><h1 class='h1'>"+esc(d.title)+"</h1></div>"+chip+"</div></div>"+
        "<div class='restday'>"+esc(d.rest)+"</div>"+pmCard(rd)+
        "<div class='card' style='margin-top:12px'><p class='muted small' style='margin:0 0 10px'>Training anyway? Add the exercises you did, or log cardio below.</p><button class='btn ghost' id='addEx'>+ Add an exercise</button> <button class='btn ghost' id='freeOn'>Freestyle: I did my own thing</button></div>"+
        cardioCard(d,rd,p);
      var rp=$("panel-train"); rp.innerHTML=h; wireTrain(rp,rd,[],day(rd).sets,wd); mountMusic(rp); return;
    }
    d={title:d.title+" · extra workout",ex:[]};
  }
  var items=buildItems(p,d,wd,rd), sets=day(rd).sets;
  if(S.openId){ for(var xi=0;xi<items.length;xi++) if(items[xi].xid===S.openId) S.openEx=xi; S.openId=null; }
  var total=0, done=0;
  items.forEach(function(it){ for(var i=0;i<it.s;i++){ total++; if((sets[it.key+"|"+i]||{}).done) done++; } });
  h+="<div class='card'><div class='session'><div class='ttl'><div class='eyebrow'>"+esc(prettyDate(rd,{weekday:"long"}))+(wd!==wdIndex(rd)?" · moved":"")+"</div><h1 class='h1'>"+esc(d.title||d.name)+"</h1></div>"+chip+"</div>"+
     "<div class='progress' role='progressbar' aria-valuemin='0' aria-valuemax='"+total+"' aria-valuenow='"+done+"'><i id='progFill' style='width:"+(total?done/total*100:0)+"%'></i></div>"+
     "<div class='progtxt'><span id='progTxt'>"+done+" of "+total+" sets done</span><span>"+items.length+" exercises</span></div>"+
     (p.note&&!free?"<details class='fold' style='border:0;margin-top:8px'><summary style='padding:0;min-height:40px;font-size:13px;color:var(--text-2)'>About this phase</summary><div class='inner' style='padding:0 0 4px'><p style='margin:0 0 8px'>"+esc(p.note)+"</p>"+(p.phase&&p.phase.tech?"<p class='tech'>"+esc(p.phase.tech)+"</p>":"")+"</div></details>":"")+"</div>";
  if(total>0&&done===total) h+="<div class='card' style='margin-top:12px;background:var(--accent-bg)'><p style='margin:0'><b>Workout logged.</b> Every number here is your starting point for next time.</p></div>";
  else if(done>0&&rd<todayKey()) h+="<div class='card' style='margin-top:12px'><p style='margin:0'><b>"+done+" set"+(done===1?"":"s")+" logged.</b> That counts.</p></div>";
  h+=pmCard(rd);
  if(!free&&rd===todayKey()) h+=phaseNoteCard(p);
  var my=free?null:missedYesterday(rd);
  if(my) h+="<div class='card' style='margin-top:12px'><p style='margin:0 0 8px'><b>Missed yesterday’s "+esc(my.title||my.name)+"?</b> Do it today and it counts for today, next to the food you’ve logged.</p><button class='btn sm' id='moveYest'>Do it today</button> <span class='muted small'>Moves the rest of the week back a day. You can undo it.</span></div>";

  if(!free&&canMoveToToday(rd)) h+="<div class='card' style='margin-top:12px'><p style='margin:0 0 8px'><b>Did this workout today instead?</b> Move it to today so it counts for today, next to the food you’ve logged.</p><button class='btn sm' id='moveToToday'>Move this workout to today</button> <span class='muted small'>Moves the rest of the week back a day. You can undo it.</span></div>";

  h+=free?"<p class='muted small' style='margin:10px 4px 0'>Your own workout. Add each exercise you did, then log sets and weights like usual. <button class='linkbtn' id='freeOff'>Back to the planned workout</button></p>"
         :"<button class='linkbtn' id='freeOn' style='margin:10px 4px 0'>I did a different workout today</button>";
  h+=injuryNote();
  var cardioHtml=cardioCard(d,rd,p);
  if(d.bands||d.warmup||d.bosu){
    h+="<details class='fold'><summary>Warm-up"+(d.bosu?" &amp; balance":"")+"<span class='r'>optional</span></summary><div class='inner'><ul style='margin:0;padding-left:18px'>"+
      (d.bands||[]).concat(d.warmup||[]).map(function(x){ return "<li>"+esc(x)+"</li>"; }).join("")+(d.bosu||[]).map(function(x){ return "<li>"+esc(x)+" <span class='small'>(balance)</span></li>"; }).join("")+"</ul></div></details>";
  }
  /* the open exercise: first with unfinished sets, unless you tapped another */
  var firstOpen=-1; items.forEach(function(it,i){ if(firstOpen<0){ for(var s=0;s<it.s;s++) if(!(sets[it.key+"|"+s]||{}).done){ firstOpen=i; break; } } });
  var open=(S.openEx!=null&&S.openEx<items.length)?S.openEx:firstOpen;
  items.forEach(function(it,ix){
    var cnt=0; for(var s=0;s<it.s;s++) if((sets[it.key+"|"+s]||{}).done) cnt++;
    var isOpen=(ix===open), complete=(cnt===it.s);
    h+="<div class='ex"+(isOpen?" open":"")+(complete?" done":"")+"' data-ix='"+ix+"'><button class='ex-head' data-toggle='"+ix+"' aria-expanded='"+isOpen+"'>"+
      "<span class='ex-letter'>"+(complete?CHECK.replace("<svg","<svg style='width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:3;stroke-linecap:round'"):esc(it.L||ix+1))+"</span>"+
      "<span class='ex-t'><div class='ex-name'>"+(isFav(it.n)?"<span class='favmark' aria-label='Favourite'>★</span> ":"")+esc(it.n)+"</div><div class='ex-meta'>"+it.s+" sets of "+esc(it.r)+(/\d\s*$/.test(String(it.r))?" reps":"")+(it.rest?" · rest "+esc(it.rest):"")+"</div></span>"+
      "<span class='pips' aria-hidden='true'>"+Array.apply(null,Array(it.s)).map(function(_,i){ return "<i class='"+(i<cnt?"on":"")+"'></i>"; }).join("")+"</span></button>";
    if(isOpen){
      var prev=(prevIdx||{})[it.key.slice(it.key.indexOf("|")+1)+"|"], pmap={}; if(prev) prev.sets.forEach(function(x){ pmap[x.i]=x; });
      var pr=(day(rd).pairs||{})[it.key];
      h+="<div class='ex-body'>"+
        (it.cue?"<p class='cue'>"+esc(it.cue)+"</p>":"")+(it.tech?"<p class='tech'>"+esc(it.tech)+"</p>":"")+
        (it.warm&&it.warm!=="0"?"<p class='small muted' style='margin:0 0 8px'>"+esc(it.warm)+" lighter warm-up set"+(it.warm==="1"?"":"s")+" first. Warm-ups are not logged.</p>":"")+
        (prev?"<div class='lastline'><b>Last</b><span>"+esc(prettyDate(prev.date,{month:"short",day:"numeric"}))+"</span><span>"+prev.sets.map(function(x){ return (x.w!=null?x.w:"?")+"×"+(x.reps!=null?x.reps:"?"); }).join(", ")+"</span></div>":"")+
        (!prev&&!it.extra?"<p class='small muted' style='margin:0 0 10px'>First time on this one: "+(it.bw?"bodyweight is enough to start.":"pick a weight you could lift about two more times than the target. Too light or too heavy? Change it on the next set.")+" What you write down is your starting number.</p>":"")+
        "<div class='sethd'><span></span><span>"+esc(it.bw?"Added weight":((p.metric||{}).label||"Weight"))+"</span><span>Reps</span><span></span></div>";
      for(var si=0;si<it.s;si++){
        var key=it.key+"|"+si, v=sets[key]||{}, g=ghost(it,si,pmap,sets);
        h+="<div class='setrow"+(v.done?" done":"")+"' data-key='"+esc(key)+"' data-ix='"+ix+"'><span class='i'>"+(si+1)+"</span>"+
          "<input class='numfield"+(g.w!=null?" ghost":"")+"' type='number' inputmode='decimal' enterkeyhint='next' data-f='w' placeholder='"+(g.w!=null?g.w:(it.bw?"BW":esc((p.metric||{}).ph||"lb")))+"' value='"+(v.w!=null?v.w:"")+"' aria-label='"+esc(it.n)+" set "+(si+1)+" weight'>"+
          "<input class='numfield"+(g.reps!=null?" ghost":"")+"' type='number' inputmode='numeric' enterkeyhint='done' data-f='reps' placeholder='"+(g.reps!=null?g.reps:esc(String(it.r).split("-")[0]))+"' value='"+(v.reps!=null?v.reps:"")+"' aria-label='"+esc(it.n)+" set "+(si+1)+" reps'>"+
          "<button class='tick' aria-pressed='"+!!v.done+"' aria-label='Mark set "+(si+1)+" done'>"+CHECK+"</button></div>";
      }
      if(pr){
        var pit=pairItem(it,pr), pprev=(prevIdx||{})[pit.key.slice(pit.key.indexOf("|")+1)+"|"], ppm={}, pdone=0; if(pprev) pprev.sets.forEach(function(x){ ppm[x.i]=x; });
        for(var q=0;q<it.s;q++) if((sets[pit.key+"|"+q]||{}).done) pdone++;
        h+="<div class='pairblk'><div class='lastline'><b>Paired</b><span>"+esc(pr.n)+"</span>"+(pr.bodyPart?"<span>· "+esc(pr.bodyPart)+"</span>":"")+"</div>"+
          (pprev?"<div class='lastline'><b>Last</b><span>"+esc(prettyDate(pprev.date,{month:"short",day:"numeric"}))+"</span><span>"+pprev.sets.map(function(x){ return (x.w!=null?x.w:"?")+"×"+(x.reps!=null?x.reps:"?"); }).join(", ")+"</span></div>":"")+
          "<div class='sethd'><span></span><span>Weight</span><span>Reps</span><span></span></div>";
        for(var pi=0;pi<it.s;pi++){
          var pk2=pit.key+"|"+pi, pv=sets[pk2]||{}, pg=ghost(pit,pi,ppm,sets);
          h+="<div class='setrow"+(pv.done?" done":"")+"' data-key='"+esc(pk2)+"' data-ix='"+ix+"' data-pair='1'><span class='i'>"+(pi+1)+"</span>"+
            "<input class='numfield"+(pg.w!=null?" ghost":"")+"' type='number' inputmode='decimal' enterkeyhint='next' data-f='w' placeholder='"+(pg.w!=null?pg.w:"lb")+"' value='"+(pv.w!=null?pv.w:"")+"' aria-label='"+esc(pr.n)+" set "+(pi+1)+" weight'>"+
            "<input class='numfield"+(pg.reps!=null?" ghost":"")+"' type='number' inputmode='numeric' enterkeyhint='done' data-f='reps' placeholder='"+(pg.reps!=null?pg.reps:esc(String(it.r).split("-")[0]))+"' value='"+(pv.reps!=null?pv.reps:"")+"' aria-label='"+esc(pr.n)+" set "+(pi+1)+" reps'>"+
            "<button class='tick' aria-pressed='"+!!pv.done+"' aria-label='Mark paired set "+(pi+1)+" done'>"+CHECK+"</button></div>";
        }
        h+="<p class='pairkcal muted small'>"+(pdone?"About "+r0(pairKcal(pdone))+" extra kcal from "+pdone+" paired set"+(pdone===1?"":"s")+" so far.":"Paired sets add to today’s estimated burn.")+(pr.bodyPart?" Works your "+esc(pr.bodyPart.toLowerCase())+".":"")+"</p>"+
          "<button class='linkbtn' data-unpair='"+ix+"'>Unpair "+esc(pr.n)+"</button></div>";
      }
      var opts=[it.origN].concat(it.sw||[]);
      h+="<div class='ex-foot'>"+(pr?"":"<button class='linkbtn' data-openpair='"+ix+"'>Pair with another exercise</button>")+(it.extra?"<button class='linkbtn' data-rmx='"+esc(it.xid)+"'>Remove this exercise</button>":"<button class='linkbtn' data-swap='"+ix+"'>"+(it.n!==(it.planned||it.origN)?"Doing: "+esc(it.n)+" — change":"Can’t do this one? Swap")+"</button>")+
        "<button class='linkbtn' data-fav='"+ix+"' aria-pressed='"+isFav(it.n)+"'>"+(isFav(it.n)?"★ You love this one":"☆ I love this one")+"</button></div></div>";
    }
    h+="</div>";
  });
  if(d.cool&&d.cool.length) h+="<details class='fold'><summary>Cool-down<span class='r'>optional</span></summary><div class='inner'><ul style='margin:0;padding-left:18px'>"+d.cool.map(function(x){ return "<li>"+esc(x)+"</li>"; }).join("")+"</ul></div></details>";
  h+="<button class='btn ghost' id='addEx' style='margin-top:12px'>+ Add an exercise</button>";
  h+=cardioHtml;
  h+="<p class='foot'>Numbers save per day. Grey numbers are suggestions: tap ✓ with empty boxes to log them. Star an exercise you love and it is used wherever it fits.</p>";
  var panel=$("panel-train"); panel.innerHTML=h;
  wireTrain(panel,rd,items,sets,wd);
  mountMusic(panel);
}
/* Workout-music card (spotify.js). Only the coach and starter accounts get it, and only once a Spotify Client ID is set. */
function mountMusic(panel){
  if(window.PCSpotify){
    var d=document.createElement("div"); d.id="musicBox"; panel.insertBefore(d,panel.firstChild); PCSpotify.mount(d);   /* top of the Train tab */
  }
  safe(function(){ mountBuddy(panel); });
}
/* Workout buddy: a small one-line toggle. You and your coach see each other's recent workouts (name, day, sets done).
   Nothing else is shared: no food, weight, notes or injuries. Saved to plate_shared (starter-buddy.sql). */
var buddy={others:[],saved:"",timer:0,open:false};
function buddyOn(){ return !DEV&&uid&&(PROVISIONED||userEmail===ADMIN_EMAIL); }
function buddyTitle(k){
  try{
    if(S.days[k]&&S.days[k].free) return "Freestyle workout";
    var pp=PROGRAMS[programPos(k).idx]||program(), pd=daysFor(pp,k), x=pd.length<7?pd[0]:pd[workoutIdx(k)];
    return (x&&!x.rest&&(x.title||x.name))||"Extra workout";
  }catch(e){ return "Workout"; }
}
function buddyMine(){
  var out=[], today=todayKey();
  for(var i=0;i<14;i++){
    var k=shiftKey(today,-i), d=S.days[k]; if(!d) continue;
    var n=0; Object.keys(d.sets||{}).forEach(function(x){ if(d.sets[x]&&d.sets[x].done) n++; });
    var c=d.cardio;
    if(n) out.push({d:k,t:buddyTitle(k),n:n});
    else if(c&&(c.done||c.minutes)) out.push({d:k,t:"Walk"+(c.minutes?" · "+c.minutes+" min":""),n:0});
  }
  return out;
}
function buddySave(){
  var mine=buddyMine(), s=JSON.stringify(mine); if(s===buddy.saved) return; buddy.saved=s;
  supabaseClient.from("plate_shared").upsert({user_id:uid,name:PROVISIONED?firstName():"Sarah",is_coach:userEmail===ADMIN_EMAIL,items:mine,updated_at:new Date().toISOString()})
    .then(function(r){ if(r&&r.error) buddy.saved=""; },function(){ buddy.saved=""; });
}
function buddyPull(){
  supabaseClient.from("plate_shared").select("name,is_coach,items").neq("user_id",uid).order("updated_at",{ascending:false}).limit(5)
    .then(function(r){ if(r&&!r.error&&r.data) buddy.others=r.data; paintBuddy(); },function(){});
}
function paintBuddy(){
  var el=$("buddyBox"); if(!el) return;
  var wk=mondayOf(todayKey()), cnt=function(a){ return (a||[]).filter(function(x){ return x.d>=wk; }).length; };
  var sum="You "+cnt(buddyMine())+(buddy.others.length?buddy.others.map(function(o){ return " · "+esc(o.name||"Buddy")+" "+cnt(o.items); }).join(""):" · no buddy yet");
  var body=buddy.others.length?buddy.others.map(function(o){
    var rows=(o.items||[]).slice(0,5).map(function(x){ return "<li>"+esc(prettyDate(x.d,{weekday:"short"}))+" · "+esc(x.t)+(x.n?" · "+x.n+" sets":"")+" ✓</li>"; }).join("");
    return "<p style='margin:0 0 4px'><b>"+esc(o.name||"Buddy")+"</b></p>"+(rows?"<ul style='margin:0 0 8px;padding-left:18px'>"+rows+"</ul>":"<p class='muted small' style='margin:0 0 8px'>No workouts logged yet.</p>");
  }).join(""):"<p class='muted small' style='margin:0'>Your buddy shows up here once they open the Train tab in the newest version of Plate Count. Then you can see each other’s workouts.</p>";
  el.innerHTML="<details class='fold buddy'"+(buddy.open?" open":"")+"><summary>Workout buddy<span class='r'>This week: "+sum+"</span></summary><div class='inner'>"+body+"<p class='muted small' style='margin:6px 0 0'>Only workout names and days are shared.</p></div></details>";
  var dt=el.querySelector("details"); if(dt) dt.ontoggle=function(){ buddy.open=dt.open; };
}
function mountBuddy(panel){
  if(!buddyOn()) return;
  var d=document.createElement("div"), mb=$("musicBox"); d.id="buddyBox";
  panel.insertBefore(d,mb?mb.nextSibling:panel.firstChild);
  paintBuddy(); buddySave(); buddyPull();
  if(!buddy.timer) buddy.timer=setInterval(function(){ if(document.hidden||!$("buddyBox")) return; buddySave(); buddyPull(); },60000);
}
/* Suggested values: this set's number last session, else the set before it today. */
function ghost(it,si,pmap,sets){
  var g={w:null,reps:null}, pv=pmap[si];
  if(pv){ g.w=pv.w; g.reps=pv.reps; }
  if(si>0){ var b=sets[it.key+"|"+(si-1)]||{}; if(g.w==null&&b.w!=null) g.w=b.w; if(g.reps==null&&b.reps!=null) g.reps=b.reps; }
  var rr=String(it.r).split(/[-–,]/).map(num).filter(function(x){ return x!=null; }), lo=rr.length?rr[0]:null, hi=rr.length?rr[rr.length-1]:null;
  /* Last time's reps are only a useful suggestion while they still fit this phase's range. */
  if(pv&&g.reps!=null&&lo!=null&&(g.reps<lo||g.reps>hi)) g.reps=lo;
  if(g.reps==null&&lo!=null) g.reps=lo;
  return g;
}
function wireTrain(panel,rd,items,sets,wd){
  var pb=$("phaseBtn"); if(pb) pb.onclick=openPhaseSheet;
  var mt=$("moveToToday"); if(mt) mt.onclick=function(){ autoMoveWorkout(S.date,todayKey(),true); };
  var my=$("moveYest"); if(my) my.onclick=function(){ shiftWeekFrom(S.date); renderAll(); };
  panel.querySelectorAll("[data-toggle]").forEach(function(b){ b.onclick=function(){
    var ix=+b.dataset.toggle; S.openEx=(S.openEx===ix||(S.openEx==null&&b.getAttribute("aria-expanded")==="true"))?-1:ix; renderTrain();
    var el=panel.querySelector(".ex[data-ix='"+ix+"']"); if(el&&S.openEx===ix) el.scrollIntoView({block:"nearest",behavior:"smooth"});
  }; });
  panel.querySelectorAll("[data-swap]").forEach(function(b){ b.onclick=function(){ openSwap(items[+b.dataset.swap],rd); }; });
  panel.querySelectorAll("[data-fav]").forEach(function(b){ b.onclick=function(){
    var nm=items[+b.dataset.fav].n, on=toggleFav(nm); renderTrain();
    toast(on?"★ "+nm+" starred. It will be used wherever it fits.":"Star removed from "+nm);
  }; });
  var pnx=$("phaseNoteX"); if(pnx) pnx.onclick=function(){ S.profile.phaseNote=null; persistProfile(); renderTrain(); };
  panel.querySelectorAll("[data-openpair]").forEach(function(b){ b.onclick=function(){ openPair(items[+b.dataset.openpair],rd,items); }; });
  panel.querySelectorAll("[data-unpair]").forEach(function(b){ b.onclick=function(){
    var base=items[+b.dataset.unpair], dd=day(rd); if(dd.pairs) delete dd.pairs[base.key];
    persistDay(rd); renderTrain(); toast("Unpaired. What you logged is kept.");
  }; });
  /* A paired row works on the second exercise's own sets but shares the main exercise's set count and rest. */
  function rowItem(row){ var base=items[+row.dataset.ix]; return row.dataset.pair?pairItem(base,(day(rd).pairs||{})[base.key]):base; }
  function cntDone(x){ var n=0; for(var i=0;i<x.s;i++) if((sets[x.key+"|"+i]||{}).done) n++; return n; }
  function setUI(row){
    var key=row.dataset.key, v=sets[key]||{}, it=rowItem(row);
    row.classList.toggle("done",!!v.done); row.querySelector(".tick").setAttribute("aria-pressed",v.done?"true":"false");
    if(row.dataset.pair){
      var kc=row.closest(".pairblk").querySelector(".pairkcal"), nd=cntDone(it), prx=(day(rd).pairs||{})[items[+row.dataset.ix].key];
      if(kc) kc.textContent=(nd?"About "+r0(pairKcal(nd))+" extra kcal from "+nd+" paired set"+(nd===1?"":"s")+" so far.":"Paired sets add to today’s estimated burn.")+(prx&&prx.bodyPart?" Works your "+prx.bodyPart.toLowerCase()+".":"");
      return nd;
    }
    var pips=row.closest(".ex").querySelectorAll(".pips i"), cnt=0;
    for(var i=0;i<it.s;i++){ if((sets[it.key+"|"+i]||{}).done){ cnt++; } if(pips[i]) pips[i].className=((sets[it.key+"|"+i]||{}).done)?"on":""; }
    var tot=0,dn=0; items.forEach(function(x){ for(var i=0;i<x.s;i++){ tot++; if((sets[x.key+"|"+i]||{}).done) dn++; } });
    $("progFill").style.width=(tot?dn/tot*100:0)+"%"; $("progTxt").textContent=dn+" of "+tot+" sets done";
    return cnt;
  }
  panel.querySelectorAll(".setrow").forEach(function(row){
    var key=row.dataset.key, it=rowItem(row), isPair=!!row.dataset.pair, hasPair=!!(day(rd).pairs||{})[items[+row.dataset.ix].key], inW=row.querySelector("[data-f='w']"), inR=row.querySelector("[data-f='reps']"), tick=row.querySelector(".tick");
    function rec(){ return sets[key]=sets[key]||{w:null,reps:null,done:false}; }
    [inW,inR].forEach(function(inp){
      inp.oninput=function(){ rec()[inp.dataset.f]=inp.value===""?null:+inp.value; persistDay(rd); };
      inp.onkeydown=function(e){ if(e.key==="Enter"){ e.preventDefault(); if(inp===inW) inR.focus(); else inR.blur(); } };
    });
    /* weight + reps both filled = set done, no extra tap (updated in place, never re-rendered mid-typing) */
    inR.onchange=function(){
      var r=rec(); if(r.w!=null&&r.reps!=null&&!r.done){ r.done=true; persistDay(rd); setUI(row); if(isPair||!hasPair) startRest(parseRest(it.rest)); }   /* in a superset, rest after the second exercise */
    };
    tick.onclick=function(){
      var r=rec();
      if(r.done){ r.done=false; persistDay(rd); setUI(row); return; }
      var pm={}, prev=(prevIdx||{})[it.key.slice(it.key.indexOf("|")+1)+"|"]; if(prev) prev.sets.forEach(function(x){ pm[x.i]=x; });
      var si=+key.split("|").pop(), g=ghost(it,si,pm,sets);
      if(r.w==null&&g.w!=null) r.w=g.w; if(r.reps==null&&g.reps!=null) r.reps=g.reps;
      r.done=true; persistDay(rd); if(isPair||!hasPair) startRest(parseRest(it.rest));
      var base=items[+row.dataset.ix], bp=(day(rd).pairs||{})[base.key];
      if(cntDone(base)===base.s&&(!bp||cntDone(pairItem(base,bp))===base.s)){ var nx=-1; items.forEach(function(x,i){ if(nx<0&&i>+row.dataset.ix){ for(var s=0;s<x.s;s++) if(!(sets[x.key+"|"+s]||{}).done){ nx=i; break; } } }); S.openEx=nx; }
      renderTrain(); renderWeek();
    };
  });
  var ax=$("addEx"); if(ax) ax.onclick=function(){ openAddEx(rd); };
  var fo=$("freeOn"); if(fo) fo.onclick=function(){ day(rd).free=true; persistDay(rd); S.openEx=null; renderTrain(); renderWeek(); openAddEx(rd); };
  var ff=$("freeOff"); if(ff) ff.onclick=function(){ day(rd).free=false; persistDay(rd); S.openEx=null; renderTrain(); renderWeek(); };
  panel.querySelectorAll("[data-rmx]").forEach(function(b){ b.onclick=function(){
    var dd=day(rd), id=b.dataset.rmx; dd.extras=(dd.extras||[]).filter(function(x){ return x.id!==id; });
    Object.keys(dd.sets).forEach(function(k){ if(k.indexOf("x|"+id+"|")===0) delete dd.sets[k]; });
    persistDay(rd); S.openEx=null; renderTrain(); renderWeek(); toast("Exercise removed");
  }; });
  panel.querySelectorAll("[data-ct]").forEach(function(b){ b.onclick=function(){ c().type=b.dataset.ct; persistDay(rd); renderTrain(); }; });
  var c=function(){ var cd=day(rd); return cd.cardio=cd.cardio||{done:false,miles:null,minutes:null,type:""}; };
  pmWire();
  var ct=$("cTick"); if(ct) ct.onclick=function(){ c().done=!c().done; persistDay(rd); renderTrain(); renderWeek(); };
  var cm=$("cMin"); if(cm) cm.oninput=function(){ c().minutes=cm.value===""?null:num(cm.value); persistDay(rd); };
  var cmi=$("cMi"); if(cmi) cmi.oninput=function(){ c().miles=cmi.value===""?null:num(cmi.value); persistDay(rd); };
}
function openSwap(it,rd){
  var opts=[it.origN].concat(it.sw||[]), base=opts.length, seen={};
  opts.forEach(function(x){ seen[x.toLowerCase()]=1; });
  /* Anything you typed in as a swap on an earlier day is offered again, newest first. */
  Object.keys(S.days).sort().reverse().forEach(function(k){
    var v=((S.days[k]||{}).exSwaps||{})[it.origN];
    if(typeof v==="string"&&v&&!seen[v.toLowerCase()]){ seen[v.toLowerCase()]=1; opts.push(v); }
  });
  var standing=(S.profile.exReplace||{})[it.origN], plan=it.planned||it.origN;   /* plan = what this phase calls for in this slot */
  openSheet("Swap exercise","<p class='muted small'>Your numbers save against whichever you pick."+(standing?" You chose "+esc(standing)+" for every time.":"")+"</p><div class='list'>"+
    opts.map(function(x,i){ return "<button class='item' data-o='"+i+"'><span class='t'>"+(isFav(x)?"★ ":"")+esc(x)+(x===it.n?"<small>Current</small>":(x===plan?"<small>The planned exercise</small>":(i>=base?"<small>Added by you</small>":"")))+"</span></button>"; }).join("")+"</div>"+
    "<input class='field' id='sw' placeholder='Something else…' style='margin-top:12px'>","<button class='btn' id='sws'>Use what I typed</button>");
  /* Just today: saved on this day only. Every time: saved on the profile, so the swap is still there next week and next phase. */
  function applyPick(name,always){
    var ex=day(rd).exSwaps, rep=S.profile.exReplace=S.profile.exReplace||{};
    if(always){
      delete ex[it.origN];
      if(name===plan){ delete rep[it.origN]; if(favFor({n:it.origN,sw:it.sw},{})) ex[it.origN]=plan; } else rep[it.origN]=name;
      persistProfile();
    } else {
      /* Picking the planned exercise for today has to be stored when a standing swap or a favourite would otherwise override it. */
      if(name===plan&&!rep[it.origN]&&!favFor({n:it.origN,sw:it.sw},{})) delete ex[it.origN]; else ex[it.origN]=name;
    }
    persistDay(rd); closeSheet();
    toast(always?(name===plan?"Back to the plan: "+name:name+" every time, until you change it"):name+" for today");
  }
  function pick(name){
    openSheet("Use "+name,"<p style='margin:0 0 6px'>Just for today, or every time this exercise comes up?</p><p class='muted small' style='margin:0'>Every time keeps the swap next week and in later phases. You can change it back from the same Swap link.</p>",
      "<button class='btn ghost' id='swT'>Just today</button><button class='btn' id='swA'>Every time</button>");
    $("swT").onclick=function(){ applyPick(name,false); };
    $("swA").onclick=function(){ applyPick(name,true); };
  }
  $("shBody").querySelectorAll("[data-o]").forEach(function(b){ b.onclick=function(){ pick(opts[+b.dataset.o]); }; });
  $("sws").onclick=function(){ var v=$("sw").value.trim(); if(v) pick(v); };
}
function openPhaseSheet(){
  var p=program(), pos=programPos(todayKey()), wd=workoutIdx(S.date), curP=PROGRAMS[pos.idx];
  var body="<p class='eyebrow' style='margin-bottom:8px'>Program</p><div class='chips'>"+PROGRAMS.map(function(x,i){
    var lock=isLockedProgram(i);
    return "<button class='chip' data-p='"+i+"' aria-pressed='"+(i===S.profile.programIdx)+"'"+(lock?" disabled title='Not unlocked yet'":"")+">"+esc(x.name)+(x===curP?" · now":"")+(lock?" · locked":"")+"</button>"; }).join("")+"</div>"+
    unlockNote()+
    "<p class='muted small' style='margin:8px 0 0'>You’re in "+esc(curP.name)+", week "+pos.week+" of "+pos.weeks+". Picking another program lets you browse it without changing that.</p>";
  if(p.levels) body+="<p class='eyebrow' style='margin:18px 0 8px'>Level</p><div class='chips'>"+p.levels.map(function(L,i){ return "<button class='chip' data-l='"+i+"' aria-pressed='"+(i===S.profile.plyoLevel)+"'>"+esc(L.name)+" · "+L.s+"×"+esc(L.r)+"</button>"; }).join("")+"</div>";
  var sdays=daysFor(p,S.date);
  if(sdays.length>=7) body+="<p class='eyebrow' style='margin:18px 0 8px'>Workout for "+esc(prettyDate(S.date,{weekday:"long"}))+"</p><div class='chips'>"+sdays.map(function(x,i){
    return "<button class='chip' data-w='"+i+"' aria-pressed='"+(i===wd)+"'>"+esc(x.d+" · "+x.title)+"</button>"; }).join("")+"</div>";
  body+=shiftOption();
  if(S.profile.goal){ var MT=targetsFor(todayKey());
    body+="<p class='eyebrow' style='margin:18px 0 8px'>Your daily targets</p><div class='tgt4'><div><b>"+MT.k+"</b><span>kcal</span></div><div><b>"+MT.p+"</b><span>protein</span></div><div><b>"+MT.c+"</b><span>carbs</span></div><div><b>"+MT.f+"</b><span>fat</span></div></div>"+
      "<button class='btn ghost sm' id='recalc' style='margin-top:10px'>Update weight &amp; targets</button>";
  } else if(p.phase&&phaseTargets(p)){ var T=phaseTargets(p);
    body+="<p class='eyebrow' style='margin:18px 0 8px'>Daily targets</p><div class='tgt4'><div><b>"+T.k+"</b><span>kcal</span></div><div><b>"+T.p+"</b><span>protein</span></div><div><b>"+T.c+"</b><span>carbs</span></div><div><b>"+T.f+"</b><span>fat</span></div></div>"+
      "<button class='btn ghost sm' id='useT' style='margin-top:10px' "+(sameTargets(T,S.profile.targets)?"disabled":"")+">"+(sameTargets(T,S.profile.targets)?"In use":"Use these targets")+"</button>"; }
  if(canChoosePlan()) body+="<p class='eyebrow' style='margin:18px 0 8px'>Your program</p><p class='muted small' style='margin:0 0 8px'>You are on the "+(isStarter()?"Starter program, 4 days a week":"Full program, 6 days a week")+".</p><button class='btn ghost sm' id='chgPlan'>Change program</button>";
  body+="<p class='eyebrow' style='margin:18px 0 8px'>Program start date</p><input class='field' type='date' id='pstart' value='"+esc(S.profile.programStart)+"'>";
  openSheet("Phase & workout",body);
  var B=$("shBody");
  B.querySelectorAll("[data-p]").forEach(function(b){ b.onclick=function(){ if(isLockedProgram(+b.dataset.p)) return; S.profile.programIdx=+b.dataset.p; S.openEx=null; persistProfile(); closeSheet(); }; });
  B.querySelectorAll("[data-l]").forEach(function(b){ b.onclick=function(){ S.profile.plyoLevel=+b.dataset.l; persistProfile(); closeSheet(); }; });
  B.querySelectorAll("[data-w]").forEach(function(b){ b.onclick=function(){ var dd=cur(); dd.wd=(+b.dataset.w===wdIndex(S.date))?null:+b.dataset.w; persistDay(S.date); S.openEx=null; closeSheet(); }; });
  var rc=$("recalc"); if(rc) rc.onclick=function(){ openOnboarding(false); };
  var cp=$("chgPlan"); if(cp) cp.onclick=function(){ openPlanChooser(false); };
  var shw=$("shiftWeek"); if(shw) shw.onclick=function(){ shiftWeekFrom(S.date); };
  var ut=$("useT"); if(ut) ut.onclick=function(){ var T=phaseTargets(p); S.profile.targets={k:T.k,p:T.p,c:T.c,f:T.f}; persistProfile(); closeSheet(); toast("Targets updated"); };
  $("pstart").onchange=function(){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(this.value)) return; S.profile.programStart=this.value;
    if(PROGRAMS[S.profile.programIdx]&&PROGRAMS[S.profile.programIdx].phase) S.profile.programIdx=programPos(todayKey()).idx;
    persistProfile(); closeSheet();
  };
}

/* ---- weekly cardio goal (4 sessions' worth of minutes, folded into the days left) ---- */
function baseCardioPerSession(){
  var cc=cardioCfg(), raw=cc?cc.perSession:(program().phase&&program().phase.cardio), n=(String(raw||"").match(/\d+/g)||[]).map(Number);
  if(!n.length) return 25; return n.length>1?(n[0]+n[1])/2:n[0];
}
/* the phase's cardio, plus any bump you accepted from the Progress tab */
function cardioPerSession(){ return Math.round(baseCardioPerSession()*(1+(S.profile.cardioBump||0)/100)); }
function cardioStatus(k){
  var mon=mondayOf(k), target=cardioPerSession()*cardioSessions(), done=0, sessions=0;
  for(var i=0;i<7;i++){ var kk=shiftKey(mon,i); if(kk>k) break; var c=S.days[kk]&&S.days[kk].cardio; if(c&&(c.minutes||c.done)){ done+=(c.minutes||0); sessions++; } }
  var left=Math.max(0,daysBetween(k,shiftKey(mon,6))), tc=S.days[k]&&S.days[k].cardio, logged=!!(tc&&(tc.minutes||tc.done));
  var remaining=Math.max(0,target-done), slots=Math.max(1,left+(logged?0:1)), perDay=Math.ceil(remaining/slots);
  if(remaining<=0) return {cls:"good",msg:r0(done)+" of "+r0(target)+" min this week — goal met."};
  if(!logged&&slots<=1) return {cls:"warn",msg:"Last day to fit it in — "+perDay+" min closes out the week ("+r0(done)+"/"+r0(target)+")."};
  return {cls:"",msg:r0(done)+"/"+r0(target)+" min this week · about "+perDay+" min a day covers the rest."};
}

/* ================= TREND ================= */
function lastKeys(n){ var out=[],k=S.date; for(var i=0;i<n;i++){ out.unshift(k); k=shiftKey(k,-1); } return out; }
function periodStarts(){
  var out=[]; Object.keys(S.days).sort().forEach(function(k){ if(!S.days[k]||!S.days[k].period) return; var pv=S.days[shiftKey(k,-1)]; if(!pv||!pv.period) out.push(k); }); return out;
}
function bleedLen(s){ var n=0,k=s; while(S.days[k]&&S.days[k].period){ n++; k=shiftKey(k,1); } return n||5; }
function cycleInfo(k){
  var starts=periodStarts(), prior=starts.filter(function(s){ return s<=k; }); if(!prior.length) return {starts:starts,none:true};
  var last=prior[prior.length-1], lens=[];
  for(var i=1;i<starts.length;i++){ var L=daysBetween(starts[i-1],starts[i]); if(L>=18&&L<=45) lens.push(L); }
  var avg=lens.length?Math.round(lens.reduce(function(a,b){ return a+b; },0)/lens.length):null;
  return {starts:starts,last:last,day:daysBetween(last,k)+1,avg:avg,mens:bleedLen(last)};
}
function phaseFor(dy,avg,mens){ var L=avg||28, ov=Math.max(10,L-14); if(dy<=(mens||5)) return {n:"Menstrual",k:"mens"}; if(dy<ov-1) return {n:"Follicular",k:"foll"}; if(dy<=ov+1) return {n:"Ovulation",k:"ovul"}; return {n:"Luteal",k:"lut"}; }
function refWindow(avg,mens){ var L=avg||28, ov=Math.max(10,L-14); return {lo:(mens||5)+1,hi:Math.max((mens||5)+2,ov-2)}; }
function cycleBands(keys){
  var ref=cycleInfo(keys[keys.length-1]), avg=ref.none?null:ref.avg, bands=[], cb=null;
  keys.forEach(function(k,i){
    var ci=cycleInfo(k); if(ci.none) return; var L=avg||ci.avg||28; if(ci.day>L+10) return;
    var ph=phaseFor(ci.day,L,ci.mens); if(ph.k!=="mens"&&ph.k!=="lut") return;
    if(cb&&cb.k===ph.k&&i===cb.end+1){ cb.end=i; return; } cb={k:ph.k,start:i,end:i}; bands.push(cb);
  });
  return bands;
}
function baselines(){
  var ci=cycleInfo(S.date); if(ci.none||!ci.starts.length) return [];
  var out=[]; ci.starts.forEach(function(s){
    var rw=refWindow(ci.avg,bleedLen(s)), vals=[];
    for(var d=rw.lo;d<=rw.hi;d++){ var dd=S.days[shiftKey(s,d-1)]; if(dd&&dd.weight!=null) vals.push(dd.weight); }
    if(vals.length) out.push({start:s,n:vals.length,avg:vals.reduce(function(a,b){ return a+b; },0)/vals.length});
  }); return out;
}
function barChart(keys,vals,target,color){
  var W=480,H=150,L=34,R=6,T=14,B=20,iw=W-L-R,ih=H-T-B, max=Math.max(target*1.25,Math.max.apply(null,vals.map(function(v){ return v||0; }))*1.1,1), bw=iw/keys.length;
  var s="<svg viewBox='0 0 "+W+" "+H+"' role='img' aria-label='Daily values against target'>";
  [0,max/2,max].forEach(function(v){ var y=T+ih-(v/max)*ih; s+="<line x1='"+L+"' x2='"+(W-R)+"' y1='"+y.toFixed(1)+"' y2='"+y.toFixed(1)+"' stroke='var(--border)'/><text x='"+(L-6)+"' y='"+(y+3.5).toFixed(1)+"' text-anchor='end' font-size='9' fill='var(--text-3)'>"+r0(v)+"</text>"; });
  keys.forEach(function(k,i){ var v=vals[i]; if(v==null||v<=0) return; var h=(Math.min(v,max)/max)*ih; s+="<rect x='"+(L+i*bw+bw*.16).toFixed(1)+"' y='"+(T+ih-h).toFixed(1)+"' width='"+(bw*.68).toFixed(1)+"' height='"+h.toFixed(1)+"' rx='2' fill='"+color+"' opacity='"+(v<target*.9?.35:.95)+"'/>"; });
  var ty=T+ih-(Math.min(target,max)/max)*ih;
  s+="<line x1='"+L+"' x2='"+(W-R)+"' y1='"+ty.toFixed(1)+"' y2='"+ty.toFixed(1)+"' stroke='var(--text)' stroke-width='1.5' stroke-dasharray='5 3'/><text x='"+(W-R)+"' y='"+(ty-5).toFixed(1)+"' text-anchor='end' font-size='9.5' font-weight='600' fill='var(--text-2)'>TARGET "+r0(target)+"</text>";
  s+="<text x='"+L+"' y='"+(H-5)+"' font-size='9' fill='var(--text-3)'>"+keys[0].slice(5).replace("-","/")+"</text><text x='"+(W-R)+"' y='"+(H-5)+"' text-anchor='end' font-size='9' fill='var(--text-3)'>"+keys[keys.length-1].slice(5).replace("-","/")+"</text>";
  return s+"</svg>";
}
/* ---- progress helpers ---- */
function blockNow(){ return S.profile.goal==="lose"?"cut":(S.profile.goal==="maintain"?"maintain":((program().phase&&program().phase.block)||"build")); }
function mean(a){ var v=a.filter(function(x){ return x!=null; }); return v.length?v.reduce(function(s,x){ return s+x; },0)/v.length:null; }
function fmtD(k){ return prettyDate(k,{month:"short",day:"numeric"}); }
function sgn(n){ var v=r1(n); return (v>0?"+":v<0?"−":"")+Math.abs(v); }
function rollAvg(wts){
  return wts.map(function(w,i){ var win=[]; for(var j=Math.max(0,i-6);j<=i;j++) if(wts[j]!=null) win.push(wts[j]); return win.length?mean(win):null; });
}
/* Percent of bodyweight per week that counts as "on pace" for each phase. */
function paceBand(){ var b=blockNow(); return b==="cut"?{lo:-1.0,hi:-0.3}:b==="maintain"?{lo:-0.15,hi:0.15}:{lo:0.15,hi:0.35}; }
function bandCls(pct){
  var b=blockNow(), r=paceBand();
  if(pct>=r.lo&&pct<=r.hi) return "ok";
  if(b==="cut") return pct<r.lo||pct>0.1?"warn":"mid";
  if(b==="build") return pct>r.hi||pct<-0.05?"warn":"mid";
  return "mid";
}
function paceInfo(){
  var keys=lastKeys(28), pts=[]; keys.forEach(function(k,i){ var d=S.days[k]; if(d&&d.weight!=null) pts.push({x:i,y:d.weight}); });
  var bl=baselines();
  if(bl.length>=2){ var l2=bl.slice(-2), gap=daysBetween(l2[0].start,l2[1].start)/7; if(gap>=2) return {rate:(l2[1].avg-l2[0].avg)/gap,src:"cycle"}; }
  if(pts.length<4||pts[pts.length-1].x-pts[0].x<10) return null;
  var mx=mean(pts.map(function(p){ return p.x; })), my=mean(pts.map(function(p){ return p.y; })), nu=0, de=0;
  pts.forEach(function(p){ nu+=(p.x-mx)*(p.y-my); de+=(p.x-mx)*(p.x-mx); });
  return {rate:de?nu/de*7:0,src:"recent"};
}
function paceVerdict(p,cw){
  var T=targetsFor(S.date), b=blockNow(), r=paceBand();
  if(!p||!cw) return {cls:"mid",head:"Pace: not enough weigh-ins yet",msg:"Log 4 or more weigh-ins spread over about 10 days and this will tell you whether your weight is moving at the right speed."};
  var pct=p.rate/cw*100, cls=bandCls(pct), rate=sgn(p.rate)+" lb a week", head, msg;
  var a=r1(Math.abs(r.lo)/100*cw), z=r1(Math.abs(r.hi)/100*cw);
  if(b==="build"){
    if(cls==="ok"){ head="On pace: "+rate; msg="That sits inside the lean-gain range of about "+a+" to "+z+" lb a week, so most of the gain can be muscle. Keep eating to your "+T.k+" kcal and keep the lifts going up."; }
    else if(pct>r.hi){ head="Gaining fast: "+rate; msg="A lean gain is closer to "+a+" to "+z+" lb a week. Faster than that is mostly fat. Hold to your "+T.k+" kcal, and if this is still true in two weeks, trim about 100 kcal."; }
    else if(pct>=-0.05){ head="Slow: "+rate; msg="Slower than the planned build. Fine for a few weeks. If it stays flat, add about 100 kcal."; }
    else { head="Dropping: "+rate; msg="Your weight is falling in a building phase. Check you are actually reaching "+T.k+" kcal on most days."; }
  } else if(b==="cut"){
    if(cls==="ok"){ head="On pace: "+rate; msg="Inside the "+z+" to "+a+" lb a week range that protects muscle. Stay the course."; }
    else if(pct<r.lo){ head="Dropping fast: "+rate; msg="Faster than "+a+" lb a week risks muscle. Eat a little more and keep protein high."; }
    else if(pct<=0.1){ head="Barely moving: "+rate; msg="A cut should lose about "+z+" to "+a+" lb a week. Give it two weeks of steady logging before changing anything."; }
    else { head="Going up: "+rate; msg="Weight is rising during a cut. Check portions and weekend eating."; }
  } else {
    head=(cls==="ok"?"Steady: ":"Moving: ")+rate; msg=cls==="ok"?"Right where maintenance should sit.":"Drifting from maintenance. Adjust food by about 100 kcal in the opposite direction if it continues.";
  }
  var ci=cycleInfo(S.date);
  if(!ci.none&&p.src==="recent"){ var ph=phaseFor(ci.day,ci.avg,ci.mens); if(ph.k==="lut") msg+=" You are in the luteal phase, when water can add 2 to 5 lb, so judge this again after your period starts."; }
  if(p.src==="cycle") msg+=" Measured between the same phase of your last two cycles, so cycle water is already filtered out.";
  return {cls:cls,head:head,msg:msg};
}

/* ---- weight chart: 12 weeks, 7-day average, goal line, cycle bands ---- */
function weightChart(keys,wts,goal){
  var have=wts.filter(function(v){ return v!=null; });
  if(have.length<2) return "<p class='muted small' style='text-align:center;padding:20px 0;margin:0'>Log two weigh-ins and your trend line appears here.<br>Same time each morning works best.</p>";
  var roll=rollAvg(wts), W=480,H=200,L=38,R=10,T=16,B=26,iw=W-L-R,ih=H-T-B;
  var lo=Math.min.apply(null,have), hi=Math.max.apply(null,have); if(goal){ lo=Math.min(lo,goal); hi=Math.max(hi,goal); }
  var pad=Math.max((hi-lo)*.12,.8); lo-=pad; hi+=pad;
  function X(i){ return L+(i/(keys.length-1))*iw; } function Y(v){ return T+ih-((v-lo)/(hi-lo))*ih; }
  var step=iw/(keys.length-1), s="<svg viewBox='0 0 "+W+" "+H+"' role='img' aria-label='Bodyweight over 12 weeks with 7 day average'>";
  cycleBands(keys).forEach(function(b){ var x=Math.max(L,X(b.start)-step/2), w=Math.min((b.end-b.start+1)*step,W-R-x); s+="<rect x='"+x.toFixed(1)+"' y='"+T+"' width='"+w.toFixed(1)+"' height='"+ih+"' fill='var(--m-fat)' opacity='"+(b.k==="mens"?.2:.08)+"'/>"; });
  [0,1,2,3].forEach(function(n){ var v=lo+(hi-lo)*n/3; s+="<line x1='"+L+"' x2='"+(W-R)+"' y1='"+Y(v).toFixed(1)+"' y2='"+Y(v).toFixed(1)+"' stroke='var(--border)'/><text x='"+(L-6)+"' y='"+(Y(v)+3.5).toFixed(1)+"' text-anchor='end' font-size='9' fill='var(--text-3)'>"+r1(v)+"</text>"; });
  if(goal) s+="<line x1='"+L+"' x2='"+(W-R)+"' y1='"+Y(goal).toFixed(1)+"' y2='"+Y(goal).toFixed(1)+"' stroke='var(--accent-deep)' stroke-width='1.5' stroke-dasharray='5 3'/><text x='"+(W-R)+"' y='"+(Y(goal)-5).toFixed(1)+"' text-anchor='end' font-size='9.5' font-weight='600' fill='var(--accent-deep)'>GOAL "+r1(goal)+"</text>";
  var rp=[]; roll.forEach(function(v,i){ if(v!=null) rp.push({i:i,v:v}); });
  if(rp.length>1){
    var line=rp.map(function(p,i){ return (i?"L":"M")+X(p.i).toFixed(1)+" "+Y(p.v).toFixed(1); }).join(" ");
    s+="<path d='"+line+" L"+X(rp[rp.length-1].i).toFixed(1)+" "+(T+ih)+" L"+X(rp[0].i).toFixed(1)+" "+(T+ih)+" Z' fill='var(--accent)' opacity='.12'/>";
    s+="<path d='"+line+"' fill='none' stroke='var(--accent)' stroke-width='2.8' stroke-linecap='round' stroke-linejoin='round'/>";
  }
  wts.forEach(function(v,i){ if(v!=null) s+="<circle cx='"+X(i).toFixed(1)+"' cy='"+Y(v).toFixed(1)+"' r='2.4' fill='var(--text-3)' opacity='.7'/>"; });
  var last=rp[rp.length-1];
  if(last) s+="<circle cx='"+X(last.i).toFixed(1)+"' cy='"+Y(last.v).toFixed(1)+"' r='5' fill='var(--accent)' stroke='var(--surface)' stroke-width='2'/><text x='"+(X(last.i)-9).toFixed(1)+"' y='"+(Y(last.v)-11).toFixed(1)+"' text-anchor='end' font-size='12' font-weight='700' fill='var(--accent-deep)'>"+r1(last.v)+"</text>";
  var mid=Math.floor(keys.length/2);
  s+="<text x='"+L+"' y='"+(H-6)+"' font-size='9' fill='var(--text-3)'>"+fmtD(keys[0])+"</text><text x='"+X(mid).toFixed(1)+"' y='"+(H-6)+"' text-anchor='middle' font-size='9' fill='var(--text-3)'>"+fmtD(keys[mid])+"</text><text x='"+(W-R)+"' y='"+(H-6)+"' text-anchor='end' font-size='9' fill='var(--text-3)'>"+fmtD(keys[keys.length-1])+"</text>";
  return s+"</svg>";
}
function weekRows(n){
  var mon=mondayOf(S.date), rows=[];
  for(var i=n-1;i>=0;i--){
    var st=shiftKey(mon,-7*i), v=[];
    for(var d=0;d<7;d++){ var k=shiftKey(st,d); if(k>S.date) break; var dd=S.days[k]; if(dd&&dd.weight!=null) v.push(dd.weight); }
    rows.push({start:st,avg:mean(v),n:v.length});
  }
  var prev=null; rows.forEach(function(r){ r.delta=(r.avg!=null&&prev!=null)?r.avg-prev:null; if(r.avg!=null) prev=r.avg; });
  return rows;
}
function weekList(cw){
  var rows=weekRows(8), avs=rows.map(function(r){ return r.avg; }).filter(function(v){ return v!=null; });
  if(avs.length<2) return "";
  var lo=Math.min.apply(null,avs), hi=Math.max.apply(null,avs), span=Math.max(hi-lo,.5);
  return rows.slice().reverse().map(function(r,i){
    var w=r.avg==null?0:22+((r.avg-lo)/span)*70, cls=r.delta==null?"":bandCls(r.delta/(cw||r.avg)*100);
    return "<div class='wkrow'><span class='wl'>"+(i===0?"This week":fmtD(r.start))+"</span><span class='wb'><i class='"+cls+"' style='width:"+w.toFixed(0)+"%'></i></span><span class='wv'>"+(r.avg==null?"—":r1(r.avg))+"</span><span class='wd "+cls+"'>"+(r.delta==null?"":sgn(r.delta))+"</span></div>";
  }).join("");
}

/* ---- cycle: history, prediction, weight by phase ---- */
function cycleList(){
  var st=periodStarts(); return st.map(function(s,i){ var nx=st[i+1]; return {start:s,len:nx?daysBetween(s,nx):null,bleed:bleedLen(s),cur:!nx}; });
}
function cycleBar(ci){
  var avg=ci.avg||28, L=Math.max(avg,ci.day), W=480, bw=W/L, s="<svg viewBox='0 0 "+W+" 50' role='img' aria-label='Where you are in your cycle'>";
  for(var d=1;d<=L;d++){
    var ph=phaseFor(d,avg,ci.mens), f=ph.k==="mens"?"var(--m-fat)":ph.k==="foll"?"var(--accent)":ph.k==="ovul"?"var(--m-carb)":"var(--m-fat)", o=ph.k==="mens"?.85:ph.k==="foll"?.35:ph.k==="ovul"?.95:.28;
    s+="<rect x='"+((d-1)*bw+.5).toFixed(1)+"' y='20' width='"+(bw-1).toFixed(1)+"' height='16' rx='2' fill='"+f+"' opacity='"+o+"'/>";
  }
  var mx=(ci.day-.5)*bw, ax=Math.min(Math.max(mx,28),W-28);
  s+="<path d='M"+(mx-5).toFixed(1)+" 10 L"+(mx+5).toFixed(1)+" 10 L"+mx.toFixed(1)+" 18 Z' fill='var(--text)'/><text x='"+ax.toFixed(1)+"' y='7' text-anchor='middle' font-size='10' font-weight='700' fill='var(--text)'>Day "+ci.day+"</text>";
  s+="<text x='0' y='48' font-size='9' fill='var(--text-3)'>Day 1</text><text x='"+W+"' y='48' text-anchor='end' font-size='9' fill='var(--text-3)'>Day "+L+"</text>";
  return s+"</svg>";
}
function cycleWeight(){
  var ci=cycleInfo(S.date); if(ci.none) return null;
  var L=ci.avg||28, groups={mens:[],foll:[],ovul:[],lut:[]}, curves=[];
  ci.starts.forEach(function(s,idx){
    var nx=ci.starts[idx+1], mens=bleedLen(s), span=nx?daysBetween(s,nx):daysBetween(s,S.date)+1;
    if(span<1||(nx&&(span<18||span>45))) return;
    var pts=[]; for(var d=1;d<=Math.min(span,L+10);d++){ var dd=S.days[shiftKey(s,d-1)]; if(dd&&dd.weight!=null) pts.push({d:d,w:dd.weight}); }
    if(pts.length<3) return;
    var rw=refWindow(L,mens), ref=pts.filter(function(p){ return p.d>=rw.lo&&p.d<=rw.hi; }).map(function(p){ return p.w; });
    var base=mean(ref.length?ref:pts.map(function(p){ return p.w; })), cp=[];
    pts.forEach(function(p){ groups[phaseFor(p.d,L,mens).k].push(p.w-base); cp.push({d:p.d,dev:p.w-base}); });
    curves.push({start:s,pts:cp,cur:!nx});
  });
  if(!curves.length) return null;
  return {L:L,mens:ci.mens,groups:groups,curves:curves.slice(-3)};
}
function cycleWeightChart(cw){
  var W=480,H=170,L=34,R=8,T=12,B=22,iw=W-L-R,ih=H-T-B, maxD=cw.L+3, m=1;
  cw.curves.forEach(function(c){ c.pts.forEach(function(p){ m=Math.max(m,Math.abs(p.dev)); }); }); m=Math.ceil(m*1.15);
  function X(d){ return L+((d-1)/(maxD-1))*iw; } function Y(v){ return T+ih/2-(v/m)*(ih/2); }
  var s="<svg viewBox='0 0 "+W+" "+H+"' role='img' aria-label='Weight change by cycle day'>", bw=iw/(maxD-1), runs=[], run=null;
  for(var d=1;d<=maxD;d++){
    var k=phaseFor(d,cw.L,cw.mens).k; if(k!=="lut"&&k!=="mens"){ run=null; continue; }
    if(run&&run.k===k) run.e=d; else { run={k:k,s:d,e:d}; runs.push(run); }
  }
  runs.forEach(function(r){ var x=Math.max(L,X(r.s)-bw/2); s+="<rect x='"+x.toFixed(1)+"' y='"+T+"' width='"+Math.min((r.e-r.s+1)*bw,W-R-x).toFixed(1)+"' height='"+ih+"' fill='var(--m-fat)' opacity='"+(r.k==="mens"?.2:.08)+"'/>"; });
  [-m,0,m].forEach(function(v){ s+="<line x1='"+L+"' x2='"+(W-R)+"' y1='"+Y(v).toFixed(1)+"' y2='"+Y(v).toFixed(1)+"' stroke='"+(v===0?"var(--border-strong)":"var(--border)")+"' "+(v===0?"stroke-dasharray='4 3'":"")+"/><text x='"+(L-6)+"' y='"+(Y(v)+3.5).toFixed(1)+"' text-anchor='end' font-size='9' fill='var(--text-3)'>"+(v>0?"+":"")+v+"</text>"; });
  cw.curves.forEach(function(c,i){
    var col=c.cur?"var(--accent)":"var(--text-3)", op=c.cur?1:(.45+.2*i);
    if(c.pts.length>1) s+="<path d='"+c.pts.map(function(p,j){ return (j?"L":"M")+X(p.d).toFixed(1)+" "+Y(p.dev).toFixed(1); }).join(" ")+"' fill='none' stroke='"+col+"' stroke-width='"+(c.cur?2.6:1.8)+"' stroke-linecap='round' stroke-linejoin='round' opacity='"+op+"'/>";
    c.pts.forEach(function(p){ s+="<circle cx='"+X(p.d).toFixed(1)+"' cy='"+Y(p.dev).toFixed(1)+"' r='"+(c.cur?2.8:1.8)+"' fill='"+col+"' opacity='"+op+"'/>"; });
  });
  s+="<text x='"+L+"' y='"+(H-6)+"' font-size='9' fill='var(--text-3)'>Day 1</text><text x='"+X(cw.L).toFixed(1)+"' y='"+(H-6)+"' text-anchor='middle' font-size='9' fill='var(--text-3)'>Day "+cw.L+"</text>";
  return s+"</svg>";
}
var PH_NAMES={mens:"Period",foll:"After your period",ovul:"Ovulation",lut:"Before your period"};
function phaseRows(cw){
  var m=1; Object.keys(cw.groups).forEach(function(k){ var a=mean(cw.groups[k]); if(a!=null) m=Math.max(m,Math.abs(a)); });
  return ["mens","foll","ovul","lut"].map(function(k){
    var a=mean(cw.groups[k]); if(a==null) return "<div class='phrow'><span class='pl'>"+PH_NAMES[k]+"</span><span class='pt'></span><span class='pv muted'>no data</span></div>";
    var w=Math.abs(a)/m*50;
    return "<div class='phrow'><span class='pl'>"+PH_NAMES[k]+"</span><span class='pt'><i style='"+(a>=0?"left:50%":"right:50%")+";width:"+w.toFixed(1)+"%'></i></span><span class='pv'>"+sgn(a)+" lb</span></div>";
  }).join("");
}
function logPeriodRange(start,n){
  var t=todayKey(); for(var i=0;i<n;i++){ var k=shiftKey(start,i); if(k>t) break; day(k).period=true; persistDay(k); }
}
function clearPeriod(start){
  var k=start; while(S.days[k]&&S.days[k].period){ S.days[k].period=false; persistDay(k); k=shiftKey(k,1); }
}

/* ---- goal weight + body fat ---- */
function goalCard(cw){
  var P=S.profile, gw=P.goalWeight, h="<div class='card'><h3 class='h2' style='font-size:18px'>Your goal</h3>";
  if(!gw){
    return h+"<p class='muted small' style='margin:6px 0 12px'>Set the weight and body-fat range you are working toward. This tab will then show how far you have come and what weight fits your body-fat goal.</p><button class='btn' id='goalBtn'>Set my goal</button></div>";
  }
  var range=(P.goalBfLo&&P.goalBfHi)?P.goalBfLo+"–"+P.goalBfHi+"%":"—";
  h+="<div class='tgt4' style='grid-template-columns:repeat(3,1fr)'><div><b>"+r1(gw)+"</b><span>goal lb</span></div><div><b>"+range+"</b><span>body fat</span></div><div><b>"+(cw?Math.max(0,r1(cw-gw)):"—")+"</b><span>lb to go</span></div></div>";
  if(P.bf&&cw){
    var lean=cw*(1-P.bf/100), bfg=(1-lean/gw)*100;
    h+="<p class='small' style='margin:12px 0 0'>Right now you are about <b>"+r1(lean)+" lb lean</b> and <b>"+r1(cw-lean)+" lb fat</b> ("+P.bf+"%).</p>"+
       "<p class='small' style='margin:6px 0 0'>If you keep all your muscle, "+r1(gw)+" lb works out to about <b>"+r1(bfg)+"% body fat</b>.</p>";
    if(P.goalBfLo&&P.goalBfHi) h+="<p class='small' style='margin:6px 0 0'>With today's muscle, "+P.goalBfLo+"–"+P.goalBfHi+"% lands at <b>"+r1(lean/(1-P.goalBfLo/100))+"–"+r1(lean/(1-P.goalBfHi/100))+" lb</b>. Build muscle first and that number rises.</p>";
    h+="<p class='muted small' style='margin:10px 0 0'>Estimates only. Body-fat readings are usually off by a few points, so use the same method each time.</p>";
  } else h+="<p class='muted small' style='margin:12px 0 0'>Add your current body-fat % to see how much of your weight is muscle and which weight fits your range.</p>";
  return h+"<button class='btn ghost sm' id='goalBtn' style='margin-top:12px'>Edit goal</button></div>";
}
function openGoals(){
  var P=S.profile;
  function f(id,label,val,ph){ return "<div><label class='eyebrow' for='"+id+"' style='display:block;margin:0 0 6px'>"+label+"</label><input class='field' id='"+id+"' type='number' step='0.1' inputmode='decimal' placeholder='"+ph+"' value='"+esc(val==null?"":val)+"'></div>"; }
  openSheet("Your goal",
    "<div style='display:grid;gap:14px'>"+f("gw","Goal weight (lb)",P.goalWeight,"e.g. 135")+f("gbf","Current body fat % (optional)",P.bf,"e.g. 22")+
    "<div style='display:grid;grid-template-columns:1fr 1fr;gap:10px'>"+f("glo","Goal body fat, low %",P.goalBfLo,"e.g. 15")+f("ghi","high %",P.goalBfHi,"e.g. 17")+"</div>"+
    "<div><label class='eyebrow' for='gd' style='display:block;margin:0 0 6px'>Reach it by (date, optional)</label><input class='field' id='gd' type='date' value='"+esc(P.goalDate||"")+"'></div></div>"+
    "<p class='muted small' style='margin:14px 0 0'>Leave a field empty to clear it.</p>",
    "<button class='btn ghost' id='gx' style='flex:0 0 36%'>Cancel</button><button class='btn' id='gs'>Save goal</button>");
  $("gx").onclick=closeSheet;
  $("gs").onclick=function(){
    var gw=num($("gw").value), bf=num($("gbf").value), lo=num($("glo").value), hi=num($("ghi").value);
    if(gw!=null&&(gw<70||gw>400)){ toast("Goal weight should be between 70 and 400 lb"); return; }
    if((bf!=null&&(bf<3||bf>60))||(lo!=null&&(lo<3||lo>60))||(hi!=null&&(hi<3||hi>60))){ toast("Body fat should be between 3 and 60 %"); return; }
    if(lo!=null&&hi!=null&&lo>hi){ var t=lo; lo=hi; hi=t; }
    var gd=$("gd").value; P.goalDate=/^\d{4}-\d{2}-\d{2}$/.test(gd)?gd:null;
    P.goalWeight=gw; P.bf=bf; P.goalBfLo=lo; P.goalBfHi=hi; persistProfile(); closeSheet(); toast("Goal saved");
  };
}

/* ---- last 7 days: the 7-day average weight, one point per day ---- */
function last7Card(){
  var keys=lastKeys(14), wts=keys.map(function(k){ return S.days[k]&&day(k).weight!=null?day(k).weight:null; }), roll=rollAvg(wts);
  var k7=keys.slice(7), w7=wts.slice(7), r7=roll.slice(7), have=w7.filter(function(v){ return v!=null; });
  var sub="Your average weight for each of the last 7 days. Each point averages that day and the 6 before it, so daily water swings even out.";
  if(have.length<2) return card("Last 7 days",sub,"<p class='muted small' style='text-align:center;padding:14px 0;margin:0'>Log two weigh-ins this week and your 7-day average appears here.</p>");
  var now=mean(w7), prev=mean(wts.slice(0,7)), W=480,H=176,L=38,R=14,T=20,B=26,iw=W-L-R,ih=H-T-B;
  var all=have.concat(r7.filter(function(v){ return v!=null; })), lo=Math.min.apply(null,all), hi=Math.max.apply(null,all), pad=Math.max((hi-lo)*.25,.6); lo-=pad; hi+=pad;
  function X(i){ return L+(i/6)*iw; } function Y(v){ return T+ih-((v-lo)/(hi-lo))*ih; }
  var s="<svg viewBox='0 0 "+W+" "+H+"' role='img' aria-label='7-day average weight for each of the last 7 days'>";
  [0,1,2].forEach(function(n){ var v=lo+(hi-lo)*n/2; s+="<line x1='"+L+"' x2='"+(W-R)+"' y1='"+Y(v).toFixed(1)+"' y2='"+Y(v).toFixed(1)+"' stroke='var(--border)'/><text x='"+(L-6)+"' y='"+(Y(v)+3.5).toFixed(1)+"' text-anchor='end' font-size='9' fill='var(--text-3)'>"+r1(v)+"</text>"; });
  var pts=[]; r7.forEach(function(v,i){ if(v!=null) pts.push({i:i,v:v}); });
  if(pts.length>1) s+="<path d='"+pts.map(function(p,j){ return (j?"L":"M")+X(p.i).toFixed(1)+" "+Y(p.v).toFixed(1); }).join(" ")+"' fill='none' stroke='var(--accent)' stroke-width='2.8' stroke-linecap='round' stroke-linejoin='round'/>";
  w7.forEach(function(v,i){ if(v!=null) s+="<circle cx='"+X(i).toFixed(1)+"' cy='"+Y(v).toFixed(1)+"' r='2.6' fill='var(--text-3)' opacity='.6'/>"; });
  pts.forEach(function(p,j){ var last=(j===pts.length-1);
    s+="<circle cx='"+X(p.i).toFixed(1)+"' cy='"+Y(p.v).toFixed(1)+"' r='"+(last?5:3.4)+"' fill='var(--accent)' stroke='var(--surface)' stroke-width='1.5'/><text x='"+X(p.i).toFixed(1)+"' y='"+(Y(p.v)-9).toFixed(1)+"' text-anchor='middle' font-size='"+(last?11.5:9.5)+"' font-weight='"+(last?700:600)+"' fill='"+(last?"var(--accent-deep)":"var(--text-2)")+"'>"+r1(p.v)+"</text>"; });
  k7.forEach(function(k,i){ s+="<text x='"+X(i).toFixed(1)+"' y='"+(H-7)+"' text-anchor='middle' font-size='9.5' fill='var(--text-3)'>"+esc(prettyDate(k,{weekday:"short"}))+"</text>"; });
  s+="</svg>";
  var d=(now!=null&&prev!=null)?now-prev:null, ci=cycleInfo(S.date), lut=!ci.none&&phaseFor(ci.day,ci.avg,ci.mens).k==="lut";
  return card("Last 7 days",sub,
    "<div class='mini3' style='margin-bottom:10px'><div><b>"+r1(now)+"</b><span>average this week</span></div><div><b>"+(d!=null?sgn(d):"—")+"</b><span>vs the 7 days before</span></div><div><b>"+have.length+"/7</b><span>days weighed</span></div></div>"+s+
    "<p class='cap' style='margin:6px 0 0'>Grey dots are single weigh-ins. The green line is the 7-day average."+(lut?" You are in the days before your period, when 2 to 5 lb of water is normal.":"")+"</p>","chartcard");
}

/* ---- period timeline: when each period started, how long it lasted, and the gap between ---- */
function cycleTimeline(){
  var st=periodStarts(), ci=cycleInfo(S.date); if(!st.length||ci.none) return "";
  var avg=ci.avg||28, recent=st.filter(function(s){ return s<=S.date; }).slice(-7), t0=shiftKey(recent[0],-4), nxt=shiftKey(ci.last,avg), bl=ci.mens||5;
  var end=shiftKey(nxt,bl+3); if(end<shiftKey(S.date,3)) end=shiftKey(S.date,3);
  var span=Math.max(1,daysBetween(t0,end)), W=480,H=124,L=8,R=8,iw=W-L-R;
  function X(k){ return L+Math.max(0,daysBetween(t0,k))/span*iw; }
  var s="<svg viewBox='0 0 "+W+" "+H+"' role='img' aria-label='Timeline of your periods and the days between them'>";
  s+="<line x1='"+L+"' x2='"+(W-R)+"' y1='74' y2='74' stroke='var(--border-strong)'/>";
  recent.forEach(function(a,i){
    var b=bleedLen(a), x=X(a), w=Math.max(5,b/span*iw), nx=recent[i+1];
    s+="<rect x='"+x.toFixed(1)+"' y='60' width='"+w.toFixed(1)+"' height='28' rx='3' fill='var(--m-fat)' opacity='.85'/>";
    s+="<text x='"+(x+w/2).toFixed(1)+"' y='78.5' text-anchor='middle' font-size='9' font-weight='700' fill='#fff'>"+(w>=14?b+"d":"")+"</text>";
    s+="<text x='"+(x+w/2).toFixed(1)+"' y='102' text-anchor='middle' font-size='9' fill='var(--text-3)'>"+esc(fmtD(a))+"</text>";
    if(nx){ var x2=X(nx), len=daysBetween(a,nx);
      s+="<path d='M"+(x+w).toFixed(1)+" 44 H"+x2.toFixed(1)+" M"+(x+w).toFixed(1)+" 39 V49 M"+x2.toFixed(1)+" 39 V49' stroke='var(--text-3)' fill='none'/><text x='"+((x+w+x2)/2).toFixed(1)+"' y='36' text-anchor='middle' font-size='10.5' font-weight='600' fill='var(--text-2)'>"+len+" days</text>"; }
  });
  var lx=X(ci.last), lw=Math.max(5,bl/span*iw), nx2=X(nxt);
  s+="<path d='M"+(lx+lw).toFixed(1)+" 44 H"+nx2.toFixed(1)+" M"+nx2.toFixed(1)+" 39 V49' stroke='var(--text-3)' fill='none' stroke-dasharray='3 3'/><text x='"+((lx+lw+nx2)/2).toFixed(1)+"' y='36' text-anchor='middle' font-size='10.5' fill='var(--text-3)'>~"+avg+" days</text>";
  s+="<rect x='"+nx2.toFixed(1)+"' y='60' width='"+Math.max(5,bl/span*iw).toFixed(1)+"' height='28' rx='3' fill='none' stroke='var(--m-fat)' stroke-width='1.5' stroke-dasharray='4 3'/>";
  s+="<text x='"+nx2.toFixed(1)+"' y='102' font-size='9' fill='var(--text-3)'>"+esc(fmtD(nxt))+"</text>";
  var tx=X(S.date); s+="<line x1='"+tx.toFixed(1)+"' x2='"+tx.toFixed(1)+"' y1='52' y2='96' stroke='var(--text)' stroke-width='1.5'/><text x='"+Math.min(Math.max(tx,18),W-18).toFixed(1)+"' y='118' text-anchor='middle' font-size='9.5' font-weight='700' fill='var(--text)'>Today</text>";
  s+="</svg>";
  var lens=[]; for(var i=1;i<st.length;i++){ var L2=daysBetween(st[i-1],st[i]); if(L2>=18&&L2<=45) lens.push(L2); }
  var bleeds=st.map(bleedLen), ab=mean(bleeds);
  return "<h4 class='sub-h'>Timeline</h4>"+s+"<div class='legend'><span><i style='background:var(--m-fat);opacity:.85'></i>Period (days)</span><span><i style='border:1.5px dashed var(--m-fat)'></i>Expected next</span></div>"+
    "<div class='mini3' style='margin:0 0 16px'><div><b>"+(lens.length?r0(mean(lens)):"—")+"</b><span>average days between periods</span></div><div><b>"+r1(ab)+"</b><span>average days a period lasts</span></div><div><b>"+Math.max(0,daysBetween(ci.last,S.date))+"</b><span>days since your last period began</span></div></div>";
}

/* ---- strength: your best set each week, per lift, so you can see whether you are getting stronger ---- */
function strengthData(){
  var names={}; function addN(n){ if(n&&typeof n==="string"&&!names[slug(n)]) names[slug(n)]=n; }
  exerciseNames().forEach(addN);
  Object.keys(S.days).forEach(function(k){ var d=S.days[k]||{}; Object.keys(d.exSwaps||{}).forEach(function(o){ addN(d.exSwaps[o]); }); Object.keys(d.pairs||{}).forEach(function(p){ if(d.pairs[p]) addN(d.pairs[p].n); }); });
  var by={}, today=todayKey();
  Object.keys(S.days).forEach(function(k){
    var d=S.days[k]; if(!d||!d.sets||k>today) return; var wk=mondayOf(k);
    Object.keys(d.sets).forEach(function(sk){
      var v=d.sets[sk], p=sk.split("|"); if(!v||p.length<3||v.reps==null||!(v.done||v.w!=null)) return;
      var w=v.w||0, reps=v.reps, sc=w>0?w*(1+reps/30):reps, a=by[p[1]]||(by[p[1]]={}), r=a[wk]||(a[wk]={sets:0,vol:0,top:null});
      r.sets++; r.vol+=w*reps; if(!r.top||sc>r.top.sc) r.top={w:w,reps:reps,sc:sc};
    });
  });
  var out=[]; Object.keys(by).forEach(function(sl){
    var wks=Object.keys(by[sl]).sort(); if(wks.length<2) return;
    var a=by[sl][wks[wks.length-1]], b=by[sl][wks[wks.length-2]], pct=b.top.sc>0?(a.top.sc-b.top.sc)/b.top.sc*100:0;
    out.push({slug:sl,name:names[sl]||sl.replace(/-/g," "),wks:wks,rows:by[sl],pct:pct,last:wks[wks.length-1],bw:a.top.w===0});
  });
  out.sort(function(x,y){ return x.last<y.last?1:x.last>y.last?-1:x.name.localeCompare(y.name); });
  return out;
}
function sparkline(vals){
  var have=vals.filter(function(v){ return v!=null; }); if(have.length<2) return "";
  var W=84,H=26,lo=Math.min.apply(null,have),hi=Math.max.apply(null,have),sp=Math.max(hi-lo,1e-6), pts=[];
  vals.forEach(function(v,i){ if(v!=null) pts.push({x:3+i/(vals.length-1)*(W-6),y:H-4-((v-lo)/sp)*(H-8)}); });
  var up=have[have.length-1]>=have[0];
  return "<svg class='spark' viewBox='0 0 "+W+" "+H+"' aria-hidden='true'><path d='"+pts.map(function(p,j){ return (j?"L":"M")+p.x.toFixed(1)+" "+p.y.toFixed(1); }).join(" ")+"' fill='none' stroke='"+(up?"var(--good)":"var(--warn)")+"' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/><circle cx='"+pts[pts.length-1].x.toFixed(1)+"' cy='"+pts[pts.length-1].y.toFixed(1)+"' r='2.8' fill='"+(up?"var(--good)":"var(--warn)")+"'/></svg>";
}
function strengthCard(){
  var sub="Your best set each week for every lift you have done in two or more weeks. Open one to see weight, reps and sets week by week.";
  var data=strengthData();
  if(!data.length) return card("Are you getting stronger?",sub,"<p class='muted small' style='margin:0'>Log the same lift in two different weeks and the comparison appears here.</p>");
  var up=0,dn=0,same=0; data.forEach(function(x){ if(x.pct>=2) up++; else if(x.pct<=-2) dn++; else same++; });
  var head=up+" of "+data.length+" lifts are up from the last time you did them"+(dn?", "+dn+" down":"")+(same?", "+same+" about the same":"")+".";
  var mon=mondayOf(S.date), six=[]; for(var i=5;i>=0;i--) six.push(shiftKey(mon,-7*i));
  var rows=data.slice(0,24).map(function(x){
    var vals=six.map(function(w){ var r=x.rows[w]; return r?r.top.sc:null; }), a=x.rows[x.last], cls=x.pct>=2?"up":x.pct<=-2?"down":"same";
    var best=(a.top.w>0?r1(a.top.w)+" lb × ":"")+a.top.reps+(a.top.w>0?"":" reps");
    var tbl=x.wks.slice().reverse().slice(0,6).map(function(w,j,arr){ var r=x.rows[w], nx=x.rows[arr[j+1]], dl=(nx&&nx.top.sc>0)?(r.top.sc-nx.top.sc)/nx.top.sc*100:null;
      return "<tr><td>"+esc(fmtD(w))+"</td><td>"+(r.top.w>0?r1(r.top.w)+" lb × "+r.top.reps:r.top.reps+" reps")+"</td><td>"+r.sets+"</td><td>"+(r.top.w>0?String(r0(r.vol)).replace(/\B(?=(\d{3})+(?!\d))/g,","):"—")+"</td><td class='dl "+(dl==null?"":dl>=2?"up":dl<=-2?"down":"")+"'>"+(dl==null?"":(dl>0?"+":dl<0?"−":"")+Math.abs(r1(dl))+"%")+"</td></tr>"; }).join("");
    return "<details class='sx'><summary><span class='sn'>"+esc(x.name)+"<small>"+esc(best)+" · "+esc(fmtD(x.last))+"</small></span>"+sparkline(vals)+"<span class='sd "+cls+"'>"+(x.pct>0?"+":x.pct<0?"−":"")+Math.abs(r1(x.pct))+"%</span></summary>"+
      "<table class='sxt'><thead><tr><th>Week of</th><th>Best set</th><th>Sets</th><th>Total lb</th><th>Change</th></tr></thead><tbody>"+tbl+"</tbody></table></details>";
  }).join("");
  return "<details class='card csec' id='strCard'"+(STR_OPEN?" open":"")+"><summary><h3 class='h2' style='font-size:18px'>Are you getting stronger?</h3></summary><p class='cap'>"+sub+"</p>"+
    "<p class='small' style='margin:0 0 10px'><b>"+esc(head)+"</b></p>"+rows+
    "<p class='cap' style='margin:12px 0 0'>The % compares your best set (weight × reps, turned into an estimated one-rep max) with the last week you did that lift. More reps at the same weight counts as stronger. Bodyweight lifts compare reps. Under 2% either way counts as about the same.</p></details>";
}
var STR_OPEN=false;
/* every Progress card starts collapsed; the open ones are remembered across re-renders */
var SEC_OPEN={};
function collapseCards(root){
  [].slice.call(root.querySelectorAll(".card")).forEach(function(c){
    if(c.classList.contains("hero-w")||c.closest("details")) return;
    var t=c.querySelector(".eyebrow, h3"); if(!t) return;
    var key=t.textContent.split(" · ")[0].trim(), det=document.createElement("details"), sum=document.createElement("summary");
    det.className=c.className+" csec"; det.open=!!SEC_OPEN[key];
    if(t.tagName==="H3") sum.appendChild(t); else { var sp=document.createElement("span"); sp.className="eyebrow"; sp.textContent=t.textContent; t.remove(); sum.appendChild(sp); }
    det.appendChild(sum); while(c.firstChild) det.appendChild(c.firstChild);
    det.addEventListener("toggle",function(){ SEC_OPEN[key]=det.open; });
    c.replaceWith(det);
  });
}
function card(title,sub,inner,cls){ return "<div class='card"+(cls?" "+cls:"")+"'><h3 class='h2' style='font-size:18px'>"+title+"</h3>"+(sub?"<p class='cap'>"+sub+"</p>":"")+inner+"</div>"; }
/* ---- goal check + suggested changes: the app only suggests; nothing changes until you tap Accept ---- */
var CAL_STEP=100, CAL_FLOOR=1400, CARDIO_STEP=10, CARDIO_MAX=60, BONUS_MAX=2;
function inLuteal(){ var ci=cycleInfo(S.date); return !ci.none&&phaseFor(ci.day,ci.avg,ci.mens).k==="lut"; }
function daysSince(k){ return k?daysBetween(k,todayKey()):999; }
function weeksText(w){ return w<1.5?"about a week":w<=104?"about "+r0(w)+" weeks":"more than two years"; }
function goalCheck(cw,pace){
  var P=S.profile, gw=P.goalWeight; if(!gw||cw==null) return "";
  var gap=cw-gw, need=Math.abs(gap), dir=gap>0?-1:1, b=blockNow(), p="<p class='small' style='margin:0 0 8px'>";
  if(need<1) return p+"<b>You are within a pound of your goal weight.</b> Hold your plan steady and let the number settle.</p>";
  var h=p+"<b>"+r1(need)+" lb to "+(dir<0?"lose":"gain")+"</b> to reach "+r1(gw)+" lb.</p>";
  if(pace){
    var toward=pace.rate*dir;
    if(toward>0.05){ var w=need/toward; h+=p+"At your current pace ("+sgn(pace.rate)+" lb a week) you get there in "+weeksText(w)+(w<=104?", around <b>"+fmtD(shiftKey(todayKey(),Math.round(w*7)))+"</b>":"")+".</p>"; }
    else h+=p+"Your weight is not moving toward the goal right now ("+sgn(pace.rate)+" lb a week).</p>";
  } else h+=p+"Log 4 or more weigh-ins over about 10 days to see when you would reach it.</p>";
  h+="<!--more-->";   /* everything after this sits behind "See the full plan" in planCard */
  var rec=cw*(dir<0?0.005:0.0025);
  h+=p+"A steady pace that protects muscle is about "+r1(rec)+" lb a week, which would take "+weeksText(need/rec)+".</p>";
  if(dir<0&&b==="build") h+=p+"<b>Heads up:</b> your plan is in a build phase, which adds weight. To lose toward this goal, switch to a cutting phase.</p>";
  if(dir>0&&b==="cut") h+=p+"<b>Heads up:</b> your plan is a cut, which lowers weight. To gain toward this goal, switch to a build or maintain phase.</p>";
  if(P.bf&&P.goalBfLo&&P.goalBfHi){
    var lean=cw*(1-P.bf/100), bfg=(1-lean/gw)*100;
    if(bfg>P.goalBfHi+1) h+=p+"At "+r1(gw)+" lb with today's muscle you would be about "+r1(bfg)+"% body fat, above your "+P.goalBfLo+"–"+P.goalBfHi+"% goal. Either the goal weight needs to be lower or you need more muscle.</p>";
    else if(bfg<P.goalBfLo-1) h+=p+"At "+r1(gw)+" lb with today's muscle you would be about "+r1(bfg)+"% body fat, below your "+P.goalBfLo+"–"+P.goalBfHi+"% goal. A slightly higher goal weight may fit better.</p>";
  }
  return h;
}
/* ---- cardio analysis: how much cardio you really did, set against your weekly weight change ---- */
function weekCardio(mon){
  var t=0,n=0; for(var i=0;i<7;i++){ var c=S.days[shiftKey(mon,i)]; c=c&&c.cardio; if(c&&(c.minutes||c.done)){ t+=(+c.minutes||0); n++; } }
  return {min:t,n:n};
}
function cardioAdherence(){
  var m=mondayOf(todayKey()), a=weekCardio(shiftKey(m,-14)), b=weekCardio(shiftKey(m,-7)), tgt=cardioPerSession()*cardioSessions(), avg=(a.min+b.min)/2;
  return {avg:avg,target:tgt,pct:tgt?avg/tgt:1,sessions:(a.n+b.n)/2};
}
function cardioReport(cw,pace){
  if(isStarter()) return "";
  var A=cardioAdherence(), p="<p class='small' style='margin:0 0 8px'>";
  var h=p+"<b>Cardio check:</b> over the last two full weeks you averaged "+r0(A.avg)+" min of cardio a week ("+r1(A.sessions)+" sessions). Your plan is "+A.target+" min.</p>";
  if(!pace||cw==null) return h+p+"With 4 or more weigh-ins I will compare this with your weekly weight change and tell you whether cardio should go up or down.</p>";
  var r=paceBand(), kg=cw/2.20462, perMin=kcalMET(6.5,1,kg), top=r.hi/100*cw, bot=r.lo/100*cw, rate=sgn(pace.rate)+" lb a week";
  function mins(lb){ return Math.max(5,Math.ceil(lb*3500/perMin/5)*5); }
  if(pace.rate>top){
    var m=mins(pace.rate-top);
    h+=p+"<b>Cardio should go up.</b> Your weight is moving "+rate+", which is "+r1(pace.rate-top)+" lb a week above the top of your range. Closing that takes roughly "+m+" more cardio minutes a week (about "+Math.ceil(m/4)+" more per session).";
    if(A.pct<0.85) h+=" You are "+r0(A.target-A.avg)+" min short of plan already, so doing the planned minutes comes first.";
    h+="</p>";
  } else if(pace.rate<bot){
    var m2=mins(bot-pace.rate);
    h+=p+"<b>Cardio can come down.</b> Your weight is moving "+rate+", "+r1(bot-pace.rate)+" lb a week past the bottom of your range. Trimming about "+m2+" cardio minutes a week would ease it.</p>";
  } else h+=p+"<b>Cardio is right.</b> Your weight is moving "+rate+", inside your range. Keep cardio where it is.</p>";
  return h+"<p class='cap' style='margin:0 0 8px'>Estimates from a 7-day average. Calories burned and water weight both vary, so treat these as a starting point.</p>";
}

/* ---- deadline plan: when the cut has to start to reach the goal weight and body fat by the goal date ---- */
function cutPlan(cw,pace){
  var P=S.profile, gw=P.goalWeight, dl=P.goalDate; if(isStarter()||!gw||!dl||cw==null) return "";
  var p="<p class='small' style='margin:0 0 8px'>", td=todayKey(), bfHi=P.goalBfHi||P.goalBfLo, tgt=gw, lean=null, note="";
  if(P.bf&&bfHi){
    lean=cw*(1-P.bf/100); var wBf=lean/(1-bfHi/100);
    if(wBf<gw-0.5){ tgt=wBf; note=" With your current muscle, "+bfHi+"% body fat is about "+r1(wBf)+" lb, lower than "+r1(gw)+", so I plan for the lower number."; }
    else note=" With your current muscle, "+r1(gw)+" lb is about "+r1((1-lean/gw)*100)+"% body fat, so the weight is the number to hit.";
  }
  var need=cw-tgt, daysLeft=daysBetween(td,dl), h=p+"<b>Deadline plan for "+fmtD(dl)+(dl.slice(0,4)!==td.slice(0,4)?", "+dl.slice(0,4):"")+":</b> "+r1(tgt)+" lb"+(bfHi?" and "+bfHi+"% body fat":"")+"."+note+"</p>";
  if(!P.bf) h+=p+"Add your current body-fat % under Edit goal and I can check the weight against your body-fat goal.</p>";
  if(daysLeft<=0) return h+p+"That date has passed. Update the goal date to keep this plan going.</p>";
  if(need<=0.5) return h+p+"You are already at or below that weight. Hold steady until the date.</p>";
  var rate=Math.min(1.5,cw*0.0075), weeks=need/rate, BUFFER=3, startBy=shiftKey(dl,-Math.round((weeks+BUFFER)*7)), until=daysBetween(td,startBy);
  h+=p+"You need to lose about <b>"+r1(need)+" lb</b>. At a muscle-safe "+r1(rate)+" lb a week that is about "+r0(weeks)+" weeks, plus "+BUFFER+" weeks of buffer for water swings and off weeks.</p>";
  h+=p+(until<=0?"<b>Start the cut now.</b> The latest start date was "+fmtD(startBy)+".":"<b>Start the cut by "+fmtD(startBy)+"</b> ("+until+" day"+(until===1?"":"s")+" from now).")+"</p>";
  var cutStart=null, cutWeeks=0, off=0, found=false;
  (window.PHASES||[]).forEach(function(ph){ if(ph.block==="cut"){ found=true; cutWeeks+=ph.weeks||4; } else if(!found) off+=ph.weeks||4; });
  if(found&&P.programStart){
    cutStart=shiftKey(P.programStart,off*7); var cutEnd=shiftKey(cutStart,cutWeeks*7);
    h+=p+"Your program's cutting phases run "+fmtD(cutStart)+" to "+fmtD(cutEnd)+" ("+cutWeeks+" weeks). "+(cutStart<=startBy?"That starts in time. If you have fat left to lose after it ends, a few weeks of cutting at the same pace can follow.":"That starts after your latest start date, so begin the deficit earlier than the program does.")+"</p>";
  }
  var kg=cw/2.20462, perMinK=kcalMET(6.5,1,kg), perExK=kcalMET(MET_LIFT,2*MIN_PER_SET,kg);
  var gap=(rate+(pace?pace.rate:0))*3500;
  h+=p+"<b>Making the deficit from activity, not food:</b> hold calories at "+P.targets.k+". A 30 minute cardio session burns about "+r0(perMinK*30)+" kcal, and each added exercise (2 sets) about "+r0(perExK)+" kcal. ";
  if(pace&&gap>0) h+="Compared with your current pace, the plan needs about "+r0(gap)+" more kcal a week burned, roughly "+Math.ceil(gap/(perMinK*30))+" extra 30 minute sessions, or a mix of fewer sessions and longer workouts. Accept the cardio and workout-length suggestions below as they come up; each is re-checked after two weeks.";
  else h+="Your current pace already meets this rate, so keep cardio and workouts as they are.";
  return h+"</p>";
}
function planSuggestions(cw,pace){
  if(isStarter()) return planSuggestionsCal(cw,pace);
  var P=S.profile, o={items:[],note:""};
  if(!pace||cw==null){ o.note="Log 4 or more weigh-ins over about 10 days and I will start suggesting cardio and workout changes."; return o; }
  if(daysSince(P.planDismissAt)<7) return o;
  if(pace.src==="recent"&&inLuteal()){ o.note="You are in the luteal phase, when water hides real change. I will wait to suggest changes until after your period starts."; return o; }
  var pct=pace.rate/cw*100, b=blockNow(), r=paceBand(), T=P.targets, bump=P.cardioBump||0, bonus=P.bonusEx||0, A=cardioAdherence();
  var since=Math.min(daysSince(P.calAdjAt),daysSince(P.cardioBumpAt),daysSince(P.bonusAt)), rt=sgn(pace.rate)+" lb a week";
  var wait="You changed your plan "+since+" days ago. Give it two weeks before the next change so the scale can show what it did.";
  function cardioTo(v){ var base=baseCardioPerSession(); return Math.round(base*(1+v/100))*cardioSessions(); }
  if(pct>r.hi){
    var why=b==="cut"?"Your weight is not dropping as fast as a cut should ("+rt+").":b==="build"?"You are gaining faster than a lean build ("+rt+"), which is mostly fat.":"Your weight is drifting up ("+rt+").";
    if(since<14) o.note=wait;
    else if(A.pct<0.85) o.note=why+" You are doing "+r0(A.avg)+" of your "+A.target+" planned cardio minutes a week. Hit the plan for two weeks first; that may close the gap on its own.";
    else if(bump<CARDIO_MAX) o.items.push({kind:"cardio",v:bump+CARDIO_STEP,head:"Add "+CARDIO_STEP+"% more cardio",msg:why+" Weekly cardio would go from "+cardioTo(bump)+" to "+cardioTo(bump+CARDIO_STEP)+" minutes. Food stays at "+T.k+" kcal."});
    else if(bonus<BONUS_MAX) o.items.push({kind:"bonus",v:bonus+1,head:"Make workouts longer: add 1 exercise per workout",msg:why+" Cardio is already at its limit, so this adds "+(bonus+1)+" extra exercise"+(bonus?"s":"")+" (2 sets each) to every workout. Food stays at "+T.k+" kcal."});
    else if(T.k-CAL_STEP>=CAL_FLOOR) o.items.push({kind:"cal",v:-CAL_STEP,head:"Lower calories by "+CAL_STEP,msg:why+" Cardio and workout length are both at their limit, so food is the last lever. Change "+T.k+" to "+(T.k-CAL_STEP)+" kcal."});
    else o.note="Cardio, workout length and calories are all at their limits. Talk with your coach about the plan.";
  } else if(pct<r.lo){
    var why2=b==="cut"?"You are losing faster than muscle can be protected ("+rt+").":b==="build"?"You are gaining slower than a build should ("+rt+").":"Your weight is drifting down ("+rt+").";
    if(since<14) o.note=wait;
    else if(bonus>0) o.items.push({kind:"bonus",v:bonus-1,head:"Shorten workouts: drop "+(bonus===1?"the extra exercise":"1 extra exercise"),msg:why2+" That takes you from "+bonus+" to "+(bonus-1)+" extra exercise"+(bonus-1===1?"":"s")+" per workout."});
    else if(bump>0) o.items.push({kind:"cardio",v:Math.max(0,bump-CARDIO_STEP),head:"Trim cardio by "+CARDIO_STEP+"%",msg:why2+" Weekly cardio would go from "+cardioTo(bump)+" to "+cardioTo(Math.max(0,bump-CARDIO_STEP))+" minutes."});
    else o.items.push({kind:"cal",v:CAL_STEP,head:"Raise calories by "+CAL_STEP,msg:why2+" Change "+T.k+" to "+(T.k+CAL_STEP)+" kcal and keep protein where it is."});
  }
  return o;
}
function planSuggestionsCal(cw,pace){
  var P=S.profile, o={items:[],note:""};
  if(!pace||cw==null){ o.note="Log 4 or more weigh-ins over about 10 days and I will start suggesting "+(isStarter()?"calorie changes":"calorie and cardio changes")+"."; return o; }
  if(daysSince(P.planDismissAt)<7) return o;
  if(pace.src==="recent"&&inLuteal()){ o.note="You are in the luteal phase, when water hides real change. I will wait to suggest changes until after your period starts."; return o; }
  var pct=pace.rate/cw*100, b=blockNow(), r=paceBand(), T=P.targets, bump=P.cardioBump||0, delta=0, why="";
  if(pct>r.hi){
    delta=-CAL_STEP;
    why=b==="cut"?"Your weight is not dropping as fast as a cut should ("+sgn(pace.rate)+" lb a week).":b==="build"?"You are gaining faster than a lean build ("+sgn(pace.rate)+" lb a week), which is mostly fat.":"Your weight is drifting up ("+sgn(pace.rate)+" lb a week).";
  } else if(pct<r.lo){
    delta=CAL_STEP;
    why=b==="cut"?"You are losing faster than muscle can be protected ("+sgn(pace.rate)+" lb a week).":b==="build"?"You are gaining slower than a build should ("+sgn(pace.rate)+" lb a week).":"Your weight is drifting down ("+sgn(pace.rate)+" lb a week).";
  }
  if(delta&&daysSince(P.calAdjAt)<14){ o.note="You changed calories "+daysSince(P.calAdjAt)+" days ago. Give it two weeks before the next change so the scale can show what it did."; delta=0; }
  else if(delta<0&&T.k+delta<CAL_FLOOR){ o.note="Your calories are already near the "+CAL_FLOOR+" floor. Add cardio instead of cutting more."; delta=0; }
  if(delta) o.items.push({kind:"cal",v:delta,head:(delta<0?"Lower":"Raise")+" calories by "+CAL_STEP,msg:why+" Change "+T.k+" to "+(T.k+delta)+" kcal"+(delta<0?"":" and keep protein where it is")+"."});
  if(!isStarter()&&b==="cut"&&pct>r.hi&&bump<CARDIO_MAX&&daysSince(P.cardioBumpAt)>=7){
    var cs6=cardioSessions(), base=baseCardioPerSession()*cs6, from=Math.round(baseCardioPerSession()*(1+bump/100))*cs6, to=Math.round(baseCardioPerSession()*(1+(bump+CARDIO_STEP)/100))*cs6;
    o.items.push({kind:"cardio",v:bump+CARDIO_STEP,head:"Add "+CARDIO_STEP+"% more cardio",msg:"Weekly cardio would go from "+from+" to "+to+" minutes (base plan "+base+"). Change one thing at a time: take either this or the calorie change first, then give it two weeks."});
  }
  if(bump>0&&(pct<r.lo||b!=="cut")) o.items.push({kind:"cardioReset",v:0,head:"Return cardio to the plan",msg:"You added "+bump+"% cardio earlier. "+(b!=="cut"?"You are no longer in a cut.":"Your weight is dropping fast enough now.")+" Go back to the base minutes?"});
  return o;
}
/* ---- projection: weight and body fat by the goal date, at your food target with 0, 150 or 300 extra kcal a day of activity ---- */
function projectRun(w0,bf0,maint,intake,extra,weeks){
  var fat=w0*bf0/100, lean=w0-fat, w=w0, out=[];
  for(var t=1;t<=weeks;t++){
    var m=maint-(w0-w)*10;                      /* maintenance drifts down about 10 kcal per lb lost */
    fat-=(m-intake+extra)*7/3500; w=lean+fat; out.push({t:t,w:w,bf:fat/w*100});
  }
  return out;
}
function projectionCard(cw,pace){
  var P=S.profile; if(isStarter()||cw==null||!P.bf||!pace) return "";
  var sum=0,n=0; lastKeys(28).forEach(function(k){ if(S.days[k]){ var t=totals(k).k; if(t>800){ sum+=t; n++; } } });
  if(n<7) return "";
  var intake=P.targets.k, maint=Math.max(1400,Math.min(3500,sum/n-pace.rate*500)), td=todayKey();
  var weeks=P.goalDate&&daysBetween(td,P.goalDate)>7?Math.min(60,Math.ceil(daysBetween(td,P.goalDate)/7)):32;
  var gBf=P.goalBfHi||P.goalBfLo, lbl=P.goalDate?fmtD(P.goalDate):"week "+weeks, p="<p class='small' style='margin:0 0 8px'>";
  var h=p+"From "+r1(cw)+" lb at "+r1(P.bf)+"% body fat, your logged intake of about "+r0(sum/n)+" kcal and your recent weight change, your maintenance is roughly <b>"+r0(maint)+" kcal</b>. This projection holds your muscle (lifting and high protein) and takes all the loss from fat.</p>";
  [0,150,300].forEach(function(x){
    var run=projectRun(cw,P.bf,maint,intake,x,weeks), end=run[run.length-1], hit=null;
    if(gBf) run.some(function(r){ if(r.bf<=gBf){ hit=r; return true; } return false; });
    h+=p+"<b>"+(x?"+"+x+" kcal a day of cardio or extra exercises":"Food at "+intake+" kcal, activity as it is")+":</b> by "+lbl+" about "+r1(end.w)+" lb and "+r1(end.bf)+"% body fat"+
       (gBf?(hit?"; reaches "+gBf+"% in about "+hit.t+" weeks ("+fmtD(shiftKey(td,hit.t*7))+").":"; does not reach "+gBf+"% in that time."):".")+"</p>";
  });
  if(gBf&&gBf<18&&!cycleInfo(td).none) h+="<p class='cap' style='margin:0 0 8px'>Below about 18% body fat, hormones and bone density can suffer for women. If you go lower, check in with a doctor or sports dietitian.</p>";
  return card("Where you will be","Estimates only. Body-fat readings can be off by several points and real results vary by around a third either way. 150 kcal is about 20 minutes of cardio.",h+"<p class='cap' style='margin:0'>Re-check every two weeks as you log more weigh-ins.</p>");
}
/* ---- Training check (added 2026-12-15): logging, protein, lift trend, next weight and sets per muscle.
   Runs for the full program whether or not there are weigh-ins. Info lines need no action; action items go through planAct.
   Only fully logged food days count (two or more meals and at least 60% of the calorie target), so half-logged days never drive a change. ---- */
var MUSCLES=[
  ["Forearms",/wrist|farmer/],
  ["Side delts",/lateral raise|y-raise|upright row|high pull/],
  ["Rear delts",/rear delt|reverse fly|reverse pec|face pull/],
  ["Hamstrings",/leg curl|romanian|\brdl\b|good morning|glute-ham|glute ham/],
  ["Glutes",/abduction|back extension|pull-through|pull through|kickback|hip thrust|glute bridge|swing/],
  ["Calves",/calf/],
  ["Quads",/squat|leg press|hack|leg extension|lunge|step-up|step up|sissy/],
  ["Triceps",/tricep|skull|close grip|pushdown|pressdown|overhead.*extension|\bdip/],
  ["Biceps",/curl/],
  ["Chest",/bench|chest|incline.*press|decline|fly|pec deck|push-up|pullover/],
  ["Back",/row|pulldown|pull-up|pull up|chin-up|chin up|shrug|\blat\b/],
  ["Shoulders",/overhead press|shoulder press|dumbbell press|smith machine press|landmine press|front raise/]
];
function muscleOf(n){ var s=String(n||"").toLowerCase(); for(var i=0;i<MUSCLES.length;i++) if(MUSCLES[i][1].test(s)) return MUSCLES[i][0]; return null; }
function muscleIdx(m){ for(var i=0;i<MUSCLES.length;i++) if(MUSCLES[i][0]===m) return i; return -1; }
function completeDay(k){
  var d=S.days[k]; if(!d||!(d.entries||[]).length) return false;
  var meals={}; d.entries.forEach(function(e){ meals[e.meal||"?"]=1; });
  return Object.keys(meals).length>=2&&totals(k).k>=0.6*targetsFor(k).k;
}
/* Planned and logged sets per muscle for the week starting mon, plus the main lifts planned that week. Core and power openers are left out. */
function weekPlan(mon){
  var o={plan:{},done:{},acc:{},mains:{},planDays:0,liftDays:0};
  for(var i=0;i<7;i++){
    var k=shiftKey(mon,i), pos=programPos(k), p=PROGRAMS[pos.idx]; if(!p||!p.phase) continue;
    var pd=daysFor(p,k); if(pd.length<7) continue;
    var wd=workoutIdx(k), d=pd[Math.min(wd,pd.length-1)], sets=(S.days[k]&&S.days[k].sets)||{}, any=false;
    if(!d||d.rest||!(d.ex||[]).length||(S.days[k]&&S.days[k].free)) continue;
    o.planDays++;
    buildItems(p,d,wd,k).forEach(function(it){
      if(it.t==="core") return;
      var m=muscleOf(it.n), n=0; for(var s=0;s<(it.s||0);s++){ var v=sets[it.key+"|"+s]; if(v&&(v.reps!=null||v.done)) n++; }
      if(n) any=true; if(!m) return;
      if(!it.extra&&!it.bonus) o.plan[m]=(o.plan[m]||0)+(it.s||0);
      o.done[m]=(o.done[m]||0)+n;
      if((it.t==="sec"||it.t==="iso")&&!it.bw) o.acc[m]=1;
      if(it.t==="main"&&!it.bw) o.mains[slug(it.n)]={n:it.n,r:it.r,m:m};
    });
    if(any) o.liftDays++;
  }
  return o;
}
/* The last sessions of one lift (newest first): heaviest weight and the most reps done at that weight. */
function liftSessions(sl,limit){
  var out=[], td=todayKey();
  Object.keys(S.days).filter(function(k){ return k<=td&&daysBetween(k,td)<=35; }).sort().reverse().forEach(function(k){
    if(out.length>=limit) return; var sets=(S.days[k]||{}).sets||{}, w=0, reps=0, hit=false;
    Object.keys(sets).forEach(function(sk){ var v=sets[sk], p=sk.split("|"); if(!v||p.length<3||p[1]!==sl||v.reps==null) return; hit=true; var ww=+v.w||0;
      if(ww>w){ w=ww; reps=+v.reps; } else if(ww===w&&+v.reps>reps) reps=+v.reps; });
    if(hit) out.push({k:k,w:w,reps:reps});
  });
  return out;
}
function trainingCheck(){
  var o={items:[],info:[]}; if(isStarter()) return o;
  var P=S.profile, td=todayKey(), mon=mondayOf(td), quiet=daysSince(P.planDismissAt)<7, last7=[];
  for(var i=1;i<=7;i++) last7.push(shiftKey(td,-i));
  var full=last7.filter(completeDay), kAvg=0, kT=0;
  full.forEach(function(k){ kAvg+=totals(k).k; kT+=targetsFor(k).k; }); if(full.length){ kAvg/=full.length; kT/=full.length; }

  /* 1. Logging: say plainly when there is too little to go on. */
  if(full.length<4) o.info.push("Only "+full.length+" of the last 7 days "+(full.length===1?"was":"were")+" fully logged (two or more meals and most of your calories). The calorie and protein checks use full days only, so they start again at 4.");

  /* 2. Protein comes before any calorie or cardio change. */
  if(full.length>=3){
    var pa=0, pt=0; full.forEach(function(k){ pa+=totals(k).p; pt+=targetsFor(k).p; }); pa/=full.length; pt/=full.length;
    if(pa<0.85*pt) o.info.push({head:"Protein first",msg:"On your fully logged days you averaged "+r0(pa)+" g of protein against a "+r0(pt)+" g target. Protein is what protects the muscle and strength you built while calories are low, so close this gap before changing anything else. About "+r0(pt-pa)+" g more a day is one shake, or a palm-sized portion of meat or fish at two meals."});
  }

  /* 3. Lift trend: the last three weeks each main lift was logged, ending within the last two weeks. */
  var W=weekPlan(mon), Wl=weekPlan(shiftKey(mon,-7)), mains={};
  [Wl,W].forEach(function(x){ Object.keys(x.mains).forEach(function(s){ mains[s]=x.mains[s]; }); });
  var down=[], up=[];
  strengthData().forEach(function(x){
    if(!mains[x.slug]||x.bw) return;
    var wks=x.wks.filter(function(w){ return w<mon; }); if(wks.length<3) return;
    var c=x.rows[wks[wks.length-1]], b=x.rows[wks[wks.length-2]], a=x.rows[wks[wks.length-3]];
    if(daysBetween(wks[wks.length-1],mon)>14||!(a.top.w>0)) return;
    if(c.top.sc<b.top.sc&&b.top.sc<a.top.sc&&(a.top.sc-c.top.sc)/a.top.sc>=0.03) down.push(mains[x.slug].n);
    else if(c.top.sc>=a.top.sc*1.02) up.push(mains[x.slug].n);
  });
  if(up.length) o.info.push("Up over your last three weeks: "+up.join(", ")+".");
  if(down.length===1) o.info.push(down[0]+" has slipped two weeks running. One lift can be a bad week; I will act if a second one follows.");
  if(down.length>=2){
    var why=down.join(" and ")+" have each slipped two weeks running.";
    if(full.length>=4&&kAvg<0.9*kT) o.info.push({head:"Eat to your target first",msg:why+" On your fully logged days you ate about "+r0(kAvg)+" kcal against "+r0(kT)+". Hitting the target you already have is the first fix, before anything else changes."});
    else if(quiet) {}
    else if((P.cardioBump||0)>0) o.items.push({kind:"cardioReset",v:0,head:"Return cardio to the plan",msg:why+" You are doing "+P.cardioBump+"% more cardio than the phase plan. Going back to the base minutes gives you more to recover with."});
    else if(daysSince(P.calAdjAt)>=14) o.items.push({kind:"cal",v:CAL_STEP,head:"Raise calories by "+CAL_STEP,msg:why+" That usually means recovery is short. Change "+P.targets.k+" to "+(P.targets.k+CAL_STEP)+" kcal, with the extra coming from carbs around your workouts, and keep protein where it is."});
    else o.info.push(why+" You changed calories "+daysSince(P.calAdjAt)+" days ago, so I will give that two weeks before suggesting more.");
  }

  /* 4. Next weight: the heaviest set reached the top of the range at the same weight two sessions running. */
  var ready=[];
  Object.keys(W.mains).forEach(function(s){
    var m=W.mains[s], nums=String(m.r||"").match(/\d+/g); if(!nums) return; var hi=+nums[nums.length-1];
    var ss=liftSessions(s,2); if(ss.length<2||!(ss[0].w>0)||ss[0].w!==ss[1].w||ss[0].reps<hi||ss[1].reps<hi) return;
    var step=(m.m==="Quads"||m.m==="Hamstrings"||m.m==="Glutes")&&/barbell|squat|deadlift|press/i.test(m.n)?10:5;
    ready.push(m.n+" ("+r1(ss[0].w)+" lb × "+ss[0].reps+" twice): try "+r1(ss[0].w+step)+" lb");
  });
  if(ready.length) o.info.push({head:"Ready to go up",msg:ready.join(". ")+". If the new weight drops you below the bottom of the range, go back for one more week."});

  /* 5. Sets per muscle last week, against the plan. */
  var XS=P.xset, xsOn=XS&&XS.until>=td;
  if(Wl.planDays){
    if(Wl.liftDays<Wl.planDays-1) o.info.push("Last week you trained "+Wl.liftDays+" of "+Wl.planDays+" planned days, so every muscle came in under plan. Nothing to change; this week's plan already covers it.");
    else {
      var worst=null, wr=1;
      Object.keys(Wl.plan).forEach(function(m){ var pl=Wl.plan[m], dn=Wl.done[m]||0; if(pl<6||!Wl.acc[m]) return; var r=dn/pl; if(r<0.7&&r<wr){ wr=r; worst=m; } });
      if(worst&&xsOn) o.info.push("The extra "+XS.m.toLowerCase()+" set runs until "+fmtD(XS.until)+". "+worst+" was also under plan last week ("+(Wl.done[worst]||0)+" of "+Wl.plan[worst]+" sets).");
      else if(worst&&!quiet&&muscleIdx(worst)>=0) o.items.push({kind:"xset",v:muscleIdx(worst),head:"Add a "+worst.toLowerCase()+" set this week",msg:"Last week you did "+(Wl.done[worst]||0)+" of the "+Wl.plan[worst]+" planned "+worst.toLowerCase()+" sets. For the next 7 days the first "+worst.toLowerCase()+" accessory in each workout gets one extra set."});
    }
  }
  if(xsOn&&!o.info.some(function(x){ return typeof x==="string"&&x.indexOf("extra "+XS.m.toLowerCase())>=0; })) o.info.push("Extra "+XS.m.toLowerCase()+" set on until "+fmtD(XS.until)+".");
  return o;
}
function planCard(cw,pace){
  var parts=goalCheck(cw,pace).split("<!--more-->"), h=parts[0], more=(parts[1]||"")+cutPlan(cw,pace)+cardioReport(cw,pace), sg=planSuggestions(cw,pace), bump=S.profile.cardioBump||0, bonus=S.profile.bonusEx||0;
  if(bump>0) more+="<p class='cap' style='margin:0 0 8px'>Cardio is "+bump+"% above the phase plan.</p>";
  if(bonus>0) more+="<p class='cap' style='margin:0 0 8px'>Each workout has "+bonus+" bonus exercise"+(bonus===1?"":"s")+" added.</p>";
  var rep=S.profile.exReplace||{}, rk=Object.keys(rep);
  if(rk.length&&!isStarter()){
    h+="<p class='small' style='margin:0 0 4px'><b>Your standing swaps:</b></p>";
    rk.forEach(function(n,i){ h+="<div style='display:flex;align-items:center;gap:8px;margin:0 0 6px'><span class='small' style='flex:1'>"+esc(n)+" → "+esc(rep[n])+"</span><button class='btn ghost sm' data-plan='exundo' data-v='"+i+"'>Undo</button></div>"; });
  }
  /* Training check first: it can run without weigh-ins. A calorie or cardio item from it replaces the weight-based ones. */
  var tc=trainingCheck(), tcFood=tc.items.some(function(it){ return it.kind==="cal"||it.kind==="cardioReset"; });
  if(tc.info.length||tc.items.length){
    h+="<p class='eyebrow' style='margin:12px 0 6px'>Training check</p>";
    tc.info.forEach(function(x){ h+=typeof x==="string"?"<p class='small' style='margin:0 0 8px'>"+esc(x)+"</p>":"<div class='note' style='margin:0 0 10px'><b style='display:block;margin-bottom:3px'>"+esc(x.head)+"</b>"+esc(x.msg)+"</div>"; });
  }
  tc.items.concat(sg.items.filter(function(it){ return !(tcFood&&/^(cal|cardio|cardioReset|bonus)$/.test(it.kind)); })).forEach(function(it){
    h+="<div class='note' style='margin-top:10px'><b style='display:block;margin-bottom:3px'>"+esc(it.head)+"</b>"+esc(it.msg)+
       "<div style='display:flex;gap:8px;margin-top:10px'><button class='btn sm' data-plan='"+it.kind+"' data-v='"+it.v+"'>Accept</button><button class='btn ghost sm' data-plan='dismiss' data-v='0'>Not now</button></div></div>";
  });
  if(sg.note) h+="<p class='cap' style='margin:10px 0 0'>"+esc(sg.note)+"</p>";
  if(more) h+="<details class='more'><summary>See the full plan</summary>"+more+"</details>";
  return h?card("Goal check","Nothing changes until you tap Accept.",h):"";
}
function planAct(kind,v){
  var P=S.profile, t=P.targets, td=todayKey();
  if(kind==="cal"){ t.k+=v; t.c=Math.max(0,t.c+Math.round(v/4)); P.calAdjAt=td; toast("Calories now "+t.k); }
  else if(kind==="cardio"||kind==="cardioReset"){ var was=P.cardioBump||0; P.cardioBump=v; P.cardioBumpAt=td; toast(v?(v>was?"Cardio up to +":"Cardio down to +")+v+"%":"Cardio back to plan"); }
  else if(kind==="bonus"){ P.bonusEx=v; P.bonusAt=td; toast(v?"Workouts now have "+v+" bonus exercise"+(v===1?"":"s"):"Bonus exercises removed"); }
  else if(kind==="xset"){ var mm=(MUSCLES[v]||[])[0]; if(mm){ P.xset={m:mm,at:td,until:shiftKey(td,6)}; toast("Extra "+mm.toLowerCase()+" set added until "+fmtD(P.xset.until)); } }
  else if(kind==="exundo"){
    var names=Object.keys(P.exReplace||{}), n=names[v];
    if(n){ delete P.exReplace[n]; P.exReplaceAt=P.exReplaceAt||{}; P.exReplaceAt[n]=td; if(P.exRejected) delete P.exRejected[n]; toast("Back to "+n); }
  }
  else { P.planDismissAt=td; toast("Okay, I will check again in a week"); }
  persistProfile(); renderTrend();
}
function renderTrend(){
  var keys=lastKeys(21), T=targetsFor(S.date), P=S.profile, d=cur();
  var kc=keys.map(function(k){ return S.days[k]?totals(k).k:null; }), pr=keys.map(function(k){ return S.days[k]?totals(k).p:null; });
  var wk=lastKeys(84), wt=wk.map(function(k){ return S.days[k]&&day(k).weight!=null?day(k).weight:null; });
  var roll=rollAvg(wt), cwv=null; for(var i=roll.length-1;i>=0;i--){ if(roll[i]!=null){ cwv=roll[i]; break; } }
  var firstW=null; wt.some(function(v){ if(v!=null){ firstW=v; return true; } return false; });
  var peak=Math.max.apply(null,roll.filter(function(v){ return v!=null; }).concat([0]));
  var pace=paceInfo(), pv=paceVerdict(pace,cwv), rows=weekRows(2), wkDelta=rows[1]&&rows[1].delta;
  var h="";

  /* 1. where you are */
  h+="<div class='card hero-w'><div class='eyebrow'>Your weight, 7-day average</div><div class='big-w'>"+(cwv!=null?r1(cwv):"—")+"<small> lb</small></div>"+
     "<div class='mini3'><div><b>"+(cwv!=null&&firstW!=null?sgn(cwv-firstW):"—")+"</b><span>since your first weigh-in</span></div>"+
     "<div><b>"+(wkDelta!=null?sgn(wkDelta):"—")+"</b><span>this week vs last</span></div>"+
     "<div><b>"+(P.goalWeight?r1(P.goalWeight):"—")+"</b><span>goal</span></div></div>";
  if(P.goalWeight&&cwv!=null&&peak>P.goalWeight){
    var pct=Math.max(0,Math.min(1,(peak-cwv)/(peak-P.goalWeight)));
    h+="<div class='goalbar'><div class='gtrack'><i style='width:"+(pct*100).toFixed(0)+"%'></i></div><div class='gcap'><span>"+(pct>0?r0(pct*100)+"% of the way down from your highest ("+r1(peak)+")":"Counting down from your highest weight ("+r1(peak)+")")+"</span><span>"+r1(Math.max(0,cwv-P.goalWeight))+" lb to go</span></div></div>";
  }
  h+="<div class='note "+pv.cls+"' style='margin-top:14px'><b style='display:block;margin-bottom:3px'>"+esc(pv.head)+"</b>"+esc(pv.msg)+"</div>"+
     "<div class='wtform'><input class='field' id='wtIn' type='number' step='0.1' inputmode='decimal' placeholder='Weigh-in for "+esc(S.date===todayKey()?"today":fmtD(S.date))+" (lb)' value='"+(d.weight!=null?d.weight:"")+"' aria-label='Weigh-in in pounds'><button class='btn' id='wtSave'>Log</button></div></div>";

  /* period entry, kept near the top so it is quick to reach */
  var logRow="<div class='logper'><div><label class='eyebrow' for='lpS'>Period started</label><input class='field' id='lpS' type='date' max='"+todayKey()+"' value='"+S.date+"'></div><div><label class='eyebrow' for='lpN'>Days</label><input class='field' id='lpN' type='number' min='1' max='10' value='5' inputmode='numeric'></div><button class='btn' id='lpGo'>Add</button></div>"+
     "<button class='toggle' id='periodBtn' aria-pressed='"+!!d.period+"'><span class='dot'></span><span>"+(d.period?"Period logged on this day":"Period on this day")+"</span></button>";
  h+=card("Log your period","Add the first day of a period and how many days it lasted. Your cycle details are further down.",logRow)+scaleCard();

  h+=planCard(cwv,pace)+projectionCard(cwv,pace)+last7Card()+strengthCard();

  /* 2. weight chart */
  h+=card("Weight, last 12 weeks","The green line is your 7-day average, which smooths out daily water swings. Dots are single weigh-ins. Pink bands are your period and the days before it.",weightChart(wk,wt,P.goalWeight),"chartcard");
  var wl=weekList(cwv);
  if(wl) h+=card("Week by week","Average weight each week and the change from the week before. Green means that change fits your current phase.",wl);

  /* 3. cycle */
  var ci=cycleInfo(S.date), cyc="";
  if(ci.none){
    cyc="<p class='muted small' style='margin:0 0 12px'>Log the first day of your last period, and how many days it lasted, in the Log your period card near the top. After two periods you will see your cycle length, your next expected period, and how your weight moves through the month.</p>";
  } else {
    var ph=phaseFor(ci.day,ci.avg,ci.mens), avg=ci.avg||28, due=daysBetween(S.date,shiftKey(ci.last,avg)), rw=refWindow(ci.avg,ci.mens), note;
    if(ph.k==="lut") note="Progesterone is high, so you hold more water. A scale reading 2 to 5 lb up is normal and is not fat. Hold your calories and judge your weight again after your period starts.";
    else if(ph.k==="mens") note="Water retained before your period usually clears over the next few days, so weigh-ins from here often read lower with nothing changed.";
    else if(ph.k==="foll") note=(ci.day>=rw.lo&&ci.day<=rw.hi)?"These are your cleanest weigh-ins of the month (days "+rw.lo+" to "+rw.hi+"). Compare these from cycle to cycle.":"Your cleanest weigh-ins come on days "+rw.lo+" to "+rw.hi+" of your cycle.";
    else note="Around ovulation a small water shift is common.";
    var dueTxt=due>0?due+" day"+(due===1?"":"s"):(due===0?"today":Math.abs(due)+" late");
    var cl=cycleList(), lens=cl.filter(function(c){ return c.len&&c.len>=18&&c.len<=45; }).map(function(c){ return c.len; });
    var mn=lens.length?Math.min.apply(null,lens):null, mxl=lens.length?Math.max.apply(null,lens):null, reg=lens.length>=2?(mxl-mn<=4?"Regular":(mxl-mn<=7?"Slightly variable":"Variable")):null;
    cyc="<div class='cyc3'><div><div class='eyebrow'>Cycle day</div><div class='v'>"+ci.day+"</div></div><div><div class='eyebrow'>Next period</div><div class='v'>"+dueTxt+"</div></div><div><div class='eyebrow'>Average cycle</div><div class='v'>"+(ci.avg?ci.avg+" d":"—")+"</div></div></div>"+
      cycleBar(ci)+"<div class='legend'><span><i style='background:var(--m-fat);opacity:.85'></i>Period</span><span><i style='background:var(--accent);opacity:.35'></i>After period</span><span><i style='background:var(--m-carb)'></i>Ovulation</span><span><i style='background:var(--m-fat);opacity:.28'></i>Before period</span></div>"+
      "<span class='pill'>"+ph.n+"</span><p class='muted small' style='margin:10px 0 14px'>"+esc(note)+"</p>"+
      "<p class='small' style='margin:0 0 14px'>Next period expected around <b>"+fmtD(shiftKey(ci.last,avg))+"</b>"+(ci.avg?"":" (a 28-day guess until you log a second period)")+".</p>"+
      "<h4 class='sub-h'>Your cycles"+(mn!=null?" · "+(mn===mxl?mn+" days":mn+"–"+mxl+" days")+(reg?" · "+reg:""):"")+"</h4>"+
      cl.slice().reverse().slice(0,8).map(function(c){
        var odd=c.len&&(c.len<18||c.len>45);
        return "<div class='cyrow'><span class='cd'>"+fmtD(c.start)+"</span><span class='cl'>"+(c.cur?"Day "+ci.day+" so far":c.len+" days"+(odd?" (not counted)":""))+"</span><span class='cb'>period "+c.bleed+" day"+(c.bleed===1?"":"s")+"</span><button class='linkbtn' data-rm='"+c.start+"' aria-label='Remove period from "+esc(fmtD(c.start))+"'>Remove</button></div>";
      }).join("");
  }
  h+=card("Your cycle","How long your cycles run, when the next one is due, and where you are in the month.",cycleTimeline()+cyc);

  /* 4. cycle and weight */
  var cwx=cycleWeight(), bl=baselines(), cwTxt="";
  if(cwx){
    var lutA=mean(cwx.groups.lut), folA=mean(cwx.groups.foll), msg;
    if(lutA!=null&&folA!=null){ var diff=lutA-folA; msg=Math.abs(diff)<.6?"So far your weight barely changes with your cycle, which makes any steady climb easier to trust.":"Your weight runs about <b>"+r1(Math.abs(diff))+" lb "+(diff>0?"higher":"lower")+"</b> in the days before your period than in the days after it. "+(diff>0?"That is water, not fat, and it drops back once your period starts.":"Keep logging to confirm the pattern."); }
    else msg="Keep weighing in through the days before your next period. Once there is data for both halves of the month, this will tell you how much your cycle moves your weight.";
    cwTxt="<p class='small' style='margin:0 0 12px'>"+msg+"</p>"+phaseRows(cwx)+"<p class='cap' style='margin:12px 0 6px'>Each line is one cycle, measured against that cycle's own baseline. The green line is the current cycle.</p>"+cycleWeightChart(cwx);
  } else cwTxt="<p class='muted small' style='margin:0'>"+(ci.none?"Log your periods above first. ":"")+"This fills in once you have at least 3 weigh-ins inside a logged cycle. Weighing most mornings gives the clearest picture.</p>";
  if(bl.length) cwTxt+="<h4 class='sub-h' style='margin-top:16px'>Same-phase baseline</h4><p class='cap' style='margin:0 0 6px'>Your average weight in the same part of each cycle. This is the fairest progress number.</p><table class='bltab'><tbody>"+bl.map(function(r,i){ var dl=i?r.avg-bl[i-1].avg:null, bc=dl==null?"":bandCls(dl/r.avg*100/(daysBetween(bl[i-1].start,r.start)/7||4)); return "<tr><td>"+esc(fmtD(r.start))+"</td><td style='text-align:right'>"+r1(r.avg)+" lb</td><td style='text-align:right;color:"+(bc==="warn"?"var(--warn)":bc==="ok"?"var(--good)":"inherit")+"'>"+(dl==null?"—":sgn(dl))+"</td></tr>"; }).join("")+"</tbody></table>";
  h+=card("How your cycle moves your weight","Weight compared with each cycle's baseline, split by part of the month.",cwTxt);

  /* 5. goal */
  h+=goalCard(cwv);

  /* 6. eating */
  var logged=kc.filter(function(v){ return v>0; }), within=logged.filter(function(v){ return Math.abs(v-T.k)/T.k<=.1; }).length;
  var lp=pr.filter(function(v){ return v>0; }), avgK=mean(logged), avgP=mean(lp);
  h+="<div class='stats' style='margin-top:12px'><div class='stat'><div class='eyebrow'>Avg kcal</div><div class='v'>"+(logged.length?r0(avgK):"—")+"</div><div class='u'>"+(logged.length?"of "+T.k:"no days logged")+"</div></div>"+
     "<div class='stat'><div class='eyebrow'>Avg protein</div><div class='v'>"+(lp.length?r0(avgP):"—")+"</div><div class='u'>"+(lp.length?"of "+T.p+" g":"no days logged")+"</div></div>"+
     "<div class='stat'><div class='eyebrow'>On target</div><div class='v'>"+(logged.length?within+"/"+logged.length:"—")+"</div><div class='u'>days within 10%</div></div></div>";
  h+=card("Calories vs target","Last 3 weeks. The dashed line is your daily target. Faded bars fell more than 10% short.",barChart(keys,kc,T.k,"var(--m-kcal)"),"chartcard")+
     card("Protein vs target","Hitting protein is the most protective habit while building. Over is fine.",barChart(keys,pr,T.p,"var(--m-pro)"),"chartcard");
  h+="<div class='card'><h3 class='h2' style='font-size:18px'>Daily targets</h3><div class='tgt4'><div><b>"+T.k+"</b><span>kcal</span></div><div><b>"+T.p+"</b><span>protein</span></div><div><b>"+T.c+"</b><span>carbs</span></div><div><b>"+T.f+"</b><span>fat</span></div></div><p class='muted small' style='margin:10px 0 0'>"+(perLb()&&weeklyWeight(S.date)?"This week’s protein is "+perLb()+" g per lb of your Saturday weight ("+r1(weeklyWeight(S.date))+" lb). ":"")+(P.goal?"Set from your weight and goal. You can change the calories to any number you like.":"Set by your phase. Change them from the phase button on Train.")+"</p>"+(P.goal?"<button class='btn ghost sm' id='recalcT' style='margin-top:10px'>Update weight &amp; targets</button>":"")+"</div>"+
     (canAskCoach()?"<div id='coachBox'></div>":"")+
     "<p class='foot' id='syncNote'></p><p class='foot'><button class='linkbtn' id='chgPw'>Change password</button> &nbsp;·&nbsp; <button class='linkbtn' id='signOut'>Sign out</button></p>";
  $("panel-trend").innerHTML=h;
  collapseCards($("panel-trend"));
  $("chgPw").onclick=function(){ if(!DEV) changePassword(false); };
  if(canAskCoach()) renderCoach();

  var save=function(){ var v=num($("wtIn").value); if(v==null) return; cur().weight=v; persistDay(S.date); renderTrend(); toast("Weight saved"); };
  $("wtSave").onclick=save; $("wtIn").onkeydown=function(e){ if(e.key==="Enter"){ e.preventDefault(); save(); } };
  var sc=$("strCard"); if(sc) sc.addEventListener("toggle",function(){ STR_OPEN=sc.open; });
  var rct=$("recalcT"); if(rct) rct.onclick=function(){ openOnboarding(false); };
  var gb=$("goalBtn"); if(gb) gb.onclick=openGoals;
  scaleWire();
  $("panel-trend").querySelectorAll("[data-plan]").forEach(function(b){ b.onclick=function(){ planAct(b.dataset.plan,+b.dataset.v); }; });
  $("periodBtn").onclick=function(){
    var dd=cur(), d0=S.date; dd.period=!dd.period; persistDay(d0); renderTrend();
    var pk=shiftKey(d0,-1), pv=S.days[pk];
    if(dd.period&&(!pv||!pv.period)) toast("Period logged. Did it start yesterday?","Yes, add yesterday",function(){ day(pk).period=true; persistDay(pk); renderTrend(); toast("Yesterday added"); });
  };
  var lg=$("lpGo"); if(lg) lg.onclick=function(){
    var s=$("lpS").value, n=Math.round(num($("lpN").value)||0);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||s>todayKey()){ toast("Pick a start date that is today or earlier"); return; }
    if(n<1||n>10){ toast("Period length should be 1 to 10 days"); return; }
    logPeriodRange(s,n); renderTrend(); toast("Period added");
  };
  $("panel-trend").querySelectorAll("[data-rm]").forEach(function(b){ b.onclick=function(){ clearPeriod(b.dataset.rm); renderTrend(); toast("Period removed"); }; });
  $("signOut").onclick=function(){ if(DEV) return; supabaseClient.auth.signOut().then(function(){ location.reload(); }); };
  var dot=$("syncdot"); $("syncNote").textContent=dot.title||"";
}
/* ================= body-fat scale (coach login only for now) =================
   Renpho -> Apple Health -> an iPhone Shortcut -> plate_scale_log() in Supabase (scale-setup.sql, SCALE_SETUP.md).
   The app only reads plate_scale. Each new or changed reading is copied once into that day's weigh-in and the
   profile's body fat, so a number you type over it afterwards stays. S.profile.scaleAt remembers how far we got. */
function canUseScale(){ return DEV||userEmail===ADMIN_EMAIL; }
function scaleRows(){ return S.scale||[]; }   /* newest day first */
/* Body fat is the average of the readings in the 7 days up to the newest one: single readings swing with water. */
function scaleBf(rows){
  var b=rows.filter(function(r){ return r.bf!=null; }); if(!b.length) return null;
  var from=shiftKey(b[0].day,-6); return r1(mean(b.filter(function(r){ return r.day>=from; }).map(function(r){ return r.bf; })));
}
function scaleApply(data){
  var td=todayKey(), P=S.profile, seen=P.scaleAt||0, top=seen, newBf=false, todayW=null;
  var rows=(data||[]).filter(function(r){ return r&&/^\d{4}-\d{2}-\d{2}$/.test(r.day)&&r.day<=td; }).map(function(r){
    return {day:r.day,w:num(r.weight_lb),bf:num(r.bf),at:Date.parse(r.updated_at)||0};
  }).sort(function(a,b){ return a.day<b.day?1:-1; });
  S.scale=rows;
  /* autoMoving: saving a weigh-in on yesterday must never look like logging a workout there. */
  var was=autoMoving; autoMoving=true;
  try{
    rows.forEach(function(r){
      if(r.at<=seen) return; if(r.at>top) top=r.at;
      if(r.w!=null&&day(r.day).weight!==r.w){ day(r.day).weight=r.w; persistDay(r.day); if(r.day===td) todayW=r.w; }
      if(r.bf!=null) newBf=true;
    });
  } finally { autoMoving=was; }
  if(top>seen){
    var bf=newBf?scaleBf(rows):null; if(bf!=null&&bf>=3&&bf<=60) P.bf=bf;
    P.scaleAt=top; P.scaleOn=true; persistProfile();
  }
  if(todayW!=null) toast("Today’s weigh-in came in from your scale: "+r1(todayW)+" lb");
}
function scalePull(){
  if(DEV||!uid||!canUseScale()||!S.pulled||S.syncOff||!navigator.onLine) return Promise.resolve();
  return supabaseClient.from("plate_scale").select("day,weight_lb,bf,updated_at").eq("user_id",uid).order("day",{ascending:false}).limit(60).then(function(r){
    if(r.error){ console.warn("scale",r.error); return; }
    scaleApply(r.data); softRender();
  }).catch(function(e){ console.warn("scale",e); });
}
function scaleCard(){
  if(!canUseScale()) return "";
  var rows=scaleRows(), on=!!S.profile.scaleOn, h="";
  if(rows.length){
    var x=rows[0], bf=scaleBf(rows);
    h+="<div class='mini3'><div><b>"+(x.w!=null?r1(x.w):"—")+"</b><span>lb, "+esc(fmtD(x.day))+"</span></div><div><b>"+(x.bf!=null?r1(x.bf)+"%":"—")+"</b><span>body fat, "+esc(fmtD(x.day))+"</span></div><div><b>"+(bf!=null?bf+"%":"—")+"</b><span>7-day body fat</span></div></div>"+
       "<table class='bltab' style='margin-top:12px'><tbody>"+rows.slice(0,7).map(function(r){
         return "<tr><td>"+esc(fmtD(r.day))+"</td><td style='text-align:right'>"+(r.w!=null?r1(r.w)+" lb":"—")+"</td><td style='text-align:right'>"+(r.bf!=null?r1(r.bf)+"%":"—")+"</td></tr>"; }).join("")+"</tbody></table>"+
       "<p class='cap' style='margin:10px 0 0'>New readings fill in your weigh-in, and the 7-day body fat updates your goal numbers. Home scales can be off by several points, so watch the trend.</p>";
  } else h+="<p class='muted small' style='margin:0'>"+(on?"Your key is ready. Your first reading shows here after the iPhone Shortcut runs.":"Step on your Renpho scale and your weight and body fat land here, with nothing to type. It takes about 10 minutes to set up on an iPhone.")+"</p>";
  h+=on?"<p style='margin:10px 0 0'><button class='linkbtn' id='scaleNew'>Make a new key</button> &nbsp;·&nbsp; <button class='linkbtn' id='scaleOff'>Turn off</button></p>"
       :"<button class='btn' id='scaleNew' style='margin-top:12px'>Connect my scale</button>";
  return card("Your scale","Weight and body fat from your Renpho scale, through Apple Health.",h);
}
function scaleWire(){
  var n=$("scaleNew"), o=$("scaleOff");
  if(n) n.onclick=openScaleKey;
  if(o) o.onclick=openScaleOff;
}
function copyText(v,box){
  var pick=function(){ box.focus(); box.select(); toast("Press and hold to copy"); };
  if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(function(){ toast("Copied"); },pick); else pick();
}
function openScaleKey(){
  var on=!!S.profile.scaleOn;
  openSheet(on?"Make a new key":"Connect my scale",
    "<p class='small' style='margin:0 0 10px'>Your iPhone needs a private key to send your readings here. The key can only add a weight and body fat to your account. It can’t read anything.</p>"+
    (on?"<p class='small' style='margin:0 0 10px'><b>Your current key will stop working.</b> You will need to paste the new one into your Shortcut.</p>":"")+
    "<p class='muted small' style='margin:0'>The key is shown once, so have the Shortcuts app ready.</p>",
    "<button class='btn ghost' id='skX' style='flex:0 0 36%'>Cancel</button><button class='btn' id='skGo'>Make my key</button>");
  $("skX").onclick=closeSheet;
  $("skGo").onclick=function(){
    var go=$("skGo");
    if(!DEV&&!navigator.onLine){ toast("You need to be online to make a key."); return; }
    go.disabled=true;
    (DEV?Promise.resolve({data:"dev-sample-key"}):supabaseClient.rpc("plate_scale_new_key")).then(function(r){
      if(r.error||!r.data) throw (r.error||new Error("No key"));
      S.profile.scaleOn=true; persistProfile();
      if($("skGo")===go) showScaleKey(String(r.data)); else toast("A new key was made but not shown. Make another one.");
    }).catch(function(e){ console.warn("scale key",e); go.disabled=false; toast("Couldn’t make a key. Try again in a moment."); });
  };
}
/* The key is only ever on this sheet: it is never saved on the device or in the profile. */
function showScaleKey(key){
  var F=[["skU","URL",SUPABASE_URL+"/rest/v1/rpc/plate_scale_log"],["skA","apikey (header)",SUPABASE_PUBLISHABLE_KEY],["skK","k (your scale key, private)",key]];
  openSheet("Your scale key",
    "<p class='small' style='margin:0 0 12px'>Copy these three into the <b>Get Contents of URL</b> action of your Shortcut. Keep this sheet open until you have pasted them all.</p>"+
    F.map(function(f){ return "<div style='margin:0 0 12px'><label class='eyebrow' for='"+f[0]+"' style='display:block;margin:0 0 6px'>"+f[1]+"</label><div class='wtform' style='margin-top:0'><input class='field' id='"+f[0]+"' readonly value='"+esc(f[2])+"'><button class='btn ghost' type='button' data-copy='"+f[0]+"' aria-label='Copy "+esc(f[1])+"'>Copy</button></div></div>"; }).join("")+
    "<p class='muted small' style='margin:0'>Don’t share this key or the finished Shortcut. If you lose the key, make a new one and the old one stops working.</p>",
    "<button class='btn' id='skDone'>I have pasted all three</button>");
  $("shBody").querySelectorAll("[data-copy]").forEach(function(b){ b.onclick=function(){ var i=$(b.dataset.copy); copyText(i.value,i); }; });
  $("skDone").onclick=closeSheet;
}
function openScaleOff(){
  openSheet("Turn off your scale?","<p class='small' style='margin:0'>Your key stops working, so no new readings come in. Weigh-ins you already have stay.</p>",
    "<button class='btn ghost' id='soX' style='flex:0 0 36%'>Cancel</button><button class='btn' id='soGo'>Turn off</button>");
  $("soX").onclick=closeSheet;
  $("soGo").onclick=function(){
    var go=$("soGo");
    if(!DEV&&!navigator.onLine){ toast("You need to be online to turn this off."); return; }
    go.disabled=true;
    (DEV?Promise.resolve({}):supabaseClient.rpc("plate_scale_off")).then(function(r){
      if(r.error) throw r.error;
      S.profile.scaleOn=false; persistProfile(); closeSheet(); toast("Your scale is turned off");
    }).catch(function(e){ console.warn("scale off",e); go.disabled=false; toast("Couldn’t turn it off. Try again in a moment."); });
  };
}
/* ================= ask your coach (starter accounts) ================= */
/* Questions and replies live in plate_messages. The coach reads and answers them on the admin dashboard. */
function seenKey(){ return "pc_msgseen_"+uid; }
function loadMsgs(){
  if(DEV||!uid||!canAskCoach()) return Promise.resolve();
  return supabaseClient.from("plate_messages").select("id,from_coach,body,created_at").eq("user_id",uid).order("created_at",{ascending:true}).limit(100).then(function(r){
    if(r.error) return;
    S.msgs=r.data||[];
    var last=S.msgs.length?S.msgs[S.msgs.length-1]:null, seen=0; try{ seen=+localStorage.getItem(seenKey())||0; }catch(e){}
    S.coachReply=!!(last&&last.from_coach&&Date.parse(last.created_at)>seen);
  }).catch(function(){});
}
/* Emails the coach about the question just sent. Fire and forget: if it fails, the question is still saved and shows on the dashboard. */
function notifyCoach(){
  supabaseClient.auth.getSession().then(function(r){
    var tok=r.data&&r.data.session&&r.data.session.access_token; if(!tok) return;
    return fetch(SUPABASE_URL+"/functions/v1/notify-coach-message",{method:"POST",
      headers:{"Authorization":"Bearer "+tok,"apikey":SUPABASE_PUBLISHABLE_KEY,"Content-Type":"application/json"},body:"{}"});
  }).catch(function(){});
}
function renderCoach(){
  var box=$("coachBox"); if(!box) return;
  var msgs=S.msgs||[];
  box.innerHTML="<div class='card'><h3 class='h2' style='font-size:18px'>Ask your coach</h3><p class='cap'>Questions about a workout, your food, or how you’re feeling? Send them here and your coach will reply.</p>"+
    (msgs.length?"<div class='thread'>"+msgs.map(function(m){
      return "<div class='msg "+(m.from_coach?"coach":"me")+"'><b>"+(m.from_coach?"Coach":"You")+" · "+esc(fmtD(keyOf(new Date(m.created_at))))+"</b>"+esc(m.body)+"</div>"; }).join("")+"</div>":"")+
    "<textarea class='field' id='coachIn' rows='3' maxlength='1000' placeholder='Type your question…' style='min-height:84px;padding:12px 14px;margin-top:10px'></textarea>"+
    "<button class='btn' id='coachSend' style='margin-top:10px'>Send to my coach</button></div>";
  if(S.coachReply&&msgs.length) SEC_OPEN["Ask your coach"]=true;
  collapseCards(box);
  if(S.coachReply&&msgs.length){ try{ localStorage.setItem(seenKey(),String(Date.now())); }catch(e){} S.coachReply=false; }
  $("coachSend").onclick=function(){
    var v=$("coachIn").value.trim(); if(!v){ toast("Type your question first"); return; }
    if(DEV||!navigator.onLine){ toast("You need to be online to send a question."); return; }
    $("coachSend").disabled=true;
    supabaseClient.from("plate_messages").insert({user_id:uid,from_coach:false,body:v.slice(0,1000)}).then(function(r){
      if(r.error){ $("coachSend").disabled=false; toast("Couldn’t send that. Try again in a moment."); return; }
      (S.msgs=S.msgs||[]).push({from_coach:false,body:v,created_at:new Date().toISOString()}); renderCoach(); toast("Sent. Your coach will reply here.");
      notifyCoach();
    });
  };
}

/* ================= password change ================= */
/* Shown full-screen (no way to skip) on a first sign-in, and as a dismissible screen from Progress. */
function changePassword(forced){
  return new Promise(function(resolve){
    var box=document.createElement("div"); box.className="loginwrap"; box.id="pwBox";
    if(!forced) box.style.cssText="position:fixed;inset:0;z-index:60;background:var(--bg);overflow:auto";
    document.body.classList.add("loggedout");
    box.innerHTML="<div class='card' style='margin-top:56px'>"+
      "<div class='eyebrow'>"+(forced?"One quick step":"Account")+"</div><h1 class='h2' style='font-size:26px;margin:2px 0 6px'>"+(forced?"Choose your own password":"Change your password")+"</h1>"+
      "<p class='muted' style='margin:0 0 16px'>"+(forced?"For your security, replace the temporary password you were given with one only you know.":"Pick a new password for your account.")+" Use at least 8 characters with a letter and a number.</p>"+
      "<form id='pf' novalidate><label class='sr' for='pn1'>New password</label><input class='field' id='pn1' type='password' autocomplete='new-password' placeholder='New password' style='margin-bottom:10px'>"+
      "<label class='sr' for='pn2'>Confirm new password</label><input class='field' id='pn2' type='password' autocomplete='new-password' placeholder='Confirm new password' style='margin-bottom:10px'>"+
      "<p class='err' id='perr' role='alert' hidden></p><button class='btn' id='pgo2' type='submit'>Save new password</button>"+
      (forced?"":"<button class='btn ghost' id='pcancel' type='button' style='margin-top:10px'>Cancel</button>")+"</form></div>";
    document.body.appendChild(box);
    function done(){ box.remove(); document.body.classList.remove("loggedout"); resolve(); }
    var f=$("pf"), err=$("perr"), go=$("pgo2");
    function fail(m){ err.textContent=m; err.hidden=false; go.disabled=false; go.textContent="Save new password"; }
    if($("pcancel")) $("pcancel").onclick=done;
    f.onsubmit=function(e){
      e.preventDefault();
      var a=$("pn1").value, b=$("pn2").value;
      if(a.length<8||!/[A-Za-z]/.test(a)||!/\d/.test(a)) return fail("Use at least 8 characters, with a letter and a number.");
      if(a!==b) return fail("The two passwords don’t match.");
      err.hidden=true; go.disabled=true; go.textContent="Saving…";
      /* If the new password already signs in, it is the old one. */
      supabaseClient.auth.signInWithPassword({email:userEmail,password:a}).then(function(r){
        if(!r.error) return fail("That is your current password. Choose a different one.");
        return supabaseClient.auth.updateUser({password:a,data:{must_change_password:false}}).then(function(u){
          if(u.error) return fail(u.error.message||"Couldn’t save that password.");
          META.must_change_password=false; done(); toast("Password changed");
        });
      }).catch(function(){ fail(navigator.onLine?"Couldn’t save that password. Try again.":"You appear to be offline."); });
    };
    setTimeout(function(){ try{ $("pn1").focus(); }catch(e){} },80);
  });
}

/* ================= welcome: weight + goal -> daily targets ================= */
/* Starting estimates from bodyweight alone (calories per lb of bodyweight, protein per lb, 27% of
   calories from fat, the rest carbs). A coach can fine-tune these. */
var GOALS={
  lose:    {label:"Lose weight",  mult:12,   protein:0.9, blurb:"A moderate deficit that keeps protein high so you lose fat, not muscle."},
  maintain:{label:"Maintain",     mult:14.5, protein:0.8, blurb:"Roughly your maintenance calories."},
  build:   {label:"Build muscle", mult:16,   protein:1.0, blurb:"A small surplus with plenty of protein."}
};
var INJURY_AREAS=["Knees","Lower back","Shoulders","Hips","Neck","Wrists","Ankles / feet"];
/* A reminder on the Train tab for anyone who listed an injury. It informs; it never changes the workout. */
function injuryNote(){
  var j=S.profile.injuries; if(!j||(!j.areas.length&&!j.notes)) return "";
  return "<div class='note mid' style='margin:12px 0 0'><b>Be careful with:</b> "+esc(j.areas.concat(j.notes?[j.notes]:[]).join(", "))+".<span class='sub'>If a move hurts, tap Swap to pick an easier one, or skip it. Tell your coach so they can adjust your plan.</span></div>";
}
function calcTargets(w,goal,kOverride,pOverride){
  var g=GOALS[goal]||GOALS.lose;
  var k=kOverride?Math.round(kOverride):Math.max(1400,Math.min(3500,Math.round(w*g.mult/10)*10));
  var p=pOverride?Math.round(pOverride):Math.round(w*g.protein/5)*5, f=Math.round(k*0.27/9/5)*5;
  var c=Math.max(0,Math.round((k-p*4-f*9)/4/5)*5);
  return {k:k,p:p,c:c,f:f};
}
function openOnboarding(first){
  var goal=S.profile.goal||"lose"; if(isStarter()&&goal==="maintain") goal="lose";
  var inj=S.profile.injuries||{areas:[],notes:""};
  var w=lastWeightLb()&&S.days&&Object.keys(S.days).some(function(k){ return S.days[k]&&S.days[k].weight!=null; })?lastWeightLb():"";
  var body="<p class='muted' style='margin:0 0 14px'>"+(first?"Welcome! Let’s set your daily targets so Plate Count can guide your food each day.":"Update your weight and Plate Count will recalculate your daily targets.")+"</p>"+
    "<label class='eyebrow' for='ow' style='display:block;margin-bottom:6px'>Your weight today (lb)</label>"+
    "<input class='field' id='ow' type='number' inputmode='decimal' step='0.1' placeholder='e.g. 165' value='"+esc(w)+"' style='margin-bottom:14px'>"+
    "<label class='eyebrow' for='ok' style='display:block;margin-bottom:6px'>Daily calories (change it to any number you like)</label>"+
    "<input class='field' id='ok' type='number' inputmode='numeric' step='10' placeholder='Worked out from your weight' value='"+(first?"":esc(S.profile.targets.k))+"' style='margin-bottom:14px'>"+
    "<label class='eyebrow' for='op' style='display:block;margin-bottom:6px'>Daily protein in grams (change it to any number you like)</label>"+
    "<input class='field' id='op' type='number' inputmode='numeric' step='5' placeholder='Worked out from your weight' value='"+(first?"":esc(S.profile.targets.p))+"' style='margin-bottom:14px'>"+
    "<label class='eyebrow' for='opl' style='display:block;margin-bottom:6px'>Or set protein by bodyweight: grams per lb</label>"+
    "<input class='field' id='opl' type='number' inputmode='decimal' step='0.1' placeholder='1 = 1 g per lb. Enter 0 to use the fixed number above' value='"+esc(S.profile.proteinPerLb===null||S.profile.proteinPerLb===undefined?"":S.profile.proteinPerLb)+"' style='margin-bottom:6px'>"+
    "<p class='muted small' style='margin:0 0 14px'>Protein follows your weight: each week’s goal is your Saturday weigh-in × this number (1 g per lb unless you change it), starting the Monday after. Log your weight on Saturdays. Enter 0 to use a fixed number instead.</p>"+
    "<p class='eyebrow' style='margin:0 0 8px'>Your goal</p><div class='chips' id='og'>"+Object.keys(GOALS).filter(function(k){ return !isStarter()||k!=="maintain"; }).map(function(k){
      return "<button class='chip' type='button' data-g='"+k+"' aria-pressed='"+(k===goal)+"'>"+GOALS[k].label+"</button>"; }).join("")+"</div>"+
    "<p class='muted small' id='oblurb' style='margin:8px 0 0'></p><div id='oprev'></div>"+
    "<p class='eyebrow' style='margin:20px 0 8px'>Injuries or areas to be careful with <span style='text-transform:none;letter-spacing:0'>(optional)</span></p><div class='chips' id='oinj'>"+INJURY_AREAS.map(function(a){
      return "<button class='chip' type='button' data-a='"+esc(a)+"' aria-pressed='"+(inj.areas.indexOf(a)>=0)+"'>"+esc(a)+"</button>"; }).join("")+"</div>"+
    "<label class='sr' for='oin'>Injury notes</label><textarea class='field' id='oin' rows='3' maxlength='500' placeholder='Anything else we should know? For example: torn meniscus in 2022, avoid deep squats' style='margin-top:10px;min-height:84px;padding:12px 14px'>"+esc(inj.notes)+"</textarea>"+
    "<p class='muted small' style='margin:6px 0 0'>Your coach sees this and can adjust your plan. It never changes your workout on its own.</p>"+
    "<p class='muted small' style='margin:14px 0 0'>These are starting estimates, not medical advice. Your coach can fine-tune them, and you can update them any time. Check with your doctor before starting a new exercise program, especially if you have an injury.</p>";
  openSheet(first?"Welcome to Plate Count":"Update weight, targets & injuries",body,
    "<button class='btn ghost' id='oskip' style='flex:0 0 36%'>"+(first?"Later":"Cancel")+"</button><button class='btn' id='osave'>Set my targets</button>");
  var inp=$("ow"), kin=$("ok"), pin=$("op"), kEdited=!first&&!!kin.value, pEdited=!first&&!!pin.value;
  kin.oninput=function(){ kEdited=!!kin.value; calc(); };
  pin.oninput=function(){ pEdited=!!pin.value; calc(); };
  function calc(){
    var wt=num(inp.value), ko=kEdited?num(kin.value):null, po=pEdited?num(pin.value):null, pl=num($("opl").value);
    if(ko!=null&&(ko<1000||ko>5000)) ko=null; if(po!=null&&(po<30||po>500)) po=null;
    if(pl!=null&&pl!==0&&(pl<0.3||pl>3)) pl=null;
    /* A protein number typed into the grams box wins. Before, the per-lb rule silently overwrote it. */
    var typedP=pEdited&&po!=null&&$("opl").value==="";
    if(typedP) pl=0;
    else { if(pl==null) pl=perLb()||1;   /* empty box = the 1 g per lb default */
      if(pl&&wt) po=Math.ceil(wt*pl-0.0001); }
    var T=wt&&wt>=70&&wt<=600?calcTargets(wt,goal,ko,po):null;
    if(T&&!kEdited) kin.placeholder="Suggested: "+calcTargets(wt,goal).k;
    if(T&&!pEdited) pin.placeholder="Suggested: "+calcTargets(wt,goal).p;
    $("oblurb").textContent=GOALS[goal].blurb;
    $("oprev").innerHTML=T?"<div class='tgt4' style='margin-top:14px'><div><b>"+T.k+"</b><span>kcal</span></div><div><b>"+T.p+"</b><span>protein</span></div><div><b>"+T.c+"</b><span>carbs</span></div><div><b>"+T.f+"</b><span>fat</span></div></div>"+(pl?"<p class='muted small' style='margin:8px 0 0'>"+r1(pl)+" g per lb × "+r1(wt)+" lb = "+T.p+" g, about "+r0(T.p*4/T.k*100)+"% of your calories.</p>":""):"";
    $("osave").disabled=!T; return T;
  }
  $("og").querySelectorAll(".chip").forEach(function(b){ b.onclick=function(){
    goal=b.dataset.g; $("og").querySelectorAll(".chip").forEach(function(o){ o.setAttribute("aria-pressed",o===b?"true":"false"); }); calc(); }; });
  $("oinj").querySelectorAll(".chip").forEach(function(b){ b.onclick=function(){ b.setAttribute("aria-pressed",b.getAttribute("aria-pressed")==="true"?"false":"true"); }; });
  inp.oninput=calc; $("opl").oninput=calc; calc();
  setTimeout(function(){ try{ inp.focus(); }catch(e){} },80);
  $("oskip").onclick=closeSheet;
  $("osave").onclick=function(){
    var T=calc(), wt=num(inp.value); if(!T) return;
    S.profile.targets=T; S.profile.goal=goal; S.profile.onboarded=true;
    S.profile.injuries={areas:Array.prototype.slice.call($("oinj").querySelectorAll(".chip[aria-pressed='true']")).map(function(c){ return c.dataset.a; }),notes:$("oin").value.trim().slice(0,500)};
    var plv=num($("opl").value); S.profile.proteinPerLb=plv===0?0:((plv!=null&&plv>=0.3&&plv<=3)?plv:null);
    if($("opl").value===""&&pEdited&&num(pin.value)!=null) S.profile.proteinPerLb=0;   /* a typed gram number is a fixed target */
    var td=todayKey(); day(td).weight=wt; persistDay(td);
    persistProfile(); closeSheet(); toast("Targets set: "+T.k+" kcal · "+T.p+" g protein");
  };
}
/* ---- Choosing a program: the 4-day starter or the full 6-day program ----
   Asked once, before the targets sheet, and reachable later from the Phase & workout sheet. */
function openPlanChooser(first){
  var now=isStarter()?"starter":"full";
  function opt(id,title,lines){
    return "<button class='item' data-plan='"+id+"' style='text-align:left;align-items:flex-start'><span class='t'><b>"+title+"</b>"+(!first&&id===now?"<small>Your program now</small>":"")+
      "<span class='muted small' style='display:block;margin-top:4px;font-weight:400'>"+lines+"</span></span></button>";
  }
  openSheet(first?"Which program fits you right now?":"Change program",
    "<p class='muted' style='margin:0 0 12px'>"+(first?"Both are included in your plan. Pick the one that fits where you are today.":"Both are included in your plan.")+"</p><div class='list'>"+
    opt("starter","Starter · 4 days a week","For anyone new to lifting or coming back after a break. Two 75-minute sessions and two 30-minute sessions a week, for 12 weeks. Built around dumbbells, a cable machine and a bar, with swaps on every move.")+
    opt("full","Full program · 6 days a week","For anyone who has been lifting steadily for about six months. Six gym sessions a week across six phases, for 24 weeks.")+
    "</div><p class='muted small' style='margin:12px 0 0'>You can switch any time. "+(first?"":"Switching starts the other program at Week 1 today. ")+"Everything you have logged is kept.</p>");
  $("shBody").querySelectorAll("[data-plan]").forEach(function(b){ b.onclick=function(){ setPlan(b.dataset.plan,first); }; });
}
function setPlan(plan,first){
  var P=S.profile, was=isStarter()?"starter":"full", prev={plan:P.plan,start:P.programStart,idx:P.programIdx,note:P.phaseNote};
  P.plan=plan;
  if(plan!==was){ P.programStart=todayKey(); P.programIdx=0; P.phaseNote=null; S.openEx=null; applyPlan(); }
  persistProfile();
  if(first){ renderAll(); openOnboarding(true); return; }
  closeSheet();
  if(plan===was) return;
  toast("Switched to the "+(plan==="starter"?"Starter":"Full")+" program. Week 1 starts today.","Undo",function(){
    P.plan=prev.plan; P.programStart=prev.start; P.programIdx=prev.idx; P.phaseNote=prev.note; applyPlan();
    if(PROGRAMS[prev.idx]) P.programIdx=prev.idx;
    persistProfile(); renderAll();
  });
}
function maybeOnboard(){
  var legacy=S.profile.onboarded===undefined&&Object.keys(S.days).some(function(k){ return k<todayKey()&&hasActivity(k); });
  if(S.profile.onboarded===true||legacy) return;
  if(!$("scrim").hidden) return;
  if(canChoosePlan()&&!S.profile.plan) openPlanChooser(true); else openOnboarding(true);
}

/* ================= boot ================= */
/* Sign-in lives inside the app, so an installed (home-screen) copy stays inside its own window and
   its own saved login. The session is stored on the device and refreshed automatically, so you
   sign in once and every launch opens straight to Plate Count. */
function showLogin(){
  return new Promise(function(resolve){
    document.body.classList.add("loggedout");
    document.body.style.visibility="visible";
    var box=document.createElement("div"); box.className="loginwrap"; box.id="loginBox";
    box.innerHTML="<div class='card' style='margin-top:56px'>"+
      "<div class='eyebrow'>Tenfold Method</div><h1 class='h2' style='font-size:30px;margin:2px 0 6px'>Plate Count</h1>"+
      "<p class='muted' style='margin:0 0 16px'>Welcome back! Sign in with your username (or email) and password. If this is your first time, use the temporary login your coach gave you. You’ll choose your own password right after. You'll stay signed in on this device.</p>"+
      "<form id='lf' novalidate>"+
      "<label class='sr' for='le'>Username or email</label><input class='field' id='le' type='text' autocomplete='username' autocapitalize='off' autocorrect='off' spellcheck='false' placeholder='Username or email' style='margin-bottom:10px'>"+
      "<label class='sr' for='lp'>Password</label><input class='field' id='lp' type='password' autocomplete='current-password' placeholder='Password' style='margin-bottom:10px'>"+
      "<p class='err' id='lerr' role='alert' hidden></p>"+
      "<button class='btn' id='lgo' type='submit'>Sign in</button></form>"+
      "<p class='foot' style='margin-top:18px'><a href='../reset-password.html'>Forgot password?</a> &nbsp;·&nbsp; <a href='../membership.html'>Not a member yet?</a></p></div>";
    document.body.appendChild(box);
    var f=$("lf"), err=$("lerr"), go=$("lgo");
    f.onsubmit=function(e){
      e.preventDefault();
      var em=$("le").value.trim().toLowerCase(), pw=$("lp").value;
      if(!em||!pw){ err.textContent="Enter your username (or email) and password."; err.hidden=false; return; }
      err.hidden=true; go.disabled=true; go.textContent="Signing in…";
      /* A username (no @) is looked up to its sign-in email by the plate_login_email function. */
      var emailP=em.indexOf("@")>=0?Promise.resolve(em):supabaseClient.rpc("plate_login_email",{u:em}).then(function(r){
        if(r.error||!r.data) throw {message:"invalid login"}; return String(r.data).toLowerCase();
      });
      emailP.then(function(addr){ return supabaseClient.auth.signInWithPassword({email:addr,password:pw}); }).then(function(r){
        if(r.error) throw r.error;
        box.remove(); document.body.classList.remove("loggedout");
        resolve(checkAccess());
      }).catch(function(ex){
        go.disabled=false; go.textContent="Sign in";
        err.textContent=/invalid/i.test(ex.message||"")?"That username, email or password didn’t match. Try again.":(navigator.onLine?"Couldn’t sign in: "+(ex.message||"unknown error"):"You appear to be offline.");
        err.hidden=false;
      });
    };
    setTimeout(function(){ try{ $("le").focus(); }catch(e){} },80);
  });
}
/* Which phases a client may open depends on what they bought. Pure date arithmetic on the membership row. */
var RULES_START=Date.parse("2026-10-09");   /* memberships that began before this keep full access */
var WEEK_MS=7*864e5;
function monthsSince(startMs,nowMs){
  var a=new Date(startMs), b=new Date(nowMs), m=(b.getFullYear()-a.getFullYear())*12+(b.getMonth()-a.getMonth());
  if(b.getDate()<a.getDate()) m--;
  return Math.max(0,m);
}
function addMonthsMs(startMs,n){ var d=new Date(startMs); d.setMonth(d.getMonth()+n); return d.getTime(); }
function entFromMembership(m){
  var total=phaseCount(), now=Date.now();
  var started=Date.parse(m.started_at||"")||0, exp=m.expires_at?Date.parse(m.expires_at):null;
  var active=m.status==="active"&&(!exp||exp>now);
  if(!started||started<RULES_START) return {kind:"legacy",allowed:total,readOnly:!active,nextUnlock:null};
  /* A monthly plan (tier 1 or 2) gets an end date when the client cancels it. It is still a subscription, not a package. */
  if(exp&&m.tier!==1&&m.tier!==2){   /* one-time package */
    var pkg=Math.max(1,Math.min(total,Math.floor(Math.round((exp-started)/WEEK_MS)/4)));
    var allowed=active?Math.min(pkg,1+Math.floor((now-started)/(4*WEEK_MS))):pkg;
    return {kind:"package",allowed:allowed,readOnly:!active,nextUnlock:(active&&allowed<pkg)?started+allowed*4*WEEK_MS:null};
  }
  var months=monthsSince(started,now), allowedSub=Math.min(total,1+months);   /* monthly membership */
  return {kind:"subscription",allowed:allowedSub,readOnly:!active,nextUnlock:(active&&allowedSub<total)?addMonthsMs(started,allowedSub):null};
}
function pickMembership(rows){
  var now=Date.now();
  var act=rows.filter(function(r){ return r.status==="active"&&(!r.expires_at||Date.parse(r.expires_at)>now); });
  var pool=act.length?act:rows;
  return pool.slice().sort(function(a,b){ return (b.tier||0)-(a.tier||0)||(Date.parse(b.started_at||"")||0)-(Date.parse(a.started_at||"")||0); })[0];
}
function checkAccess(){
  if(DEV) return Promise.resolve({uid:"dev",email:"dev@local",ent:null});
  return supabaseClient.auth.getSession().then(function(r){
    var s=r.data&&r.data.session;
    if(!s) return showLogin();
    var id=s.user.id, email=s.user.email, ck="pc_member_"+id, ek="pc_ent_"+id;
    if(email===ADMIN_EMAIL) return {uid:id,email:email,ent:null};
    /* Coach-provisioned accounts: app_metadata can only be set server-side, so a client cannot give itself this. */
    if((s.user.app_metadata||{}).plate_track==="starter") return {uid:id,email:email,ent:null,track:"starter",meta:s.user.user_metadata||{}};
    return supabaseClient.from("memberships").select("*").eq("client_email",email).order("started_at",{ascending:false}).limit(10).then(function(m){
      if(m.error) throw m.error;
      var rows=m.data||[];
      if(!rows.length){ location.replace("../membership.html"); return null; }
      var pick=pickMembership(rows);
      try{ localStorage.setItem(ck,String(Date.now())); localStorage.setItem(ek,JSON.stringify(pick)); }catch(e){}
      return {uid:id,email:email,ent:entFromMembership(pick)};
    }).catch(function(){
      var t=+localStorage.getItem(ck)||0;
      if(Date.now()-t<14*864e5){   /* offline: use the last membership we saw, and work out the dates fresh */
        var cached=null; try{ cached=JSON.parse(localStorage.getItem(ek)||"null"); }catch(e){}
        return {uid:id,email:email,ent:cached?entFromMembership(cached):null};
      }
      location.replace("../membership.html"); return null;
    });
  });
}
function start(u){
  uid=u.uid; userEmail=u.email; ENT=u.ent||null; if(ENT&&ENT.readOnly) document.body.classList.add("ro");
  if(u.track==="starter"){
    TRACK="starter"; PROVISIONED=true; META=u.meta||{}; useStarterPrograms();
    var bk=document.querySelector(".back"); if(bk) bk.style.display="none";   /* no membership portal for this account */
  }
  /* Days since the last visit, for the starter welcome card's greeting. */
  try{ var lv=localStorage.getItem("pc_last_"+uid); S.visitGap=lv?daysBetween(lv,todayKey()):null; localStorage.setItem("pc_last_"+uid,todayKey()); }catch(e){ S.visitGap=null; }
  lsLoad();
  applyPlan();
  if(isLockedProgram(S.profile.programIdx)) S.profile.programIdx=lastUnlockedIdx();
  document.body.style.visibility="visible";
  if(!S.profile.programStart) S.profile.programStart=todayKey();   /* a new client's Week 1 starts the day they begin */
  if(window.PCSpotify&&!DEV) PCSpotify.init({sb:supabaseClient,uid:uid,name:PROVISIONED?firstName():"Sarah",isCoach:userEmail===ADMIN_EMAIL,enabled:PROVISIONED||userEmail===ADMIN_EMAIL});
  maybeAdvance(); renderAll();
  pull().then(function(){
    if(!S.profile.programStart) S.profile.programStart=todayKey();
    applyPlan();   /* a program chosen on another device arrives with the sync */
    /* Everyone's name and email go on their profile so the coach dashboard can list them and show their questions. */
    if(userEmail!==ADMIN_EMAIL){
      var wantTrack=isStarter()?"starter":(S.profile.plan==="full"?"full":(S.profile.track||""));
      if(S.profile.name!==firstName()||S.profile.email!==userEmail||(S.profile.track||"")!==wantTrack){ S.profile.name=firstName(); S.profile.email=userEmail; if(wantTrack) S.profile.track=wantTrack; persistProfile(); }
    }
    maybeAdvance(); maybeOnboard(); pmInit(); scalePull();
    return loadMsgs().then(function(){ if(S.coachReply) softRender(); });
  });
  if("serviceWorker" in navigator&&!DEV) navigator.serviceWorker.register("sw.js").catch(function(){});
}
/* Coming back to the app (for example after weighing in) picks up new scale readings. The normal sync runs first, so a
   reading is added on top of the newest copy of your data. */
var scaleChecked=0;
document.addEventListener("visibilitychange",function(){
  if(document.hidden||DEV||!uid||!canUseScale()||!S.profile.scaleOn||!S.pulled||!navigator.onLine||Date.now()-scaleChecked<15000) return;
  scaleChecked=Date.now(); pull().then(scalePull);
});
/* An installed app that is reopened the next morning should land on today, not on the day it was left on. */
var hiddenOn=null;
document.addEventListener("visibilitychange",function(){
  if(document.hidden){ hiddenOn=todayKey(); return; }
  if(!uid||!hiddenOn||hiddenOn===todayKey()) return;
  hiddenOn=null;
  if(!$("scrim").hidden||typing()) return;
  S.date=todayKey(); S.openEx=null; maybeAdvance(); renderAll();
});
checkAccess().then(function(u){
  if(!u) return;
  userEmail=u.email;
  if(u.track==="starter"&&(u.meta||{}).must_change_password===true&&!DEV){ META=u.meta; document.body.style.visibility="visible"; return changePassword(true).then(function(){ start(u); }); }
  start(u);
}).catch(function(e){ document.body.style.visibility="visible"; showErr(e); });
/* Local dev mode only (localhost with ?dev=1): a handle for testing. Never set on the live site. */
if(DEV) window.__pc={S:S,buildItems:buildItems,daysFor:daysFor,programPos:programPos,PROGRAMS:PROGRAMS,workoutIdx:workoutIdx,trainingCheck:trainingCheck,weekPlan:weekPlan,planCard:planCard,planAct:planAct,muscleOf:muscleOf,slug:slug,renderAll:renderAll,scaleApply:scaleApply};
})();
