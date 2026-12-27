import test from "node:test";
import assert from "node:assert/strict";
import {makeRouter} from "../tgcloud/lib/router.js";
import {freshGame} from "../tgcloud/lib/game.js";
function fixture({legacy=null}={}){
 const A=-1001,B=-1002;
 const groups=new Map([[A,{title:"Группа А",admin:1,ids:[1,2,3]}],[B,{title:"Группа Б",admin:4,ids:[1,4,5]}]]);
 const map=new Map(),sends=[],copies=[],jobs=[],deleted=[],pins=[],answers=[];
 if(legacy)map.set("santa:game",structuredClone(legacy));
 const kv={
  get:async k=>structuredClone(map.get(k)??null),
  set:async(k,v)=>{map.set(k,structuredClone(v));},
  add:async(k,v)=>{if(map.has(k))return false;map.set(k,structuredClone(v));return true;},
  delete:async k=>map.delete(k),
  compareAndSwap:async(k,b,a)=>{if(JSON.stringify(map.get(k)??null)!==JSON.stringify(b))return {ok:false};map.set(k,structuredClone(a));return {ok:true};},
  list:async({prefix,limit=100,cursor=null})=>{const keys=[...map.keys()].filter(k=>k.startsWith(prefix)).sort().filter(k=>!cursor||k>cursor);const out=keys.slice(0,limit);return {keys:out,cursor:keys.length>limit?out.at(-1):null};}
 };
 let seq=100,randomSeq=0;
 const api={
  getMe:async()=>({id:9000,username:"Secret_Santasbot"}),
  getChat:async({chat_id})=>({title:groups.get(chat_id)?.title}),
  getChatMemberCount:async({chat_id})=>groups.get(chat_id).ids.length+1,
  getChatMember:async({chat_id,user_id})=>{const g=groups.get(chat_id);return {status:g&&(g.admin===user_id||user_id===9000)?"administrator":g?.ids.includes(user_id)?"member":"left"};},
  sendMessage:async p=>{const result={message_id:++seq};sends.push({...p,...result});return result;},
  copyMessage:async p=>{const result={message_id:++seq};copies.push({...p,...result});return result;},
  editMessageText:async p=>({message_id:p.message_id}),
  pinChatMessage:async p=>{pins.push(p);return true;},
  unpinChatMessage:async()=>true,deleteMessage:async p=>{deleted.push(p);return true;},
  answerCallbackQuery:async p=>answers.push(p)
 };
 const bot=makeRouter({api,kv,enqueue:async(name,input,opts)=>jobs.push({name,input,opts}),random:()=>((++randomSeq)%97)/100});
 const user=id=>({id,first_name:"U"+id,username:"u"+id});
 const grp=id=>({id,type:"supergroup",title:groups.get(id)?.title});
 const state=async id=>{const old=await kv.get("santa:game");return old?.group===id?old:kv.get("santa:game:"+id);};
 const gm=(gid,uid,text)=>bot.message({chat:grp(gid),from:user(uid),message_id:++seq,text});
 const dm=(uid,text,extra={})=>bot.message({chat:{id:uid,type:"private"},from:user(uid),message_id:++seq,text,...extra});
 const gc=async(gid,uid,data,mid=null)=>bot.callback({id:String(++seq),from:user(uid),message:{chat:grp(gid),message_id:mid??(await state(gid))?.pollMessage??999},data});
 const pc=(uid,data)=>bot.callback({id:String(++seq),from:user(uid),message:{chat:{id:uid,type:"private"},message_id:++seq},data});
 const promote=(gid,uid)=>bot.membership({chat:grp(gid),from:user(uid),old_chat_member:{status:"member"},new_chat_member:{status:"administrator"}});
 async function vote(gid,budget){const g=await state(gid),gr=groups.get(gid);for(const uid of gr.ids.slice(0,2))await gc(gid,uid,"vote:"+g.id+":"+budget);await gc(gid,gr.admin,"launch:"+g.id+":"+budget);}
 async function join(gid,uid){const g=await state(gid);await dm(uid,"/start santa_"+g.id);await dm(uid,"https://ozon.ru/t/"+Math.abs(gid)+"_"+uid);}
 async function drain(){let n=0;while(jobs.length){assert.ok(++n<200);const j=jobs.shift();await bot[j.name](j.input);}}
 return {A,B,map,kv,api,bot,groups,sends,copies,jobs,deleted,pins,answers,state,gm,dm,gc,pc,promote,vote,join,drain};
}
test("legacy group stays intact while unrelated group starts by add-admin or /start@ bot",async()=>{
 const A=-1001;
 const old=freshGame("legacyabc",A,1,0,true);old.phase="voting";old.options=[100,500];old.votes={1:500};old.pollMessage=77;
 const f=fixture({legacy:old});
 await f.promote(f.B,4);
 const other=await f.state(f.B);assert.equal(other.phase,"voting");assert.equal(other.owner,4);assert.equal(other.groupTitle,"Группа Б");
 assert.deepEqual(await f.state(f.A),old);
 await f.gm(f.B,4,"/start@Secret_Santasbot santa");
 assert.equal((await f.state(f.B)).id,other.id);assert.ok(f.deleted.some(x=>x.chat_id===f.B));
 // Old-group vote callbacks cannot affect B's game.
 await f.gc(f.B,1,"vote:"+old.id+":500",other.pollMessage);
 assert.deepEqual((await f.state(f.B)).votes,{});
 assert.deepEqual(await f.state(f.A),old);
});
test("two simultaneous games, shared participant has independent PVZ, votes and pickup code routing",async()=>{
 const f=fixture();await f.gm(f.A,1,"/start@Secret_Santasbot santa");await f.promote(f.B,4);
 await f.vote(f.A,500);await f.vote(f.B,1000);
 assert.equal((await f.state(f.A)).budget,500);assert.equal((await f.state(f.B)).budget,1000);
 for(const id of [1,2,3])await f.join(f.A,id);
 for(const id of [1,4,5])await f.join(f.B,id);
 await f.drain();
 const a=await f.state(f.A),b=await f.state(f.B);
 assert.equal(a.phase,"drawn");assert.equal(b.phase,"drawn");
 assert.equal(a.members[1].link,"https://ozon.ru/t/1001_1");assert.equal(b.members[1].link,"https://ozon.ru/t/1002_1");
 assert.notEqual(a.id,b.id);assert.equal(Object.keys(a.links).length,3);assert.equal(Object.keys(b.links).length,3);
 await f.dm(1,"/groups");const picker=f.sends.at(-1);assert.match(picker.text,/Твои игры/);
 assert.deepEqual(new Set(picker.reply_markup.inline_keyboard.flat().map(x=>x.callback_data)),new Set(["select:"+a.id,"select:"+b.id]));
 await f.pc(1,"code:"+a.id);const promptA=f.sends.at(-1);assert.match(promptA.text,/Группа А/);
 await f.pc(1,"code:"+b.id);const promptB=f.sends.at(-1);assert.match(promptB.text,/Группа Б/);
 // Explicit reply to the first prompt wins over the second game's selected context.
 await f.dm(1,"123456",{reply_to_message:{message_id:promptA.message_id}});
 const confirm=f.sends.at(-1);assert.match(confirm.text,/Группа А/);assert.match(confirm.text,new RegExp("U"+a.links[1]));assert.ok(confirm.reply_markup.inline_keyboard[0][0].callback_data.startsWith("send:"+a.id+":"));
 await f.pc(1,confirm.reply_markup.inline_keyboard[0][0].callback_data);
 assert.equal(f.copies.at(-1).chat_id,a.links[1]);assert.equal((await f.state(f.A)).sent[1],true);assert.equal((await f.state(f.B)).sent[1],undefined);
 await f.pc(1,"code:"+b.id);await f.dm(1,"222222");const confirmB=f.sends.at(-1);assert.match(confirmB.text,/Группа Б/);
 await f.pc(1,confirmB.reply_markup.inline_keyboard[0][0].callback_data);
 assert.equal(f.copies.at(-1).chat_id,b.links[1]);assert.equal((await f.state(f.B)).sent[1],true);
 // B reset must never change A's assignments.
 const savedA=await f.state(f.A);
 await f.gm(f.B,4,"/del");const reset=f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data;await f.gc(f.B,4,reset);
 assert.equal((await f.state(f.B)).phase,"voting");assert.deepEqual(await f.state(f.A),savedA);
});
test("independent new groups, organizers can add from group command without global owner, no global game cap",async()=>{
 const f=fixture();
 for(let i=1;i<=12;i++){
  const group=-2000-i,admin=100+i;f.groups.set(group,{title:"Игра "+i,admin,ids:[admin,admin+100,admin+200]});
  await f.gm(group,admin,"/start@Secret_Santasbot santa");
  const st=await f.state(group);assert.equal(st.phase,"voting");assert.equal(st.owner,admin);
 }
 assert.equal([...f.map.keys()].filter(k=>k.startsWith("santa:game:")).length,12);
});
test("daily scheduler scans independent groups and sends distinct private reminders",async()=>{
 const f=fixture();await f.promote(f.A,1);await f.promote(f.B,4);await f.vote(f.A,500);await f.vote(f.B,1000);
 for(const id of [1,2,3])await f.join(f.A,id);for(const id of [1,4,5])await f.join(f.B,id);await f.drain();
 const a=await f.state(f.A),b=await f.state(f.B);await f.pc(1,"ordered:"+a.id);
 const marker=f.sends.length;
 await f.bot.reminderTick({});await f.drain();
 const reminders=f.sends.slice(marker).filter(x=>x.text.startsWith("🔔 Тайный Санта"));
 assert.equal(reminders.length,5);assert.equal(reminders.filter(x=>x.chat_id===1).length,1);assert.ok(reminders.every(x=>x.chat_id>0));
 await f.bot.reminderTick({});await f.drain();assert.equal(f.sends.slice(marker).filter(x=>x.text.startsWith("🔔 Тайный Санта")).length,5);
});

test("ordinary member addition requests admin rights, promotion starts poll and clears notice and start command",async()=>{
 const f=fixture(),original=f.api.getChatMember;
 let admin=false;
 f.api.getChatMember=async p=>p.user_id===9000?{status:admin?"administrator":"member",can_pin_messages:admin,can_delete_messages:admin}:original(p);
 const originalDelete=f.api.deleteMessage;f.api.deleteMessage=async p=>{if(!admin)throw Error("no permission");return originalDelete(p);};
 await f.bot.membership({chat:{id:f.A,title:"Группа А",type:"supergroup"},from:{id:1},old_chat_member:{status:"left"},new_chat_member:{status:"member"}});
 assert.equal(await f.state(f.A),null);const notice=f.sends.at(-1);assert.match(notice.text,/назначьте меня администратором/);
 await f.gm(f.A,1,"/start@Secret_Santasbot santa");assert.equal(await f.state(f.A),null);
 admin=true;await f.promote(f.A,1);
 assert.equal((await f.state(f.A)).phase,"voting");assert.ok(f.deleted.some(x=>x.message_id===notice.message_id));assert.equal(f.pins.length,1);
});
test("promotion by another group admin cleans exact prior service receipts, not other group's messages or poll",async()=>{
 const f=fixture();await f.promote(f.A,1);await f.promote(f.B,4);
 const a=await f.state(f.A),b=await f.state(f.B);
 const ka="santa:scope:"+f.A+":santa:cleanup:"+f.A+":888";
 const kb="santa:scope:"+f.B+":santa:cleanup:"+f.B+":999";
 const protectedKey="santa:scope:"+f.A+":santa:cleanup:"+f.A+":"+a.pollMessage;
 await f.kv.set(ka,{group:f.A,mid:888,claimed:true});await f.kv.set(kb,{group:f.B,mid:999,claimed:true});await f.kv.set(protectedKey,{group:f.A,mid:a.pollMessage});
 // A second legitimate administrator grants rights. The original organizer is unchanged.
 const oldGet=f.api.getChatMember;f.api.getChatMember=async p=>p.chat_id===f.A&&p.user_id===2?{status:"administrator"}:oldGet(p);
 const before=f.deleted.length;
 await f.bot.membership({chat:{id:f.A,title:"Группа А",type:"supergroup"},from:{id:2},old_chat_member:{status:"member"},new_chat_member:{status:"administrator"}});
 assert.ok(f.deleted.slice(before).some(x=>x.chat_id===f.A&&x.message_id===888));assert.ok(!f.deleted.slice(before).some(x=>x.chat_id===f.B||x.message_id===a.pollMessage));
 assert.equal(await f.kv.get(ka),null);assert.ok(await f.kv.get(kb));assert.equal((await f.state(f.A)).id,a.id);assert.equal((await f.state(f.B)).id,b.id);
});
test("chat_member update refreshes only the exact group's poll, not its neighbor",async()=>{const f=fixture();await f.gm(f.A,1,"/start@Secret_Santasbot santa");await f.promote(f.B,4);const a=await f.state(f.A),b=await f.state(f.B);const edits=[];f.api.editMessageText=async p=>{edits.push(p);return {message_id:p.message_id};};await f.bot.chatMember({chat:{id:f.A,type:"supergroup",title:"A"},from:{id:1},old_chat_member:{status:"left"},new_chat_member:{status:"member"}});assert.deepEqual(await f.state(f.A),a);assert.deepEqual(await f.state(f.B),b);assert.ok(edits.length>=1&&edits.every(x=>x.chat_id===f.A));});

test("private game context includes verified own group link, never other group or invite link",async()=>{const f=fixture();f.api.getChat=async({chat_id})=>chat_id===f.A?{type:"supergroup",title:"Public A",username:"PublicAGroup",invite_link:"https://t.me/+NEVER"}:{type:"supergroup",title:"Private B",invite_link:"https://t.me/+NEVER"};await f.gm(f.A,1,"/start@Secret_Santasbot santa");await f.promote(f.B,4);await f.vote(f.A,500);await f.vote(f.B,1000);let a=await f.state(f.A),b=await f.state(f.B);await f.dm(1,"/start santa_"+a.id);let out=f.sends.at(-1);assert.match(out.text,/Public A/);assert.match(out.text,/<a href="https:\/\/t.me\/PublicAGroup">Public A<\/a>/);assert.equal(out.parse_mode,"HTML");assert.equal(out.link_preview_options.is_disabled,true);assert.ok(!out.reply_markup.inline_keyboard.flat().some(x=>x.text==="Открыть группу"));assert.doesNotMatch(JSON.stringify(out),/Private B|NEVER/);await f.dm(1,"/start santa_"+b.id);out=f.sends.at(-1);assert.match(out.text,/Private B/);assert.ok(out.text.includes('<a href="https://t.me/c/'+String(f.B).slice(4)+'/'+b.panel+'">Private B</a>'));assert.ok(!out.reply_markup.inline_keyboard.flat().some(x=>x.text==="Открыть группу"));assert.doesNotMatch(JSON.stringify(out),/PublicAGroup|NEVER/);await f.dm(999,"/start santa_"+b.id);out=f.sends.at(-1);assert.doesNotMatch(JSON.stringify(out),/Private B|t.me\/c\/|NEVER/);});

test("basic private group uses escaped plain label only; no fabricated invite or t.me/c",async()=>{const f=fixture();f.api.getChat=async()=>({type:"group",title:"Group <plain>\nTitle",invite_link:"https://t.me/+NEVER"});await f.gm(f.A,1,"/start@Secret_Santasbot santa");await f.vote(f.A,500);const g=await f.state(f.A);await f.dm(1,"/start santa_"+g.id);const out=f.sends.at(-1);assert.match(out.text,/Group <plain> Title/);assert.doesNotMatch(JSON.stringify(out),/t.me\/c\/|NEVER/);assert.equal(out.parse_mode,undefined);});

test("private persistent help keyboard installed once, never inline or in group, help doesn't consume registration reply",async()=>{const f=fixture();await f.dm(1,"/start");let keys=f.sends.filter(x=>x.reply_markup?.keyboard);assert.equal(keys.length,1);assert.deepEqual(keys[0].reply_markup,{keyboard:[[{text:"❔ Помощь"}]],resize_keyboard:true,is_persistent:true});await f.dm(1,"/start");assert.equal(f.sends.filter(x=>x.reply_markup?.keyboard).length,1);await f.dm(1,"❔ Помощь");let msg=f.sends.at(-1);assert.match(msg.text,/В группе:/);assert.match(msg.text,/В личном чате бота:/);assert.match(msg.text,/\/newcode/);assert.doesNotMatch(msg.text,/\/admin/);assert.ok(msg.reply_markup.is_persistent&&!msg.reply_markup.inline_keyboard);await f.gm(f.A,1,"/start@Secret_Santasbot santa");await f.vote(f.A,500);const g=await f.state(f.A);await f.dm(1,"/start santa_"+g.id);const before=JSON.stringify([...f.map]);await f.dm(1,"❔ Помощь");assert.equal(JSON.stringify([...f.map]),before);await f.dm(1,"https://ozon.ru/t/pvztest");assert.ok((await f.state(f.A)).members[1]);await f.dm(1,"/menu");assert.ok(f.sends.at(-1).reply_markup.inline_keyboard);assert.equal(f.sends.filter(x=>x.chat_id<0&&x.reply_markup?.keyboard).length,0);});
test("help is generic across two games and foreign chat identity cannot trigger",async()=>{const f=fixture();await f.gm(f.A,1,"/start@Secret_Santasbot santa");await f.promote(f.B,4);await f.vote(f.A,500);await f.vote(f.B,1000);await f.join(f.A,1);await f.join(f.B,1);await f.dm(1,"/groups");const before=JSON.stringify([...f.map]);await f.dm(1,"/help");assert.equal(JSON.stringify([...f.map]),before);assert.doesNotMatch(f.sends.at(-1).text,/Группа А|Группа Б|ПВЗ.*https:\/\//);const n=f.sends.length;await f.bot.message({chat:{id:1,type:"private"},from:{id:2},text:"❔ Помощь"});assert.equal(f.sends.length,n);});

test("private supergroup admission: member promotion, direct admin and ready reassertion recover one poll without duplicate",async()=>{for(const old of [{status:'member'},{status:'left'},{status:'administrator',can_pin_messages:true,can_delete_messages:true}]){const f=fixture();const update={chat:{id:f.B,type:'supergroup',title:'Private'},from:{id:4,is_bot:false},old_chat_member:old,new_chat_member:{status:'administrator',can_pin_messages:true,can_delete_messages:true}};await Promise.all([f.bot.membership(update),f.bot.membership(update)]);const g=await f.state(f.B);assert.equal(g.phase,'voting');assert.equal(g.owner,4);assert.ok(g.pollMessage);assert.equal(f.pins.filter(x=>x.chat_id===f.B).length,1);const before=structuredClone(g);await f.bot.membership(update);assert.deepEqual(await f.state(f.B),before);assert.equal(f.pins.filter(x=>x.chat_id===f.B).length,1);}});
test("supergroup migration recovers empty authorized game only; preserves active old group and denies non-admin actor",async()=>{const f=fixture();const msg={chat:{id:f.B,type:'supergroup',title:'Private'},from:{id:4,is_bot:false},message_id:501,migrate_from_chat_id:f.A};await f.bot.message({...msg,from:{id:5,is_bot:false}});assert.equal(await f.state(f.B),null);await f.bot.message(msg);assert.equal((await f.state(f.B)).phase,'voting');const g=fixture();await g.gm(g.A,1,'/start@Secret_Santasbot santa');const old=await g.state(g.A);await g.bot.message({...msg,chat:{id:g.B,type:'supergroup',title:'Private'},migrate_from_chat_id:g.A});assert.equal(await g.state(g.B),null);await g.bot.membership({chat:{id:g.B,type:"supergroup",title:"Private"},from:{id:4},old_chat_member:{status:"member"},new_chat_member:{status:"administrator"}});assert.equal(await g.state(g.B),null);assert.deepEqual(await g.state(g.A),old);});

test("pickup guide shown at registration, failed input, edit and wish skip; help preserves pending and never posts private data to group",async()=>{const f=fixture();await f.gm(f.A,1,"/start@Secret_Santasbot santa");await f.vote(f.A,500);const g=await f.state(f.A);await f.dm(1,"/start santa_"+g.id);let out=f.sends.at(-1),buttonUrls=out.reply_markup.inline_keyboard.flat().map(x=>x.url).filter(Boolean);assert.match(out.text,/Шаг 1/);assert.match(out.text,/🔵 Ozon:/);assert.match(out.text,/🟣 Wildberries:/);assert.doesNotMatch(out.text,/\(iOS\)|Если в карточке есть/);assert.match(out.text,/Пункт Ozon.*⋯ рядом именно с пунктом Ozon.*Поделиться.*Копировать адрес/);assert.match(out.text,/не курьерским адресом/);assert.match(out.text,/Wildberries.*⋯ рядом с выбранным ПВЗ.*Скопировать адрес/);assert.deepEqual(buttonUrls,[]);assert.doesNotMatch(out.text,/кнопка ниже/);assert.ok(out.reply_markup.inline_keyboard.flat().some(x=>x.callback_data==="addr:"+g.id+":oz"));assert.ok(out.reply_markup.inline_keyboard.flat().some(x=>x.callback_data==="wish:"+g.id));const before=JSON.stringify([...f.map]);await f.dm(1,"❔ Помощь");assert.equal(JSON.stringify([...f.map]),before);assert.match(f.sends.at(-1).text,/🔵 Ozon:/);assert.match(f.sends.at(-1).text,/🟣 Wildberries:/);await f.dm(1,"домашний адрес");assert.match(f.sends.at(-1).text,/выбери площадку ниже/);assert.equal(Object.keys((await f.state(f.A)).members).length,0);await f.pc(1,"wish:"+g.id);await f.pc(1,"skipwish:"+g.id);assert.match(f.sends.at(-1).text,/Как найти ссылку/);await f.dm(1,"https://ozon.ru/t/pvztest");assert.equal((await f.state(f.A)).members[1].link,"https://ozon.ru/t/pvztest");await f.pc(1,"editpvz:"+g.id);assert.match(f.sends.at(-1).text,/Шаг 1/);assert.equal((await f.state(f.A)).members[1].link,"https://ozon.ru/t/pvztest");assert.ok(!f.sends.some(x=>x.chat_id<0&&x.text.includes("Как найти ссылку")));});

test("public pickup address explicitly confirmed, two concurrent groups preserve link, no leak or duplicate",async()=>{const f=fixture();await f.gm(f.A,1,"/start@Secret_Santasbot santa");await f.promote(f.B,4);await f.vote(f.A,500);await f.vote(f.B,1000);let a=await f.state(f.A),b=await f.state(f.B);await f.join(f.B,1);const oldB=(await f.state(f.B)).members[1].link;await f.dm(1,"/start santa_"+a.id);await f.pc(1,"addr:"+a.id+":wb");await f.dm(1,"900000");assert.equal((await f.state(f.A)).members[1],undefined);await f.dm(1,"https://ozon.ru/t/notaddress");assert.equal((await f.state(f.A)).members[1],undefined);await f.dm(1,"Тестоград, Примерная улица, 42");const out=f.sends.at(-1),confirm=out.reply_markup.inline_keyboard.flat().find(x=>x.callback_data?.startsWith("addrconfirm")).callback_data;assert.equal((await f.state(f.A)).members[1],undefined);assert.match(out.text,/Бот адрес не проверял/);await f.dm(1,"❔ Помощь");await f.pc(1,confirm.replace(a.id,b.id));assert.equal((await f.state(f.B)).members[1].link,oldB);await Promise.all([f.pc(1,confirm),f.pc(1,confirm)]);a=await f.state(f.A);assert.deepEqual(a.members[1].delivery,{marketplace:"Wildberries",address:"Тестоград, Примерная улица, 42"});assert.equal(a.members[1].link,undefined);assert.equal((await f.state(f.B)).members[1].link,oldB);await f.pc(1,"editpvz:"+a.id);await f.pc(1,"addr:"+a.id+":oz");await f.dm(1,"Тестоград, Другая улица, 12");const cancel=f.sends.at(-1).reply_markup.inline_keyboard.flat().find(x=>x.callback_data?.startsWith("addrcancel")).callback_data;await f.pc(1,cancel);assert.deepEqual((await f.state(f.A)).members[1].delivery,a.members[1].delivery);assert.ok(!f.sends.some(x=>x.chat_id<0&&x.text.includes("Тестоград")));await f.join(f.A,2);await f.join(f.A,3);await f.gm(f.A,1,"/close");const draw=f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data;await f.gc(f.A,1,draw);await f.drain();const game=await f.state(f.A),giver=Number(Object.keys(game.links).find(k=>game.links[k]===1));await f.dm(giver,"/mine");assert.ok(f.sends.some(x=>x.chat_id===giver&&x.text.includes("Тестоград")&&x.text.includes("Wildberries")&&x.text.includes("сверь")));assert.ok(!f.sends.some(x=>x.chat_id<0&&x.text.includes("Тестоград")));});

test("clickable group title escapes HTML and preserves actual game buttons, including renamed group headers",async()=>{const f=fixture();f.api.getChat=async()=>({type:"supergroup",title:"A <b> & \"Q\"",username:"TestGroup"});await f.promote(f.A,1);await f.vote(f.A,500);const g=await f.state(f.A);await f.dm(1,"/start santa_"+g.id);let out=f.sends.at(-1);assert.ok(out.text.includes('<a href="https://t.me/TestGroup">A &lt;b&gt; &amp; &quot;Q&quot;</a>'));assert.equal(out.parse_mode,"HTML");assert.ok(out.reply_markup.inline_keyboard.flat().some(x=>x.callback_data==="addr:"+g.id+":oz"));assert.ok(!out.reply_markup.inline_keyboard.flat().some(x=>x.url));await f.dm(1,"https://ozon.ru/t/pvztest");f.api.getChat=async()=>({type:"supergroup",title:"Renamed <Group>",username:"TestGroup"});await f.dm(1,"/menu");out=f.sends.at(-1);assert.equal((out.text.match(/<a href=/g)||[]).length,1);assert.ok(out.text.includes('Renamed &lt;Group&gt;</a>'));assert.doesNotMatch(out.text,/A &lt;b&gt;/);assert.ok(!out.reply_markup.inline_keyboard.flat().some(x=>x.url));await f.dm(999,"/start santa_"+g.id);assert.doesNotMatch(f.sends.at(-1).text,/TestGroup|Renamed/);});

test("both marketplaces accept free-form address text, preserve privacy checks and confirmation",async()=>{const f=fixture();await f.gm(f.A,1,"/start@Secret_Santasbot santa");await f.vote(f.A,500);const g=await f.state(f.A);await f.dm(1,"/start santa_"+g.id);await f.pc(1,"addr:"+g.id+":wb");assert.match(f.sends.at(-1).text,/обычным текстом/);for(const invalid of ["Тестоград, Улица Примерная 1234567","Тестоград, Улица Примерная 25, квартира 30","Тестоград, Улица Примерная 25, код 1234","Тестоград, Улица Примерная <b>25","https://ozon.ru/t/fixture","Тестоград, Улица Примерная 25, телефон 1234567890","1234","example.com",""]){await f.dm(1,invalid);assert.match(f.sends.at(-1).text,/Нужен публичный адрес/);assert.equal((await f.state(f.A)).members[1],undefined);}for(const [input,want] of [["  г Тестоград,   Улица Примерная 25/3  ","г Тестоград, Улица Примерная 25/3"],["Тестоград, Улица Примерная, 42А","Тестоград, Улица Примерная, 42А"],["Тестоград, Улица Примерная 25 корпус 3","Тестоград, Улица Примерная 25 корпус 3"],["Тестоград, Улица Примерная, д. 25 стр. 2","Тестоград, Улица Примерная, д. 25 стр. 2"],["Пункт выдачи Тестоград","Пункт выдачи Тестоград"],["Тестовый центр\nвход со стороны парка","Тестовый центр вход со стороны парка"]]){await f.dm(1,input);const out=f.sends.at(-1);assert.ok(out.text.includes(want));const cf=out.reply_markup.inline_keyboard.flat().find(x=>x.callback_data?.startsWith("addrconfirm")).callback_data;await f.pc(1,cf);assert.equal((await f.state(f.A)).members[1].delivery.address,want);await f.pc(1,"editpvz:"+g.id);await f.pc(1,"addr:"+g.id+":oz");}assert.equal((await f.state(f.A)).members[1].delivery.marketplace,"Ozon");assert.ok(!f.sends.some(x=>x.chat_id<0&&x.text.includes("Тестоград")));});

test("registered wish prompt skip preserves wish and returns menu even after missing/stale state across games",async()=>{const f=fixture();await f.promote(f.A,1);await f.promote(f.B,4);await f.vote(f.A,500);await f.vote(f.B,1000);await f.join(f.A,1);await f.join(f.B,1);const a=await f.state(f.A),b=await f.state(f.B);await f.pc(1,"wish:"+a.id);await f.dm(1,"Тестовое пожелание");assert.equal((await f.state(f.A)).members[1].wish,"Тестовое пожелание");const before=await f.state(f.A),other=await f.state(f.B);await f.pc(1,"wish:"+a.id);await f.pc(1,"skipwish:"+a.id);assert.match(f.sends.at(-1).text,/Ты в игре/);assert.match(f.answers.at(-1).text,/без изменений/);assert.deepEqual(await f.state(f.A),before);await f.pc(1,"skipwish:"+a.id);assert.match(f.sends.at(-1).text,/Ты в игре/);assert.equal(f.answers.at(-1).text,"В меню");const ka="santa:scope:"+f.A+":santa:join:1";await f.pc(1,"wish:"+a.id);await f.kv.delete(ka);await f.pc(1,"skipwish:"+a.id);assert.match(f.sends.at(-1).text,/Ты в игре/);assert.deepEqual(await f.state(f.A),before);await f.pc(1,"editpvz:"+a.id);const pending=await f.kv.get(ka);await f.pc(1,"wish:"+b.id);await f.pc(1,"skipwish:"+a.id);assert.deepEqual(await f.kv.get(ka),pending);assert.deepEqual(await f.state(f.B),other);await f.pc(1,"skipwish:"+b.id);assert.deepEqual(await f.state(f.B),other);});

test("navigation edits exact current bot private message for both registration and members, ordinary text still sends new step",async()=>{const f=fixture(),edits=[];f.api.editMessageText=async p=>{edits.push(p);return {message_id:p.message_id};};f.api.getChat=async({chat_id})=>({type:"supergroup",title:chat_id===f.A?"A <safe>":"B",username:chat_id===f.A?"GroupA":"GroupB"});await f.promote(f.A,1);await f.promote(f.B,4);await f.vote(f.A,500);await f.vote(f.B,1000);let a=await f.state(f.A),b=await f.state(f.B);const uid=1;const cb=async(data,msg,extra={})=>f.bot.callback({id:"edit-test",from:{id:uid},data,message:{chat:{id:uid,type:"private"},message_id:msg.message_id,from:{id:9000,is_bot:true},reply_markup:msg.reply_markup,...extra}});await f.dm(uid,"/start santa_"+a.id);let msg=f.sends.at(-1),n=f.sends.length;await cb("wish:"+a.id,msg);assert.equal(f.sends.length,n);let e=edits.at(-1);assert.equal(e.message_id,msg.message_id);assert.match(e.text,/Напиши пожелания/);assert.match(e.text,/A &lt;safe&gt;/);assert.equal(e.parse_mode,"HTML");assert.equal(e.link_preview_options.is_disabled,true);await cb("skipwish:"+a.id,e);assert.equal(f.sends.length,n);e=edits.at(-1);assert.equal(e.message_id,msg.message_id);assert.match(e.text,/Как найти ссылку/);await cb("addr:"+a.id+":wb",e);assert.equal(f.sends.length,n);e=edits.at(-1);assert.match(e.text,/обычным текстом/);assert.deepEqual(e.reply_markup,{inline_keyboard:[]});await f.dm(uid,"Пункт выдачи Тестоград");assert.equal(f.sends.length,n+1);msg=f.sends.at(-1);const confirm=msg.reply_markup.inline_keyboard.flat().find(x=>x.callback_data?.startsWith("addrconfirm")).callback_data;await cb(confirm,msg);assert.equal(edits.at(-1).message_id,msg.message_id);assert.match(edits.at(-1).text,/ПВЗ сохранён/);await cb("menu:"+a.id,edits.at(-1));assert.match(edits.at(-1).text,/Ты в игре/);await cb("wish:"+a.id,edits.at(-1));let prompt=edits.at(-1),before=await f.state(f.A);n=f.sends.length;await cb("skipwish:"+a.id,prompt);assert.equal(f.sends.length,n);assert.match(edits.at(-1).text,/Ты в игре/);assert.deepEqual(await f.state(f.A),before);await f.join(f.B,uid);await f.dm(uid,"/groups");msg=f.sends.at(-1);n=f.sends.length;await cb("select:"+b.id,msg);assert.equal(f.sends.length,n);assert.match(edits.at(-1).text,/GroupB/);assert.equal(edits.at(-1).message_id,msg.message_id);await cb("groups",edits.at(-1));assert.match(edits.at(-1).text,/Твои игры/);assert.equal(f.sends.length,n);assert.deepEqual(await f.state(f.A),before);});
test("navigation edit rejects foreign sender/chat/keyboard and fallback does not delete history",async()=>{const f=fixture(),edits=[];f.api.editMessageText=async p=>{edits.push(p);return {message_id:p.message_id};};await f.promote(f.A,1);await f.vote(f.A,500);await f.join(f.A,1);const a=await f.state(f.A);const data="pvz:"+a.id;const cb=async(msg,extra={})=>f.bot.callback({id:"edit-test",from:{id:1},data,message:{chat:{id:1,type:"private"},message_id:msg.message_id,from:{id:9000,is_bot:true},reply_markup:msg.reply_markup,...extra}});for(const extra of [{from:{id:123,is_bot:true}},{from:{id:1,is_bot:false}},{reply_markup:{inline_keyboard:[[{text:"PVZ",callback_data:"wrong"}]]}},{chat:{id:2,type:"private"}},{chat:{id:f.A,type:"supergroup"}}]){await f.dm(1,"/menu");const msg=f.sends.at(-1),n=edits.length,d=f.deleted.length;await cb(msg,extra);assert.equal(edits.length,n);assert.equal(f.deleted.length,d);}await f.dm(1,"/menu");const msg=f.sends.at(-1),n=f.sends.length,d=f.deleted.length;f.api.editMessageText=async()=>{throw Error("message can't be edited");};await cb(msg);assert.equal(f.sends.length,n+1);assert.equal(f.deleted.length,d);f.api.editMessageText=async()=>{throw Error("message is not modified");};await cb(msg);assert.equal(f.sends.length,n+1);});
