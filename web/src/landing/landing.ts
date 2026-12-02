// Landing page: bilingual copy (vi/en) applied to [data-i18n] nodes. Standalone
// from the game's i18n so the landing can be served and cached independently.
import "./landing.css";

type Dict = Record<string, string>;
const STR: Record<"vi" | "en", Dict> = {
  vi: {
    "kicker": "Một câu chuyện dân gian Việt",
    "tagline": "Có những lời hứa, người chết vẫn nhớ.",
    "play": "Chơi ngay",
    "learn": "Tìm hiểu",
    "chip.lang": "Song ngữ Việt – Anh",
    "chip.chapters": "10 chương",
    "chip.web": "Chơi trên trình duyệt",
    "chip.a11y": "Hỗ trợ trợ năng",
    "about.eyebrow": "Bối cảnh",
    "about.title": "Làng Vạn, năm 1998",
    "about.body": "Minh trở về làng hàng mã ven sông để chịu tang bà — nhưng lá thư gọi anh về lại đến sau khi bà mất ba ngày. Trong xưởng của bà có một hình nhân thế mạng mang chính tên anh, chưa bao giờ được đốt. Và dưới ao làng, có thứ vẫn đang chờ nhận phần của mình.",
    "feat.eyebrow": "Lối chơi",
    "feat.title": "Giải đố điểm-và-chạm, đậm chất tín ngưỡng",
    "feat.1.h": "Câu đố từ phong tục thật",
    "feat.1.p": "Khóa âm lịch, xếp bài vị, ngũ hành, 12 con giáp — mỗi câu đố dạy một phong tục Bắc Bộ.",
    "feat.2.h": "Sợ bằng sự bất thường",
    "feat.2.p": "Không lạm dụng jumpscare. Nỗi sợ đến từ những chi tiết nhỏ cứ lặng lẽ đổi chỗ.",
    "feat.3.h": "Thắp hương hỏi bà",
    "feat.3.p": "Hệ thống gợi ý theo cấp: thắp một nén hương để nhận thêm một lời chỉ dẫn.",
    "feat.4.h": "Tranh Đông Hồ u ám",
    "feat.4.p": "Nét viền đen, giấy điệp, đỏ son và vàng hàng mã dưới ánh đèn dầu.",
    "art.eyebrow": "Hình ảnh",
    "art.title": "Một ngôi làng dưới ánh đèn dầu",
    "cta.title": "Sẵn sàng qua sông chưa?",
    "cta.body": "Chương I là bản demo miễn phí, chơi khoảng 40–50 phút.",
    "footer.demo": "bản demo 0.1 · chơi trên trình duyệt",
    "footer.note": "Trò chơi có hình ảnh tang ma và vài khoảnh khắc giật mình. Khuyến nghị dùng tai nghe trong phòng tối.",
  },
  en: {
    "kicker": "A Vietnamese folk tale",
    "tagline": "Some promises, the dead still remember.",
    "play": "Play now",
    "learn": "Learn more",
    "chip.lang": "Bilingual VI – EN",
    "chip.chapters": "10 chapters",
    "chip.web": "Plays in your browser",
    "chip.a11y": "Accessibility options",
    "about.eyebrow": "Setting",
    "about.title": "The village of Vạn, 1998",
    "about.body": "Minh returns to the riverside votive-craft village to mourn his grandmother — but the letter summoning him home arrived three days after she died. In her workshop stands a substitute effigy bearing his own name, never burned. And beneath the village pond, something is still waiting to take its due.",
    "feat.eyebrow": "Gameplay",
    "feat.title": "Point-and-click puzzles steeped in folk belief",
    "feat.1.h": "Puzzles from real customs",
    "feat.1.p": "A lunar lock, ancestral tablets, the five elements, the twelve zodiac — each puzzle teaches a northern-Vietnamese custom.",
    "feat.2.h": "Dread, not jump scares",
    "feat.2.p": "No reliance on jump scares. The fear comes from small things that quietly change place.",
    "feat.3.h": "Burn incense to ask grandma",
    "feat.3.p": "A tiered hint system: light a stick of incense for one more piece of guidance.",
    "feat.4.h": "A darkened Đông Hồ look",
    "feat.4.p": "Heavy black outlines, mulberry paper, vermilion and votive gold under oil-lamp light.",
    "art.eyebrow": "Art",
    "art.title": "A village by lamplight",
    "cta.title": "Ready to cross the river?",
    "cta.body": "Chapter I is a free demo, about 40–50 minutes.",
    "footer.demo": "demo 0.1 · plays in your browser",
    "footer.note": "Contains funerary imagery and a few startling moments. Headphones in a dark room are recommended.",
  },
};

function apply(lang: "vi" | "en"): void {
  const dict = STR[lang];
  document.documentElement.lang = lang;
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((node) => {
    const key = node.dataset.i18n!;
    if (dict[key] !== undefined) node.textContent = dict[key];
  });
  document.querySelectorAll<HTMLButtonElement>(".lang button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
  });
  try { localStorage.setItem("hn.lang", lang); } catch { /* ignore */ }
}

const saved = (() => { try { return localStorage.getItem("hn.lang"); } catch { return null; } })();
const initial = saved === "en" || saved === "vi" ? saved : (navigator.language.startsWith("vi") ? "vi" : "vi");
apply(initial as "vi" | "en");

document.querySelectorAll<HTMLButtonElement>(".lang button").forEach((b) => {
  b.addEventListener("click", () => apply(b.dataset.lang as "vi" | "en"));
});
