import {freshGame} from "./game.js";
const button=(text,callback_data)=>({text,callback_data});
const keyboard=(...rows)=>({inline_keyboard:rows});
export const DEFAULT_BUDGETS=[100,300,500,1000,3000,5000];
export function tally(g,total){
 const n=Object.keys(g.votes||{}).length;
 const counts=Object.fromEntries(g.options.map(v=>[v,0]));
 for(const v of Object.values(g.votes||{}))if(Object.hasOwn(counts,v))counts[v]++;
 const high=Math.max(0,...Object.values(counts));
 const winners=high>0?g.options.filter(v=>counts[v]===high).sort((a,b)=>a-b):[];
 const known=Number.isInteger(total)&&total>=1&&n<=total;
 return {n,total:known?total:null,counts,winners,quorum:known&&n>=Math.ceil(total/2),all:known&&n===total};
}
export function createVoting({api,kv,enqueue,get,mutate,say,isMember,groupPanel,botReady,askAdmin,owner,random=Math.random}){
 async function memberCount(group){try{const n=await api.getChatMemberCount({chat_id:group});return Number.isInteger(n)&&n>=2?n-1:null;}catch{return null;}}
 async function checkedTally(g){
  const total=await memberCount(g.group),votes={};let verified=true;
  const entries=Object.entries(g.votes||{});for(let i=0;i<entries.length;i+=6)await Promise.all(entries.slice(i,i+6).map(async([id,value])=>{try{const m=await api.getChatMember({chat_id:g.group,user_id:Number(id)});if(!m.user?.is_bot&&(["member","administrator","creator"].includes(m.status)||m.status==="restricted"&&m.is_member===true))votes[id]=value;}catch{verified=false;}}));
  return {...tally({...g,votes},total),verified};
 }
 async function data(g){
  const t=await checkedTally(g);
  const participation=t.total?t.n+"/"+t.total+" ("+Math.round(t.n/t.total*100)+"%)":String(t.n);
  const rows=[];for(let i=0;i<g.options.length;i+=3)rows.push(g.options.slice(i,i+3).map(v=>button(v+" ₽","vote:"+g.id+":"+v)));
  const launchReady=t.total>=3&&t.quorum&&await eligible(g,t);
  if(launchReady)for(const v of t.winners)rows.push([button("✅ Запустить набор: "+v+" ₽","launch:"+g.id+":"+v)]);
  const lines=g.options.map(v=>v+" ₽ — "+t.counts[v]+" ("+(t.n?Math.round(t.counts[v]/t.n*100):0)+"%)");
  return {text:"🎄 Выбираем бюджет подарка\n\nПроголосовало: "+participation+"\n\n"+lines.join("\n")+"\n\nОдин голос на участника, его можно изменить. При 50% организатор может запустить лидирующую сумму. При 100% и минимум 3 участниках набор может начаться автоматически."+(t.total===null||!t.verified?'\n\nНе удалось подтвердить число участников или голоса; повторите /santa.':t.total<3?'\n\nДля запуска регистрации нужно минимум 3 участника в группе. Пригласите ещё участника: панель обновится автоматически.':t.quorum&&!launchReady?'\n\nСостав группы или права изменились; обновите голосование.':''),reply_markup:keyboard(...rows)};
 }
 async function welcome(group){return say(group,"🎅 Тайный Санта здесь! Организатор, начни голосование за бюджет подарка командой /santa или кнопкой ниже.",keyboard([button("🗳 Начать голосование","pollstart")]));}
 async function publish(g){
  const cur=await get();
  if(cur?.id!==g.id||cur.phase!=="voting")return null;
  if(cur.pollMessage){await syncVote({game:g.id});return {message_id:cur.pollMessage};}
  const claim=await mutate(x=>{if(x?.id!==g.id||x.phase!=="voting"||x.pollMessage||x.pollClaim)return null;x.pollClaim=Date.now();return x;});
  if(!claim)return null;
  try{
   const body=await data(claim);
   const result=await say(g.group,body.text,body.reply_markup);
   if(!Number.isInteger(result?.message_id))throw Error("missing poll message");
   const saved=await mutate(x=>{if(x?.id!==g.id||x.phase!=="voting"||x.pollMessage)return null;x.pollMessage=result.message_id;delete x.pollClaim;return x;});
   if(!saved)return null;
   try{await api.pinChatMessage({chat_id:g.group,message_id:result.message_id,disable_notification:true});}catch{}
   await syncVote({game:g.id});return result;
  }catch{
   await mutate(x=>{if(x?.id!==g.id||x.phase!=="voting"||x.pollMessage)return null;delete x.pollClaim;return x;});
   throw Error("poll publication not confirmed");
  }
 }
 async function start(group,uid,custom=null){ if(!await botReady(group)){await askAdmin(group);return null;}
  const options=[...new Set([...DEFAULT_BUDGETS,...(custom?[custom]:[])])].sort((a,b)=>a-b);
  const poll=await mutate(x=>{
   if(x&&x.phase!=="finished")return null;
   const g=freshGame(Date.now().toString(36)+Math.floor(random()*1e8).toString(36),group,uid,0,true);
   g.phase="voting";g.options=options;g.votes={};return g;
  });
  return poll?publish(poll):null;
 }
 async function addOption(snapshot,uid,amount){
  if(!Number.isInteger(amount)||amount<1||amount>100000||uid!==snapshot.owner||!await isMember(snapshot.group,uid,true))return {status:'closed'};
  const updated=await mutate(g=>{if(g?.id!==snapshot.id||g.group!==snapshot.group||g.owner!==uid||g.phase!=='voting'||!Array.isArray(g.options)||g.options.includes(amount)||g.options.length>=12)return null;g.options=[...g.options,amount].sort((a,b)=>a-b);return g;});
  const current=updated??await get();
  if(current?.id!==snapshot.id||current.group!==snapshot.group||current.phase!=='voting'||current.owner!==uid)return {status:'closed'};
  if(!current.options.includes(amount))return {status:'limit'};
  return {status:updated?'added':'existing',panel:await publish(current)};
 }
 async function cleanupPoll(g,field="oldPollMessage"){
  const mid=g?.[field];if(!Number.isInteger(mid))return;
  try{await api.unpinChatMessage({chat_id:g.group,message_id:mid});}catch{}
  try{await api.deleteMessage({chat_id:g.group,message_id:mid});}
  catch{try{await api.editMessageText({chat_id:g.group,message_id:mid,text:"🎄 Голосование завершено.",reply_markup:keyboard()});}catch{}}
 }
 async function eligible(g,t){
  if(!t.verified||!t.total||t.total<3||!t.quorum||!await isMember(g.group,g.owner,true)||!await botReady(g.group))return false;
  return await memberCount(g.group)===t.total;
 }
 async function tryLaunch(snapshot,budget=null){
  const current=await get();
  if(current?.id!==snapshot.id||current.phase!=="voting")return {status:"closed"};
  const t=await checkedTally(current);
  if(t.total===null||!t.verified)return {status:'verify'};
  if(t.total<3)return {status:'minimum'};
  if(!t.quorum||(!t.all&&budget===null))return {status:"quorum"};
  if(!await eligible(current,t))return {status:"verify"};
  const chosen=budget===null?t.winners[0]:budget;
  if(!t.winners.includes(chosen))return {status:"leader"};
  const opened=await mutate(x=>{
   if(x?.id!==current.id||x.phase!=="voting"||x.revision!==current.revision)return null;
   const next=freshGame(x.id,x.group,x.owner,chosen,true);
   next.oldPollMessage=x.pollMessage;next.voteSummary={total:t.total,voted:t.n,budget:chosen,automatic:t.all};
   return next;
  });
  if(!opened)return {status:"changed"};
  const panel=await groupPanel(opened);
  return {status:"open",budget:chosen,confirmed:!!panel};
 }
 async function syncVote({game,attempt=0}){
  const g=await get();
  if(!g||g.id!==game||g.phase!=="voting"||!g.pollMessage)return;
  const body=await data(g);
  try{await api.editMessageText({chat_id:g.group,message_id:g.pollMessage,...body,link_preview_options:{is_disabled:true}});}
  catch(e){const delay=e?.parameters?.retry_after;if(attempt<5&&Number.isInteger(delay)&&delay>0&&delay<=86400)try{await enqueue("syncVote",{game,attempt:attempt+1},{delay});}catch{}}
  const latest=await get();
  if(latest?.id===g.id&&latest.phase==="voting"&&latest.revision!==g.revision&&attempt<5)try{await enqueue("syncVote",{game,attempt:attempt+1},{delay:2});}catch{}
 }
 async function handle(q,g,action,gameId,arg,reply){
  if(!["vote","launch","pollstart","budget","refreshvote"].includes(action))return false;
  const u=q.from,chat=q.message?.chat;
  if(!chat||!["group","supergroup"].includes(chat.type)){await reply("Голосование только в группе");return true;}
  if(action==="pollstart"||action==="budget"){
   if(u.id!==owner||!await isMember(chat.id,u.id,true)){await reply("Только организатор");return true;}
   if(g&&g.phase!=="finished"){await reply("Игра или голосование уже запущены");return true;}
   const result=await start(chat.id,u.id);
   await reply(result?"Голосование открыто":"Уже запущено");if(result&&q.message.message_id!==result.message_id)try{await api.deleteMessage({chat_id:chat.id,message_id:q.message.message_id});}catch{}return true;
  }
  if(!g||g.id!==gameId||g.phase!=="voting"||g.group!==chat.id||g.pollMessage!==q.message.message_id){await reply("Голосование уже закрыто");return true;}
  if(!await isMember(g.group,u.id)){await reply("Только участники группы");return true;}
  if(action==='refreshvote'){await reply('Обновляю голосование');await syncVote({game:g.id});return true;}
  const budget=Number(arg);
  if(!g.options.includes(budget)){await reply("Неверная сумма");return true;}
  if(action==="launch"){
   if(u.id!==owner||!await isMember(g.group,u.id,true)){await reply("Только организатор");return true;}
   const r=await tryLaunch(g,budget);
   await reply(r.status==='open'?'Регистрация открыта: '+r.budget+' ₽':r.status==='minimum'?'Для запуска нужно минимум 3 участника':r.status==='quorum'?'Нужно не менее 50% голосов':r.status==='leader'?'Выберите текущую лидирующую сумму':r.status==='verify'?'Не удалось подтвердить состав группы. Обновите голосование.':'Голосование изменилось; кнопки обновлены.');
   if(r.status!=='open')await syncVote({game:g.id});
   return true;
  }
  const voted=await mutate(x=>{
   if(x?.id!==g.id||x.phase!=="voting"||!x.options.includes(budget))return null;
   if(x.votes[u.id]===budget)return null;
   if(!Object.hasOwn(x.votes,u.id)&&Object.keys(x.votes).length>=30)return null;
   x.votes[u.id]=budget;return x;
  });
  await reply(voted?"Голос учтён: "+budget+" ₽":"Голос уже учтён или набор закрыт");
  // Even a repeated vote can retry an earlier membership verification failure.
  const current=await get();
  if(current?.id===g.id&&current.phase==="voting"){
   const launched=await tryLaunch(current);
   if(launched.status!=="open")await syncVote({game:g.id});
  }
  return true;
 }
 async function membershipChanged(g){const current=await get();if(current?.id!==g.id||current.phase!=='voting'||!current.pollMessage)return;const r=await tryLaunch(current);if(r.status!=='open')await syncVote({game:current.id});}
 return {welcome,start,addOption,publish,data,syncVote,cleanupPoll,handle,membershipChanged};
}
