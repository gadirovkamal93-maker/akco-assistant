import React, { useState } from "react";
import { AkcoEntity3D, EntityState, PersonalityMode } from "./components/AkcoEntity3D";
import { playErrorSound, playResponseChime, playTapSound } from "./utils/sound";

const STATE_BUTTONS: { id: EntityState; label: string }[] = [
  { id: "idle", label: "1. Покой" },
  { id: "listening", label: "2. Слушает" },
  { id: "thinking", label: "3. Думает (Blue)" },
  { id: "working", label: "4. Работает" },
  { id: "deep_sleep", label: "5. Глубокий сон" },
  { id: "response", label: "6. Ответ" },
  { id: "error", label: "7. Ошибка" },
];

export function App() {
  const [entityState, setEntityState] = useState<EntityState>("idle");
  const [personality, setPersonality] = useState<PersonalityMode>("calm_mentor");
  const [voice, setVoice] = useState("aristocrat");
  const [honorific, setHonorific] = useState<"Mister" | "Missis">("Mister");
  const [model, setModel] = useState<"gemini" | "claude" | "openai">("gemini");
  const [wakeTrigger, setWakeTrigger] = useState(0);
  const [cmdText, setCmdText] = useState("");
  const [narration, setNarration] = useState(
    "Mister Kamal, система готова к работе. Жидкий хром в режиме покоя."
  );

  const address = honorific === "Mister" ? "Mister Kamal" : "Missis";

  const changeState = (next: EntityState) => {
    setEntityState(next);
    if (next === "error") playErrorSound();
    else if (next === "response") playResponseChime();
    else playTapSound();

    const messages: Record<EntityState, string> = {
      idle: `${address}, перехожу в режим покоя. Ожидаю вашей команды.`,
      listening: `${address}, я вас внимательно слушаю. Говорите или диктуйте заметку.`,
      thinking: `${address}, анализирую задачу (синее ядро, глаза скрыты, проверяю безопасные пути)...`,
      working: `${address}, выполняю разрешённое действие в рабочей папке...`,
      deep_sleep: `${address}, глубокий сон. Фоновая передача данных полностью отключена.`,
      response: `${address}, задача выполнена. Результат зафиксирован в локальном журнале.`,
      error: `${address}, возникла ошибка доступа или сети. Действие остановлено.`,
    };
    setNarration(messages[next]);
  };

  const handleWake = () => {
    playTapSound();
    setWakeTrigger((c) => c + 1);
    setNarration(`${address}, запускаю Wake-Up Sweep — активация контура и переход к слушанию...`);
    setTimeout(() => setEntityState("listening"), 900);
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmdText.trim()) return;
    const val = cmdText.trim();
    setCmdText("");
    changeState("thinking");
    setNarration(`${address}, принял команду «${val}». Подключаю ${model.toUpperCase()}...`);
    setTimeout(() => changeState("response"), 1500);
  };

  return (
    <div style={{ minHeight: "100vh", padding: "24px", position: "relative", overflow: "hidden" }}>
      {/* Ambient studio glow */}
      <div
        style={{
          position: "fixed",
          inset: 0,
          pointerEvents: "none",
          background:
            "radial-gradient(circle at 20% 15%, rgba(75,123,236,0.18), transparent 45%), radial-gradient(circle at 80% 85%, rgba(120,90,180,0.14), transparent 45%)",
        }}
      />

      <div style={{ maxWidth: 1080, margin: "0 auto", position: "relative", display: "grid", gap: 20 }}>
        {/* Top Liquid Glass Bar */}
        <header
          className="liquid-glass"
          style={{
            borderRadius: 18,
            padding: "12px 18px",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ width: 11, height: 11, borderRadius: "50%", background: "#FF5F57" }} />
            <span style={{ width: 11, height: 11, borderRadius: "50%", background: "#FEBC2E" }} />
            <span style={{ width: 11, height: 11, borderRadius: "50%", background: "#28C840" }} />
            <span style={{ fontSize: 12, letterSpacing: "0.08em", opacity: 0.8, marginLeft: 6 }}>
              AKCO v0.1 · APPLE LIQUID GLASS
            </span>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, fontSize: 12 }}>
            <select
              className="liquid-pill"
              style={{ borderRadius: 10, padding: "6px 10px", background: "#12141c" }}
              value={honorific}
              onChange={(e) => setHonorific(e.target.value as "Mister" | "Missis")}
            >
              <option value="Mister">Mister Kamal</option>
              <option value="Missis">Missis</option>
            </select>

            <select
              className="liquid-pill"
              style={{ borderRadius: 10, padding: "6px 10px", background: "#12141c" }}
              value={personality}
              onChange={(e) => setPersonality(e.target.value as PersonalityMode)}
            >
              <option value="calm_mentor">Характер: Спокойный наставник</option>
              <option value="concise_partner">Характер: Краткий напарник</option>
              <option value="lively_friend">Характер: Живой друг</option>
            </select>

            <select
              className="liquid-pill"
              style={{ borderRadius: 10, padding: "6px 10px", background: "#12141c" }}
              value={voice}
              onChange={(e) => setVoice(e.target.value)}
            >
              <option value="aristocrat">Голос: J.A.R.V.I.S.</option>
              <option value="resonant">Голос: Ultron</option>
              <option value="crisp_warm">Голос: Karen</option>
              <option value="tars">Голос: TARS</option>
              <option value="friday">Голос: F.R.I.D.A.Y.</option>
            </select>

            <select
              className="liquid-pill"
              style={{ borderRadius: 10, padding: "6px 10px", background: "#12141c" }}
              value={model}
              onChange={(e) => setModel(e.target.value as "gemini" | "claude" | "openai")}
            >
              <option value="gemini">Gemini</option>
              <option value="claude">Claude</option>
              <option value="openai">ChatGPT</option>
            </select>
          </div>
        </header>

        {/* Main Workspace */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 20 }}>
          {/* Left: 3D Liquid Chrome Entity Stage */}
          <section
            className="liquid-glass"
            style={{
              borderRadius: 24,
              padding: 20,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
              <span
                style={{
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,255,255,0.12)",
                  fontFamily: "monospace",
                }}
              >
                STATE: {entityState.toUpperCase()}
              </span>

              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {/* 64x64 Micro-Icon Live Preview */}
                <div
                  title="macOS Dock / Tray 64x64 Preview"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: "#0d0e13",
                    border: "1px solid rgba(234,230,223,0.35)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <svg width="24" height="24" viewBox="0 0 64 64">
                    <path
                      d="M32 6 C38 22, 42 26, 58 32 C42 38, 38 42, 32 58 C26 42, 22 38, 6 32 C22 26, 26 22, 32 6 Z"
                      fill="#14161D"
                      stroke={entityState === "error" ? "#FF7A1A" : "#EAE6DF"}
                      strokeWidth="3.5"
                    />
                    {entityState !== "thinking" && entityState !== "deep_sleep" && (
                      <>
                        <circle cx="26" cy="32" r="2.8" fill="#F2F0EC" />
                        <circle cx="38" cy="32" r="2.8" fill="#F2F0EC" />
                      </>
                    )}
                  </svg>
                </div>

                <button
                  className="liquid-pill"
                  onClick={handleWake}
                  style={{ borderRadius: 999, padding: "6px 14px", fontSize: 12 }}
                >
                  ✦ Wake-Up Sweep
                </button>
              </div>
            </div>

            <AkcoEntity3D state={entityState} personality={personality} wakeTrigger={wakeTrigger} />

            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center", paddingTop: 10, borderTop: "1px solid rgba(255,255,255,0.1)" }}>
              {STATE_BUTTONS.map((btn) => (
                <button
                  key={btn.id}
                  onClick={() => changeState(btn.id)}
                  className={`liquid-pill ${entityState === btn.id ? "active" : ""}`}
                  style={{ borderRadius: 12, padding: "6px 11px", fontSize: 12 }}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </section>

          {/* Right: Action Narration & Confirm Gate */}
          <section
            className="liquid-glass"
            style={{
              borderRadius: 24,
              padding: 20,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 16,
            }}
          >
            <div style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, opacity: 0.78 }}>
                <span>ОЗВУЧКА ДЕЙСТВИЙ И ЧАТ</span>
                <span style={{ color: "#6C9BFF" }}>Sandbox: Protected</span>
              </div>

              <div
                style={{
                  borderRadius: 16,
                  padding: 14,
                  background: "rgba(0,0,0,0.35)",
                  border: "1px solid rgba(255,255,255,0.1)",
                  fontSize: 13,
                  lineHeight: 1.55,
                  minHeight: 96,
                }}
              >
                {narration}
              </div>

              <div
                style={{
                  borderRadius: 16,
                  padding: 14,
                  background: "rgba(234,230,223,0.06)",
                  border: "1px solid rgba(234,230,223,0.22)",
                  display: "grid",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <strong>Confirm Gate (Запрос разрешения)</strong>
                  <span style={{ color: "#FEBC2E", fontFamily: "monospace" }}>CONFIRM</span>
                </div>
                <p style={{ margin: 0, fontSize: 12, opacity: 0.85 }}>
                  {address}, разрешить сохранить голосовую заметку в <code>~/Documents/AKCO_Notes/meeting.md</code>?
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    className="liquid-pill"
                    onClick={() => changeState("response")}
                    style={{
                      borderRadius: 10,
                      padding: "6px 14px",
                      fontSize: 12,
                      background: "rgba(40,200,64,0.2)",
                      borderColor: "rgba(40,200,64,0.45)",
                    }}
                  >
                    Разрешить
                  </button>
                  <button
                    className="liquid-pill"
                    onClick={() => changeState("idle")}
                    style={{
                      borderRadius: 10,
                      padding: "6px 14px",
                      fontSize: 12,
                      background: "rgba(255,95,87,0.16)",
                      borderColor: "rgba(255,95,87,0.4)",
                    }}
                  >
                    Отклонить
                  </button>
                </div>
              </div>
            </div>

            <form onSubmit={handleSend} style={{ display: "flex", gap: 8, paddingTop: 10, borderTop: "1px solid rgba(255,255,255,0.1)" }}>
              <input
                value={cmdText}
                onChange={(e) => setCmdText(e.target.value)}
                placeholder="Дайте команду или продиктуйте заметку..."
                style={{
                  flex: 1,
                  minWidth: 0,
                  borderRadius: 12,
                  padding: "9px 12px",
                  fontSize: 12,
                  color: "#F2F0EC",
                  background: "rgba(0,0,0,0.4)",
                  border: "1px solid rgba(255,255,255,0.14)",
                  outline: "none",
                }}
              />
              <button type="submit" className="liquid-pill" style={{ borderRadius: 12, padding: "9px 14px", fontSize: 12 }}>
                Отправить
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}

export default App;
