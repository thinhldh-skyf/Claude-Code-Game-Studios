# ADR-0001: Cấu trúc engine web và cách vẽ giao diện

## Status

Proposed

> **Who may move this to `Accepted`: the user, or `technical-director` on the
> user's explicit confirmation. No other agent, and no skill on its own.**

## Date

2026-12-01

## Last Verified

2026-12-01

## Decision Makers

Người dùng (chủ dự án) · đề xuất bởi Claude sau 6 vòng review Chương 1 (QA, thiết kế, UX/trợ năng).

## Summary

Engine web của Hình Nhân (TypeScript thuần + DOM, Vite, server Go, nội dung JSON) chạy được nhưng
`game.ts` và `puzzles.ts` đã quá lớn, và cách vẽ lại "xóa rồi dựng lại DOM" liên tục gây lỗi focus,
thông báo trình đọc màn hình và chồng menu. Quyết định: **giữ** TypeScript thuần + kiến trúc
data-driven, **không** viết lại bằng framework lớn; tách engine thành các module nhỏ, dùng
**Preact** (≈4 KB) chỉ cho lớp giao diện (câu đố, menu, cận cảnh, hội thoại), và dựng lưới test tự
động trước khi đụng code.

## Engine Compatibility

| Field | Value |
|-------|-------|
| **Engine** | Web (TypeScript 5.6, Vite 5.4, trình duyệt evergreen); server Go |
| **Domain** | UI / Core |
| **Layer** | Foundation |
| **Knowledge Risk** | LOW — Preact 10, Playwright, Vitest/node:test đều là công nghệ ổn định trước mốc kiến thức |
| **References Consulted** | Mã nguồn `web/src/engine/*`, `content/chapters/c1.json`, `tools/content/validate.mjs`, báo cáo review vòng 1–6 (`production/qa/review-c1/`) |
| **Post-Cutoff APIs Used** | None |
| **Verification Required** | Test end-to-end chơi trọn Chương 1 phải qua trước và sau mỗi bước tách; kiểm tra bàn phím + trình đọc màn hình ở các câu đố đã chuyển sang Preact |

## ADR Dependencies

| Field | Value |
|-------|-------|
| **Depends On** | None |
| **Enables** | Sản xuất Chương 2–10 (chỉ thêm nội dung + loại câu đố mới) |
| **Blocks** | Bắt đầu Chương 2 nên chờ ít nhất Giai đoạn 0–2 của kế hoạch |
| **Ordering Note** | Lưới test (Giai đoạn 0) phải có trước mọi thay đổi cấu trúc |

## Context

### Problem Statement

Chương 1 sắp xong và còn 9 chương. Mỗi chương thêm cảnh, câu đố, cận cảnh. Nếu giữ cấu trúc hiện
tại, mỗi loại câu đố mới sẽ phình `puzzles.ts` thêm, và mỗi thay đổi giao diện lại có nguy cơ làm
hỏng focus/trợ năng như đã thấy ở các vòng review. Đây là lúc rẻ nhất để sửa.

### Current State

| File | Dòng | Vai trò |
|---|---|---|
| `game.ts` | 777 | Một lớp `Game` làm hết: boot, điều hướng màn hình, chồng menu (`pushView`/`popView`/`modal`), lưu/tải, tự lưu, hẹn giờ cảnh, chạy hotspot, gợi ý & hương, mẹo, toast, cận cảnh, kết thúc — khoảng 80 phương thức |
| `puzzles.ts` | 1026 | 13 loại câu đố (`codelock`, `sequence`, `choose`, `match`, `tuning`, `reveal`, `form`, `assemble`, `incense`, `counter`, `wheels`, `rotate`, `almanac`) + khung chung + trợ năng trong một file |
| `screens.ts` | 331 | Menu, sổ ghi chép, cài đặt, gợi ý |
| còn lại | ~2200 | `scene`, `closeup`, `dialogue`, `overlays`, `script`, `state`, `calendar`, `lunar`, `timers`… |

Điểm tốt nên giữ:
- Nội dung tách hẳn khỏi engine (cảnh, câu đố, thoại, gợi ý là JSON + i18n vi/en).
- Kiểu dữ liệu rõ (`types.ts`) và trình kiểm tra nội dung (`validate.mjs`).
- Không phụ thuộc thư viện lúc chạy, bundle ≈100 KB JS.

Vấn đề đo được:
- Vẽ lại bằng cách xóa DOM → mất focus, trình đọc màn hình không đọc lại, phải vá bằng
  `keepFocus`, `restoreFocus`, `setStatus`, `focusKey`. Ít nhất 9 lỗi qua 6 vòng review có gốc ở đây.
- 306 chuỗi style viết thẳng trong code → khó khớp canvas/Figma, khó đổi giao diện chung.
- Test tự động: 2 file (lịch âm, hẹn giờ — 16 bài). Chơi trọn chương đang được kiểm tra bằng tay.

### Constraints
- Người chơi thử đang chơi Chương 1: hành vi game không được đổi trong lúc tách (refactor thuần).
- Một người làm (cộng Claude): tách theo bước nhỏ, mỗi bước chạy được và có thể dừng.
- Nội dung JSON và save hiện có phải còn dùng được (không đổi định dạng save).

### Requirements
- Thêm một loại câu đố mới = thêm một file + một mục trong bảng loại, không sửa file khác.
- Focus, thông báo trình đọc màn hình và chồng menu được xử lý một chỗ, không vá từng câu đố.
- Chơi trọn Chương 1 tự động trong CI (dưới 2 phút).
- Không tăng bundle quá 15 KB gzip.

## Decision

1. **Giữ** TypeScript thuần + Vite + kiến trúc data-driven. Không viết lại bằng React/Vue/engine game.
2. **Tách `game.ts`** thành các dịch vụ nhỏ có giao diện rõ, `Game` chỉ còn điều phối và cài
   `Runtime` cho kịch bản.
3. **Tách `puzzles.ts`** thành `puzzles/<loại>.ts` + `puzzles/shell` + `puzzles/check.ts` (hàm kiểm tra
   đáp án thuần, test được).
4. **Dùng Preact** cho lớp giao diện có trạng thái (câu đố, menu, cận cảnh, hội thoại). Cảnh, HUD đơn
   giản, kịch bản, trạng thái vẫn là TypeScript thuần. Chuyển dần từng màn, cái cũ và mới chạy song song.
5. **Đưa style vào CSS**: class + token (màu, cỡ chữ, khoảng cách) khớp canvas; code chỉ giữ style
   phụ thuộc dữ liệu (vị trí hotspot, góc xoay…).
6. **Lưới test trước**: Playwright chơi trọn Chương 1; unit test cho `evalCond`/`runActions`, hàm kiểm
   tra đáp án, hẹn giờ, lịch âm.

### Architecture Diagram

```
content/*.json ──► content.ts ─┐
                                ▼
            ┌──────────── Game (điều phối, cài Runtime) ────────────┐
            │  router     saves     timers    hints    tips/toasts  │
            │  (cảnh)     (lưu/tải) (hẹn giờ) (hương)  (mẹo)        │
            └──────┬───────────────────┬─────────────────┬──────────┘
                   │                   │                 │
            script.ts (kịch bản)   state.ts         ui/ViewStack
                                                    (modal, inert, focus,
                                                     live region — 1 chỗ)
                                                         │
                     ┌──────────────┬────────────┬───────┴──────┐
                  scene (DOM)   puzzles/*      closeup       screens/*
                  + HUD          (Preact)      (Preact)      (Preact)
```

### Key Interfaces

```ts
// ui/viewStack.ts — mọi lớp phủ đi qua đây
interface ViewStack {
  open(layer: Layer, opts: { modal: boolean; label: string }): LayerHandle; // inert phía dưới, nhớ focus
  close(handle: LayerHandle): void;                                          // gỡ inert, trả focus
  announce(text: string, mode?: "polite" | "assertive"): void;               // một live region chung
}

// puzzles/registry.ts — thêm loại câu đố = thêm 1 dòng
type PuzzleView<P extends AnyPuzzle> = (props: { def: P; deps: PuzzleDeps; done(ok: boolean): void }) => VNode;
const registry: { [K in AnyPuzzle["kind"]]: PuzzleView<Extract<AnyPuzzle, { kind: K }>> };

// puzzles/check.ts — thuần, không DOM
function checkSequence(def: SequencePuzzle, picked: string[]): "ok" | "mirror" | "order" | "trap" | "wrong";
function checkWheels(def: WheelsPuzzle, idx: number[]): { ok: boolean; badCols: number[] };
```

### Implementation Guidelines
- Hành vi người chơi thấy **must never** đổi trong một bước tách; mỗi bước phải qua test chơi trọn chương.
- Mọi lớp phủ **must** mở/đóng qua `ViewStack`; không file nào tự đặt `inert` hay tự trả focus.
- Mọi dòng trạng thái/phản hồi **must** đi qua `ViewStack.announce` hoặc một component `Status` dùng chung.
- Logic kiểm tra đáp án **must** nằm trong `puzzles/check.ts` và có unit test.
- Code **must never** chứa chuỗi chữ hiển thị; mọi chữ qua i18n (giữ quy tắc hiện tại).
- Style tĩnh **must** nằm trong CSS; style trong code chỉ cho giá trị lấy từ dữ liệu.
- Không đổi định dạng save; nếu buộc phải đổi, **must** có bước chuyển đổi save cũ.

## Alternatives Considered

### Alternative 1: Giữ nguyên, chỉ vá khi có lỗi
- **Pros**: Không tốn công bây giờ.
- **Cons**: Mỗi chương thêm 2–4 loại câu đố vào một file 1000+ dòng; lỗi focus/trợ năng lặp lại; không có test chơi trọn chương.
- **Rejection Reason**: Chi phí tăng theo từng chương; review đã cho thấy lỗi lặp.

### Alternative 2: Viết lại bằng React
- **Pros**: Hệ sinh thái lớn, vẽ khai báo.
- **Cons**: Nặng hơn (≈45 KB gzip), viết lại gần hết UI, rủi ro trong lúc đang chơi thử; không tự giải quyết file lớn hay thiếu test.
- **Estimated Effort**: Lớn gấp 2–3 lần phương án chọn.
- **Rejection Reason**: Được ít hơn Preact mà tốn hơn nhiều.

### Alternative 3: Chuyển sang Godot / engine game
- **Pros**: Công cụ dựng cảnh, xuất mobile.
- **Cons**: Mất toàn bộ engine web và server Go đã làm; người dùng đã chọn web + Go để có một cổng và độ trễ thấp.
- **Rejection Reason**: Trái với quyết định stack ban đầu; không có lý do kỹ thuật buộc phải đổi.

### Alternative 4: Giữ thuần, tự viết helper "cập nhật tại chỗ" thay vì Preact
- **Pros**: Không thêm thư viện.
- **Cons**: Thực chất là tự viết một bộ so khớp DOM nhỏ; phải tự bảo trì, tự test.
- **Rejection Reason**: Preact đã giải đúng bài này với ≈4 KB. Giữ làm phương án dự phòng nếu người dùng không muốn thêm thư viện.

## Consequences

### Positive
- Thêm loại câu đố/màn mới mà không đụng file khác; dễ chia việc cho nhiều agent.
- Lỗi focus/trợ năng xử lý một chỗ; bỏ được các bản vá `keepFocus`/`restoreFocus`.
- Có lưới test: sửa gì cũng biết ngay chương còn chơi được không.
- Chỉnh giao diện theo canvas/Figma bằng CSS, không phải sửa code.

### Negative
- Thêm một phụ thuộc lúc chạy (Preact) và bước JSX trong build.
- Tốn công vài phiên làm việc trước khi bắt đầu Chương 2.
- Trong lúc chuyển dần, hai cách vẽ cùng tồn tại.

### Neutral
- Cấu trúc thư mục `web/src/engine/` đổi; nội dung JSON không đổi.

## Risks
- **Đổi hành vi ngoài ý muốn khi tách** → Giai đoạn 0 có test chơi trọn chương; mỗi bước nhỏ, commit riêng.
- **Preact + Vite cấu hình JSX sai** → thử trên một câu đố nhỏ (`choose`) trước khi chuyển các câu khác.
- **Kéo dài, chặn Chương 2** → mỗi giai đoạn tự đứng được; có thể dừng sau Giai đoạn 2 mà vẫn có lợi.
- **Save cũ hỏng** → không đổi định dạng save; test tải save mẫu của Chương 1.

## GDD Requirements Addressed

| GDD System | Requirement | How This ADR Addresses It |
|------------|-------------|--------------------------|
| Chương 1 GDD (bản 2) | 12 câu đố, cận cảnh, gợi ý 3 mức bằng hương | Câu đố tách theo loại, kiểm tra đáp án test được; gợi ý/hương thành một dịch vụ riêng |
| Chương 1 GDD — trợ năng | Chơi được bằng bàn phím, cỡ chữ, giảm chuyển động, giảm hù dọa | Focus/modal/live region xử lý một chỗ qua `ViewStack` |
| Game Bible — 10 chương | Mỗi chương thêm cơ chế mới | Thêm loại câu đố = thêm file + đăng ký, không sửa engine |

## Performance Implications
- **CPU**: Không đáng kể; Preact chỉ chạy khi mở câu đố/menu.
- **Memory**: Không đáng kể.
- **Load Time**: Bundle +≈4–6 KB gzip; có thể tách tải câu đố theo chương.
- **Network**: Không đổi.

## Migration Plan

Xem chi tiết từng bước ở `production/engine-refactor-plan.md`. Tóm tắt: Giai đoạn 0 lưới test →
1 tách `game.ts` → 2 tách `puzzles.ts` → 3 chuyển lớp UI sang Preact → 4 đưa style vào CSS →
5 công cụ nội dung cho Chương 2+.

**Rollback plan**: Mỗi giai đoạn là một nhánh/commit riêng và giữ nguyên hành vi; quay lại commit
trước giai đoạn nếu test chơi trọn chương không qua. Nếu không muốn Preact, dừng sau Giai đoạn 2 và
dùng Alternative 4 cho phần vẽ lại.

## Validation Criteria
- Test Playwright chơi trọn Chương 1 qua, chạy dưới 2 phút, trước và sau mỗi giai đoạn.
- `game.ts` < 300 dòng; không file engine nào > 400 dòng.
- `keepFocus`, `restoreFocus`, `focusKey` bị xóa; không còn `inert` đặt ngoài `ViewStack`.
- Thêm thử một loại câu đố giả chỉ cần 1 file mới + 1 dòng đăng ký.
- Review UX/trợ năng vòng tiếp theo không còn lỗi focus/thông báo.

## Related
- Kế hoạch thực hiện: `production/engine-refactor-plan.md`
- Báo cáo review Chương 1: `production/qa/review-c1/`
- Mã: `web/src/engine/game.ts`, `web/src/engine/puzzles.ts`, `web/src/engine/screens.ts`
