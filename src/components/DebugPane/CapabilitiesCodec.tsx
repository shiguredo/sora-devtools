import { collectCodecCapabilities } from "@/codecCapabilities";

import { Message } from "./Message.tsx";

type RTCRtpCapabilitiesCodecWithIndexSignature = Record<string, string | number | undefined>;

interface LogProps {
  title: string;
  codecs: RTCRtpCapabilitiesCodecWithIndexSignature[];
}

function Collapse({ title, codecs }: LogProps) {
  return <Message title={title} timestamp={null} description={JSON.stringify(codecs, null, 2)} />;
}

function Log(props: LogProps) {
  return <Collapse {...props} />;
}

export function CapabilitiesCodec() {
  const entries = collectCodecCapabilities();
  if (entries.length === 0) {
    return null;
  }
  return (
    <div className="capabilities-codec">
      {entries.map((entry) => (
        <Log
          key={entry.title}
          title={entry.title}
          codecs={entry.codecs as unknown as RTCRtpCapabilitiesCodecWithIndexSignature[]}
        />
      ))}
    </div>
  );
}
