import test from "node:test";
import assert from "node:assert/strict";
import {makeBot} from "../tgcloud/lib/bot.js";
import {shuffledCycle,ozonLink,pickupLink,marketplaceForLink} from "../tgcloud/lib/game.js";
function fixture({anonymous=true}={}){
 const group=-1001, owner=1, kvMap=new Map(), sends=[],copies=[],jobs=[],edits=[],pins=[],unpinned=[];
 const kv={
  get:async k=>structuredClone(kvMap.get(k)??null),
  set:async(k,v)=>kvMap.set(k,structuredClone(v)),
  delete:async k=>kvMap.delete(k),
  compareAndSwap:async(k,b,a)=>{if(JSON.stringify(kvMap.get(k)??null)!==JSON.stringify(b))return {ok:false};kvMap.set(k,structuredClone(a));return {ok:true};}
 };
 const api={getChat:async()=>({pinned_message:{message_id:pins.at(-1)?.message_id}}),getChatMemberCount:async()=>5,editMessageText:async p=>{edits.push(p);return {message_id:p.message_id}},pinChatMessage:async p=>{pins.push(p);return true},unpinChatMessage:async p=>{unpinned.push(p);return true},deleteMessage:async()=>true,getMe:async()=>({username:"mock_santa_bot",id:999}),getChatMember:async({chat_id,user_id})=>({status:chat_id===group&&(user_id===999||[1,2,3,4].includes(user_id))?user_id===1||user_id===999?"administrator":"member":"left"}),sendMessage:async p=>{sends.push(p);return {message_id:sends.length}},answerCallbackQuery:async()=>{},copyMessage:async p=>{copies.push(p);return {message_id:123}}};
 const bot=makeBot({kv,api,owner,enqueue:async(name,input,opts)=>jobs.push({name,input,opts})});
 let mid=0;
 const u=id=>({id,first_name:"User"+id,username:"user"+id});
 const groupMsg=(text,id=1)=>bot.message({chat:{id:group,type:"supergroup"},from:u(id),message_id:++mid,text});
 const dm=(id,text,extra={})=>bot.message({chat:{id,type:"private"},from:u(id),message_id:++mid,text,...extra});
 const state=()=>kv.get("santa:game");
 const click=async(id,data,g=false)=>bot.callback({id:String(++mid),from:u(id),message:{chat:{id:g?group:id,type:g?"supergroup":"private"},message_id:g?((await state())?.pollMessage??777):777},data});
 const start=async(budget=500)=>{await groupMsg("/santa "+budget);const g=await state();if(g?.phase!=="voting")return;await click(1,"vote:"+g.id+":"+budget,true);await click(2,"vote:"+g.id+":"+budget,true);await click(1,"launch:"+g.id+":"+budget,true);};
 async function join(id){const g=await state();await dm(id,"/start santa_"+g.id);await dm(id,"https://ozon.ru/t/pvz"+id);}
 async function draw(){await groupMsg("/close");const btn=sends.at(-1).reply_markup.inline_keyboard[0][0];await click(1,btn.callback_data,true);while(jobs.length){const job=jobs.shift();await bot[job.name](job.input);}}
 return {group,owner,sends,copies,jobs,edits,pins,unpinned,api,bot,kv,state,groupMsg,dm,click,start,join,draw};
}
test("cycle: all sizes 3–30, no self assignment, one connected cycle",()=>{
 for(let n=3;n<=30;n++)for(let k=0;k<100;k++){
  const ids=Array.from({length:n},(_,i)=>i+1),map=shuffledCycle(ids);
  assert.equal(new Set(Object.values(map)).size,n);
  let p=1;const seen=new Set();for(let i=0;i<n;i++){assert.notEqual(map[p],p);seen.add(p);p=map[p];}
  assert.equal(p,1);assert.equal(seen.size,n);
 }
});
test("reject malformed or non Ozon links",()=>{
 for(const bad of ["http://ozon.ru/t/X","https://ozon.ru.evil/t/X","https://ozon.ru@evil/t/X","https://ozon.ru\\evil","https://evil/ozon.ru","https://ozon.ru/t/X\nfoo"])assert.equal(ozonLink(bad),null);
 assert.equal(ozonLink("https://ozon.ru/t/X"),"https://ozon.ru/t/X");
});
test("anonymous group: join, organizer, draw once, private delivery, no PII in group, duplicate callbacks",async()=>{
 const f=fixture();await f.start();const g=await f.state();
 await f.join(2);await f.join(3);
 await f.groupMsg("/close");assert.match(f.sends.at(-1).text,/Организатор тоже/);
 await f.join(1);await f.join(4);
 await f.draw();const d=await f.state();assert.equal(d.phase,"drawn");assert.equal(Object.keys(d.notified).length,4);
 assert.equal(f.sends.filter(x=>x.chat_id===f.group&&/pvz\d/.test(x.text)).length,0);
 for(const id of [1,2,3,4]) {
  const personal=f.sends.filter(x=>x.chat_id===id&&x.text.includes("Твой получатель:")).at(-1);
  assert.ok(personal.text.includes("pvz"+d.links[id]));
  assert.ok(!personal.text.includes("Твой Санта:"));
 }
 await f.groupMsg("/close");assert.deepEqual((await f.state()).links,d.links);
 await f.click(1,"code:"+g.id);
 await f.dm(1,"123456");
 const data=f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
 await Promise.all([f.click(1,data),f.click(1,data)]);
 assert.equal(f.copies.length,1);assert.equal(f.copies[0].chat_id,d.links[1]);
 assert.equal(f.copies[0].from_chat_id,1);assert.equal(f.copies[0].message_id,Number(data.split(":")[2]));
 assert.equal((await f.state()).sent[1],true);
 await f.click(d.links[1],"received:"+g.id);
 assert.equal((await f.state()).received[d.links[1]],true);
});
test("reject outsider, unauthorized admin, stale draw confirmation",async()=>{
 const f=fixture();await f.groupMsg("/santa 500",2);assert.equal(await f.state(),null);
 await f.start();await f.join(1);await f.join(2);await f.join(3);
 await f.join(99);assert.equal((await f.state()).members[99],undefined);
 await f.groupMsg("/close");const btn=f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
 await f.join(4);await f.click(1,btn,true);assert.equal((await f.state()).phase,"open");
 await f.groupMsg("/close");const btn2=f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
 await f.click(2,btn2,true);assert.equal((await f.state()).phase,"open");
 await f.draw();assert.equal(Object.keys((await f.state()).members).length,4);
});
test("real delivery failure never marks sent; cancel and photo validation",async()=>{
 const f=fixture();await f.start();await f.join(1);await f.join(2);await f.join(3);await f.draw();
 const g=await f.state();
 assert.ok(!f.sends.some(x=>x.chat_id===1&&x.text.includes("Твой Санта:")));
 await f.click(1,"code:"+g.id);
 await f.dm(1,"", {photo:[{file_id:"dummy"}],caption:"name"});
 assert.match(f.sends.at(-1).text,/без подписи/);
 await f.dm(1,"",{photo:[{file_id:"dummy"}]});
 const buttons=f.sends.at(-1).reply_markup.inline_keyboard[0];
 await f.click(1,buttons[1].callback_data);await f.click(1,buttons[0].callback_data);assert.equal(f.copies.length,0);
 await f.dm(1,"123456");const confirm=f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
 f.api.copyMessage=async()=>{throw Error("blocked");};
 await f.click(1,confirm);assert.equal((await f.state()).sent[1],undefined);
});
test("actual completion clears stored PVZ and permits next game",async()=>{
 const f=fixture();await f.start();for(const id of [1,2,3])await f.join(id);await f.draw();
 const g=await f.state();
 for(const id of [1,2,3]){
  await f.click(id,"code:"+g.id);await f.dm(id,"11111");await f.click(id,f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
  await f.click(g.links[id],"received:"+g.id);
 }
 const done=await f.state();assert.equal(done.phase,"finished");assert.deepEqual(done.links,{});assert.ok(Object.values(done.members).every(p=>!p.link));
 await f.start(1000);assert.equal((await f.state()).budget,1000);assert.equal((await f.state()).phase,"open");
});

test("launch command deleted only after authorized successful panel; denied delete does not undo game", async()=>{
 const f=fixture(), deleted=[];
 f.api.deleteMessage=async p=>{deleted.push(p);};
 await f.groupMsg("/santa 500",2);assert.equal(deleted.length,1);
 await f.groupMsg("/santa -4");assert.equal(deleted.length,2);
 await f.start();assert.equal(deleted.length,4);assert.equal(deleted[2].chat_id,f.group);assert.match(f.sends.at(-1).text,/Тайный Санта/);
 assert.equal((await f.state()).phase,"open");
 f.api.deleteMessage=async()=>{throw Error("missing rights")};
 await f.start();assert.equal((await f.state()).phase,"open");
});
test("preset voting buttons, quorum and pin transition, no open mode",async()=>{
 const f=fixture();
 await f.groupMsg("/santa 500 open");assert.equal(await f.state(),null);
 await f.groupMsg("/santa");const poll=await f.state(),welcome=f.sends.at(-1);
 assert.equal(poll.phase,"voting");
 assert.deepEqual(welcome.reply_markup.inline_keyboard.map(row=>row.map(b=>b.callback_data)),[[100,300,500].map(v=>"vote:"+poll.id+":"+v),[1000,3000,5000].map(v=>"vote:"+poll.id+":"+v)]);
 await f.click(1,"vote:"+poll.id+":500",true);await f.click(1,"launch:"+poll.id+":500",true);assert.equal((await f.state()).phase,"voting");
 await f.click(2,"vote:"+poll.id+":500",true);await f.click(2,"launch:"+poll.id+":500",true);assert.equal((await f.state()).phase,"voting");
 await f.click(1,"launch:"+poll.id+":500",true);let g=await f.state();
 assert.equal(g.anonymous,true);assert.equal(g.phase,"open");assert.equal(f.pins.length,2);assert.equal(f.unpinned[0].message_id,poll.pollMessage);assert.equal(f.pins[1].message_id,g.panel);
 assert.match(f.edits.at(-1).text,/0\/4/);
 await f.join(1);await f.join(2);await f.join(3);
 assert.match(f.edits.at(-1).text,/3\/4/);
 await f.dm(3,"/cancel");const cancel=f.sends.at(-1).reply_markup.inline_keyboard.flat().find(x=>x.callback_data?.startsWith("leaveconfirm:")).callback_data;await f.click(3,cancel);assert.match(f.edits.at(-1).text,/2\/4/);
 await f.join(3);assert.match(f.edits.at(-1).text,/3\/4/);
 const n=f.sends.length;await f.groupMsg("/participants");assert.equal(f.sends.length,n);
 await f.draw();g=await f.state();assert.equal(g.phase,"drawn");
 assert.match(f.edits.at(-1).text,/Жеребьёвка завершена/);assert.equal(f.edits.at(-1).reply_markup.inline_keyboard[0][0].url,"https://t.me/mock_santa_bot?start=menu_"+g.id);
 const privatePanel=f.sends.find(x=>x.chat_id===1&&x.text.includes("Твой получатель:"));
 assert.equal(privatePanel.reply_markup.inline_keyboard.length,4);assert.ok(privatePanel.reply_markup.inline_keyboard.flat().some(b=>b.callback_data.startsWith("pvzreq:")));
 assert.ok(privatePanel.reply_markup.inline_keyboard.flat().some(b=>b.callback_data.startsWith("code:"))); assert.ok(!privatePanel.reply_markup.inline_keyboard.flat().some(b=>b.callback_data.startsWith("received:")));
 await f.groupMsg("/santa 1000");assert.equal((await f.state()).id,g.id);
});
test("existing rev1 drawn game without panel is not recreated, modified or re-drawn",async()=>{
 const f=fixture();await f.start();await f.join(1);await f.join(2);await f.join(3);await f.draw();
 const old=await f.state();delete old.panel;await f.kv.set("santa:game",old);
 await f.bot.syncPanel({game:old.id});
 await f.groupMsg("/santa 500");
 assert.deepEqual(await f.state(),old);
});
test("status available to every group member; all commands cleaned, other bots untouched; anonymous group notices",async()=>{
 const f=fixture(),deleted=[];f.api.deleteMessage=async p=>deleted.push(p);
 await f.start();await f.join(1);await f.join(2);await f.join(3);
 const newNotices=f.sends.filter(x=>x.chat_id===f.group&&x.text.includes("Новый Тайный Санта"));
 assert.equal(newNotices.length,3);assert.ok(newNotices.every(x=>!x.text.includes("User")&&!x.text.includes("pvz")));
 await f.join(2);assert.equal(f.sends.filter(x=>x.chat_id===f.group&&x.text.includes("Новый Тайный Санта")).length,3);
 await f.groupMsg("/status",2);assert.match(f.sends.at(-1).text,/3\/4/);assert.ok(!f.sends.at(-1).text.includes("pvz"));
 const n=deleted.length;await f.groupMsg("/status@differentbot",2);assert.equal(deleted.length,n);
 await f.groupMsg("/help",3);assert.equal(deleted.length,n+1);
 await f.draw();const g=await f.state();
 await f.click(1,"code:"+g.id);await f.dm(1,"777777");await f.click(1,f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
 const recipient=g.links[1];await f.click(recipient,"received:"+g.id);await f.click(recipient,"received:"+g.id);
 const notices=f.sends.filter(x=>x.chat_id===f.group&&x.text.includes("получил(а) подарок"));
 assert.equal(notices.length,1);assert.ok(notices[0].text.includes("User"+recipient));assert.ok(!notices[0].text.includes("777777")&&!notices[0].text.includes("User1"));
});
test("reset requires owner and exact confirmation; clears game without new draw or disclosure",async()=>{
 const f=fixture();await f.start();for(const id of [1,2,3])await f.join(id);await f.draw();
 const g=await f.state();
 await f.groupMsg("/del",2);assert.equal((await f.state()).phase,"drawn");
 await f.groupMsg("/del");const confirmation=f.sends.at(-1);assert.match(confirmation.text,/Жеребьёвка уже состоялась/);
 const button=confirmation.reply_markup.inline_keyboard[0][0].callback_data;
 await f.click(2,button,true);assert.equal((await f.state()).phase,"drawn");
 await f.click(1,button,true);const cleared=await f.state();assert.equal(cleared.phase,"voting");assert.notEqual(cleared.id,g.id);assert.deepEqual(cleared.members,{});assert.deepEqual(cleared.links,{});
 await f.click(1,button,true);assert.equal((await f.state()).id,cleared.id);
 await f.start(1000);const next=await f.state();assert.notEqual(next.id,g.id);assert.equal(next.phase,"open");assert.equal(next.budget,1000);assert.deepEqual(next.members,{});
});
test("reset cannot race successful receipt or an in-flight delivery",async()=>{
 const f=fixture();await f.start();for(const id of [1,2,3])await f.join(id);await f.draw();
 const g=await f.state();
 await f.groupMsg("/del");const reset=f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
 await f.click(1,"code:"+g.id);await f.dm(1,"123456");const send=f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
 let release,entered;const started=new Promise(resolve=>entered=resolve);
 f.api.copyMessage=async()=>{entered();await new Promise(resolve=>release=resolve);return {message_id:123};};
 const delivery=f.click(1,send);await started;
 await f.click(1,reset,true);assert.equal((await f.state()).phase,"drawn");
 await f.groupMsg("/del");assert.match(f.sends.at(-1).text,/Идёт передача/);
 release();await delivery;const end=await f.state();assert.equal(end.sent[1],true);assert.equal(Object.keys(end.codeSending).length,0);
});
test("full group triggers automatic draw once, before full group never starts",async()=>{
 const f=fixture();await f.start();
 for(const id of [1,2,3])await f.join(id);
 assert.equal((await f.state()).phase,"open");
 assert.equal(f.jobs.filter(j=>j.name==="autoDraw").length,0);
 await f.join(4);assert.equal(f.jobs.filter(j=>j.name==="autoDraw").length,1);
 const auto=f.jobs.shift();
 await Promise.all([f.bot.autoDraw(auto.input),f.bot.autoDraw(auto.input)]);
 let g=await f.state();assert.equal(g.phase,"drawn");assert.equal(g.autoDraw,true);assert.equal(Object.keys(g.links).length,4);
 const pairs=structuredClone(g.links);assert.equal(f.jobs.filter(j=>j.name==="notifyDraw").length,1);
 while(f.jobs.length){const job=f.jobs.shift();await f.bot[job.name](job.input);}
 assert.equal(Object.keys((await f.state()).notified).length,4);
 await f.bot.autoDraw(auto.input);await f.groupMsg("/close");assert.deepEqual((await f.state()).links,pairs);
 assert.match(f.edits.at(-1).text,/автоматически/);
});
test("membership changes, count mismatch or unavailable count stop auto draw; manual close still works",async()=>{
 const f=fixture();await f.start();for(const id of [1,2,3,4])await f.join(id);
 const job=f.jobs.find(j=>j.name==="autoDraw");assert.equal(job.name,"autoDraw");
 f.api.getChatMemberCount=async()=>6;
 await f.bot.autoDraw(job.input);assert.equal((await f.state()).phase,"open");
 f.api.getChatMemberCount=async()=>5;
 f.api.getChatMember=async({user_id})=>({status:user_id===4?"left":user_id===1?"administrator":"member"});
 await f.bot.autoDraw(job.input);assert.equal((await f.state()).phase,"open");
 f.api.getChatMemberCount=async()=>{throw Error("count unavailable")};
 await f.bot.autoDraw(job.input);assert.equal((await f.state()).phase,"open");
});
test("manual draw and automatic task cannot overwrite one another",async()=>{
 const f=fixture();await f.start();for(const id of [1,2,3,4])await f.join(id);
 const job=f.jobs.find(j=>j.name==="autoDraw");await f.groupMsg("/close");
 const confirm=f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
 await Promise.all([f.click(1,confirm,true),f.bot.autoDraw(job.input)]);
 const g=await f.state();assert.equal(g.phase,"drawn");assert.equal(Object.keys(g.links).length,4);
 assert.equal(f.jobs.filter(j=>j.name==="notifyDraw").length,1);
});
test("official Ozon/Wildberries links only and mixed-marketplace draw labels the recipient's PVZ",async()=>{
 assert.equal(marketplaceForLink("https://www.wildberries.ru/pvz/1"),"Wildberries");
 assert.equal(marketplaceForLink("https://wb.ru/pvz/1"),"Wildberries");
 assert.equal(marketplaceForLink("https://ozon.ru/t/1"),"Ozon");
 for(const bad of ["https://wildberries.ru.evil/t/1","https://wb.ru@evil/1","http://wb.ru/pvz/1","https://evil/wb.ru","https://wb.ru\\evil"])assert.equal(pickupLink(bad),null);
 const f=fixture();await f.start();const start=await f.state();
 await f.join(1);await f.dm(2,"/start santa_"+start.id);await f.dm(2,"https://www.wildberries.ru/pvz/2");await f.join(3);
 await f.draw();const g=await f.state();const giver=Number(Object.keys(g.links).find(k=>g.links[k]===2));
 const msg=f.sends.find(x=>x.chat_id===giver&&x.text.includes("Твой получатель:"));
 assert.match(msg.text,/ПВЗ Wildberries: https:\/\/www\.wildberries\.ru\/pvz\/2/);
 assert.match(msg.text,/QR-код/);assert.match(msg.text,/Не пересылай общий код/);
 assert.ok(f.sends.some(x=>x.chat_id===f.group&&x.text.includes("Ozon или Wildberries")));
 await f.click(giver,"code:"+g.id);
 assert.match(f.sends.at(-1).text,/QR-кода Wildberries/);
 await f.dm(giver,"",{photo:[{file_id:"dummy"}]});
 const confirm=f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
 await f.click(giver,confirm);
 assert.equal(f.copies.at(-1).chat_id,2);
});
test("recipient can request refreshed pickup code privately, duplicate suppressed, after receipt rejected",async()=>{
 const f=fixture();await f.start();for(const id of [1,2,3])await f.join(id);await f.draw();
 const g=await f.state(),giver=1,recipient=g.links[giver];
 const outsider=[1,2,3].find(id=>id!==recipient&&id!==giver);
 await f.click(giver,"code:"+g.id);await f.dm(giver,"123456");await f.click(giver,f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
 const received=f.sends.find(x=>x.chat_id===recipient&&x.text.includes("Код получения подарка доставлен"));
 assert.match(received.text,/в течение суток/);assert.equal(received.reply_markup.inline_keyboard[0][0].callback_data,"newcode:"+g.id);
 const marker=f.sends.length;
 await f.click(outsider,"newcode:"+g.id);
 assert.equal(f.sends.length,marker);
 await Promise.all([f.click(recipient,"newcode:"+g.id),f.click(recipient,"newcode:"+g.id)]);
 const prompts=f.sends.slice(marker).filter(x=>x.text.includes("просит новый код"));
 assert.equal(prompts.length,1);assert.equal(prompts[0].chat_id,giver);const refresh=prompts[0].reply_markup.inline_keyboard[0][0].callback_data;assert.equal(refresh,"code:"+g.id+":"+(await f.state()).codeRequests[recipient].at);
 assert.equal(f.sends.slice(marker).filter(x=>x.chat_id===f.group).length,0);
 await f.dm(recipient,"/newcode");assert.match(f.sends.at(-1).text,/недавно/);
 await f.click(giver,refresh);await f.dm(giver,"654321");await f.click(giver,f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
 assert.equal(f.copies.length,2);assert.equal(f.copies.at(-1).chat_id,recipient);
 assert.equal((await f.state()).codeRequests[recipient].fulfilled,true);
 await f.click(recipient,"received:"+g.id);
 await f.dm(recipient,"/newcode");assert.match(f.sends.at(-1).text,/уже подтверждено/);
});
test("optional wishes during onboarding are private and visible to the assigned giver; menu shows own PVZ",async()=>{
 const f=fixture();await f.start();const g=await f.state();
 await f.join(1);await f.dm(2,"/start santa_"+g.id);await f.click(2,"wish:"+g.id);
 await f.dm(2,"Хочу книгу про космос");await f.dm(2,"https://ozon.ru/t/pvz2");
 await f.join(3);
 const pre=await f.state();assert.equal(pre.members[2].wish,"Хочу книгу про космос");
 await f.click(2,"menu:"+g.id);assert.ok(f.sends.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data.startsWith("pvz:")));
 await f.click(2,"pvz:"+g.id);assert.match(f.sends.at(-1).text,/pvz2/);
 await f.draw();const d=await f.state(),giver=Number(Object.keys(d.links).find(k=>d.links[k]===2));
 assert.ok(f.sends.some(x=>x.chat_id===giver&&x.text.includes("Хочу книгу про космос")));
 assert.ok(!f.sends.some(x=>x.chat_id===f.group&&x.text.includes("Хочу книгу")));
 await f.click(1,"ordered:"+g.id);assert.equal((await f.state()).ordered[1],true);assert.ok(f.edits.some(x=>x.text.includes("Заказали: 1/3")));
});
test("daily reminders only for missing actions, one per day, can mute, no group notices",async()=>{
 const f=fixture();await f.start();for(const id of [1,2,3])await f.join(id);await f.draw();
 const g=await f.state();await f.click(1,"ordered:"+g.id);await f.click(2,"reminders:"+g.id);
 const marker=f.sends.length;
 await f.bot.reminderTick({});while(f.jobs.length){const job=f.jobs.shift();await f.bot[job.name](job.input);}
 const notices=f.sends.slice(marker).filter(x=>x.text.startsWith("🔔 Тайный Санта"));
 assert.equal(notices.length,1);assert.equal(notices[0].chat_id,3);
 await f.bot.reminderTick({});while(f.jobs.length){const job=f.jobs.shift();await f.bot[job.name](job.input);}
 assert.equal(f.sends.slice(marker).filter(x=>x.text.startsWith("🔔 Тайный Санта")).length,1);
});
test("private thank-you after gift received, last recipient can thank after completion, no forward origin",async()=>{
 const f=fixture();await f.start();for(const id of [1,2,3])await f.join(id);await f.draw();const g=await f.state();
 for(const id of [1,2,3]){
  await f.click(id,"code:"+g.id);await f.dm(id,"11111");await f.click(id,f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
  await f.click(g.links[id],"received:"+g.id);
 }
 const done=await f.state();assert.equal(done.phase,"finished");assert.deepEqual(done.links,{});assert.equal(done.thankTo[g.links[3]],3);
 const recipient=g.links[3],marker=f.copies.length;
 await f.click(recipient,"thanks:"+g.id);
 await f.dm(recipient,"Спасибо за подарок!");
 assert.equal(f.copies.length,marker+1);assert.equal(f.copies.at(-1).chat_id,3);
 await f.click(recipient,"thanks:"+g.id);assert.match(f.sends.at(-1).text,/уже отправлена/);
 assert.ok(!f.sends.some(x=>x.chat_id===f.group&&x.text.includes("Спасибо за подарок!")));
});
test("full voting starts automatically, changed votes count once, tied leaders choose cheaper amount",async()=>{
 const f=fixture(),deleted=[];f.api.deleteMessage=async p=>deleted.push(p);
 await f.groupMsg("/santa");const g=await f.state();
 await f.click(99,"vote:"+g.id+":500",true);assert.equal(Object.keys((await f.state()).votes).length,0);
 await f.click(1,"vote:"+g.id+":100",true);await f.click(1,"vote:"+g.id+":500",true);await f.click(1,"vote:"+g.id+":500",true);
 assert.equal(Object.keys((await f.state()).votes).length,1);assert.equal((await f.state()).votes[1],500);
 await f.click(2,"vote:"+g.id+":1000",true);await f.click(3,"vote:"+g.id+":1000",true);
 assert.equal((await f.state()).phase,"voting");assert.match(f.edits.at(-1).text,/3\/4 \(75%\)/);
 await f.click(4,"vote:"+g.id+":500",true);
 const opened=await f.state();assert.equal(opened.phase,"open");assert.equal(opened.budget,500);assert.deepEqual(opened.members,{});assert.equal(opened.voteSummary.automatic,true);
 assert.equal(f.pins.length,2);assert.ok(deleted.some(p=>p.message_id===g.pollMessage));assert.equal(f.unpinned.at(-1).message_id,g.pollMessage);
 await f.click(4,"vote:"+g.id+":3000",true);assert.equal((await f.state()).budget,500);
});
test("manual vote result launch accepts only leader after quorum and no second game when simultaneous voters",async()=>{
 const f=fixture();await f.groupMsg("/santa 1500");let g=await f.state();assert.ok(g.options.includes(1500));
 await f.click(1,"vote:"+g.id+":1500",true);await f.click(2,"vote:"+g.id+":1500",true);
 await f.click(1,"launch:"+g.id+":500",true);assert.equal((await f.state()).phase,"voting");
 await f.click(1,"launch:"+g.id+":1500",true);g=await f.state();assert.equal(g.phase,"open");assert.equal(g.budget,1500);assert.equal(g.voteSummary.automatic,false);
});
test("received participant consents to named group thank-you independently from private thanks",async()=>{
 const f=fixture();await f.start();for(const id of [1,2,3])await f.join(id);await f.draw();
 const g=await f.state(),r=g.links[1];await f.click(1,"code:"+g.id);await f.dm(1,"123456");await f.click(1,f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data);await f.click(r,"received:"+g.id);
 await f.click(r,"thanksgroup:"+g.id);assert.match(f.sends.at(-1).text,/от твоего имени/);await f.dm(r,"Не публиковать пока");assert.ok(!f.sends.some(x=>x.chat_id===f.group&&x.text.includes("Не публиковать пока")));await f.click(r,"thanksnamed:"+g.id);await f.dm(r,"Подарок отличный!");
 const group=f.sends.filter(x=>x.chat_id===f.group&&x.text.includes("Благодарность за подарок Санте от"));
 assert.equal(group.length,1);assert.match(group[0].text,/Подарок отличный!/);assert.match(group[0].text,new RegExp("User"+r));assert.doesNotMatch(group[0].text,/User1/);
 await f.click(r,"thanks:"+g.id);await f.dm(r,"Личное спасибо!");
 assert.equal(f.copies.at(-1).chat_id,1);assert.equal((await f.state()).thanksGroup[r],true);assert.equal((await f.state()).thanks[r],true);
});
test("first private /start explains organizers and participants, owner can add bot to group",async()=>{
 const f=fixture();await f.dm(1,"/start");const intro=f.sends.at(-1);
 assert.match(intro.text,/Организатор/);assert.match(intro.text,/администратором/);assert.match(intro.text,/начнётся автоматически, без команд/);assert.match(intro.text,/Участник/);assert.match(intro.text,/Wildberries/);
 assert.equal(intro.reply_markup.inline_keyboard[0][0].url,"https://t.me/mock_santa_bot?startgroup=santa&admin=delete_messages+pin_messages");
 await f.dm(2,"/start");assert.match(f.sends.at(-1).text,/Участник/);assert.equal(f.sends.at(-1).reply_markup,undefined);
 assert.equal(await f.state(),null);
});
test("owner promotes bot: directly creates pinned vote, duplicate event doesn't restart, own pin notices cleaned",async()=>{
 const f=fixture(),deleted=[];f.api.deleteMessage=async p=>deleted.push(p);
 const event={from:{id:1},chat:{id:f.group,type:"supergroup"},old_chat_member:{status:"member"},new_chat_member:{status:"administrator"}};
 await f.bot.membership(event);const g=await f.state();assert.equal(g.phase,"voting");assert.equal(f.pins.length,1);assert.equal(f.pins[0].message_id,g.pollMessage);
 assert.ok(!f.sends.some(x=>x.text.includes("Организатор, начни голосование")));
 await f.bot.membership(event);assert.equal((await f.state()).id,g.id);assert.equal(f.pins.length,1);
 await f.bot.message({chat:{id:f.group,type:"supergroup"},from:{id:999,is_bot:true},message_id:1234,pinned_message:{message_id:g.pollMessage}});
 assert.ok(deleted.some(x=>x.message_id===1234));
 await f.bot.message({chat:{id:f.group,type:"supergroup"},from:{id:1},message_id:1235,pinned_message:{message_id:99999}});
 assert.ok(!deleted.some(x=>x.message_id===1235));
 await f.bot.message({chat:{id:f.group,type:"supergroup"},from:{id:1},message_id:1236,new_chat_members:[{id:999,is_bot:true}]});
 assert.ok(deleted.some(x=>x.message_id===1236));
});
test("status is readable then deleted by exact cleanup receipt; poll and unrelated messages never deleted",async()=>{
 const f=fixture();await f.start();const g=await f.state();const deleted=[];f.api.deleteMessage=async p=>deleted.push(p);
 await f.groupMsg("/status",2);
 const job=f.jobs.find(j=>j.name==="cleanService");assert.ok(job);assert.equal(job.opts.delay,120);
 await f.bot.cleanService(job.input);await f.bot.cleanService(job.input);
 assert.equal(deleted.filter(x=>x.message_id===job.input.mid).length,1);
 await f.bot.cleanService({group:f.group,mid:g.panel});
 await f.bot.cleanService({group:f.group,mid:99999});
 assert.ok(!deleted.some(x=>x.message_id===g.panel||x.message_id===99999));
});
test('two voters all voted: minimum three, refresh stays actionable and preserves votes; third member restores leader',async()=>{const f=fixture();f.api.getChatMemberCount=async()=>3;await f.groupMsg('/santa');const poll=await f.state();await f.click(1,'vote:'+poll.id+':500',true);await f.click(2,'vote:'+poll.id+':500',true);let old=await f.state();assert.equal(old.phase,'voting');assert.equal(Object.keys(old.votes).length,2);assert.match(f.edits.at(-1).text,/минимум 3/);assert.ok(!f.edits.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data.startsWith('refreshvote:')));assert.ok(!f.edits.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data.startsWith('launch:')));await f.click(1,'launch:'+poll.id+':500',true);assert.deepEqual(await f.state(),old);f.api.getChatMemberCount=async()=>4;await f.groupMsg('/santa');assert.deepEqual(await f.state(),old);assert.ok(f.edits.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='launch:'+poll.id+':500'));await f.click(1,'launch:'+poll.id+':500',true);assert.equal((await f.state()).phase,'open');});
test('leader stale after concurrent vote and membership change refreshes without opening',async()=>{const f=fixture();await f.groupMsg('/santa');const p=await f.state();await f.click(1,'vote:'+p.id+':500',true);await f.click(2,'vote:'+p.id+':500',true);await f.click(2,'vote:'+p.id+':1000',true);await f.click(3,'vote:'+p.id+':1000',true);const old=await f.state();await f.click(1,'launch:'+p.id+':500',true);assert.deepEqual(await f.state(),old);assert.ok(f.edits.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='launch:'+p.id+':1000'));f.api.getChatMemberCount=async()=>8;await f.click(1,'launch:'+p.id+':1000',true);assert.deepEqual(await f.state(),old);assert.ok(!f.edits.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data.startsWith('launch:')));});

test('CAS race: concurrent vote after leader check does not open; latest controls restored',async()=>{const f=fixture();await f.groupMsg('/santa');const p=await f.state();await f.click(1,'vote:'+p.id+':500',true);await f.click(2,'vote:'+p.id+':500',true);let calls=0;f.api.getChatMemberCount=async()=>{if(++calls===2){const g=await f.state();g.votes[3]=1000;g.revision++;await f.kv.set('santa:game',g);}return 5;};await f.click(1,'launch:'+p.id+':500',true);const current=await f.state();assert.equal(current.phase,'voting');assert.equal(Object.keys(current.votes).length,3);assert.ok(f.edits.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='launch:'+p.id+':500'));assert.ok(!f.edits.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data.startsWith('refreshvote:')));});

test('membership events automatically refresh voting and registration; valid votes preserved, departed vote ignored',async()=>{const f=fixture();let count=3;let departed=false;f.api.getChatMemberCount=async()=>count;const original=f.api.getChatMember;f.api.getChatMember=async x=>x.user_id===2&&departed?{status:'left'}:original(x);await f.groupMsg('/santa');const p=await f.state();await f.click(1,'vote:'+p.id+':500',true);await f.click(2,'vote:'+p.id+':500',true);const old=await f.state(),sent=f.sends.length;count=4;const membership={chat:{id:f.group,type:'supergroup'},from:{id:3},old_chat_member:{status:'left'},new_chat_member:{status:'member'}};await f.bot.chatMember(membership);assert.deepEqual(await f.state(),old);assert.equal(f.sends.length,sent);assert.ok(f.edits.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='launch:'+p.id+':500'));departed=true;count=3;await f.bot.chatMember({...membership,old_chat_member:{status:'member'},new_chat_member:{status:'left'}});assert.deepEqual(await f.state(),old);assert.match(f.edits.at(-1).text,/1\/2/);assert.ok(!f.edits.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data.startsWith('launch:')));departed=false;count=4;await f.bot.message({chat:{id:f.group,type:'supergroup'},from:{id:3},message_id:900,new_chat_members:[{id:3}]});assert.equal((await f.state()).phase,'voting');await f.click(1,'launch:'+p.id+':500',true);assert.equal((await f.state()).phase,'open');await f.join(1);const state=await f.state();count=5;await f.bot.chatMember(membership);assert.deepEqual(await f.state(),state);assert.match(f.edits.at(-1).text,/1\/4/);assert.equal((await f.state()).phase,'open');});
test('all valid votes after member leaves automatically opens once; no early draw',async()=>{const f=fixture();let count=5;f.api.getChatMemberCount=async()=>count;await f.groupMsg('/santa');const p=await f.state();for(const id of [1,2,3])await f.click(id,'vote:'+p.id+':500',true);assert.equal((await f.state()).phase,'voting');count=4;const m={chat:{id:f.group,type:'supergroup'},from:{id:4},old_chat_member:{status:'member'},new_chat_member:{status:'left'}};await Promise.all([f.bot.chatMember(m),f.bot.chatMember(m)]);const g=await f.state();assert.equal(g.phase,'open');assert.equal(Object.keys(g.members).length,0);assert.equal(f.pins.length,2);assert.equal(f.jobs.filter(j=>j.name==='autoDraw').length,0);});

test("organizer adds arbitrary budget to existing poll without resetting votes or pin; duplicate and bounds safe",async()=>{const f=fixture(),deleted=[];f.api.deleteMessage=async p=>{deleted.push(p);return true;};await f.groupMsg("/santa");const p=await f.state();await f.click(1,"vote:"+p.id+":500",true);const old=await f.state();await f.groupMsg("/santa 1500",2);assert.deepEqual(await f.state(),old);await f.groupMsg("/santa 1500");let g=await f.state();assert.equal(g.id,old.id);assert.equal(g.pollMessage,old.pollMessage);assert.deepEqual(g.votes,old.votes);assert.deepEqual(g.options,[100,300,500,1000,1500,3000,5000]);assert.ok(f.edits.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.callback_data==="vote:"+p.id+":1500"));assert.ok(deleted.length>0);await f.groupMsg("/santa 01500");assert.deepEqual(await f.state(),g);for(const x of ["0","100001","1e3","1.5","bad","2 extra"])await f.groupMsg("/santa "+x);assert.deepEqual(await f.state(),g);await Promise.all([f.groupMsg("/santa 1700"),f.click(2,"vote:"+p.id+":1500",true)]);g=await f.state();assert.equal(g.votes[2],1500);assert.ok(g.options.includes(1700));assert.equal(g.phase,"voting");for(const a of [2000,2100,2200,2300,2400])await f.groupMsg("/santa "+a);g=await f.state();assert.equal(g.options.length,12);await f.groupMsg("/santa 99999");assert.deepEqual(await f.state(),g);await f.click(1,"vote:"+p.id+":1500",true);await f.click(1,"launch:"+p.id+":1500",true);const open=await f.state();assert.equal(open.phase,"open");await f.groupMsg("/santa 1501");assert.deepEqual(await f.state(),open);await f.click(1,"launch:"+p.id+":1500",true);assert.deepEqual(await f.state(),open);});
test("fresh arbitrary custom budget accepted at endpoints; invalid amount cannot start poll",async()=>{const f=fixture();await f.groupMsg("/santa 100001");assert.equal(await f.state(),null);await f.groupMsg("/santa 100000");const g=await f.state();assert.ok(g.options.includes(100000));assert.equal(g.phase,"voting");});

test("manual draw publishes one new pinned status, exact old panel removed only after new pin verification, progress uses new ID",async()=>{const f=fixture(),deleted=[];const orig=f.api.deleteMessage;f.api.deleteMessage=async p=>{deleted.push({p,pinned:f.pins.at(-1)?.message_id});return orig(p);};await f.start();for(const id of [1,2,3])await f.join(id);const old=(await f.state()).panel;await f.groupMsg("/close");const btn=f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data;await Promise.all([f.click(1,btn,true),f.click(1,btn,true)]);let g=await f.state();assert.equal(g.phase,"drawn");assert.notEqual(g.panel,old);assert.equal(g.drawPanel.state,"pinned");assert.equal(g.drawPanel.cleanup,"deleted");assert.equal(f.pins.at(-1).message_id,g.panel);assert.ok(deleted.some(x=>x.p.message_id===old&&x.pinned===g.panel));assert.equal(f.sends.filter(x=>x.chat_id===f.group&&x.text.includes("Жеребьёвка завершена.")).length,1);const links=structuredClone(g.links),mid=g.panel;await f.click(1,btn,true);await f.bot.autoDraw({game:g.id});await f.click(1,"ordered:"+g.id);g=await f.state();assert.deepEqual(g.links,links);assert.equal(g.panel,mid);assert.equal(f.sends.filter(x=>x.chat_id===f.group&&x.text.includes("Жеребьёвка завершена.")).length,1);assert.equal(f.edits.at(-1).message_id,mid);assert.match(f.edits.at(-1).text,/Заказали: 1\/3/);assert.equal(f.edits.at(-1).reply_markup.inline_keyboard[0][0].url,"https://t.me/mock_santa_bot?start=menu_"+g.id);});
test("uncertain draw-status send is never repeated; exact received message can resume pin, old deletion refusal is recorded",async()=>{const f=fixture();await f.start();for(const id of [1,2,3])await f.join(id);const old=(await f.state()).panel;const original=f.api.sendMessage;let attempts=0;f.api.sendMessage=async p=>{if(p.chat_id===f.group&&p.text.includes("Жеребьёвка завершена.")){attempts++;throw Error("unknown send");}return original(p);};await f.draw();let g=await f.state();assert.equal(g.drawPanel.state,"unknown");assert.equal(g.panel,old);await f.bot.syncPanel({game:g.id});assert.equal(attempts,1);const h=fixture();await h.start();for(const id of [1,2,3])await h.join(id);const prior=(await h.state()).panel,pin=h.api.pinChatMessage;h.api.pinChatMessage=async()=>{throw Error("pin refused");};await h.draw();g=await h.state();assert.equal(g.panel,prior);assert.equal(g.drawPanel.state,"sent");const newMid=g.drawPanel.newPanel;h.api.pinChatMessage=pin;h.api.deleteMessage=async p=>{if(p.message_id===prior)throw Error("message can't be deleted");return true;};await h.bot.syncPanel({game:g.id});g=await h.state();assert.equal(g.panel,newMid);assert.equal(g.drawPanel.cleanup,"unpinned_only");assert.equal(h.sends.filter(x=>x.chat_id===h.group&&x.text.includes("Жеребьёвка завершена.")).length,1);});

test("legacy anonymous pending thank-you remains anonymous and named photo requires explicit confirmation",async()=>{const f=fixture();await f.start();for(const id of [1,2,3])await f.join(id);await f.draw();const g=await f.state();for(const giver of [1,2]){await f.click(giver,"code:"+g.id);await f.dm(giver,"123456");await f.click(giver,f.sends.at(-1).reply_markup.inline_keyboard[0][0].callback_data);await f.click(g.links[giver],"received:"+g.id);}const a=g.links[1],b=g.links[2];await f.kv.set("santa:thanks:"+a,{game:g.id,scope:"group"});await f.dm(a,"Старый анонимный текст");const old=f.sends.find(x=>x.chat_id===f.group&&x.text.includes("Старый анонимный текст"));assert.match(old.text,/Анонимная благодарность/);assert.doesNotMatch(old.text,/User|@user/);await f.click(b,"thanksgroup:"+g.id);await f.dm(b,"",{photo:[{file_id:"fixture"}]});assert.equal(f.copies.filter(x=>x.chat_id===f.group).length,0);await f.click(b,"thanksnamed:"+g.id);await f.dm(b,"",{photo:[{file_id:"fixture"}],caption:"ignored caption"});const copies=f.copies.filter(x=>x.chat_id===f.group);assert.equal(copies.length,1);assert.equal(copies[0].caption,"💌 Благодарность за подарок Санте от User"+b+" (@user"+b+")");assert.doesNotMatch(copies[0].caption,/User2[0-9]|ignored caption/);});

test("four-member cycle excludes only direct order, each of five alternatives has equal branch weight, three keeps both",()=>{const ids=[7,2,9,4],direct=Object.fromEntries(ids.map((id,i)=>[id,ids[(i+1)%ids.length]])),counts=new Map();for(let i=0;i<10;i++)for(let j=0;j<2;j++){const values=[(i+.5)/10,(j+.5)/2];const m=shuffledCycle(ids,()=>values.shift()??0);assert.notDeepEqual(m,direct);const key=JSON.stringify(m);counts.set(key,(counts.get(key)||0)+1);}assert.equal(counts.size,5);assert.deepEqual([...counts.values()].sort(),[4,4,4,4,4]);assert.notDeepEqual(shuffledCycle(ids,()=>0),direct);assert.notDeepEqual(shuffledCycle([1,2,3],()=>0),shuffledCycle([1,2,3],()=>.99));});
test("existing open game uses new draw rule once; retry preserves assigned cycle",async()=>{const f=fixture();await f.start();for(const id of [1,2,3,4])await f.join(id);const before=await f.state();assert.equal(before.phase,"open");const ids=Object.values(before.members).map(p=>p.id),direct=Object.fromEntries(ids.map((id,i)=>[id,ids[(i+1)%ids.length]]));await f.draw();const done=await f.state();assert.equal(done.phase,"drawn");assert.notDeepEqual(done.links,direct);await f.bot.autoDraw({game:done.id});assert.deepEqual((await f.state()).links,done.links);});
