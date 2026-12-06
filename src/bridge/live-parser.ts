import type { EventBus } from "@earendil-works/pi-coding-agent";
import type { AppStore } from "../state/store.ts";
import type { LivePhase } from "../state/types.ts";

export interface ParsedLiveTranscript {
  role: "user" | "assistant";
  text: string;
}

export interface ParsedLiveVisualizerFrame {
  phase: LivePhase;
  muted: boolean;
  energy: number;
  inputLevel: number;
  outputLevel: number;
  transcripts: ParsedLiveTranscript[];
  attachmentCount: number;
  workStatus?: string;
  error?: string;
}

const ANSI_ESCAPE_REGEX =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip VT escape sequences
  /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|_[^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;

const BLOCK_LEVELS = new Map<string, number>([
  ["▁", 1 / 8],
  ["▂", 2 / 8],
  ["▃", 3 / 8],
  ["▄", 4 / 8],
  ["▅", 5 / 8],
  ["▆", 6 / 8],
  ["▇", 7 / 8],
  ["█", 1],
  ["░", 0.25],
  ["▒", 0.5],
  ["▓", 0.75],
]);

const SPINNER_PREFIX_REGEX = /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏◐◓◑◒⣾⣽⣻⢿⡿⣟⣯⣷]\s+(.+)$/;
const USER_PREFIX_REGEX = /^(?:you|user)\s*:\s*(.+)$/i;
const AGENT_PREFIX_REGEX = /^(?:agent|assistant|pi|codex)\s*:\s*(.+)$/i;
const WORK_PREFIX_REGEX = /^(?:working|task|running|tool)\s*:\s*(.+)$/i;
const ATTACHMENT_REGEX =
  /(?:(\d+)\s+attachments?|attachments?\s*:\s*(\d+)|📎\s*(\d+)|\[(\d+)\s+files?\])/i;

function stripAnsi(line: string): string {
  return line.replace(ANSI_ESCAPE_REGEX, "");
}

function popcount8(value: number): number {
  let v = value & 0xff;
  let count = 0;
  while (v > 0) {
    v &= v - 1;
    count++;
  }
  return count;
}

function detectPhase(text: string): { phase: LivePhase; muted: boolean } {
  const lower = text.toLowerCase();
  const muted = /\bmuted\b/.test(lower);

  if (/\b(?:error|failed|disconnected)\b/.test(lower)) {
    return { phase: "error", muted };
  }
  if (/\b(?:connecting|reconnecting)\b/.test(lower)) {
    return { phase: "connecting", muted };
  }
  if (/\b(?:speaking|talking|responding)\b/.test(lower)) {
    return { phase: "speaking", muted };
  }
  if (/\b(?:working|running|executing)\b/.test(lower)) {
    return { phase: "working", muted };
  }
  if (/\bthinking\b/.test(lower)) {
    return { phase: "thinking", muted };
  }
  if (muted) {
    return { phase: "muted", muted: true };
  }
  if (/\b(?:listening|ready|live)\b/.test(lower)) {
    return { phase: "listening", muted: false };
  }
  return { phase: "listening", muted };
}

function estimateSpectrumEnergy(cleanLines: readonly string[]): number {
  let totalEnergy = 0;
  let totalCells = 0;

  for (const line of cleanLines) {
    let lineCells = 0;
    let lineEnergy = 0;
    for (const ch of line) {
      const block = BLOCK_LEVELS.get(ch);
      if (block !== undefined) {
        lineEnergy += block;
        lineCells += 1;
        continue;
      }
      const code = ch.codePointAt(0) ?? 0;
      if (code >= 0x2800 && code <= 0x28ff) {
        lineEnergy += popcount8(code - 0x2800) / 8;
        lineCells += 1;
      }
    }
    // Only count rows that actually look like a spectrum/waveform (>= 4 bars/braille cells)
    if (lineCells >= 4) {
      totalEnergy += lineEnergy;
      totalCells += lineCells;
    }
  }

  if (totalCells === 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, totalEnergy / totalCells));
}

/**
 * Parse rendered ANSI lines from `live-codex`'s `LiveVisualizer` component to extract
 * live voice phase, estimated audio energy, user/agent transcript utterances,
 * attachment count, and background work status.
 */
export function parseLiveVisualizerLines(lines: readonly string[]): ParsedLiveVisualizerFrame {
  const cleanLines = lines.map((line) => stripAnsi(line).trim()).filter((line) => line.length > 0);
  const fullText = cleanLines.join("\n");

  const { phase, muted } = detectPhase(fullText);
  const energy = estimateSpectrumEnergy(cleanLines);

  const transcripts: ParsedLiveTranscript[] = [];
  let attachmentCount = 0;
  let workStatus: string | undefined;
  let error: string | undefined;

  for (const line of cleanLines) {
    const userMatch = USER_PREFIX_REGEX.exec(line);
    if (userMatch?.[1]) {
      transcripts.push({ role: "user", text: userMatch[1].trim() });
      continue;
    }

    const agentMatch = AGENT_PREFIX_REGEX.exec(line);
    if (agentMatch?.[1]) {
      transcripts.push({ role: "assistant", text: agentMatch[1].trim() });
      continue;
    }

    const attachmentMatch = ATTACHMENT_REGEX.exec(line);
    if (attachmentMatch) {
      const rawCount =
        attachmentMatch[1] ?? attachmentMatch[2] ?? attachmentMatch[3] ?? attachmentMatch[4];
      const parsed = rawCount ? Number.parseInt(rawCount, 10) : Number.NaN;
      if (Number.isFinite(parsed)) {
        attachmentCount = parsed;
      }
    }

    const workMatch = WORK_PREFIX_REGEX.exec(line);
    if (workMatch?.[1]) {
      workStatus = workMatch[1].trim();
      continue;
    }

    const spinnerMatch = SPINNER_PREFIX_REGEX.exec(line);
    if (spinnerMatch?.[1] && !workStatus) {
      workStatus = spinnerMatch[1].trim();
    }

    if (phase === "error" && !error && /\b(?:error|failed)\b/i.test(line)) {
      error = line;
    }
  }

  const inputLevel = muted
    ? 0
    : phase === "listening"
      ? energy
      : phase === "speaking"
        ? energy * 0.15
        : energy * 0.25;
  const outputLevel =
    phase === "speaking" ? energy : phase === "thinking" || phase === "working" ? energy * 0.2 : 0;

  return {
    phase,
    muted,
    energy,
    inputLevel,
    outputLevel,
    transcripts,
    attachmentCount,
    ...(workStatus ? { workStatus } : {}),
    ...(error ? { error } : {}),
  };
}

/** Parse a `LiveVisualizer` frame and apply the extracted telemetry to `AppStore`. */
export function applyLiveVisualizerFrame(
  lines: readonly string[],
  store: AppStore,
  now = Date.now(),
): ParsedLiveVisualizerFrame {
  const parsed = parseLiveVisualizerLines(lines);
  store.updateLiveState(
    {
      active: true,
      phase: parsed.phase,
      muted: parsed.muted,
      attachmentCount: parsed.attachmentCount,
      workStatus: parsed.workStatus,
      error: parsed.error,
    },
    now,
  );
  store.pushLiveLevels(parsed.inputLevel, parsed.outputLevel, now);
  for (const utterance of parsed.transcripts) {
    store.addLiveTranscript({
      role: utterance.role,
      text: utterance.text,
      final: true,
      at: now,
    });
  }
  return parsed;
}

const VALID_LIVE_PHASES = new Set<LivePhase>([
  "inactive",
  "connecting",
  "listening",
  "speaking",
  "thinking",
  "working",
  "muted",
  "error",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parsePhase(value: unknown): LivePhase | undefined {
  if (typeof value === "string" && VALID_LIVE_PHASES.has(value as LivePhase)) {
    return value as LivePhase;
  }
  return undefined;
}

/**
 * Subscribe to optional `live-codex:state` and `live-codex:levels` events on Pi's
 * `EventBus` and forward them into `AppStore`. Returns an unsubscribe cleanup callback.
 */
export function attachLiveTelemetryBridge(events: EventBus, store: AppStore): () => void {
  const unsubState = events.on("live-codex:state", (payload: unknown) => {
    if (!isRecord(payload)) {
      return;
    }
    const now = typeof payload.at === "number" ? payload.at : Date.now();
    const phase = parsePhase(payload.phase);
    const active =
      typeof payload.active === "boolean"
        ? payload.active
        : phase !== undefined
          ? phase !== "inactive"
          : store.getState().live.active;

    store.updateLiveState(
      {
        active,
        ...(phase !== undefined ? { phase } : {}),
        ...(typeof payload.muted === "boolean" ? { muted: payload.muted } : {}),
        ...(typeof payload.attachmentCount === "number"
          ? { attachmentCount: payload.attachmentCount }
          : {}),
        ...(typeof payload.workStatus === "string" ? { workStatus: payload.workStatus } : {}),
        ...(typeof payload.error === "string" ? { error: payload.error } : {}),
      },
      now,
    );

    if (isRecord(payload.transcript)) {
      const role = payload.transcript.role;
      const text = payload.transcript.text;
      if (
        (role === "user" || role === "assistant" || role === "system") &&
        typeof text === "string" &&
        text.length > 0
      ) {
        store.addLiveTranscript({
          role,
          text,
          final: typeof payload.transcript.final === "boolean" ? payload.transcript.final : true,
          at: now,
        });
      }
    }
  });

  const unsubLevels = events.on("live-codex:levels", (payload: unknown) => {
    if (!isRecord(payload)) {
      return;
    }
    const input =
      typeof payload.inputLevel === "number"
        ? payload.inputLevel
        : typeof payload.input === "number"
          ? payload.input
          : 0;
    const output =
      typeof payload.outputLevel === "number"
        ? payload.outputLevel
        : typeof payload.output === "number"
          ? payload.output
          : 0;
    const now = typeof payload.at === "number" ? payload.at : Date.now();
    store.pushLiveLevels(input, output, now);
  });

  return () => {
    unsubState();
    unsubLevels();
  };
}
