import {pickupGuide,addressRows,parsePickupAddress,pickupMarketplace,pickupAddressText} from "./pickupHelp.js";
import {createVoting} from "./voting.js";
import {createExperience,homeKey,ordered,progressText,canChangePickup,pendingPickup,ownGiver,codeSendMode,codeAction} from "./experience.js";
import {MAX_MEMBERS,OWNER_ID,nameOf,pickupLink,marketplaceForLink,shuffledCycle,display,participant,freshGame} from "./game.js";
const KEY="santa:game";
const clone=x=>JSON.parse(JSON.stringify(x));
const idOf=x=>String(x);
const button=(text,callback_data)=>({text,callback_data});
const keyboard=(...rows)=>({inline_keyboard:rows});
const commandOf=t=>(t||"").trim().split(/\s+/)[0].split("@")[0].toLowerCase();
const isGroup=m=>m.chat.type==="group"||m.chat.type==="supergroup";
const GROUP_COMMANDS=["/santa","/start","/close","/status","/help","/del"];
export function makeBot({api,kv,enqueue,random=Math.random,owner=OWNER_ID}) {
  const get=()=>kv.get(KEY,{consistent:true});
  async function mutate(fn) {
    for(let i=0;i<5;i++){
      const before=await get();
      const after=fn(before===null?null:clone(before));
      if(!after) return null;
      after.revision=(before?.revision||0)+1;
      const r=await kv.compareAndSwap(KEY,before,after);
      if(r.ok) return after;
    }
    throw Error("concurrent update");
  }
  async function say(chat_id,text,reply_markup) {
    return api.sendMessage({chat_id,text,...(reply_markup?{reply_markup}:{}),link_preview_options:{is_disabled:true}});
  }
  async function isMember(group,uid,admin=false) {
    try{
      const m=await api.getChatMember({chat_id:group,user_id:uid});
      return admin?["creator","administrator"].includes(m.status):["creator","administrator","member"].includes(m.status)||(m.status==="restricted"&&m.is_member===true);
    }catch{return false;}
  }
  const adminReady=m=>m?.status==="administrator"&&m.can_delete_messages!==false&&m.can_pin_messages!==false;
  async function botReady(group){
    try{const me=await api.getMe();return adminReady(await api.getChatMember({chat_id:group,user_id:me.id}));}catch{return false;}
  }
  async function askAdmin(group){
    const key="santa:adminNotice:"+group;
    if(await kv.get(key,{consistent:true}))return null;
    const notice=await say(group,"🎄 Привет! Я Тайный Санта.\n\n🎁 Помогу вам выбрать бюджет, провести анонимную жеребьёвку, обменяться подарками через Ozon и Wildberries и получать напоминания.\n\n🎅 Чтобы начать игру, назначьте меня администратором с правами закрепления и удаления сообщений. Тогда голосование откроется автоматически.");
    if(Number.isInteger(notice?.message_id))await kv.set(key,{group,mid:notice.message_id},{ttl:86400});
    return notice;
  }
  async function clearAdminNotice(group){
    const g=await get();
    const protectedIds=g?.group===group?[g.panel,g.pollMessage]:[];
    const keys=["santa:adminNotice:"+group,"santa:pendingStart:"+group];
    // Service receipts intentionally survive temporary lack of permission.
    if(typeof kv.list==="function")try{
      const page=await kv.list({prefix:"santa:cleanup:"+group+":",limit:100});
      for(const key of page.keys||[])keys.push(key);
    }catch{}
    for(const key of keys){
      const item=await kv.get(key,{consistent:true});
      if(item?.group!==group||!Number.isInteger(item.mid)||protectedIds.includes(item.mid))continue;
      try{await api.deleteMessage({chat_id:group,message_id:item.mid});await kv.delete(key);}
      catch(e){if(e?.code===400&&String(e?.description||"").toLowerCase().includes("message to delete not found"))await kv.delete(key);}
    }
  }
  async function joinButton(g) {
    const me=await api.getMe();
    return keyboard([{text:"🎅 Стать Тайным Сантой",url:"https://t.me/"+me.username+"?start=santa_"+g.id}]);
  }
  async function welcome(group){return voting.welcome(group);}
  async function menuButton(g){try{const me=await api.getMe();if(typeof me?.username==="string"&&/^[A-Za-z0-9_]{5,32}$/.test(me.username))return keyboard([{text:"🏠 Моё меню",url:"https://t.me/"+me.username+"?start=menu_"+g.id}]);}catch{}return keyboard();}
  async function panelData(g) {
    let n=Object.keys(g.members).length;
    let verified=true;if(g.phase==="open"){n=0;const members=Object.values(g.members);for(let i=0;i<members.length;i+=6)await Promise.all(members.slice(i,i+6).map(async p=>{try{const x=await api.getChatMember({chat_id:g.group,user_id:p.id});if(!x.user?.is_bot&&(["member","administrator","creator"].includes(x.status)||x.status==="restricted"&&x.is_member===true))n++;}catch{verified=false;}}));}
    let count=verified?String(n):"— (проверка недоступна)";
    try{const total=await api.getChatMemberCount({chat_id:g.group}); if(verified&&Number.isInteger(total)&&total>=1)count=n+"/"+Math.max(n,total-1);}catch{}
    if(g.cancelled)return {text:"🎄 Тайный Санта\n\nНабор сброшен. Для новой игры выбери бюджет.",reply_markup:keyboard()};
    if(g.phase==="open")return {text:"🎄 Тайный Санта\n\nБюджет подарка: "+g.budget+" ₽ (ориентир).\nЖеребьёвка анонимная: только ты узнаешь, кому даришь.\n\nНажми кнопку, открой бота и пришли ссылку на свой ПВЗ Ozon или Wildberries.\nУчастников: "+count,reply_markup:await joinButton(g)};
    return {text:"🎄 Тайный Санта\n\nБюджет подарка: "+g.budget+" ₽.\n"+(g.phase==="finished"?"🎉 Все подарки получены!":(g.autoDraw?"🎁 Все участники зарегистрировались. Жеребьёвка завершена автоматически.":"🎁 Жеребьёвка завершена.")+" Каждый участник получит назначение в личку.")+"\n\n"+progressText(g),reply_markup:await menuButton(g)};
  }
  async function groupPanel(g,existingMessage=null) {
    // When a picker starts a game the greeting becomes the registration panel.
    // The existing group ID is immutable. No attempt to find or delete unrelated messages.
    const current=await get();
    if(!current||current.id!==g.id||current.phase!=="open")return null;
    if(current.panel){await syncPanel({game:g.id});if(current.oldPollMessage)await voting.cleanupPoll(current);return {message_id:current.panel};}
    // CAS claim prevents two concurrent launch commands creating multiple panels.
    const claimed=await mutate(x=>{
      if(x?.id!==g.id||x.phase!=="open"||x.panel||x.panelClaim)return null;
      x.panelClaim=Date.now();return x;
    });
    if(!claimed)return null;
    let result=null,mid=existingMessage;
    try{
      const data=await panelData(claimed);
      if(mid){await api.editMessageText({chat_id:g.group,message_id:mid,...data,link_preview_options:{is_disabled:true}});result={message_id:mid};}
      else {result=await say(g.group,data.text,data.reply_markup);mid=result.message_id;}
      if(!Number.isInteger(mid))throw Error("missing panel message");
      await mutate(x=>{if(x?.id!==g.id||x.panel)return null;x.panel=mid;delete x.panelClaim;return x;});
      try{await api.pinChatMessage({chat_id:g.group,message_id:mid,disable_notification:true});}catch{}
      await syncPanel({game:g.id}); if(current.oldPollMessage)await voting.cleanupPoll(current);
      return result;
    }catch{
      // Do not retry an uncertain send automatically. Organizer may explicitly retry later.
      await mutate(x=>{if(x?.id!==g.id||x.panel)return null;delete x.panelClaim;return x;});
      throw Error("panel delivery not confirmed");
    }
  }
  const positiveMessage=x=>Number.isSafeInteger(x)&&x>0;
  async function finishDrawCleanup(g){
    const r=g.drawPanel;if(r?.state!=="pinned"||r.cleanup!=="pending"||g.panel!==r.newPanel)return;
    try{const chat=await api.getChat({chat_id:g.group});if(chat?.pinned_message?.message_id!==r.newPanel)return;}catch{return;}
    const claim=await mutate(x=>{const p=x?.drawPanel;if(x?.id!==g.id||x.panel!==r.newPanel||p?.state!=="pinned"||p.cleanup!=="pending")return null;p.cleanup="attempted";return x;});
    if(!claim)return;const old=r.oldPanel;let result="not_needed";
    if(positiveMessage(old)&&old!==r.newPanel){
      let unpinned=false;try{unpinned=await api.unpinChatMessage({chat_id:g.group,message_id:old})===true;}catch{}
      try{const deleted=await api.deleteMessage({chat_id:g.group,message_id:old});result=deleted===true?"deleted":unpinned?"unpinned_only":"unknown";}
      catch(e){const detail=String(e?.description||e?.message||"");result=/message to delete not found/i.test(detail)?"not_found":unpinned?"unpinned_only":"unknown";}
    }
    await mutate(x=>{const p=x?.drawPanel;if(x?.id!==g.id||x.panel!==r.newPanel||p?.cleanup!=="attempted")return null;p.cleanup=result;return x;});
  }
  async function ensureDrawPanel(g){
    let r=g.drawPanel;if(!r||g.phase!=="drawn")return;
    if(r.state==="ready"){
      if(r.requireOldPin){let exact=false;try{const me=await api.getMe(),chat=await api.getChat({chat_id:g.group});exact=g.panel===r.oldPanel&&chat?.pinned_message?.message_id===r.oldPanel&&chat.pinned_message.from?.id===me.id;}catch{}if(!exact){await mutate(x=>{if(x?.id!==g.id||x.drawPanel?.state!=="ready"||!x.drawPanel.requireOldPin)return null;x.drawPanel.state="blocked";return x;});return;}}
      const body=await panelData(g);if(!body.reply_markup.inline_keyboard.length)return;
      const claim=await mutate(x=>{if(x?.id!==g.id||x.phase!=="drawn"||x.drawPanel?.state!=="ready")return null;x.drawPanel.state="sending";return x;});
      if(!claim)return;
      let mid;try{const result=await say(g.group,body.text,body.reply_markup);mid=result?.message_id;}catch{}
      if(!positiveMessage(mid)||mid===claim.drawPanel.oldPanel){await mutate(x=>{if(x?.id!==g.id||x.drawPanel?.state!=="sending")return null;x.drawPanel.state="unknown";return x;});return;}
      const sent=await mutate(x=>{if(x?.id!==g.id||x.drawPanel?.state!=="sending")return null;x.drawPanel.state="sent";x.drawPanel.newPanel=mid;return x;});
      if(!sent)return;r=sent.drawPanel;g=sent;
    }
    if(r.state==="sent"&&positiveMessage(r.newPanel)){
      // The exact known message may be pinned again safely; never send another panel.
      let verified=false;try{const chat=await api.getChat({chat_id:g.group});verified=chat?.pinned_message?.message_id===r.newPanel;}catch{}
      if(!verified){try{await api.pinChatMessage({chat_id:g.group,message_id:r.newPanel,disable_notification:true});}catch{}try{const chat=await api.getChat({chat_id:g.group});verified=chat?.pinned_message?.message_id===r.newPanel;}catch{}}
      if(!verified)return;
      const saved=await mutate(x=>{const p=x?.drawPanel;if(x?.id!==g.id||x.phase!=="drawn"||p?.state!=="sent"||p.newPanel!==r.newPanel||((x.panel??null)!==r.oldPanel))return null;x.panel=r.newPanel;p.state="pinned";p.cleanup="pending";return x;});
      if(!saved)return;g=saved;r=saved.drawPanel;
    }
    if(r.state==="pinned")await finishDrawCleanup(g);
  }
  async function syncPanel({game,attempt=0}) {
    let g=await get();
    if(!g||g.id!==game)return;
    if(g.phase==="drawn"&&g.drawPanel){await ensureDrawPanel(g);g=await get();if(!g||g.id!==game)return;}
    if(!g.panel)return;
    const data=await panelData(g);
    try{await api.editMessageText({chat_id:g.group,message_id:g.panel,...data,link_preview_options:{is_disabled:true}});}
    catch(e){
      if(!String(e?.description||"").toLowerCase().includes("message is not modified")){
        const wait=e?.parameters?.retry_after;
        if(attempt<5&&Number.isInteger(wait)&&wait>0&&wait<=86400)try{await enqueue("syncPanel",{game,attempt:attempt+1},{delay:wait});}catch{}
      }
    }
    const now=await get();
    // If a concurrent registration finished while editing, converge to the newest state.
    if(now?.id===g.id&&now.revision!==g.revision&&attempt<5)try{await enqueue("syncPanel",{game,attempt:attempt+1},{delay:2});}catch{}
  }
  async function mine(g,uid) {
    if(!g||g.phase!=="drawn"||!g.members[uid])return say(uid,"Жеребьёвка ещё не завершена или ты не участвуешь.");
    const p=g.members[g.links[uid]];
    if(!p) return say(uid,"Получатель не найден. Обратись к организатору.");
    let text=(g.groupTitle?"🎄 "+g.groupTitle+"\n\n":"")+"🎁 Твой получатель: "+display(p)+"\nПВЗ "+(pickupMarketplace(p)||marketplaceForLink(p.link)||"маркетплейса")+": "+(pickupAddressText(p)||p.link)+"\nБюджет: "+g.budget+" ₽.";
    const mode=codeSendMode(g,uid);if(g.received?.[g.links[uid]])text+="\n\n✅ Подарок получен.";else if(g.sent?.[uid])text+="\n\n✅ Код получения уже передан."+(mode?" Получатель просит новый код. Проверь действующий код и отправь его через бота.":"");else{text+="\n\nЗакажи и оплати подарок на этот ПВЗ. Когда заказ готов к выдаче, нажми кнопку и пришли только штрихкод/QR-код или код получения именно этого подарка. Не пересылай общий код, если он позволяет получить другие твои заказы.";if(pickupAddressText(p))text+="\n\nПеред заказом найди и сверь публичный адрес ПВЗ в приложении выбранной площадки. Бот адрес не проверял.";}
    if(p.wish)text+="\n\n💭 Пожелания: "+p.wish;const rows=[];if(!ordered(g,uid))rows.push([button("🛍 Подарок заказан","ordered:"+g.id)]);if(canChangePickup(g,uid)){const r=g.pvzChanges?.[uid];if(r?.status==="pending")text+="\n\nЗапрос другого ПВЗ отправлен. Дождись ответа перед заказом.";else rows.push([button("📍 Запросить другой ПВЗ","pvzreq:"+g.id+":"+(r?.seq||0))]);}const gift=codeAction(g,uid);if(gift)rows.push([gift]);rows.push([homeKey(g)]);await say(uid,text,keyboard(...rows));
    await mutate(x=>{if(x?.id!==g.id||x.phase!=="drawn")return null;x.notified[uid]=true;return x;});
  }
  async function roster(g) {
    const members=Object.values(g.members); let count=String(members.length);try{const total=await api.getChatMemberCount({chat_id:g.group});if(Number.isInteger(total)&&total>=1)count=members.length+"/"+Math.max(members.length,total-1);}catch{}
    return "👥 Регистрация: "+count+"\n"+(members.length?members.map((p,i)=>(i+1)+". "+display(p)).join("\n"):"Пока никого.")+"\n\nОрганизатор: "+(g.members[g.owner]?"участвует":"ещё не зарегистрировался")+(g.phase==="drawn"?"\n"+progressText(g):"");
  }
  async function publishGroupPanel(g) { return groupPanel(g); }
  async function startJoin(g,u) {
    if(!g||g.phase!=="open")return say(u.id,"Набор завершён. Если ты зарегистрирован, используй /mine.");
    if(!await isMember(g.group,u.id))return say(u.id,"Участвовать могут только участники группы. Попроси администратора проверить доступ бота.");
    const member=g.members[u.id];
    if(member){await kv.set("santa:join:"+u.id,{game:g.id,step:"link",editingPickup:true,prior:pickupIdentity(member)},{ttl:1800});return say(u.id,"📍 Укажи новый ПВЗ. Прежний сохранится до подтверждения.\n\n"+pickupGuide,keyboard(...addressRows(g),[homeKey(g)]));}
    await kv.set("santa:join:"+u.id,{game:g.id},{ttl:1800});
    return say(u.id,"🎄 Привет, "+nameOf(u)+"!\nБюджет: "+g.budget+" ₽.\n\nШаг 1. Выбери пункт выдачи Ozon или Wildberries.\n\n"+pickupGuide+"\n\nШаг 2. При желании добавь пожелание к подарку.",keyboard(...addressRows(g),[button("🎁 Добавить пожелание","wish:"+g.id)]));
  }
  const pickupIdentity=p=>p?JSON.stringify([p.link??null,p.delivery??null]):null;
  async function savePickup(g,u,pending,link,delivery=null){
    if((delivery||pending.editingPickup)&&JSON.stringify(await kv.get("santa:join:"+u.id,{consistent:true}))!==JSON.stringify(pending))return say(u.id,"Шаг изменился. Открой регистрацию снова.");
      let newJoin=false; const saved=await mutate(x=>{
        if(!x||x.id!==g.id||x.phase!=="open"||(!x.members[u.id]&&Object.keys(x.members).length>=MAX_MEMBERS))return null;
        if((delivery||pending.editingPickup)&&pickupIdentity(x.members[u.id])!==pending.prior)return null;if(pending.editingPickup&&!x.members[u.id])return null;newJoin=!x.members[u.id];const oldWish=x.members[u.id]?.wish; x.members[u.id]=participant(u,link);if(delivery){delete x.members[u.id].link;x.members[u.id].delivery=delivery;}const wish=pending.wish??oldWish;if(wish)x.members[u.id].wish=wish;return x;
      });
      if(!saved)return say(u.id,"Набор завершён или достигнут лимит участников.");
      if(delivery||pending.editingPickup)await kv.compareAndSwap("santa:join:"+u.id,pending,{game:g.id,step:"saved"},{ttl:1});else await kv.delete("santa:join:"+u.id); await syncPanel({game:g.id}); if(newJoin)try{await say(g.group,"🎅 Новый Тайный Санта зарегистрирован! Участников: "+Object.keys(saved.members).length+".");}catch{}
      const result=await say(u.id,"✅ Ты в игре! ПВЗ сохранён. Когда зарегистрируются все, жеребьёвка запустится автоматически. До неё можно изменить ПВЗ или отменить регистрацию.",keyboard([homeKey(saved)])); await maybeAutoDraw(saved); return result;
  }
  async function groupMessage(m,g) {
    if(!m.from||m.from.is_bot)return;
    const c=commandOf(m.text);
    if(!GROUP_COMMANDS.includes(c))return;
    if(c==="/help")return say(m.chat.id,"🎅 /santa — голосование за бюджет\n/santa 1500 — добавить вариант бюджета\n/close — закончить набор и разыграть\n/status — ход игры\n/del — сбросить игру (организатор)");
    if(c==="/status"){
      if(!await isMember(m.chat.id,m.from.id))return;
      if(!g||g.group!==m.chat.id||g.cancelled)return say(m.chat.id,"Активной игры нет.");if(g.phase==="voting"){const d=await voting.data(g);return say(m.chat.id,d.text);}
      return say(m.chat.id,await roster(g));
    }
    if(m.from.id!==owner||!await isMember(m.chat.id,m.from.id,true)){ if(c==="/start"&&g?.group===m.chat.id&&g.phase!=="finished"&&await isMember(m.chat.id,m.from.id,true)&&await botReady(m.chat.id)){await clearAdminNotice(m.chat.id);return;} return say(m.chat.id,"Управлять игрой может организатор (администратор группы).");}
    if(c==="/santa"||c==="/start"){ if(!await botReady(m.chat.id))return askAdmin(m.chat.id); await clearAdminNotice(m.chat.id);
      const parts=c==="/start"?["/santa"]:m.text.trim().split(/\s+/);
      const custom=parts.length===2?Number(parts[1]):null;
      if(parts.length>2||(parts.length===2&&(!/^\d+$/.test(parts[1])||!Number.isInteger(custom)||custom<1||custom>100000)))return say(m.chat.id,"Используйте /santa или /santa 1500 (целая сумма от 1 до 100000 ₽).");
      if(g&&g.phase!=="finished"){
        if(g.group!==m.chat.id)return say(m.chat.id,"У бота уже есть активная игра в другой группе.");
        if(g.phase==="drawn")return say(m.chat.id,"Жеребьёвка уже состоялась. Назначения сохранены. /status");if(g.phase==="voting"){if(custom===null)return voting.publish(g);const added=await voting.addOption(g,m.from.id,custom);if(added.status==="limit")return say(m.chat.id,"Достигнут лимит вариантов бюджета (12).");if(added.status==="closed")return say(m.chat.id,"Голосование уже завершено. /status");return added.panel;}
        if(custom!==null)return say(m.chat.id,"Варианты бюджета добавляются только во время голосования.");
        return publishGroupPanel(g,m);
      }
      const result=await voting.start(m.chat.id,m.from.id,custom);
      if(!result)return say(m.chat.id,"Голосование уже начато. /status");
      return result;
    }
    if(!g||g.group!==m.chat.id)return say(m.chat.id,"Сначала /santa.");
    if(c==="/del"){
      if(g.cancelled||g.phase==="finished")return say(m.chat.id,"Активной игры нет.");
      if(Object.keys(g.codeSending||{}).length)return say(m.chat.id,"Идёт передача кода. Дождись завершения перед сбросом.");
      const warning=g.phase==="drawn"?"\n⚠️ Жеребьёвка уже состоялась. Передано кодов: "+Object.keys(g.sent).length+", получено подарков: "+Object.keys(g.received).length+". Сброс не отменяет заказы или уже переданные коды.":"";
      return say(m.chat.id,(g.phase==="voting"?"Сбросить голосование за бюджет?":"Сбросить набор и всех "+Object.keys(g.members).length+" участников?")+warning+"\nСтарые назначения и кнопки перестанут действовать.",keyboard([button("🗑 Подтвердить сброс","reset:"+g.id+":"+g.revision),button("Отмена","resetcancel:"+g.id)]));
    }
    if(g.phase==="voting")return say(m.chat.id,"Сначала завершите голосование за бюджет.");if(g.phase!=="open")return say(m.chat.id,"Набор уже завершён. Жеребьёвка не повторяется.\n"+await roster(g));
    if(!g.members[g.owner])return say(m.chat.id,"Организатор тоже участвует: нажми кнопку регистрации и укажи свой ПВЗ.");
    if(Object.keys(g.members).length<3)return say(m.chat.id,"Для жеребьёвки нужно минимум 3 участника.");
    return say(m.chat.id,"Завершить набор и провести жеребьёвку для "+Object.keys(g.members).length+" участников? Повторно перерисовать пары нельзя.",keyboard([button("🎲 Закрыть набор и разыграть","draw:"+g.id+":"+g.revision)]));
  }
  async function commitDraw(g,automatic=false) {
    return mutate(x=>{
      if(x?.id!==g.id||x.phase!=="open"||x.revision!==g.revision||!x.members[x.owner]||Object.keys(x.members).length<3)return null;
      x.links=shuffledCycle(Object.values(x.members).map(p=>p.id),random);x.phase="drawn";x.autoDraw=automatic;x.drawPanel={state:"ready",oldPanel:x.panel??null};return x;
    });
  }
  async function afterDraw(actual) {
    try{await enqueue("notifyDraw",{game:actual.id,cursor:0});}catch{/* /mine remains available */}
    await syncPanel({game:actual.id});
  }
  async function fullCount(g) {
    if(!g||g.phase!=="open"||!g.members[g.owner])return false;
    const n=Object.keys(g.members).length;
    if(n<3)return false;
    try{const total=await api.getChatMemberCount({chat_id:g.group});return Number.isInteger(total)&&total===n+1;}catch{return false;}
  }
  async function autoDraw({game}) {
    const g=await get();
    if(g?.id!==game)return;if(g.phase==="drawn"&&g.drawPanel){await syncPanel({game:g.id});return;}if(!await fullCount(g))return;
    // Count includes the bot. Every registered person must still be a group member.
    // Other bots or unavailable membership checks make automatic draw fail closed.
    if(!await isMember(g.group,g.owner,true))return;
    for(const p of Object.values(g.members)){if(!await isMember(g.group,p.id))return;}
    if(!await fullCount(g))return;
    const actual=await commitDraw(g,true);
    if(actual)await afterDraw(actual);
  }
  async function maybeAutoDraw(g) {
    if(await fullCount(g))try{await enqueue("autoDraw",{game:g.id});}catch{/* manual /close remains available */}
  }
  async function requestNewCode(g,uid) {
    if(!g||g.phase!=="drawn"||!g.members[uid])return "Сейчас нет активного подарка.";
    const giver=Number(Object.keys(g.links).find(k=>String(g.links[k])===String(uid)));
    if(!giver||giver===uid||!g.members[giver]||!g.sent[giver])return "Код получения ещё не доставлен.";
    if(g.received[uid])return "Получение подарка уже подтверждено.";
    if(!await isMember(g.group,uid)||!await isMember(g.group,giver))return "Нет доступа к игре.";
    const now=Date.now();
    const requested=await mutate(x=>{
      if(x?.id!==g.id||x.phase!=="drawn"||x.links[giver]!==uid||!x.sent[giver]||x.received[uid]||x.codeSending?.[giver])return null;
      const previous=x.codeRequests?.[uid];
      if(previous&&(previous.fulfilled===false||now-previous.at<120000))return null;
      x.codeRequests=x.codeRequests||{};x.codeRequests[uid]={at:now,fulfilled:false};return x;
    });
    if(!requested)return "Запрос уже отправлен недавно или игра изменилась. Подожди немного.";
    try{
      await say(giver,"🔄 Получатель твоего подарка просит новый код получения. Вероятно, предыдущий устарел. Открой заказ, проверь действующий код и отправь его через бота.",keyboard([button("🔄 Отправить новый код","code:"+g.id+":"+requested.codeRequests[uid].at)]));
    }catch{
      return "Не удалось подтвердить отправку запроса. Попробуй через 2 минуты.";
    }
    return "✅ Запрос отправлен твоему Тайному Санте. Как только он пришлёт новый код, бот передаст его тебе.";
  }
  const replaceKey=uid=>"santa:replace:"+uid;
  const replacementRows=(g,r)=>keyboard([button("🔵 Адрес ПВЗ Ozon","repaddr:"+g.id+":"+r.seq+"-oz"),button("🟣 Адрес ПВЗ Wildberries","repaddr:"+g.id+":"+r.seq+"-wb")],[button("Отмена","repcancel:"+g.id+":"+r.seq)]);
  async function changePickupAction(g,u,action,arg,reply){
    const uid=u.id;if(!await isMember(g.group,uid)){await reply("Нет доступа");return;}
    if(g.phase!=="drawn"){await reply("Недоступно");return;}
    if(action==="pvzreq"){
      const recipient=g.links?.[uid],previous=g.pvzChanges?.[uid];
      if(!canChangePickup(g,uid)||previous?.status==="pending"||String(previous?.seq||0)!==arg||!await isMember(g.group,recipient)){await reply("Запрос недоступен или уже создан");return;}
      const saved=await mutate(x=>{const old=x?.pvzChanges?.[uid];if(x?.id!==g.id||x.links?.[uid]!==recipient||!canChangePickup(x,uid)||old?.status==="pending"||String(old?.seq||0)!==arg||(old?.seq||0)>=1000)return null;x.pvzChanges=x.pvzChanges||{};x.pvzChanges[uid]={seq:(old?.seq||0)+1,recipient,status:"pending"};return x;});
      if(!saved){await reply("Запрос недоступен или уже создан");return;}
      const r=saved.pvzChanges[uid];let delivered=true;try{await say(recipient,"🎅 Твой Тайный Санта не может найти выбранный ПВЗ. Пожалуйста, укажи другой публичный пункт выдачи. Старый адрес останется до подтверждения.",keyboard([button("📍 Указать другой ПВЗ","pvzchange:"+g.id+":"+r.seq)],[button("Оставить прежний ПВЗ","repcancel:"+g.id+":"+r.seq)]));}catch{delivered=false;}
      await reply(delivered?"Запрос отправлен":"Запрос сохранён; доставка не подтверждена");return mine(await get(),uid);
    }
    const giver=ownGiver(g,uid),r=pendingPickup(g,uid);
    if(!r||!await isMember(g.group,giver)){await reply("Запрос уже неактуален");return;}
    const [seq,detail]=String(arg||"").split("-");if(String(r.seq)!==seq){await reply("Запрос устарел");return;}
    const key=replaceKey(uid),p=await kv.get(key,{consistent:true});
    if(action==="pvzchange"){
      if(detail){await reply("Запрос устарел");return;}
      const next={game:g.id,seq:r.seq,step:"link"};
      if(!(await kv.compareAndSwap(key,p,next,{ttl:1800})).ok){await reply("Шаг изменился");return;}
      await reply("Другой ПВЗ");return say(uid,"Пришли официальную ссылку на другой ПВЗ или выбери площадку и отправь публичный адрес обычным текстом. Старый ПВЗ действует до подтверждения.\n\n"+pickupGuide,replacementRows(g,r));
    }
    if(action==="repcancel"){
      if(detail){await reply("Запрос устарел");return;}
      const saved=await mutate(x=>{const q=pendingPickup(x,uid);if(x?.id!==g.id||!q||q.seq!==r.seq||ownGiver(x,uid)!==giver)return null;x.pvzChanges[giver].status="cancelled";return x;});
      if(!saved){await reply("Запрос уже неактуален");return;}
      if(p?.game===g.id&&p.seq===r.seq)await kv.compareAndSwap(key,p,{game:g.id,seq:r.seq,step:"done"},{ttl:1});
      await reply("Прежний ПВЗ сохранён");return experience.personalMenu(saved,uid);
    }
    if(p?.game!==g.id||p.seq!==r.seq){await reply("Открой запрос заново");return;}
    if(action==="repaddr"){
      if(!["wb","oz"].includes(detail)||p.step==="claimed"){await reply("Недоступно");return;}
      if(!(await kv.compareAndSwap(key,p,{game:g.id,seq:r.seq,step:"address",marketplace:detail==="wb"?"Wildberries":"Ozon"},{ttl:1800})).ok){await reply("Шаг изменился");return;}
      await reply("Адрес ПВЗ");return say(uid,"Вставь публичный адрес ПВЗ обычным текстом. Не домашний адрес, не телефон, не код.",keyboard([button("Отмена","repcancel:"+g.id+":"+r.seq)]));
    }
    if(action!=="repconfirm"||p.step!=="confirm"||String(p.mid)!==detail||(!p.link&&!p.delivery)){await reply("Подтверждение устарело");return;}
    if(p.link&&!pickupLink(p.link)||p.delivery&&(!["Ozon","Wildberries"].includes(p.delivery.marketplace)||!parsePickupAddress(p.delivery.address))){await reply("ПВЗ недоступен");return;}
    const claim={...p,step:"claimed"};if(!(await kv.compareAndSwap(key,p,claim,{ttl:1800})).ok){await reply("Уже обработано");return;}
    const saved=await mutate(x=>{const q=pendingPickup(x,uid);if(x?.id!==g.id||!q||q.seq!==r.seq||ownGiver(x,uid)!==giver||pickupIdentity(x.members[uid])!==p.prior)return null;const m=x.members[uid];delete m.link;delete m.delivery;if(p.link)m.link=p.link;else m.delivery=p.delivery;x.pvzChanges[giver].status="completed";return x;});
    await kv.compareAndSwap(key,claim,{game:g.id,seq:r.seq,step:"done"},{ttl:1});
    if(!saved){await reply("ПВЗ уже нельзя изменить");return say(uid,"Прежний ПВЗ сохранён. Запрос устарел или подарок уже заказан.",keyboard([homeKey(g)]));}
    let deliveryConfirmed=true;try{await say(giver,"📍 Получатель подтвердил другой ПВЗ. Открой назначение и проверь новый пункт перед заказом.",keyboard([button("👤 Кому дарю","assignment:"+g.id)]));}catch{deliveryConfirmed=false;}
    await reply("ПВЗ изменён");return say(uid,"✅ Новый ПВЗ сохранён."+(deliveryConfirmed?" Тайный Санта уведомлён.":" Доставка уведомления не подтверждена; Санта увидит новый ПВЗ в назначении."),keyboard([homeKey(g)]));
  }
  async function changePickupInput(g,u,m){
    const key=replaceKey(u.id),p=await kv.get(key,{consistent:true});if(p?.game!==g.id||!["link","address","confirm","claimed"].includes(p.step))return false;
    const r=pendingPickup(g,u.id),giver=ownGiver(g,u.id);if(!r||r.seq!==p.seq||!await isMember(g.group,u.id)||!await isMember(g.group,giver)){await kv.compareAndSwap(key,p,{game:g.id,seq:p.seq,step:"done"},{ttl:1});await say(u.id,"Запрос ПВЗ уже неактуален.");return true;}
    if(p.step==="confirm"||p.step==="claimed"){await say(u.id,"Подтверди или отмени новый ПВЗ в сообщении выше.");return true;}
    const link=p.step==="link"?pickupLink(m.text):null,address=p.step==="address"?parsePickupAddress(m.text):null;
    if(!link&&!address){await say(u.id,p.step==="link"?"Пришли ссылку на ПВЗ Ozon/Wildberries или выбери площадку.":"Нужен публичный адрес ПВЗ обычным текстом.",replacementRows(g,r));return true;}
    if(!Number.isSafeInteger(m.message_id)||m.message_id<=0)return true;
    const next={game:g.id,seq:r.seq,step:"confirm",mid:m.message_id,prior:pickupIdentity(g.members[u.id]),...(link?{link}:{delivery:{marketplace:p.marketplace,address}})};
    if(!(await kv.compareAndSwap(key,p,next,{ttl:1800})).ok)return true;
    await say(u.id,"Проверь новый ПВЗ: "+(link||p.marketplace+"\n"+address)+"\nПодтверди, что это публичный пункт выдачи, а не домашний адрес. Бот ПВЗ не проверял.",keyboard([button("✅ Подтвердить ПВЗ","repconfirm:"+g.id+":"+r.seq+"-"+m.message_id)],[button("Отмена","repcancel:"+g.id+":"+r.seq)]));return true;
  }
  async function callback(q) {
    const u=q.from;if(!u||u.is_bot)return;
    const reply=async text=>{try{await api.answerCallbackQuery({callback_query_id:q.id,text});}catch{}};
    const [action,gameId,arg]=String(q.data||"").split(":");
    const g=await get();
    if(await voting.handle(q,g,action,gameId,arg,reply))return;
    if(!g||g.id!==gameId){await reply("Игра уже неактуальна");return;}
    if(["pvzreq","pvzchange","repaddr","repconfirm","repcancel"].includes(action)){if(q.message?.chat?.type!=="private"||q.message.chat.id!==u.id){await reply("Нет доступа");return;}return changePickupAction(g,u,action,arg,reply);}
    if(["addr","addrconfirm","addrcancel"].includes(action)){
      if(q.message?.chat?.type!=="private"||q.message.chat.id!==u.id||g.phase!=="open"||!await isMember(g.group,u.id)){await reply("Нет доступа");return;}
      const k="santa:join:"+u.id,p=await kv.get(k,{consistent:true});
      if(p?.game!==g.id){await reply("Начни регистрацию или смену ПВЗ заново.");return;}
      if(action==="addr"){
       if(!["wb","oz"].includes(arg)||![undefined,"link","address","addressConfirm"].includes(p.step)){await reply("Действие недоступно");return;}
       const next={game:g.id,step:"address",marketplace:arg==="wb"?"Wildberries":"Ozon",...(p.editingPickup?{editingPickup:true,prior:p.prior}:{}),...(typeof p.wish==="string"?{wish:p.wish}:{})};
       if(!(await kv.compareAndSwap(k,p,next,{ttl:1800})).ok){await reply("Шаг изменился");return;}
       await reply("Вставь адрес ПВЗ");return say(u.id,"Вставь публичный адрес ПВЗ "+next.marketplace+" обычным текстом, как он указан в приложении. Не домашний адрес, не телефон, не код.",p.editingPickup?keyboard([homeKey(g)]):undefined);
      }
      if(p.step!=="addressConfirm"||String(p.mid)!==arg){await reply("Подтверждение устарело");return;}
      if(action==="addrcancel"){
       await kv.compareAndSwap(k,p,{game:g.id,step:"link",...(p.editingPickup?{editingPickup:true,prior:p.prior}:{}),...(typeof p.wish==="string"?{wish:p.wish}:{})},{ttl:1800});await reply("Отменено");return say(u.id,pickupGuide,keyboard(...addressRows(g),...(p.editingPickup?[[homeKey(g)]]:[])));
      }
      if(p.link?(!p.editingPickup||!pickupLink(p.link)):(!parsePickupAddress(p.address)||!["Ozon","Wildberries"].includes(p.marketplace))){await reply("ПВЗ недоступен");return;}
      const claimed={...p,step:"claimed"};if(!(await kv.compareAndSwap(k,p,claimed,{ttl:1800})).ok){await reply("Уже обработано");return;}
      await reply("Сохраняю ПВЗ");return p.link?savePickup(g,u,claimed,p.link):savePickup(g,u,claimed,null,{marketplace:p.marketplace,address:p.address});
    }
    if(action==="reset"||action==="resetcancel"){
      if(q.message?.chat?.id!==g.group||u.id!==g.owner||u.id!==owner||!await isMember(g.group,u.id,true)){await reply("Только организатор");return;}
      if(action==="resetcancel"){await reply("Отменено");try{await api.deleteMessage({chat_id:g.group,message_id:q.message.message_id});}catch{}return;}
      if(g.phase==="finished"||String(g.revision)!==arg){await reply("Игра изменилась. Повтори /del");return;}
      const done=await mutate(x=>{
        if(x?.id!==g.id||x.phase==="finished"||String(x.revision)!==arg||Object.keys(x.codeSending||{}).length)return null;
        x.phase="finished";x.cancelled=true;x.members={};x.links={};x.notified={};x.sent={};x.received={};delete x.codeSending;delete x.codeRequests;delete x.pvzChanges;delete x.ordered;delete x.thanks;delete x.thanksGroup;delete x.thankTo;delete x.thankUntil;delete x.reminders;delete x.reminderMuted;delete x.panelClaim;delete x.votes;delete x.options;delete x.pollClaim;return x;
      });
      if(!done){await reply("Состояние изменилось. Повтори /del");return;}
      await reply("Набор сброшен");
      if(done.panel){await syncPanel({game:g.id});try{await api.unpinChatMessage({chat_id:g.group,message_id:done.panel});}catch{}} if(done.pollMessage)await voting.cleanupPoll(done,"pollMessage");
      try{await api.deleteMessage({chat_id:g.group,message_id:q.message.message_id});}catch{}
      return voting.start(g.group,u.id);
    }
    if(action==="draw"){
      if(q.message?.chat?.id!==g.group||u.id!==g.owner||u.id!==owner||!await isMember(g.group,u.id,true)){await reply("Только организатор");return;}
      if(g.phase!=="open"){await reply("Жеребьёвка уже состоялась");if(g.phase==="drawn"&&g.drawPanel)await syncPanel({game:g.id});return;} if(String(g.revision)!==arg){await reply("Список изменился. Повтори /close");return;}
      const actual=await commitDraw(g,false);
      if(!actual){await reply("Набор изменился или уже завершён");return;}
      await reply("Готово!");try{await api.deleteMessage({chat_id:g.group,message_id:q.message.message_id});}catch{}
      return afterDraw(actual);
    }
    if(q.message?.chat?.type==="private"&&q.message.chat.id===u.id&&await experience.privateAction(g,u,action,reply,arg))return;
    if(q.message?.chat?.type!=="private"||q.message.chat.id!==u.id||g.phase!=="drawn"||!g.members[u.id]){await reply("Недоступно");return;}
    if(action==="newcode"){const result=await requestNewCode(g,u.id);await reply(result);return;}
    if(action==="code"){
      const mode=codeSendMode(g,u.id);if(!mode||(mode==="first"?!!arg:arg!==mode)||!await isMember(g.group,u.id)||!await isMember(g.group,g.links[u.id])){await reply("Отправка недоступна. Открой актуальное меню.");return;}
      const pendingReplace=await kv.get(replaceKey(u.id),{consistent:true});if(pendingReplace?.game===g.id)await kv.compareAndSwap(replaceKey(u.id),pendingReplace,{game:g.id,seq:pendingReplace.seq,step:"done"},{ttl:1});
      await kv.set("santa:code:"+u.id,{game:g.id,mode,receiver:g.links[u.id]},{ttl:1800});
      await reply("Готово");
      return say(u.id,(g.groupTitle?"🎄 "+g.groupTitle+"\n":"")+"Получатель: "+display(g.members[g.links[u.id]])+"\n\nПришли фото штрихкода или QR-кода "+(pickupMarketplace(g.members[g.links[u.id]])||marketplaceForLink(g.members[g.links[u.id]]?.link)||"маркетплейса")+" либо цифровой код выдачи. Только код получения подарка, не общий код для других заказов, не пароль, не код входа и не данные карты. Код может обновляться — при необходимости пришли новый. Перед передачей потребуется подтверждение.");
    }
    if(action==="received"){
      const giver=Object.keys(g.links).find(k=>String(g.links[k])===String(u.id));
      if(!giver||!g.sent[giver]){await reply("Код получения ещё не доставлен");return;}
      const updated=await mutate(x=>{if(x?.id!==g.id||x.phase!=="drawn"||x.received[u.id]||x.codeSending?.[giver])return null;x.received[u.id]=true;if(x.codeRequests?.[u.id])x.codeRequests[u.id].fulfilled=true;return x;});
      await reply(updated?"Получение отмечено":(await get())?.codeSending?.[giver]?"Код обновляется, повтори после доставки":"Уже отмечено");
      if(updated){try{await say(g.group,"🎁 "+display(updated.members[u.id])+" получил(а) подарок!");}catch{} if(updated.panel)await syncPanel({game:g.id});}
      if(updated&&Object.keys(updated.received).length===Object.keys(updated.members).length){
        await mutate(x=>{if(x?.id!==g.id||Object.keys(x.received).length!==Object.keys(x.members).length)return null;x.phase="finished";x.thankTo=Object.fromEntries(Object.entries(x.links).map(([giver,recipient])=>[recipient,Number(giver)]));x.thankUntil=Date.now()+86400000;for(const p of Object.values(x.members)){delete p.link;delete p.delivery;delete p.wish;}x.links={};delete x.codeRequests;delete x.pvzChanges;delete x.reminders;return x;});
        if(updated.panel)await syncPanel({game:g.id}); else await say(g.group,"🎉 Все подарки получены! Спасибо за игру.");
      }
      if(updated)try{await say(u.id,"🎁 Подарок получен! Хочешь поблагодарить своего Тайного Санту?",keyboard([button("💌 Поблагодарить Санту","thanks:"+g.id)],[button("💌 Спасибо в группу","thanksgroup:"+g.id)],[homeKey(g)]));}catch{}
      return;
    }
    if(action==="send"||action==="cancel"){
      const k="santa:draft:"+u.id;
      const draft=await kv.get(k,{consistent:true});
      if(!draft||draft.game!==g.id||String(draft.message)!==arg||draft.status!=="pending"){await reply("Запрос устарел или уже обработан");return;}
      const claimed={...draft,status:action==="send"?"sending":"cancelled"};
      if(!(await kv.compareAndSwap(k,draft,claimed,{ttl:600})).ok){await reply("Уже обрабатывается");return;}
      if(action==="cancel"){await reply("Отменено");return;}
      const receiver=g.links[u.id];
      if(!receiver||receiver===u.id||!g.members[receiver]||!await isMember(g.group,u.id)||!await isMember(g.group,receiver)){await reply("Получатель отсутствует");return;}
      const sending=await mutate(x=>{
        if(x?.id!==g.id||x.links?.[u.id]!==receiver||draft.receiver!==undefined&&draft.receiver!==receiver||codeSendMode(x,u.id)!==(draft.mode||"first"))return null;
        x.codeSending=x.codeSending||{};x.codeSending[u.id]=draft.message;return x;
      });
      if(!sending){await reply("Игра изменилась или предыдущая доставка ещё проверяется");return;}
      // No forward header; only the assigned recipient receives the original message.
      try{
        await api.copyMessage({chat_id:receiver,from_chat_id:u.id,message_id:draft.message,...(draft.photo?{caption:"🎁 Код получения подарка от "+"Тайного Санты"}:{})});
      }catch(e){if([400,403,429].includes(e?.code))await mutate(x=>{if(x?.id!==g.id||x.codeSending?.[u.id]!==draft.message)return null;delete x.codeSending[u.id];return x;});await reply("Доставка не подтверждена");return say(u.id,"Не удалось подтвердить доставку штрихкода. Проверь, что получатель запустил бота. Не отправляй код в группу. При необходимости нажми /mine и отправь новый код.");}
      await mutate(x=>{if(x?.id!==g.id||x.phase!=="drawn"||x.codeSending?.[u.id]!==draft.message)return null;x.sent[u.id]=true;x.ordered=x.ordered||{};x.ordered[u.id]=true;if(x.codeSending?.[u.id]===draft.message)delete x.codeSending[u.id];if(draft.mode!=="first"&&String(x.codeRequests?.[receiver]?.at)===draft.mode)x.codeRequests[receiver].fulfilled=true;return x;});
      await reply("Штрихкод отправлен"); if(g.panel)await syncPanel({game:g.id});
      try{await say(receiver,"🎁 Код получения подарка доставлен. Покажи действующий код на ПВЗ.\n⏳ Код может обновиться в течение суток. Если устарел, запроси новый у Тайного Санты.\nКогда заберёшь подарок, отметь получение.",keyboard([button("🔄 Запросить новый код","newcode:"+g.id)],[button("✅ Подарок получен","received:"+g.id)],[homeKey(g)]));}catch{}
      return say(u.id,"✅ Код передан твоему получателю. В группу он не публикуется.");
    }
    await reply("Неизвестная команда");
  }
  async function scheduleCleanup(group,mid,seconds) {
    if(!Number.isInteger(group)||!Number.isInteger(mid)||mid<=0)return;
    const k="santa:cleanup:"+group+":"+mid;
    try{await kv.set(k,{group,mid},{ttl:172800});await enqueue("cleanService",{group,mid},{delay:seconds});}catch{}
  }
  async function cleanService({group,mid}={}) {
    if(!Number.isInteger(group)||!Number.isInteger(mid)||mid<=0)return;
    const k="santa:cleanup:"+group+":"+mid;
    const receipt=await kv.get(k,{consistent:true});
    if(!receipt||receipt.group!==group||receipt.mid!==mid||receipt.claimed)return;
    if(!(await kv.compareAndSwap(k,receipt,{...receipt,claimed:true},{ttl:172800})).ok)return;
    const g=await get();
    if(g?.group===group&&[g.panel,g.pollMessage].includes(mid))return;
    try{await api.deleteMessage({chat_id:group,message_id:mid});await kv.delete(k);}catch(e){if(e?.code===400&&String(e?.description||"").toLowerCase().includes("message to delete not found"))await kv.delete(k);else await kv.set(k,{group,mid},{ttl:172800});}
  }
  async function message(m) {
    const u=m.from;
    if(isGroup(m)){
      if(m.pinned_message||Array.isArray(m.new_chat_members)||m.left_chat_member){
        const g=await get();
        if(g?.group===m.chat.id&&m.pinned_message&&[g.panel,g.pollMessage,g.oldPollMessage].includes(m.pinned_message.message_id)){
          try{await api.deleteMessage({chat_id:m.chat.id,message_id:m.message_id});}catch{}
        }else if(m.new_chat_members?.length===1&&u?.id===owner){
          try{const me=await api.getMe();if(m.new_chat_members[0].id===me.id)await api.deleteMessage({chat_id:m.chat.id,message_id:m.message_id});}catch{}
        }
        if(Array.isArray(m.new_chat_members)||m.left_chat_member)await rosterChanged(m.chat.id);
        return;
      }
      if(!u||u.is_bot)return;
      const cmd=commandOf(m.text);
      if(!GROUP_COMMANDS.includes(cmd))return;
      const target=(m.text||"").trim().split(/\s+/)[0].split("@")[1];
      if(target){const me=await api.getMe();if(target.toLowerCase()!==me.username.toLowerCase())return;} else if(cmd==="/start"&&(m.text||"").trim().split(/\s+/)[1]!=="santa")return;
      const g=await get();
      try{
        const result=await groupMessage(m,g);
        if(Number.isInteger(result?.message_id)){
          const now=await get();
          if(now?.group!==m.chat.id||![now.panel,now.pollMessage].includes(result.message_id))await scheduleCleanup(m.chat.id,result.message_id,["/close","/del"].includes(cmd)?300:120);
        }
        return result;
      }
      finally{try{await api.deleteMessage({chat_id:m.chat.id,message_id:m.message_id});}catch{if(cmd==="/start")try{await kv.set("santa:pendingStart:"+m.chat.id,{group:m.chat.id,mid:m.message_id},{ttl:86400});}catch{}}}
    }
    if(!u||u.is_bot)return;
    const g=await get();
    if(m.chat.type!=="private"||m.chat.id!==u.id)return;
    const c=commandOf(m.text);
    if(c==="/start"){
      const arg=(m.text||"").trim().split(/\s+/)[1];
      if(g&&arg==="santa_"+g.id&&g.phase==="open")return startJoin(g,u);
      if(g?.members[u.id]&&g.phase==="drawn")return experience.personalMenu(g,u.id);
      if(g?.members[u.id]&&["open","finished"].includes(g.phase))return experience.personalMenu(g,u.id);
      const intro="🎄 Привет! Я Тайный Санта.\n\n🎅 Организатор: добавь бота в группу, назначь администратором с правами закрепления и удаления сообщений. Голосование за бюджет подарка начнётся автоматически, без команд.\n\n🎁 Участник: нажми кнопку «Стать Тайным Сантой» в вашей группе, отправь ссылку на ПВЗ Ozon или Wildberries и дождись жеребьёвки. Кто подарит тебе подарок, останется тайной.";
      if(u.id===owner){const me=await api.getMe();return say(u.id,intro,keyboard([{text:"➕ Добавить бота в группу",url:"https://t.me/"+me.username+"?startgroup=santa&admin=delete_messages+pin_messages"}]));}
      return say(u.id,intro);
    }
    if(c==="/menu"){await experience.clearJoinDraft(g,u.id);return experience.personalMenu(g,u.id);}
    if(c==="/mine")return mine(g,u.id);
    if(c==="/newcode")return say(u.id,await requestNewCode(g,u.id));
    if(c==="/cancel")return experience.confirmCancel(g,u.id,m.message_id);
    if(await experience.privateInput(g,u,m))return;
    if(g?.phase==="open"){
      const pending=await kv.get("santa:join:"+u.id,{consistent:true});
      if(pending?.game!==g.id)return g.members[u.id]?experience.personalMenu(g,u.id):say(u.id,"Нажми кнопку регистрации в группе.");
      if(pending.step==="address"){
       if(!await isMember(g.group,u.id))return say(u.id,"Нет доступа к группе.");
       const address=parsePickupAddress(m.text);if(!address)return say(u.id,"Нужен публичный адрес ПВЗ обычным текстом. Без ссылок, телефона, кодов и личных данных.");
       if(!Number.isSafeInteger(m.message_id))return;
       const next={...pending,step:"addressConfirm",address,mid:m.message_id,prior:pending.editingPickup?pending.prior:pickupIdentity(g.members[u.id])};
       if(!(await kv.compareAndSwap("santa:join:"+u.id,pending,next,{ttl:1800})).ok)return;
       return say(u.id,"Проверь: "+next.marketplace+"\nПубличный адрес ПВЗ: "+address+"\nПодтверди, что это пункт выдачи, а не домашний адрес. Бот адрес не проверял.",keyboard([button("✅ Подтвердить ПВЗ","addrconfirm:"+g.id+":"+next.mid)],[button("Отмена","addrcancel:"+g.id+":"+next.mid)],...(pending.editingPickup?[[homeKey(g)]]:[])));
      }
      if(["wishDone","saved"].includes(pending.step))return experience.personalMenu(g,u.id);
      if(pending.step==="addressConfirm"||pending.step==="claimed")return say(u.id,"Подтверди или отмени адрес в сообщении выше.");
      const link=pickupLink(m.text);
      if(!link)return say(u.id,"Пришли HTTPS-ссылку на ПВЗ Ozon или Wildberries, либо выбери площадку ниже и отправь адрес обычным текстом.\n\n"+pickupGuide,keyboard(...addressRows(g),...(pending.editingPickup?[[homeKey(g)]]:[])));
      if(!await isMember(g.group,u.id))return say(u.id,"Нет доступа к группе.");
      if(pending.editingPickup){if(!Number.isSafeInteger(m.message_id)||m.message_id<=0)return;const next={...pending,step:"addressConfirm",link,mid:m.message_id};if(!(await kv.compareAndSwap("santa:join:"+u.id,pending,next,{ttl:1800})).ok)return;return say(u.id,"Проверь новый ПВЗ: "+link+"\nПрежний ПВЗ сохранится до подтверждения.",keyboard([button("✅ Подтвердить ПВЗ","addrconfirm:"+g.id+":"+next.mid)],[button("Отмена","addrcancel:"+g.id+":"+next.mid)],[homeKey(g)]));}
      return savePickup(g,u,pending,link);
    }
    if(g?.phase==="drawn"&&g.members[u.id]){
      if(await changePickupInput(g,u,m))return;
      const pending=await kv.get("santa:code:"+u.id,{consistent:true});
      if(pending?.game!==g.id)return mine(g,u.id);
      const mode=codeSendMode(g,u.id);if(!mode||mode!==(pending.mode||"first")||pending.receiver!==undefined&&pending.receiver!==g.links[u.id]){await kv.compareAndSwap("santa:code:"+u.id,pending,{game:g.id,closed:true},{ttl:1});return say(u.id,"Отправка недоступна. Открой актуальное меню.");}
      const photo=Array.isArray(m.photo)&&m.photo.length>0;
      const code=typeof m.text==="string"&&/^[0-9][0-9 -]{2,38}[0-9]$/.test(m.text.trim());
      if(!photo&&!code)return say(u.id,"Нужно прислать фото штрихкода/QR-кода или цифровой код выдачи.");
      if(photo&&m.caption)return say(u.id,"Пришли фото без подписи, чтобы не раскрыть лишние данные.");
      const draft={game:g.id,message:m.message_id,photo,status:"pending",mode,receiver:g.links[u.id]};
      await kv.set("santa:draft:"+u.id,draft,{ttl:600});
      return say(u.id,(g.groupTitle?"🎄 "+g.groupTitle+"\n":"")+"Передать код получателю: "+display(g.members[g.links[u.id]])+"? Убедись, что он относится именно к этому подарку и не содержит лишних данных.",keyboard([button("✅ Передать","send:"+g.id+":"+m.message_id),button("Отмена","cancel:"+g.id+":"+m.message_id)]));
    }
  }
  async function rosterChanged(group){const g=await get();if(!g||g.group!==group||g.cancelled)return;if(g.phase==="voting")return voting.membershipChanged(g);if(g.phase==="open"&&g.panel)return syncPanel({game:g.id});}
  async function chatMember(m){if(!m?.chat||!["group","supergroup"].includes(m.chat.type))return;const present=x=>["creator","administrator","member"].includes(x?.status)||x?.status==="restricted"&&x.is_member===true;if(present(m.old_chat_member)===present(m.new_chat_member))return;return rosterChanged(m.chat.id);}
  async function ensurePoll(group,actor,allowFinished=false){
    if(!actor||actor.is_bot||!Number.isSafeInteger(actor.id)||!await isMember(group,actor.id,true))return;
    if(!await botReady(group))return;await clearAdminNotice(group);const g=await get();if(g&&(!allowFinished||g.phase!=="finished"))return;
    if(actor.id!==owner)return;return voting.start(group,owner);
  }
  async function membership(m) {
    if(!m.from||!["group","supergroup"].includes(m.chat.type))return;
    if(m.new_chat_member?.status==="member"&&["left","kicked"].includes(m.old_chat_member?.status))return askAdmin(m.chat.id);
    if(m.new_chat_member?.status==="administrator"&&!adminReady(m.new_chat_member))return askAdmin(m.chat.id);
    if(adminReady(m.new_chat_member)){
      // A migration/reasserted admin update may already have admin rights in old status.
      // Recover only an empty game; a finished game starts only on actual readiness transition.
      return ensurePoll(m.chat.id,m.from,!adminReady(m.old_chat_member));
    }
  }
  async function notifyDraw({game,cursor=0}) {
    const g=await get();
    if(!g||g.id!==game||g.phase!=="drawn")return;
    const ids=Object.keys(g.members).sort((a,b)=>Number(a)-Number(b));
    if(!Number.isInteger(cursor)||cursor<0||cursor>=ids.length)return;
    const uid=Number(ids[cursor]);
    if(!g.notified[uid]){
      try{await mine(g,uid);}catch(e){
        const wait=e?.parameters?.retry_after;
        if(Number.isInteger(wait)&&wait>0&&wait<=86400){await enqueue("notifyDraw",{game,cursor},{delay:wait});return;}
      }
    }
    if(cursor+1<ids.length)await enqueue("notifyDraw",{game,cursor:cursor+1},{delay:1});
  }
  const voting=createVoting({api,kv,enqueue,get,mutate,say,isMember,groupPanel,botReady,askAdmin,owner,random}); const experience=createExperience({api,kv,enqueue,get,mutate,say,syncPanel,startJoin,mine,isMember}); return {message,callback,membership,ensurePoll,chatMember,notifyDraw,syncPanel,autoDraw,reminderTick:experience.reminderTick,syncVote:voting.syncVote,cleanService};
}
