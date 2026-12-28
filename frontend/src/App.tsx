import React, { useState } from "react";

type EntityState = "idle" | "listening" | "thinking" | "speaking" | "acting";

export function App() {
  const [entityState] = useState<EntityState>("idle");
  const [honorific, setHonorific] = useState<"Mister" | "Missis">("Mister");
  const [model, setModel] = useState<"gemini" | "claude" | "openai">("gemini");

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: "2rem" }}>
      <h1>AKCO v0.1 — Desktop Shell</h1>
      <p>3D Entity State: <strong>{entityState}</strong> (Three.js canvas mount ready for visual references)</p>

      <section style={{ display: "flex", gap: "1rem", marginTop: "1rem" }}>
        <label>
          Обращение:{" "}
          <select value={honorific} onChange={(e) => setHonorific(e.target.value as "Mister" | "Missis")}>
            <option value="Mister">Mister</option>
            <option value="Missis">Missis</option>
          </select>
        </label>

        <label>
          AI-модель:{" "}
          <select value={model} onChange={(e) => setModel(e.target.value as "gemini" | "claude" | "openai")}>
            <option value="gemini">Gemini</option>
            <option value="claude">Claude</option>
            <option value="openai">ChatGPT (OpenAI)</option>
          </select>
        </label>
      </section>
    </main>
  );
}

export default App;
