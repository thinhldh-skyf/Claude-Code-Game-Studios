// Game entry point. Boots the orchestrator; the rest is data-driven.
import "./styles/theme.css";
import { Game } from "./engine/game";

const game = new Game();
void game.boot().catch((err) => {
  console.error("boot failed", err);
  const ui = document.getElementById("ui-layer");
  if (ui) {
    ui.innerHTML =
      '<div class="panel" style="margin:auto;padding:28px 32px;max-width:560px">' +
      '<h2 class="ttl">Không tải được game</h2>' +
      '<p class="bd mut">Hãy chắc chắn server đang chạy và /content đã được phục vụ. ' +
      "Xem console để biết chi tiết.</p></div>";
  }
});

// expose for debugging in dev
(window as unknown as { __hn?: Game }).__hn = game;
