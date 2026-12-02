# Kế hoạch tái cấu trúc engine web — trước Chương 2

> Quyết định kiến trúc: [ADR-0001](../docs/architecture/adr-0001-web-engine-ui-structure.md) (trạng thái: **Proposed** — chờ bạn duyệt).
> Nguyên tắc: **refactor thuần** — người chơi không thấy gì khác. Mỗi giai đoạn tự đứng được, có thể dừng sau bất kỳ giai đoạn nào.
> Ngày lập: 2026-12-01.

## Hiện trạng (đo ngày 1/12)

| Chỉ số | Hiện tại | Mục tiêu sau kế hoạch |
|---|---|---|
| `game.ts` | 777 dòng, ~80 phương thức | < 300 dòng, chỉ điều phối |
| `puzzles.ts` | 1026 dòng, 13 loại câu đố | mỗi loại 1 file, không file nào > 400 dòng |
| Chuỗi style trong code | 306 | chỉ còn style lấy từ dữ liệu (vị trí, góc xoay) |
| Bản vá focus (`keepFocus`, `restoreFocus`, `focusKey`, `setStatus` rải rác) | 4 cơ chế, nhiều chỗ | 0 — xử lý một chỗ trong `ViewStack` |
| Test tự động | 2 file, 16 bài | + chơi trọn Chương 1 tự động + test kịch bản và đáp án |
| Thêm 1 loại câu đố | sửa `puzzles.ts` + `types.ts` | 1 file mới + 1 dòng đăng ký |

## Thứ tự và phụ thuộc

```
G0 Lưới test ──► G1 Tách game.ts ──► G2 Tách puzzles.ts ──► G3 Preact cho UI ──► G4 Style vào CSS
                                                    └──────────────────────────► G5 Công cụ nội dung
```
G0 bắt buộc trước mọi thứ. G1 và G2 có thể đổi thứ tự. G3 chỉ làm sau khi ADR được duyệt phần Preact.

---

## G0 · Lưới test (bắt buộc trước khi đụng cấu trúc) — công: vừa

> **Trạng thái: xong 1/12.** `npm run test:all` (từ `web/`) chạy typecheck + validator + 30 unit test + 2 test Playwright trong ~1 phút 20. Đã thử làm hỏng đáp án lá sớ → test đỏ đúng chỗ. Unit test chấm đáp án từng câu đố để sang G2 (cần rút hàm chấm ra trước); hiện các câu trả lời sai (bài vị ngược bên, ngăn 午) được kiểm tra trong test Playwright. Test đã bắt được 1 lỗi thật: khung nút của hotspot "Đài cassette" chặn cú bấm vào "Đèn dầu" (đã sửa — chỉ vòng sáng nhận cú bấm).

**Làm**
1. Cài **Playwright**; viết `tests/integration/c1-playthrough.spec.ts` chơi trọn Chương 1 từ "Chơi mới" tới cảnh `end` bằng thao tác thật (bấm hotspot, dùng đồ, giải từng câu đố bằng bàn phím/chuột như người chơi). Chạy ở 1280×720 và 844×390.
2. Thêm kiểm tra phụ trong cùng file: không lỗi JS, mở được cả 40 cận cảnh, vào từ save ở từng cảnh.
3. Unit test (node:test, giữ cách chạy hiện tại):
   - `script.ts`: `evalCond` (mọi loại điều kiện), `runActions` (thứ tự, `if`, `goto` dừng chuỗi).
   - Đáp án câu đố: tablets (đúng / ngược bên / sai), cabinet (bẫy 午 / sai thứ tự / sai người), petition (≤2 cột sai / nhiều cột), well (dung sai góc).
4. Script `npm run test:all` chạy cả unit + Playwright; ghi vào `GAME.md`.

**Xong khi**: `test:all` qua trên bản hiện tại, chạy < 2 phút; cố tình làm hỏng một đáp án thì test báo đỏ.

## G1 · Tách `game.ts` thành dịch vụ — công: vừa

**Làm** (mỗi dòng là một commit, chạy `test:all` sau mỗi cái):
1. `ui/viewStack.ts` — `pushView`/`popView`/`modal()`/inert/trả focus/live region `#sr-live`. Mọi lớp phủ gọi qua đây.
2. `services/saves.ts` — lưu/tải slot, tự lưu gộp (`autosave`), tiến trình chương.
3. `services/timers.ts` — `armTimers`, dừng khi có menu (dùng lại `timerStep` đã có test).
4. `services/hints.ts` — hương, thang gợi ý, `hintFree`, `burnIncense`, hương thương hại, `wrongNote`.
5. `services/tips.ts` — `tip()`, `toast()`, `firstNote()`.
6. `Game` còn lại: boot, router cảnh (`enterScene`, `goto`), `onHotspot`, cài `Runtime`.

**Xong khi**: `game.ts` < 300 dòng; `test:all` qua; không có `inert` hay `.focus()` ngoài `viewStack.ts`, trừ focus ban đầu của từng màn.

## G2 · Tách `puzzles.ts` — công: vừa

**Làm**
1. `puzzles/shell.ts` (khung, Esc, nút gợi ý/đóng, ô phản hồi) + `puzzles/status.ts` (thông báo đọc lại được).
2. `puzzles/check.ts` — rút toàn bộ logic chấm đáp án ra hàm thuần (unit test từ G0 chuyển sang gọi thẳng).
3. Mỗi loại một file: `puzzles/codelock.ts`, `sequence.ts`, `swap.ts`, `choose.ts`, `match.ts`, `tuning.ts`, `reveal.ts`, `wellStage.ts`, `form.ts`, `assemble.ts`, `incense.ts`, `counter.ts`, `wheels.ts`, `rotate.ts`, `almanac.ts`, `lockStage.ts`.
4. `puzzles/registry.ts` — bảng `kind → hàm mở`, thay cho `switch`.

**Xong khi**: không file nào > 400 dòng; thêm một loại câu đố giả để thử chỉ cần 1 file + 1 dòng; `test:all` qua.

## G3 · Preact cho lớp giao diện — công: lớn (chuyển dần) · **cần ADR được duyệt**

**Làm**
1. Thêm `preact` + cấu hình JSX trong Vite. Viết `ui/Status`, `ui/Panel`, `ui/Button` dùng chung.
2. Chuyển thử **một** câu đố nhỏ (`choose`) → đo bundle, kiểm tra bàn phím + trình đọc màn hình. Dừng lại hỏi bạn nếu có gì không ổn.
3. Chuyển lần lượt: các câu đố có vẽ lại nhiều (`wheels`, `incense`, `match`, `rotate`, `almanac`, `sequence`), rồi cận cảnh, sổ ghi chép, cài đặt, hội thoại.
4. Xóa `keepFocus`, `restoreFocus`, `focusKey` khi không còn chỗ nào dùng.

**Xong khi**: các bản vá focus bị xóa; review UX/trợ năng không còn lỗi focus/thông báo; bundle tăng ≤ 15 KB gzip.

**Nếu bạn không muốn thêm thư viện**: thay G3 bằng một helper "cập nhật tại chỗ" tự viết (Alternative 4 trong ADR) — cùng mục tiêu, tốn công tự bảo trì hơn.

## G4 · Style vào CSS + token khớp canvas — công: vừa

**Làm**
1. Rút bảng token từ canvas (màu, font, cỡ chữ, khoảng cách, viền) vào `theme.css` (`--c-gold`, `--fs-body`…).
2. Thay 306 chuỗi style tĩnh bằng class; giữ trong code chỉ giá trị từ dữ liệu.
3. Ảnh chụp so sánh trước/sau cho mỗi màn (lưu vào `production/qa/evidence/`).

**Xong khi**: chỉnh một token đổi được giao diện mọi màn; ảnh trước/sau không khác.

## G5 · Công cụ nội dung cho Chương 2–10 — công: nhỏ → vừa

**Làm**
1. Sinh JSON Schema từ `types.ts` để editor gợi ý/báo lỗi khi viết `c2.json`…
2. Mở rộng `validate.mjs`: hint plan trỏ tới bước có thật, mọi câu đố có thang gợi ý, mọi ảnh tồn tại, mọi cảnh tới được từ cảnh đầu.
3. Lệnh `npm run new:chapter c2` tạo khung chương (scene đầu, i18n trống, thư mục ảnh).

**Xong khi**: viết khung Chương 2 bằng lệnh, validator báo đúng các lỗi cố tình cài.

---

## Quy tắc trong lúc làm
- **Đóng băng nội dung Chương 1** trong G1–G3, trừ sửa lỗi từ buổi chơi thử (làm trên nhánh riêng rồi gộp).
- Mỗi giai đoạn một nhánh; commit theo Conventional Commits, ghi `ADR-0001` trong thân commit.
- Không đổi định dạng save. Giữ một file save mẫu Chương 1 trong `tests/fixtures/` để test tải.
- Sau G2 và sau G3: chạy lại 3 agent review (QA, thiết kế, UX) như các vòng trước.

## Rủi ro chính
| Rủi ro | Cách giảm |
|---|---|
| Tách xong game chơi khác đi | G0 trước; mỗi bước nhỏ, `test:all` sau mỗi commit |
| Test Playwright dễ vỡ khi đổi giao diện | Chọn phần tử theo `data-hs`, `role`, `aria-label` thay vì vị trí/CSS |
| Preact không hợp | Thử trên 1 câu đố; dừng lại hỏi trước khi chuyển tiếp |
| Kéo dài, chặn Chương 2 | Dừng được sau G2 mà vẫn có lợi; G4–G5 làm song song với viết nội dung |

## Việc cần bạn quyết
1. Duyệt ADR-0001 (chuyển `Proposed` → `Accepted`), đặc biệt phần **dùng Preact** (hay tự viết helper).
2. Làm ngay sau buổi chơi thử hiện tại, hay chờ xong Chương 1 hẳn (commit hết trước)?
3. Có muốn chạy test trên GitHub Actions không (cần repo có remote)?
