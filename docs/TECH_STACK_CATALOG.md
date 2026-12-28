# Technology & Reference Stack Catalog

Curated ecosystem references for AKCO across all layers — mapped to **v0.1 (MVP)** and **v0.2+ (Expansion)** so we build incrementally without overcomplicating the first release.

---

## 1. Apple-Level UI Design (Liquid Glass)
Goal: Native macOS **Liquid Glass** aesthetic (translucent refraction, subtle specular borders, vibrancy over desktop) paired with the 3D entity.
- `mertozseven/LiquidGlassSwiftUI` — SwiftUI Liquid Glass components
- `giorgio-a11y/liquid-glass-guide` — Liquid Glass implementation guide
- `dambertmunoz/dm-swift-swiftui-liquid-glass` — Swift/SwiftUI Liquid Glass patterns
- `GetStream/awesome-liquid-glass` — Curated Liquid Glass resources
- `muhittincamdali/SwiftUI-iOS26-Showcase` — Modern Apple UI showcase
- `shayann07/liquidglass` — Cross-platform Liquid Glass (Kotlin/Compose)

> **v0.1 Strategy:** Implement Liquid Glass surfaces in the desktop UI (CSS/WebGL frosted refraction in Tauri, or native SwiftUI `glassEffect` bridge on macOS).

---

## 2. Expressive Voice (Tone & Emotion TTS)
- **Open-Source / Local:**
  - `resemble-ai/chatterbox` (Resemble AI) — expressive zero-shot TTS
  - `yanghaha0908/EmoVoice` — emotional speech synthesis
  - `netease-youdao/emotivoice` — controllable emotional TTS
  - `nari-labs/dia` — dialogue-grade expressive speech
  - `imxtx/awesome-controllable-speech-synthesis` — reference list
- **Commercial:**
  - **ElevenLabs** — emotion & voice quality benchmark
  - **Cartesia Sonic** — ultra-low latency for real-time conversation

> **v0.1 Strategy:** Start with built-in macOS system voice (free, offline), then plug in **Chatterbox** (local) or **Cartesia Sonic / ElevenLabs** (cloud) via the independent Voice adapter.

---

## 3. Computer Vision & Screen Control
- `openinterpreter/open-interpreter` — local code & OS execution patterns
- `anthropics/anthropic-quickstarts` (`computer-use-demo`) — GUI action loop
- `geekan/MetaGPT` (OS-Copilot / AppAgent concepts) — app-level automation
- `showlab/Show-UI` — lightweight GUI grounding / visual understanding

> **v0.1 Strategy:** Safe file ops, local search, and voice notes first; all screen/GUI actions strictly gated by the **Permission Gate**.

---

## 4. Memory & Long-Term Context
- `mem0ai/mem0` — personalized long-term memory layer
- `getzep/zep` — temporal knowledge graph & session memory
- `langchain-ai/langchain` — memory modules
- `letta-ai/letta` (MemGPT) — self-editing agent memory

> **v0.1 Strategy:** Local SQLite + Markdown notes first; upgrade to **Mem0** or **Letta** in Stage 2.

---

## 5. Multimodality (Vision)
- **Cloud:** GPT-4V / OpenAI Vision & Claude Vision API (official SDKs)
- **Local:** `haotian-liu/LLaVA`, `QwenLM/Qwen-VL`, `OpenGVLab/InternVL`

---

## 6. Tool Use & Agent Orchestration
- `langchain-ai/langchain` (LangChain tools)
- `run-llama/llama_index` (LlamaIndex — great for local document RAG)
- `Significant-Gravitas/AutoGPT`
- `crewAIInc/crewAI` (multi-agent collaboration for Stage 4)

---

## 7. Local Inference
- `ollama/ollama` — easiest local model runner on macOS (Apple Silicon)
- `ggerganov/llama.cpp` — core C++ inference engine
- `vllm-project/vllm` — high-throughput serving
- `lmstudio.ai` — local GUI & OpenAI-compatible server
- `menloresearch/jan` — local-first AI desktop reference
