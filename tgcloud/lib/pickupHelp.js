export const pickupGuide="📍 Как найти ссылку на ПВЗ\n\n🔵 Ozon: на главной нажми «Пункт Ozon» сверху → «Выберите адрес доставки» → ⋯ рядом именно с пунктом Ozon (не курьерским адресом) → «Поделиться» или «Копировать адрес». Пришли ссылку на ПВЗ или нажми «Адрес ПВЗ Ozon» и вставь адрес. На сайте можно найти пункт по адресу на карте.\n\n🟣 Wildberries: нажми текущий адрес на главной → «Доставка» → «Пункт выдачи» → ⋯ рядом с выбранным ПВЗ → «Скопировать адрес». Затем нажми «Адрес ПВЗ Wildberries» и вставь адрес.\n\n⚠️ Не присылай ссылку на товар или заказ, домашний адрес, скриншот личного кабинета, штрихкод или код получения.";

export const addressRows=g=>[[{text:"🔵 Адрес ПВЗ Ozon",callback_data:"addr:"+g.id+":oz"},{text:"🟣 Адрес ПВЗ Wildberries",callback_data:"addr:"+g.id+":wb"}]];
export function parsePickupAddress(input){
  if(typeof input!=="string"||input.length>240||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>{}@\p{Cf}]/u.test(input))return null;
  const s=input.trim().replace(/\s+/gu," ");
  if(!s||s.length>180||/^[\p{N}\p{P}\p{S}\s]+$/u.test(s))return null;
  // Free-form text, no address grammar. Guard accidental submission of links, contacts or pickup codes.
  if(/(?:https?:\/\/|www\.|(?:\b[\p{L}\p{N}-]+\.)+(?:ru|рф|com|net|org|io|app|me)\b|(?:\d[ ()+.-]?){7,})/iu.test(s))return null;
  if(/(?:^|[^\p{L}])(?:домашний|домашняя|квартира|квартиры|кв\.?|подъезд|домофон|этаж|телефон|тел\.?|код|пароль|заказ|штрихкод|email)(?=$|[^\p{L}])/iu.test(s))return null;
  return s;
}
export const pickupMarketplace=p=>p?.delivery?.marketplace||null;
export const pickupAddressText=p=>p?.delivery?.address||null;
