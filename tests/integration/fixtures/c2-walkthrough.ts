// Chapter 2 answers, from the dialogue doc "Chương 2 — bản làm lại (2/12)" and the
// chapter data. Kept apart from the spec so a content change shows up here first.
export const C2 = {
  /** Prayer rows → option ids, and two wrong prayers with the cast they must give. */
  prayer: { god: "thanhhoang", name: "quysuu", home: "van" },
  prayerRefused: { god: "thocong", name: "quysuu", home: "van" }, // wrong god → quẻ Âm
  prayerLaughed: { god: "thanhhoang", name: "y1973", home: "hanoi" }, // right god, wrong age/home → quẻ Tiếu
  casts: 3,
  chest: "b5", // 己未 = 1979
  chestTrap: "b2", // 己酉 = 1969, shares the first character
  translate: { l1: "the", l2: "quy", l3: "sieu", l4: "giap" },
  /** The dark sanctum: the four signs of someone there tonight (the rest are decoys). */
  search: ["candle_l", "curtain_r", "chest", "floor"],
  ledger: { man: "13/6", nhi: "15/12" },
  ledgerOneWrong: { man: "13/6", nhi: "20/1" }, // the solar date left in
  /** Graves in lunar death-day order; the solar order would start with "can". */
  graves: ["lua", "man", "luc", "tao", "nhi", "can"],
};
