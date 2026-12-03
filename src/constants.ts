import instructionsJSON from "../instructions.json";
import apiJSON from "./api.json";
import rpcJSON from "./rpc.json";

export const API_TEMPLATES = apiJSON as ReadonlyArray<{
  group?: string;
  method: string;
  params?: Record<string, unknown> | unknown[];
}>;

export const RPC_TEMPLATES = rpcJSON as ReadonlyArray<{
  method: string;
  params?: Record<string, unknown> | unknown[];
}>;

export const SIMULCAST = ["", "true", "false"] as const;

export const SPOTLIGHT = ["", "true", "false"] as const;

export const AUDIO_CODEC_TYPES = ["", "OPUS"] as const;

export const AUDIO_BIT_RATES = [
  "",
  "8",
  "16",
  "24",
  "32",
  "64",
  "96",
  "128",
  "256",
  "384",
] as const;

export const VIDEO_CODEC_TYPES = ["", "VP8", "VP9", "AV1", "H264", "H265"] as const;

export const VIDEO_BIT_RATES = [
  "",
  "10",
  "30",
  "50",
  "100",
  "300",
  "500",
  "800",
  "1000",
  "1500",
  "2000",
  "2500",
  "3000",
  "5000",
  "10000",
  "15000",
  "20000",
  "30000",
  "50000",
] as const;

export const AUTO_GAIN_CONTROLS = ["", "true", "false"] as const;

export const NOISE_SUPPRESSIONS = ["", "true", "false"] as const;

export const ECHO_CANCELLATIONS = ["", "true", "false"] as const;

export const ECHO_CANCELLATION_TYPES = ["", "browser", "system"] as const;

export const MEDIA_TYPES = ["getUserMedia", "getDisplayMedia", "fakeMedia", "mp4Media"] as const;

export const SPOTLIGHT_NUMBERS = ["", "1", "2", "3", "4", "5", "6", "7", "8"] as const;

export const SPOTLIGHT_FOCUS_RIDS = ["", "none", "r0", "r1", "r2"] as const;

export const SIMULCAST_RID = ["", "r0", "r1", "r2"] as const;

export const SIMULCAST_REQUEST_RID = ["", "none", "r0", "r1", "r2"] as const;

export const DATA_CHANNEL_SIGNALING = ["", "true", "false"] as const;

export const IGNORE_DISCONNECT_WEBSOCKET = ["", "true", "false"] as const;

export const DEBUG_TYPES = [
  "log",
  "notify",
  "push",
  "stats",
  "timeline",
  "signaling",
  "messaging",
  "rpc",
  "codec",
] as const;

export const AUDIO_CONTENT_HINTS = ["", "speech", "speech-recognition", "music"] as const;

export const VIDEO_CONTENT_HINTS = ["", "motion", "detail", "text"] as const;

export const ASPECT_RATIO_TYPES = ["", "4:3", "16:9", "21:9"] as const;

export const RESIZE_MODE_TYPES = ["", "none", "crop-and-scale"] as const;

export const BLUR_RADIUS = ["", "weak", "medium", "strong"] as const;

export const CONNECTION_STATUS = [
  "initializing",
  "disconnected",
  "disconnecting",
  "connected",
  "connecting",
  "preparing",
] as const;

export const ROLES = ["sendrecv", "sendonly", "recvonly"] as const;

export const FACING_MODES = ["", "front", "back"] as const;

export const INSTRUCTIONS = instructionsJSON as Record<string, { description: string } | null>;

// sora-js-sdk が signaling コールバックへ渡すイベントの type
//
// SDK は createSignalingEvent で new Event(eventType) を生成するため、 Event.type に
// writeWebSocketSignalingLog へ渡した文字列がそのまま入る。 WebSocket 経由で offer を
// 受信したときは "onmessage-offer" になる。 SDK はこの文字列を公開定数にしていないため
// devtools 側で保持する
export const SIGNALING_EVENT_TYPE_ONMESSAGE_OFFER = "onmessage-offer";

// ビルド時に Vite の define で埋め込まれる Sessions 機能の有効フラグ
// VITE_ENABLE_SESSIONS=true のビルドでのみ true になる
// UI の表示切り替え専用。動的 import のガードには __SESSIONS_ENABLED__ を直接使うこと
// （理由は sessionDatabaseLoader.ts 冒頭のコメントを参照）
export const SESSIONS_ENABLED = __SESSIONS_ENABLED__;
