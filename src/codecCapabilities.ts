// Codec タブに表示する RTCRtpSender / RTCRtpReceiver のコーデック一覧を集める

export interface CodecCapabilityEntry {
  readonly title: string;
  readonly codecs: readonly RTCRtpCodec[];
}

function getCapabilitiesCodec(
  getCapabilities: ((kind: string) => RTCRtpCapabilities | null) | undefined,
  kind: string,
): RTCRtpCodec[] {
  if (!getCapabilities) {
    return [];
  }
  const capabilities = getCapabilities(kind);
  return capabilities?.codecs ?? [];
}

// ブラウザが対応している送信・受信コーデックの一覧を返す
export function collectCodecCapabilities(): CodecCapabilityEntry[] {
  // getCapabilities API が存在しない場合 (古いブラウザでは undefined になる)
  // oxlint-disable-next-line typescript/no-unnecessary-condition
  if (!globalThis.RTCRtpSender || !RTCRtpSender.getCapabilities) {
    return [];
  }
  return [
    {
      title: "Audio RTCRtpSender CapabilitiesCodec",
      codecs: getCapabilitiesCodec((kind) => RTCRtpSender.getCapabilities(kind), "audio"),
    },
    {
      title: "Video RTCRtpSender CapabilitiesCodec",
      codecs: getCapabilitiesCodec((kind) => RTCRtpSender.getCapabilities(kind), "video"),
    },
    {
      title: "Audio RTCRtpReceiver CapabilitiesCodec",
      codecs: getCapabilitiesCodec((kind) => RTCRtpReceiver.getCapabilities(kind), "audio"),
    },
    {
      title: "Video RTCRtpReceiver CapabilitiesCodec",
      codecs: getCapabilitiesCodec((kind) => RTCRtpReceiver.getCapabilities(kind), "video"),
    },
  ];
}
