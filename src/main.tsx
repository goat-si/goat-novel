import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { Studio } from "./studio.ts";
import { selectStorage } from "./storage/document.ts";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
async function boot() {
  root.render(<div className="loading">서재를 여는 중…</div>);
  try {
    const studio = new Studio(await selectStorage());
    const stop = await studio.start();
    window.addEventListener("pagehide", event => { if (!event.persisted) stop(); });
    root.render(<App studio={studio} />);
  } catch (error) {
    root.render(<div className="loading" role="alert"><h2>서재를 열 수 없어요</h2>
      <p>저장소 연결과 권한을 확인해 주세요. 기존 원고는 그대로 두었어요.</p>
      <small>{error instanceof Error && error.message}</small>
      <button className="primary" onClick={() => location.reload()}>다시 열기</button></div>);
  }
}
void boot();
