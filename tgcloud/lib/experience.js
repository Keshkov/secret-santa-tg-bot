import {pickupGuide,addressRows,pickupMarketplace,pickupAddressText} from "./pickupHelp.js";
import {marketplaceForLink,display} from "./game.js";
const button=(text,callback_data)=>({text,callback_data});
const keyboard=(...rows)=>({inline_keyboard:rows});
export const NO_PARTICIPATION="Ты пока не участвуешь. Нажми кнопку «🎅 Стать Тайным Сантой» в группе.";
export const homeKey=g=>button("🏠 Моё меню","menu:"+g.id); const gamesKey=()=>button("🎄 Другие игры","groups");
export const ownGiver=(g,uid)=>Number(Object.keys(g?.links||{}).find(k=>String(g.links[k])===String(uid)))||null;
export const ordered=(g,uid)=>!!(g.ordered?.[uid]||g.sent?.[uid]);
export function codeSendMode(g,uid){const r=g?.links?.[uid];if(g?.phase!=="drawn"||!g.members?.[uid]||!r||r===uid||!g.members?.[r]||g.received?.[r]||g.codeSending?.[uid])return null;if(!g.sent?.[uid])return "first";const request=g.codeRequests?.[r];return request?.fulfilled===false&&Number.isSafeInteger(request.at)&&request.at>0?String(request.at):null;}
export function codeAction(g,uid){const mode=codeSendMode(g,uid);return mode?button(mode==="first"?"🎁 Отправить подарок":"🔄 Отправить новый код","code:"+g.id+(mode==="first"?"":":"+mode)):null;}
export const canChangePickup=(g,giver)=>g?.phase==="drawn"&&!!g.members[giver]&&!!g.members[g.links?.[giver]]&&g.links[giver]!==giver&&!ordered(g,giver)&&!g.codeSending?.[giver]&&!g.received?.[g.links[giver]];
export const pendingPickup=(g,uid)=>{const giver=ownGiver(g,uid),r=g?.pvzChanges?.[giver];return giver&&canChangePickup(g,giver)&&r?.recipient===uid&&r.status==="pending"?r:null;};
export function progressText(g){
  const ids=Object.keys(g.members);
  return "👥 Участники: "+ids.length+"\n🛍 Заказали: "+ids.filter(id=>ordered(g,id)).length+"/"+ids.length+"\n📦 Коды доставлены: "+Object.keys(g.sent).length+"/"+ids.length+"\n🎁 Подарки получены: "+Object.keys(g.received).length+"/"+ids.length;
}
export function thanksGiver(g,uid){
  if(!g||!g.received?.[uid])return null;
  if(g.phase==="drawn")return ownGiver(g,uid);
  if(g.phase==="finished"&&!g.cancelled&&g.thankUntil>Date.now())return g.thankTo?.[uid]||null;
  return null;
}
export function createExperience({api,kv,enqueue,get,mutate,say,syncPanel,startJoin,mine,isMember}) {
  async function clearJoinDraft(g,uid){
    if(!g||g.phase!=="open")return;
    const key="santa:join:"+uid,p=await kv.get(key,{consistent:true});
    if(p?.game===g.id&&p.step!=="claimed")await kv.compareAndSwap(key,p,{game:g.id,step:"wishDone"},{ttl:1});
  }
  async function personalMenu(g,uid) {
    if(!g||!g.members[uid])return say(uid,NO_PARTICIPATION);
    if(g.phase==="open")return say(uid,(g.groupTitle?"🎄 "+g.groupTitle+"\n\n":"")+"🎄 Ты в игре! Бюджет: "+g.budget+" ₽.\nНабор продолжается.",keyboard(
      [button("📍 Мой ПВЗ","pvz:"+g.id),button("✍️ Пожелания","wish:"+g.id)],
      [button("Отменить участие","leave:"+g.id)],[gamesKey()]));
    if(g.phase==="finished"){
      if(g.cancelled)return say(uid,"Игра сброшена. Нажми кнопку нового набора в группе.");
      const rows=[];if(thanksGiver(g,uid)&&!g.thanks?.[uid])rows.push([button("💌 Поблагодарить Санту","thanks:"+g.id)]);if(g.received[uid]&&!g.thanksGroup?.[uid])rows.push([button("💌 Спасибо в группу","thanksgroup:"+g.id)]);
      return say(uid,"🎉 Игра завершена! Спасибо за участие.",keyboard(...rows,[gamesKey()]));
    }
    const giver=ownGiver(g,uid);
    const rows=[[button("📍 Мой ПВЗ","pvz:"+g.id),button("✍️ Пожелания","wish:"+g.id)]];
    const request=pendingPickup(g,uid);if(request)rows.push([button("📍 Санта просит другой ПВЗ","pvzchange:"+g.id+":"+request.seq)]);
    rows.push([button("👤 Кому дарю","assignment:"+g.id)]);
    if(!ordered(g,uid))rows.push([button("🛍 Подарок заказан","ordered:"+g.id)]);
    const sendGift=codeAction(g,uid);if(sendGift)rows.push([sendGift]);
    if(giver&&g.sent[giver]&&!g.received[uid])rows.push([button("🔄 Запросить новый код","newcode:"+g.id),button("✅ Подарок получен","received:"+g.id)]);
    if(g.received[uid]&&!g.thanks?.[uid])rows.push([button("💌 Поблагодарить Санту","thanks:"+g.id)]);if(g.received[uid]&&!g.thanksGroup?.[uid])rows.push([button("💌 Спасибо в группу","thanksgroup:"+g.id)]);
    rows.push([button(g.reminderMuted?.[uid]?"🔔 Включить напоминания":"🔕 Выключить напоминания","reminders:"+g.id)],[gamesKey()]);
    return say(uid,(g.groupTitle?"🎄 "+g.groupTitle+"\n\n":"🎄 Твой Тайный Санта\n\n")+"Бюджет: "+g.budget+" ₽.\nТвой подарок: "+(g.sent[uid]?"код передан":ordered(g,uid)?"заказан":"ещё не заказан")+"\nТвой входящий подарок: "+(g.received[uid]?"получен":giver&&g.sent[giver]?"код получения доставлен":"ждём Санту"),keyboard(...rows));
  }
  async function cancelMember(g,uid,expected=null) {
    const cancelled=await mutate(x=>{if(x?.id!==g.id||x.phase!=="open"||!x.members[uid]||(expected!==null&&String(x.revision)!==expected))return null;delete x.members[uid];return x;});
    if(!cancelled)return say(uid,"Набор уже завершён или ты не участвовал.");
    await clearJoinDraft(cancelled,uid);await syncPanel({game:g.id});
    return say(uid,"Участие отменено. До жеребьёвки можно записаться заново.");
  }
  async function confirmCancel(g,uid,mid){
    if(!g||!g.members[uid])return say(uid,NO_PARTICIPATION);
    if(g.phase!=="open")return say(uid,"Отменить участие после жеребьёвки нельзя.",keyboard([homeKey(g)]));
    if(!await isMember(g.group,uid))return say(uid,"Нет доступа к группе.");
    if(!Number.isSafeInteger(mid)||mid<=0)return say(uid,"Повтори /cancel.");
    const token=g.revision+"-"+mid,key="santa:leave:"+uid,old=await kv.get(key,{consistent:true});
    if(!(await kv.compareAndSwap(key,old,{game:g.id,rev:g.revision,token},{ttl:300})).ok)return say(uid,"Шаг изменился. Повтори /cancel.");
    return say(uid,"Отменить участие в этой игре? До жеребьёвки можно записаться заново.",keyboard([button("✅ Подтвердить отмену","leaveconfirm:"+g.id+":"+token)],[button("Остаться в игре","leaveback:"+g.id+":"+token)]));
  }
  async function markOrdered(g,uid) {
    const saved=await mutate(x=>{if(x?.id!==g.id||x.phase!=="drawn"||!x.members[uid]||ordered(x,uid))return null;x.ordered=x.ordered||{};x.ordered[uid]=true;return x;});
    if(saved)await syncPanel({game:g.id});
    return saved?"Подарок отмечен как заказанный.":"Подарок уже отмечен или игра завершена.";
  }
  async function privateAction(g,u,action,reply,arg) {
    const uid=u.id;
    if(action==="menu"){
      await reply("Меню");await clearJoinDraft(g,uid);await kv.delete("santa:thanks:"+uid);
      await personalMenu(g,uid);return true;
    }
    if(action==="wish"&&g.members[uid]&&["open","drawn"].includes(g.phase)){
      if(!await isMember(g.group,uid)){await reply("Нет доступа");return true;}
      await reply("Пожелания");const rows=[];if(g.phase==="open")rows.push([button("Изменить пожелание","editwish:"+g.id)]);rows.push([homeKey(g)]);
      await say(uid,"💭 Твоё пожелание: "+(g.members[uid].wish||"не указано"),keyboard(...rows));return true;
    }
    if((action==="editwish"&&g.members[uid]||action==="wish"&&!g.members[uid])&&g.phase==="open"){

      const pending=await kv.get("santa:join:"+uid,{consistent:true});
      if(!g.members[uid]&&pending?.game!==g.id){await reply("Начни регистрацию в группе");return true;}
      if(!await isMember(g.group,uid)){await reply("Нет доступа");return true;}
      await kv.set("santa:join:"+uid,{game:g.id,step:"wish",editing:!!g.members[uid]},{ttl:1800});
      await reply("Пожелания");
      await say(uid,"✍️ Напиши пожелания к подарку (до 300 символов). Не указывай домашний адрес или личные данные. Если пожеланий нет, нажми «Пропустить».",keyboard([button("Пропустить","skipwish:"+g.id)],...(g.members[uid]?[[homeKey(g)]]:[])));return true;
    }
    if(action==="skipwish"&&g.phase==="open"){
      const pending=await kv.get("santa:join:"+uid,{consistent:true});
      if(!await isMember(g.group,uid)){await reply("Нет доступа");return true;}
      const registered=!!g.members[uid];
      if(pending?.game!==g.id||pending.step!=="wish"){
        // A registered participant may safely return from an already closed/expired wish prompt.
        // Never clear a different current pending operation or the stored wish.
        if(registered){await reply("В меню");await personalMenu(g,uid);return true;}
        await reply("Неактуально");return true;
      }
      if(registered){
        if(!(await kv.compareAndSwap("santa:join:"+uid,pending,{game:g.id,step:"wishDone"},{ttl:1})).ok){await reply("В меню");await personalMenu(await get(),uid);return true;}
        await reply("Пожелание без изменений");await personalMenu(await get(),uid);return true;
      }
      if(pending.editing){await reply("Набор изменился");return true;}
      if(!(await kv.compareAndSwap("santa:join:"+uid,pending,{game:g.id,step:"link",wish:""},{ttl:1800})).ok){await reply("Шаг изменился");return true;}
      await reply("Готово");await say(uid,pickupGuide,keyboard(...addressRows(g)));return true;
    }
    if(action==="pvz"&&g.members[uid]&&g.phase!=="finished"){await reply("Твой ПВЗ");const rows=[];if(g.phase==="open")rows.push([button("Изменить ПВЗ","editpvz:"+g.id)]);const r=pendingPickup(g,uid);if(r)rows.push([button("📍 Указать другой ПВЗ","pvzchange:"+g.id+":"+r.seq)]);rows.push([homeKey(g)]);await say(uid,"📍 "+(pickupMarketplace(g.members[uid])||marketplaceForLink(g.members[uid].link)||"ПВЗ")+": "+(pickupAddressText(g.members[uid])||g.members[uid].link),keyboard(...rows));return true;}
    if(action==="editpvz"&&g.phase==="open"&&g.members[uid]){await reply("Укажи новый ПВЗ");await startJoin(g,u);return true;}
    if(action==="leave"&&g.phase==="open"&&g.members[uid]){await reply("Отмена участия");await cancelMember(g,uid);return true;}
    if(action==="leaveback"||action==="leaveconfirm"){
      const key="santa:leave:"+uid,p=await kv.get(key,{consistent:true});
      if(p?.game!==g.id||p.token!==arg||g.phase!=="open"||!g.members[uid]||!await isMember(g.group,uid)){await reply("Подтверждение устарело");return true;}
      if(!(await kv.compareAndSwap(key,p,{game:g.id,closed:true},{ttl:1})).ok){await reply("Подтверждение устарело");return true;}
      if(action==="leaveback"){await reply("Остаёшься в игре");await personalMenu(g,uid);return true;}
      if(p.rev!==g.revision){await reply("Подтверждение устарело");return true;}
      await reply("Подтверждено");await cancelMember(g,uid,String(p.rev));return true;
    }
    if((action==="thanks"||action==="thanksgroup")&&g.members[uid]){
      const group=action==="thanksgroup";
      await reply("Спасибо");
      if(!thanksGiver(g,uid)||(group?g.thanksGroup?.[uid]:g.thanks?.[uid])){await say(uid,"Благодарность уже отправлена или подарок ещё не получен.");return true;}
      if(group){
        if(!await isMember(g.group,uid)){await say(uid,"Нет доступа к группе.");return true;}
        await kv.set("santa:thanks:"+uid,{game:g.id,scope:"group",visibility:"named",stage:"notice"},{ttl:1800});
        await say(uid,"💌 Благодарность будет опубликована в группе от твоего имени: "+display(g.members[uid])+". Кто твой Тайный Санта, останется тайной. Хочешь поблагодарить публично?",keyboard([button("Опубликовать от моего имени","thanksnamed:"+g.id)],[homeKey(g)]));return true;
      }
      await kv.set("santa:thanks:"+uid,{game:g.id,scope:"private"},{ttl:1800});
      await say(uid,"💌 Пришли короткое спасибо или фото подарка. Бот передаст его только твоему Санте без пересылки имени. Не добавляй личные данные.",keyboard([homeKey(g)]));return true;
    }
    if(action==="thanksnamed"){
      const key="santa:thanks:"+uid,p=await kv.get(key,{consistent:true});
      if(!g.members[uid]||!thanksGiver(g,uid)||g.thanksGroup?.[uid]||p?.game!==g.id||p.scope!=="group"||p.visibility!=="named"||p.stage!=="notice"||!await isMember(g.group,uid)){await reply("Подтверждение устарело");return true;}
      if(!(await kv.compareAndSwap(key,p,{...p,stage:"content"},{ttl:1800})).ok){await reply("Подтверждение устарело");return true;}
      await reply("От твоего имени");await say(uid,"💌 Пришли короткое спасибо или фото подарка. В группе будет видно твоё имя; личность Санты не раскрывается. Не добавляй личные данные или документы.",keyboard([homeKey(g)]));return true;
    }
    if(g.phase!=="drawn"||!g.members[uid])return false;
    if(action==="assignment"){await reply("Твой получатель");await mine(g,uid);return true;}
    if(action==="ordered"){await reply(await markOrdered(g,uid));await personalMenu(await get(),uid);return true;}
    if(action==="reminders"){
      const changed=await mutate(x=>{if(x?.id!==g.id||x.phase!=="drawn"||!x.members[uid])return null;x.reminderMuted=x.reminderMuted||{};x.reminderMuted[uid]=!x.reminderMuted[uid];return x;});
      await reply(changed?.reminderMuted[uid]?"Напоминания выключены":"Напоминания включены");await personalMenu(await get(),uid);return true;
    }
    return false;
  }
  async function privateInput(g,u,m) {
    if(!g)return false;const uid=u.id;
    const pending=await kv.get("santa:thanks:"+uid,{consistent:true});
    const target=thanksGiver(g,uid);
    if(target&&pending?.game===g.id&&["group","private"].includes(pending.scope)){
      const group=pending.scope==="group",key=group?"thanksGroup":"thanks",destination=group?g.group:target;
      const named=group&&pending.visibility==="named";
      if(named&&pending.stage!=="content"){await say(uid,pending.stage==="notice"?"Сначала подтверди публикацию от своего имени в сообщении выше.":"Благодарность уже обрабатывается.");return true;}
      if(group&&!await isMember(g.group,uid)){await say(uid,"Нет доступа к группе.");return true;}
      const photo=Array.isArray(m.photo)&&m.photo.length>0;
      const validText=typeof m.text==="string"&&m.text.trim().length>0&&m.text.trim().length<=500&&!m.text.startsWith("/");
      if(!validText&&!photo){await say(uid,"Пришли текст до 500 символов или одно фото.");return true;}
      const claimed=await mutate(x=>{if(x?.id!==g.id||thanksGiver(x,uid)!==target||x[key]?.[uid]||!x.members[uid])return null;x[key]=x[key]||{};x[key][uid]="pending";return x;});
      if(!claimed){await say(uid,"Благодарность уже отправлена или недоступна.");return true;}
      const label=named?"💌 Благодарность за подарок Санте от "+display(claimed.members[uid]):"💌 Анонимная благодарность";
      try {
        if(group&&validText)await say(destination,label+"\n\n"+m.text.trim());
        else await api.copyMessage({chat_id:destination,from_chat_id:uid,message_id:m.message_id,...(photo?{caption:group?label:"💌 Спасибо от получателя подарка!"}:{})});
      }
      catch {await say(uid,"Доставка благодарности не подтверждена.");return true;}
      await mutate(x=>{if(x?.id!==g.id||x[key]?.[uid]!=="pending")return null;x[key][uid]=true;return x;});
      await kv.compareAndSwap("santa:thanks:"+uid,pending,{game:g.id,stage:"done"},{ttl:1});
      await say(uid,group?(named?"💌 Благодарность от твоего имени опубликована в группе!":"💌 Анонимная благодарность опубликована в группе!"):"💌 Спасибо передано твоему Санте!",keyboard([homeKey(g)]));return true;
    }
    if(g.phase!=="open")return false;
    const join=await kv.get("santa:join:"+uid,{consistent:true});
    if(join?.game!==g.id||join.step!=="wish")return false;
    const wish=String(m.text||"").trim();
    if(!wish||wish.length>300||wish.startsWith("/")){await say(uid,"Напиши пожелание до 300 символов или нажми «Пропустить».");return true;}
    if(!await isMember(g.group,uid)){await say(uid,"Нет доступа к группе.");return true;}
    if(join.editing){
      if(!(await kv.compareAndSwap("santa:join:"+uid,join,{game:g.id,step:"wishDone"},{ttl:1})).ok){await say(uid,"Шаг изменился. Открой пожелания снова.");return true;}
      const saved=await mutate(x=>{if(x?.id!==g.id||x.phase!=="open"||!x.members[uid])return null;x.members[uid].wish=wish;return x;});
      if(saved)await personalMenu(saved,uid);else await say(uid,"Набор уже завершён.");
      return true;
    }
    if(!(await kv.compareAndSwap("santa:join:"+uid,join,{game:g.id,step:"link",wish},{ttl:1800})).ok){await say(uid,"Шаг изменился. Открой регистрацию снова.");return true;}
    await say(uid,"Пожелание сохранено. Теперь пришли ссылку на ПВЗ.\n\n"+pickupGuide,keyboard(...addressRows(g)));return true;
  }
  async function reminderTick({game=null,cursor=0,day=null}={}) {
    const g=await get();
    if(g?.phase==="finished"&&g.thankUntil&&g.thankUntil<=Date.now()){await mutate(x=>{if(x?.id!==g.id||x.phase!=="finished"||!x.thankUntil||x.thankUntil>Date.now())return null;delete x.thankTo;delete x.thankUntil;delete x.thanks;delete x.thanksGroup;return x;});return;} if(!g||g.phase!=="drawn"||(game&&game!==g.id))return;
    const today=new Date().toISOString().slice(0,10);
    if(day&&day!==today)return;
    const ids=Object.keys(g.members).sort((a,b)=>Number(a)-Number(b));
    if(!Number.isInteger(cursor)||cursor<0||cursor>=ids.length)return;
    const uid=Number(ids[cursor]);
    let reminders=[];
    const claimed=await mutate(x=>{
      if(x?.id!==g.id||x.phase!=="drawn"||x.reminderMuted?.[uid]||x.reminders?.[uid]===today)return null;
      reminders=[];
      if(!ordered(x,uid))reminders.push("🛍 Не забудь заказать подарок для своего получателя.");
      const giver=ownGiver(x,uid);
      if(giver&&x.sent[giver]&&!x.received[uid])reminders.push("🎁 Твой код получения уже доставлен. Если он устарел, запроси новый в меню.");
      if(!reminders.length)return null;
      x.reminders=x.reminders||{};x.reminders[uid]=today;return x;
    });
    if(claimed)try{await say(uid,"🔔 Тайный Санта"+(g.groupTitle?" · "+g.groupTitle:"")+"\n\n"+reminders.join("\n\n"),keyboard([homeKey(g)]));}catch{}
    if(cursor+1<ids.length)await enqueue("reminderTick",{game:g.id,cursor:cursor+1,day:today},{delay:1});
  }
  return {clearJoinDraft,personalMenu,cancelMember,confirmCancel,privateAction,privateInput,reminderTick};
}
