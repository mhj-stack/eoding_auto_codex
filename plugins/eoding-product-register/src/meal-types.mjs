/** ERP meal options (label → type id), read from the itinerary day form. 17 is free text (직접입력). */
export const MEAL_TYPES = new Map([['기내식', 1], ['호텔식', 2], ['현지식', 3], ['특별식', 4], ['한식', 5], ['일식', 6], ['중식', 7], ['도시락', 8], ['리조트식', 9], ['선상식', 10], ['열차식', 11], ['자유식', 12], ['뷔페식', 13], ['카이세키', 14], ['미정/기타', 15], ['불포함', 16], ['클럽식', 18]]);
/** What ERP stores for an approved meal text: a listed option carries no text, anything else is free text. */
export const nativeMeal = text => MEAL_TYPES.has(text) ? { type: MEAL_TYPES.get(text), text: '' } : { type: 17, text };
