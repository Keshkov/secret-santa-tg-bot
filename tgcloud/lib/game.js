// Pure game rules; no Bot API or persistence.
export const MAX_MEMBERS = 30;
export const OWNER_ID = 0; // Default denies privileged actions; router uses the organizer of each group.
export function nameOf(u) {
  return [u.first_name, u.last_name].filter(Boolean).join(" ").replace(/[\r\n]/g," ").slice(0,100) || "Участник";
}
export function marketplaceForLink(input) {
  const s=String(input||"").trim();
  if(s.length>500||/[\u0000-\u001f\u007f]/.test(s))return null;
  // Accept known official storefront domains only; no fetching or following redirects.
  if(/^https:\/\/(?:www\.)?ozon\.(?:ru|com)\/[^\s<>\\]+$/i.test(s))return "Ozon";
  if(/^https:\/\/(?:www\.|global\.|pvz\.)?(?:wildberries\.ru|wb\.ru)\/[^\s<>\\]+$/i.test(s))return "Wildberries";
  return null;
}
export function pickupLink(input) {
  const s=String(input||"").trim();
  return marketplaceForLink(s)?s:null;
}
export function ozonLink(input) { return marketplaceForLink(input)==="Ozon"?pickupLink(input):null; }
export function shuffledCycle(ids, random=Math.random) {
  if (ids.length < 3 || new Set(ids).size !== ids.length) throw Error("not enough distinct participants");
  // Fix one anchor: every directed cycle has exactly one such representation.
  // For 4+ members, exclude only the input-order cycle, not its reverse.
  // While the prefix still matches, the identity branch has (k-1)!-1
  // completions; every other branch has (k-1)! completions. Sample accordingly.
  // No rejection loop, including with a deterministic test RNG.
  const a=[ids[0]],rest=ids.slice(1);
  let matches=ids.length>=4;
  while(rest.length){
    const k=rest.length;let j=0;
    if(k>1){
      const r=random();
      if(matches){
        let f=1;for(let i=2;i<k;i++)f*=i;
        const p=(f-1)/(k*f-1);
        j=r<p?0:1+Math.min(k-2,Math.floor((r-p)/(1-p)*(k-1)));
      }else j=Math.floor(r*k);
    }
    if(j!==0)matches=false;
    a.push(rest.splice(j,1)[0]);
  }
  return Object.fromEntries(a.map((id,i)=>[id,a[(i+1)%a.length]]));
}
export function display(p) { return p.name + (p.username ? " (@"+p.username+")" : ""); }
export function participant(u, link) { return {id:u.id,name:nameOf(u),username:typeof u.username==="string"&&/^[A-Za-z0-9_]{1,32}$/.test(u.username)?u.username:"",link}; }
export function freshGame(id,group,owner,budget,anonymous) {
  return {id,group,owner,budget,anonymous,phase:"open",members:{},links:{},notified:{},sent:{},received:{},revision:0,created:Date.now()};
}
