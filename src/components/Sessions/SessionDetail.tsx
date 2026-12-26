import { useEffect, useState } from "preact/hooks";

import { SessionDebugMessages } from "@/components/Sessions/SessionDebugMessages";
import { createSessionIcebergArchive } from "@/sessionArchive";
import { getCurrentSessionDbId, getSession, whenReady } from "@/sessionDatabase";
import type { ConnectionListRow, SessionDetail as SessionDetailData } from "@/sessionDatabase";
import { deriveSessionStatus, sessionStatusLabel } from "@/sessionStatus";

export interface SessionDetailProps {
  sessionDbId: number | undefined;
}

function displayOrDash(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  return String(value);
}

// 詳細パネル: メタデータ・connections・デバッグメッセージ
export function SessionDetail({ sessionDbId }: SessionDetailProps) {
  const [detail, setDetail] = useState<SessionDetailData | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [archiveErrorMessage, setArchiveErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (sessionDbId === undefined) {
      setDetail(null);
      setErrorMessage(null);
      return;
    }

    const active = { cancelled: false };
    setLoading(true);
    setErrorMessage(null);

    void (async () => {
      try {
        // 未初期化のまま getSession すると null になり「見つかりません」と誤表示される
        await whenReady();
        if (active.cancelled) {
          return;
        }
        const loaded = await getSession(sessionDbId);
        // oxlint-disable-next-line typescript/no-unnecessary-condition
        if (active.cancelled) {
          return;
        }
        if (loaded === null) {
          setDetail(null);
          setLoading(false);
          return;
        }
        setDetail(loaded);
        setLoading(false);
      } catch (error) {
        if (active.cancelled) {
          return;
        }
        const message = error instanceof Error ? error.message : "Failed to load session detail";
        console.warn(`Session detail load failed: ${message}`);
        setErrorMessage(message);
        setLoading(false);
      }
    })();

    return () => {
      active.cancelled = true;
    };
  }, [sessionDbId]);

  if (sessionDbId === undefined) {
    return (
      <p className="text-bs-secondary" data-testid="session-detail-empty">
        一覧からセッションを選択してください
      </p>
    );
  }

  if (loading) {
    return (
      <p className="text-bs-secondary" data-testid="session-detail-loading">
        読み込み中…
      </p>
    );
  }

  if (errorMessage !== null) {
    return (
      <div
        className="rounded border border-red-400 bg-red-50 p-3 text-sm text-red-800"
        data-testid="session-detail-error"
        role="alert"
      >
        詳細の読み取りに失敗しました: {errorMessage}
      </div>
    );
  }

  if (detail === null) {
    return (
      <p className="text-bs-secondary" data-testid="session-detail-missing">
        指定されたセッションは見つかりません
      </p>
    );
  }

  const currentSessionDbId = getCurrentSessionDbId();
  const status = deriveSessionStatus(
    detail.session.ended_at,
    detail.session.id,
    currentSessionDbId,
  );

  const handleDownloadArchive = async (): Promise<void> => {
    if (downloading) {
      return;
    }
    setDownloading(true);
    setArchiveErrorMessage(null);
    try {
      const archive = await createSessionIcebergArchive(sessionDbId);
      const url = URL.createObjectURL(archive.blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = archive.fileName;
      anchor.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 0);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to create Iceberg tar archive";
      console.warn(`Session archive creation failed: ${message}`);
      setArchiveErrorMessage(message);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div data-testid="session-detail" data-session-db-id={String(detail.session.id)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">セッション詳細</h2>
        <button
          type="button"
          className="rounded border border-bs-secondary px-2 py-0.5 text-sm"
          data-testid="download-session-archive"
          disabled={downloading}
          onClick={() => {
            void handleDownloadArchive();
          }}
        >
          {downloading ? "tar を準備中..." : "Iceberg tar をダウンロード"}
        </button>
      </div>
      {archiveErrorMessage === null ? null : (
        <div
          className="mb-4 rounded border border-red-400 bg-red-50 p-3 text-sm text-red-800"
          data-testid="session-archive-error"
          role="alert"
        >
          Iceberg tar の作成に失敗しました: {archiveErrorMessage}
        </div>
      )}
      <dl className="mb-4 grid grid-cols-1 gap-2 text-sm md:grid-cols-2">
        <div>
          <dt className="text-bs-secondary">sessionDbId</dt>
          <dd className="font-mono">{detail.session.id}</dd>
        </div>
        <div>
          <dt className="text-bs-secondary">状態</dt>
          <dd>{sessionStatusLabel(status)}</dd>
        </div>
        <div>
          <dt className="text-bs-secondary">channelId</dt>
          <dd>{displayOrDash(detail.session.channel_id)}</dd>
        </div>
        <div>
          <dt className="text-bs-secondary">session_id</dt>
          <dd className="font-mono text-xs">{displayOrDash(detail.session.session_id)}</dd>
        </div>
        <div>
          <dt className="text-bs-secondary">role</dt>
          <dd>{displayOrDash(detail.session.role)}</dd>
        </div>
        <div>
          <dt className="text-bs-secondary">started_at</dt>
          <dd className="font-mono text-xs">{displayOrDash(detail.session.started_at)}</dd>
        </div>
        <div>
          <dt className="text-bs-secondary">ended_at</dt>
          <dd className="font-mono text-xs">{displayOrDash(detail.session.ended_at)}</dd>
        </div>
      </dl>

      <h3 className="mb-2 text-base font-semibold">connections</h3>
      <ConnectionsTable connections={detail.connections} />

      <SessionDebugMessages sessionDbId={detail.session.id} />
    </div>
  );
}

function ConnectionsTable({ connections }: { connections: ConnectionListRow[] }) {
  if (connections.length === 0) {
    return <p className="text-sm text-bs-secondary">connections はありません</p>;
  }
  return (
    <div className="overflow-x-auto" data-testid="connections-table">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-bs-secondary">
            <th className="px-2 py-1">connection_id</th>
            <th className="px-2 py-1">session_id</th>
            <th className="px-2 py-1">sora_client_id</th>
            <th className="px-2 py-1">started_at</th>
            <th className="px-2 py-1">ended_at</th>
          </tr>
        </thead>
        <tbody>
          {connections.map((connection) => (
            <tr key={connection.id} className="border-b border-bs-light">
              <td className="px-2 py-1 font-mono text-xs">
                {displayOrDash(connection.connection_id)}
              </td>
              <td className="px-2 py-1 font-mono text-xs">
                {displayOrDash(connection.session_id)}
              </td>
              <td className="px-2 py-1 font-mono text-xs">
                {displayOrDash(connection.sora_client_id)}
              </td>
              <td className="px-2 py-1 font-mono text-xs">
                {displayOrDash(connection.started_at)}
              </td>
              <td className="px-2 py-1 font-mono text-xs">{displayOrDash(connection.ended_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
