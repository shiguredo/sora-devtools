// セッション画面の時刻表示整形

const JST_TIME_ZONE = "Asia/Tokyo";

const jstTimeFormatter = new Intl.DateTimeFormat("ja-JP", {
  timeZone: JST_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const jstDateTimeFormatter = new Intl.DateTimeFormat("ja-JP", {
  timeZone: JST_TIME_ZONE,
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

// Unix 秒を JST の時刻文字列にする
export function formatChartUnixSecJst(unixSec: number, includeDate: boolean): string {
  const date = new Date(unixSec * 1000);
  if (includeDate) {
    return jstDateTimeFormatter.format(date);
  }
  return jstTimeFormatter.format(date);
}
