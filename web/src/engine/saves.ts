// Pure helpers for the save slots, kept free of browser and network code so they can be
// unit-tested (tests/unit/saves/).

export interface SlotRow { slot: number; label: string; chapter: string; savedAt: string }

/** One row per slot 0..slots-1: the server's copy when it has one, else this browser's,
 *  else an empty row. `label` is the player's name for the save, or "" — the screen
 *  shows "Chưa đặt tên"/"Untitled" in the player's language for an empty one. */
export function slotRows(
  slots: number,
  remote: { slot: number; label?: string; chapter: string; updatedAt: string }[] | null | undefined,
  local: Record<number, { label: string; chapter: string; savedAt: string }>,
): SlotRow[] {
  const out: SlotRow[] = [];
  for (let i = 0; i < slots; i++) {
    const r = remote?.find((x) => x.slot === i);
    if (r) out.push({ slot: i, label: r.label ?? "", chapter: r.chapter, savedAt: r.updatedAt });
    else if (local[i]) out.push({ slot: i, label: local[i].label, chapter: local[i].chapter, savedAt: local[i].savedAt });
    else out.push({ slot: i, label: "", chapter: "", savedAt: "" });
  }
  return out;
}
