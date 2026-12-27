import {pickupGuide} from "./pickupHelp.js";
import {NO_PARTICIPATION} from "./experience.js";
// Route every update/task to an isolated group game. Legacy game remains in its original key.
import {makeBot} from "./bot.js";
const LEGACY="santa:game";
const PREFIX="santa:game:";
const validGroup=id=>Number.isSafeInteger(id)&&id<0;
const validUser=id=>Number.isSafeInteger(id)&&id>0;
const validGame=id=>typeof id==="string"&&/^[a-z0-9]{1,48}$/i.test(id);
const groupChat=c=>c&&["group","supergroup"].includes(c.type)&&validGroup(c.id);
const command=t=>(t||"").trim().split(/\s+/)[0].split("@")[0].toLowerCase();
const titleOf=s=>String(s||"").replace(/[\r\n]/g," ").trim().slice(0,100);
const keyboard=rows=>({inline_keyboard:rows});
const commands=new Map([["🏠 Моё меню","/menu"],["🎄 Мои игры","/groups"],["👤 Кому дарю","/mine"],["❔ Помощь","/help"]]);
const helpKeyboard=()=>({keyboard:[[...Array.from(commands.keys()).slice(0,2).map(text=>({text}))],[...Array.from(commands.keys()).slice(2,4).map(text=>({text}))]],resize_keyboard:true,is_persistent:true,one_time_keyboard:false});
const HELP="❔ Помощь Тайного Санты\n\nВ группе:\n/santa — начать голосование за бюджет (организатор; /santa 1500 добавляет вариант или обновляет текущую панель).\n/close — завершить набор и подтвердить жеребьёвку (организатор, минимум 3 участника).\n/status — ход игры.\n/del — сброс игры, только организатор и с подтверждением.\n/help — помощь. Сообщения с командами в группе автоматически удаляются, если у бота есть права.\n\nВ личном чате бота:\n/start — открыть бота или войти по ссылке из группы.\n/groups — выбрать игру, если их несколько.\n/menu — личное меню текущей игры.\n/mine — узнать своего получателя после жеребьёвки.\n/cancel — отменить участие до жеребьёвки с подтверждением.\n/newcode — запросить новый код получения, если подарок уже отправлен.\n/help — эта справка.\n\nКак играть:\n1. В группе нажмите «Стать Тайным Сантой», пришлите ссылку или публичный адрес ПВЗ Ozon или Wildberries.\n2. После жеребьёвки откройте «Кого дарю», закажите подарок и передайте код через бота.\n3. Получив подарок, отметьте получение. Кто ваш Санта — остаётся тайной.";
export function makeRouter({api,kv,enqueue,random=Math.random}){
 const get=k=>kv.get(k,{consistent:true});
 const legacy=()=>get(LEGACY);
 async function groupState(group){
  const legacyGroup=await get("santa:legacyGroup");
  if(legacyGroup===group)return {key:LEGACY,game:await legacy()};
  if(legacyGroup===null){
   const old=await legacy();
   if(validGroup(old?.group)){
    try{await kv.add("santa:legacyGroup",old.group);}catch{}
    if(old.group===group)return {key:LEGACY,game:old};
   }
  }
  const key=PREFIX+group;
  return {key,game:await get(key)};
 }
 async function byGame(id){
  if(!validGame(id))return null;
  const group=await get("santa:route:"+id);
  if(validGroup(group)){
   const scoped=await groupState(group);
   return scoped.game?.id===id?{...scoped,group}:null;
  }
  const old=await legacy();
  if(old?.id===id&&validGroup(old.group))return {key:LEGACY,game:old,group:old.group};
  return null;
 }
 async function isMember(group,uid){
  try{const c=await api.getChatMember({chat_id:group,user_id:uid});return ["member","administrator","creator"].includes(c.status)||(c.status==="restricted"&&c.is_member===true);}catch{return false;}
 }
 async function label(route){
  if(route.game?.groupTitle)return route.game.groupTitle;
  try{return titleOf((await api.getChat({chat_id:route.group})).title)||"Группа Тайного Санты";}catch{return "Группа Тайного Санты";}
 }
 async function remember(uid,route){
  if(!validUser(uid)||!route?.game?.id||!validGroup(route.group))return;
  try{
   await kv.set("santa:context:"+uid,{game:route.game.id,group:route.group});
   await kv.set("santa:user:"+uid+":"+route.group,route.game.id);
  }catch{}
 }
 function scopedKV(route,groupTitle){
  const key=route.key,group=route.group;
  const mapped=k=>k===LEGACY?key:key===LEGACY?k:"santa:scope:"+group+":"+k;
  return {
   get:(k,o)=>kv.get(mapped(k),o),
   set:(k,v,o)=>kv.set(mapped(k),v,o),
   delete:k=>kv.delete(mapped(k)),
   list:async({prefix,limit,cursor})=>{const p=await kv.list({prefix:mapped(prefix),limit,cursor});const base=key===LEGACY?"":"santa:scope:"+group+":";return {...p,keys:p.keys.map(k=>k.slice(base.length))};},
   compareAndSwap:async(k,b,a,o)=>{
    if(k!==LEGACY)return kv.compareAndSwap(mapped(k),b,a,o);
    if(!a||a.group!==group||!validGame(a.id))throw Error("game scope mismatch");
    if(!a.groupTitle&&groupTitle)a.groupTitle=groupTitle;
    const routeKey="santa:route:"+a.id;
    if(b?.id!==a.id){
     const existing=await get(routeKey);
     if(existing!==null&&existing!==group)throw Error("game route collision");
     if(existing===null&&!await kv.add(routeKey,group)){const exact=await get(routeKey);if(exact!==group)throw Error("game route collision");}
    }
    const result=await kv.compareAndSwap(key,b,a,o);
    if(result.ok&&b?.id&&b.id!==a.id){try{const prior=await get("santa:route:"+b.id);if(prior===group)await kv.delete("santa:route:"+b.id);}catch{}}
    return result;
   }
  };
 }
 async function privateGroupContext(route,params){
  if(!route.game?.id||!validGroup(route.group)||!validUser(params?.chat_id)||typeof params.text!=='string'||params.parse_mode||params.text===NO_PARTICIPATION)return params;
  if(!await isMember(route.group,params.chat_id))return params;
  let chat=null;try{chat=await api.getChat({chat_id:route.group});}catch{}
  const title=titleOf(chat?.title)||titleOf(route.game.groupTitle)||titleOf(route.chatTitle);
  if(!title)return params;
  let url=null;
  if(['group','supergroup'].includes(chat?.type)&&typeof chat.username==='string'&&/^[A-Za-z0-9_]{5,32}$/.test(chat.username))url='https://t.me/'+chat.username;
  else if(chat?.type==='supergroup'&&String(route.group).startsWith('-100')){
   const id=String(route.group).slice(4),mid=route.game.panel||route.game.pollMessage;
   if(/^\d+$/.test(id)&&Number.isSafeInteger(mid)&&mid>0)url='https://t.me/c/'+id+'/'+mid;
  }
  const first=params.text.split('\n')[0],rest=params.text.slice(first.length);
  const storedTitle=titleOf(route.game.groupTitle);
  // Recognize only our own header formats, never text supplied by an individual member.
  const prefix=['🎄 ','🔔 Тайный Санта · ','Группа: '].find(p=>first===p+title||(storedTitle&&first===p+storedTitle));
  if(!url)return {...params,text:prefix?prefix+title+rest:'Группа: '+title+'\n\n'+params.text};
  const esc=v=>String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const anchor='<a href="'+esc(url)+'">'+esc(title)+'</a>';
  const text=prefix?esc(prefix)+anchor+esc(rest):'Группа: '+anchor+'\n\n'+esc(params.text);
  return {...params,text,parse_mode:'HTML',link_preview_options:{is_disabled:true}};
 }
 // Only an authenticated callback from our own private inline menu can be edited.
 const NAV=new Set(["menu","wish","editwish","skipwish","pvz","editpvz","addr","addrcancel","addrconfirm","pvzreq","pvzchange","repaddr","repconfirm","repcancel","select","groups","groupsmore","assignment","ordered","reminders","leave","leaveconfirm","leaveback","thanks","thanksgroup","thanksnamed"]);
 async function navigationEdit(q,params,route=null){
  const m=q?.message,uid=q?.from?.id,action=String(q?.data||"").split(":")[0];
  if(!NAV.has(action)||!validUser(uid)||q.from.is_bot||params?.chat_id!==uid||m?.chat?.type!=="private"||m.chat.id!==uid||!Number.isSafeInteger(m.message_id)||m.message_id<=0||!m.from?.is_bot||!Number.isSafeInteger(m.from.id)||!Array.isArray(m.reply_markup?.inline_keyboard)||!m.reply_markup.inline_keyboard.some(row=>Array.isArray(row)&&row.some(b=>b.callback_data===q.data))||typeof params.text!=="string"||params.reply_markup&&!Array.isArray(params.reply_markup.inline_keyboard))return null;
  try{const me=await api.getMe();if(me?.id!==m.from.id)return null;if(route&&!await isMember(route.group,uid))return null;}catch{return null;}
  const edit={chat_id:uid,message_id:m.message_id,text:params.text,reply_markup:params.reply_markup||keyboard([]),link_preview_options:{is_disabled:true},...(params.parse_mode?{parse_mode:params.parse_mode}:{})};
  try{await api.editMessageText(edit);return {message_id:m.message_id};}
  catch(e){if(/message is not modified/i.test(String(e?.message||"")))return {message_id:m.message_id};return null;}
 }
 function scopedApi(route,q=null){
  const gid=route.game?.id;let navigationUsed=false;
  return new Proxy(api,{get(target,prop){
   const f=target[prop];
   if(typeof f!=="function")return f;
   if(prop!=="sendMessage"&&prop!=="copyMessage")return f.bind(target);
   return async params=>{
    const enriched=prop==="sendMessage"?await privateGroupContext(route,params):params;
    let result=null;
    if(prop==="sendMessage"&&!navigationUsed&&q?.from?.id===params?.chat_id){navigationUsed=true;result=await navigationEdit(q,enriched,route);}
    if(!result)result=await f.call(target,enriched);
    if(gid&&validUser(params?.chat_id)&&Number.isInteger(result?.message_id)){
     try{await kv.set("santa:reply:"+params.chat_id+":"+result.message_id,gid,{ttl:604800});}catch{}
    }
    return result;
   };
  }});
 }
 function make(route,actor,title,q=null){
  const existing=route.game;
  const organizer=existing&&existing.phase!=="finished"?existing.owner:actor||existing?.owner||0;
  return makeBot({api:scopedApi(route,q),kv:scopedKV(route,titleOf(title)||existing?.groupTitle),enqueue,owner:organizer,random});
 }
 async function forGroup(chat,actor){
  const group=chat.id;
  const scope=await groupState(group);return {...scope,group,chatTitle:titleOf(chat.title),actor};
 }
 function emptyBot(uid){
  return makeBot({api,kv:{get:async()=>null,set:async()=>{},delete:async()=>{},compareAndSwap:async()=>({ok:false})},enqueue,owner:uid,random});
 }
 async function userRoutes(uid,limit=20,cursor=null){
  const page=await kv.list({prefix:"santa:user:"+uid+":",limit,cursor});
  const found=[];const seen=new Set();
  for(const key of page.keys||[]){
   const id=await get(key);const r=await byGame(id);
   if(r?.game?.members?.[uid]&&!r.game.cancelled&&!seen.has(id)&&await isMember(r.group,uid)){seen.add(id);found.push(r);}
  }
  // Existing rev11 game has no per-user index yet. Read and expose only own membership.
  if(!cursor){const old=await legacy();if(old?.members?.[uid]&&!old.cancelled&&!seen.has(old.id)&&await isMember(old.group,uid)){found.push({key:LEGACY,game:old,group:old.group});}}
  return {found,cursor:page.cursor||null};
 }
 async function installHelpKeyboard(uid,announce=true){
  const k="santa:helpKeyboard:"+uid;
  try{const old=await get(k);if(old?.version===4)return;if(!(await kv.compareAndSwap(k,old,{installed:true,version:4})).ok)return;if(announce)await api.sendMessage({chat_id:uid,text:"Команды доступны в нижнем меню.",reply_markup:helpKeyboard()});}catch{/* /help always reoffers the keyboard; no automatic retry */}
 }
 async function help(uid){await installHelpKeyboard(uid,false);return api.sendMessage({chat_id:uid,text:HELP+"\n\n"+pickupGuide+"\n\nКарта Ozon: https://www.ozon.ru/geo/\nСправка WB: https://www.wildberries.ru/services/voprosy-i-otvety\n\nВернуться в личное меню: /menu.",link_preview_options:{is_disabled:true},reply_markup:helpKeyboard()});}
 async function listGames(uid,more=false,q=null){
  let cursor=null;
  if(more)cursor=await get("santa:groupsCursor:"+uid);
  const page=await userRoutes(uid,20,cursor);
  const rows=[];
  for(const route of page.found){
   rows.push([{text:"🎄 "+await label(route),callback_data:"select:"+route.game.id}]);
  }
  if(page.cursor){
   await kv.set("santa:groupsCursor:"+uid,page.cursor,{ttl:600});
   rows.push([{text:"Дальше ›",callback_data:"groupsmore"}]);
  }else await kv.delete("santa:groupsCursor:"+uid);
  const params=rows.length?{chat_id:uid,text:"🎅 Твои игры. Выбери нужную группу:",reply_markup:keyboard(rows)}:{chat_id:uid,text:NO_PARTICIPATION};
  return await navigationEdit(q,params)||api.sendMessage(params);
 }
 async function registeredMenu(uid,m,q=null){
  const context=await get("santa:context:"+uid),current=await byGame(context?.game);
  if(current?.game?.members?.[uid]&&!current.game.cancelled&&await isMember(current.group,uid)){await remember(uid,current);return make(current,uid,await label(current),q).message(m);}
  const page=await userRoutes(uid,20);
  if(page.found.length===1&&!page.cursor){const r=page.found[0];await remember(uid,r);return make(r,uid,await label(r),q).message(m);}
  return listGames(uid,false,q);
 }
 async function activeRoute(uid,m=null){
  if(Number.isInteger(m?.reply_to_message?.message_id)){
   const id=await get("santa:reply:"+uid+":"+m.reply_to_message.message_id);
   const fromReply=await byGame(id);
   if(fromReply&&(fromReply.game.members[uid]||await isMember(fromReply.group,uid)))return fromReply;
  }
  const context=await get("santa:context:"+uid);
  const current=await byGame(context?.game);
  if(current&&(current.game.members[uid]||await isMember(current.group,uid)))return current;
  // Do not lose legacy in-progress registration dialogues after update.
  const old=await legacy();
  if(old){
   if(old.members[uid])return {key:LEGACY,game:old,group:old.group};
   const pending=await get("santa:join:"+uid);
   if(pending?.game===old.id&&await isMember(old.group,uid))return {key:LEGACY,game:old,group:old.group};
  }
  const {found}=await userRoutes(uid,20);
  return found.length===1?found[0]:null;
 }
 async function message(m){
  if(!m?.chat)return;
  if(groupChat(m.chat)){
   if(m.chat.type==='supergroup'&&validGroup(m.migrate_from_chat_id)&&m.migrate_from_chat_id!==m.chat.id){
    if(!validUser(m.from?.id)||m.from.is_bot)return;
    const old=await groupState(m.migrate_from_chat_id);if(old.game&&old.game.phase!=='finished'){await kv.add('santa:migration-block:'+m.chat.id,{source:m.migrate_from_chat_id});return;}
    const route=await forGroup(m.chat,m.from.id);if(route.game)return;
    return make(route,m.from.id,m.chat.title).ensurePoll(m.chat.id,m.from);
   }
   if(!m.pinned_message&&!Array.isArray(m.new_chat_members)&&!m.left_chat_member&&!["/santa","/start","/close","/status","/help","/del"].includes(command(m.text)))return;
   const route=await forGroup(m.chat,m.from?.id);
   return make(route,m.from?.id,m.chat.title).message(m);
  }
  const u=m.from;if(m.chat.type!=="private"||!validUser(u?.id)||u.is_bot||m.chat.id!==u.id)return;
  const uid=u.id,raw=String(m.text||"").trim();
  if(raw==="🔄 Новый код"||raw==="❌ Отменить участие"){
   await installHelpKeyboard(uid,false);return api.sendMessage({chat_id:uid,text:"Кнопки нижнего меню обновлены. Открой «Моё меню» для действий в игре.",reply_markup:helpKeyboard()});
  }
  const shortcut=raw==="🎁 Кому дарю"?"/mine":commands.get(raw);if(shortcut)m={...m,text:shortcut};const c=command(m.text);
  if(c==="/help")return help(uid);
  if(["/start","/menu","/groups"].includes(c))await installHelpKeyboard(uid);
  if(c==="/groups")return listGames(uid);
  if(["/menu","/mine","/newcode","/cancel"].includes(c))return registeredMenu(uid,m);
  const arg=c==="/start"?(m.text||"").trim().split(/\s+/)[1]:null;
  if(arg?.startsWith("menu_")){
   const route=await byGame(arg.slice(5));
   if(!route?.game?.members?.[uid]||route.game.cancelled||!["drawn","finished"].includes(route.game.phase)||!await isMember(route.group,uid))return api.sendMessage({chat_id:uid,text:NO_PARTICIPATION});
   await remember(uid,route);return make(route,uid,await label(route)).message({...m,text:"/menu"});
  }
  if(arg?.startsWith("santa_")){
   const route=await byGame(arg.slice(6));
   if(!route||!await isMember(route.group,uid))return api.sendMessage({chat_id:uid,text:"Приглашение недоступно. Нажми актуальную кнопку в своей группе."});
   await remember(uid,route);
   return make(route,uid,await label(route)).message(m);
  }
  if(c==="/start"&&!arg){
   const page=await userRoutes(uid,20);
   if(page.found.length>1||page.cursor)return listGames(uid);
   if(page.found.length===1){
    const r=page.found[0];await remember(uid,r);return make(r,uid,await label(r)).message(m);
   }
  }
  const route=await activeRoute(uid,m);
  if(route){
   await remember(uid,route);
   return make(route,uid,await label(route)).message(m);
  }
  if(c==="/start"||c==="/help")return emptyBot(uid).message({...m,text:"/start"});
  if(["/menu","/mine","/newcode"].includes(c))return listGames(uid);
 }
 async function callback(q){
  const u=q?.from,chat=q?.message?.chat;
  if(!validUser(u?.id)||u.is_bot||!chat)return;
  const [action,id]=String(q.data||"").split(":");
  if(groupChat(chat)){
   const route=await forGroup(chat,u.id);
   return make(route,u.id,chat.title).callback(q);
  }
  if(chat.type!=="private"||chat.id!==u.id)return;
  if(action==="groups"||action==="groupsmore"){try{await api.answerCallbackQuery({callback_query_id:q.id,text:"Твои игры"});}catch{}return listGames(u.id,action==="groupsmore",q);}
  const route=await byGame(id);
  if(action==="menu"&&(!route?.game?.members?.[u.id]||route.game.cancelled||!await isMember(route.group,u.id))){try{await api.answerCallbackQuery({callback_query_id:q.id,text:"Меню"});}catch{}return registeredMenu(u.id,{chat,from:u,text:"/menu"},q);}
  if(!route||(!route.game.members[u.id]&&!await isMember(route.group,u.id))){
   try{await api.answerCallbackQuery({callback_query_id:q.id,text:"Игра недоступна"});}catch{}return;
  }
  if(action==="select"){
   if(!route.game.members[u.id]){try{await api.answerCallbackQuery({callback_query_id:q.id,text:"Ты не участвуешь в этой игре"});}catch{}return;}
   await remember(u.id,route);
   try{await api.answerCallbackQuery({callback_query_id:q.id,text:"Игра выбрана"});}catch{}
   return make(route,u.id,await label(route),q).message({chat,from:u,text:"/menu"});
  }
  await remember(u.id,route);
  return make(route,u.id,await label(route),q).callback(q);
 }
 async function chatMember(m){if(!groupChat(m?.chat))return;const route=await forGroup(m.chat,m.from?.id);if(!route.game)return;return make(route,route.game.owner,m.chat.title).chatMember(m);}
 async function membership(m){
  if(!groupChat(m?.chat)||!validUser(m.from?.id))return;
  if(await get("santa:migration-block:"+m.chat.id))return;
  const route=await forGroup(m.chat,m.from.id);
  return make(route,m.from.id,m.chat.title).membership(m);
 }
 async function scopedTask(name,input){
  const r=await byGame(input?.game);
  if(!r)return;
  return make(r,r.game.owner,r.game.groupTitle)[name](input);
 }
 async function cleanService(input={}){
  if(!validGroup(input.group))return;
  const scope=await groupState(input.group);
  const r={...scope,group:input.group};
  return make(r,r.game?.owner||0,r.game?.groupTitle).cleanService(input);
 }
 async function reminderTick(input={}){
  if(input.game)return scopedTask("reminderTick",input);
  const old=await legacy();
  if(old)await make({key:LEGACY,game:old,group:old.group},old.owner,old.groupTitle).reminderTick({});
  await enqueue("reminderScan",{});
 }
 async function reminderScan({cursor=null}={}){
  const page=await kv.list({prefix:PREFIX,limit:1,cursor});
  for(const key of page.keys||[]){
   const g=await get(key);
   if(g?.phase==="drawn"||g?.phase==="finished")await enqueue("reminderTick",{game:g.id});
  }
  if(page.cursor)await enqueue("reminderScan",{cursor:page.cursor});
 }
 return {message,callback,membership,chatMember,notifyDraw:i=>scopedTask("notifyDraw",i),syncPanel:i=>scopedTask("syncPanel",i),autoDraw:i=>scopedTask("autoDraw",i),syncVote:i=>scopedTask("syncVote",i),cleanService,reminderTick,reminderScan};
}
