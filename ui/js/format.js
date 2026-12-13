export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function formatDurationMs(ms, options = {}) {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const long = Boolean(options.long);
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return long ? `${hours}h ${minutes}m ${seconds}s` : `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return long || seconds === 0 ? `${minutes}m ${seconds}s` : `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  }
  return `${seconds}s`;
}

export function formatUsd(usd) {
  if (!Number.isFinite(usd)) return "—";
  if (usd === 0) return "$0.000";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

export function formatCents(usd) {
  if (!Number.isFinite(usd)) return "—";
  const cents = usd * 100;
  if (cents < 1) return `${cents.toFixed(2)}¢`;
  if (cents < 100) return `${cents.toFixed(1)}¢`;
  return formatUsd(usd);
}

export function formatTokens(count) {
  if (!Number.isFinite(count)) return "—";
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`;
  if (count >= 10_000) return `${(count / 1000).toFixed(1)}k`;
  if (count >= 1000) return `${(count / 1000).toFixed(2)}k`;
  return String(Math.round(count));
}

export function formatInteger(value) {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

export function formatSeconds(seconds) {
  if (!Number.isFinite(seconds)) return "—";
  if (seconds >= 3600) return `${(seconds / 3600).toFixed(2)}h`;
  if (seconds >= 60) return `${(seconds / 60).toFixed(1)}m`;
  return `${seconds.toFixed(1)}s`;
}

export function formatDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(date);
}

export function formatSignedDuration(ms) {
  if (!Number.isFinite(ms)) return "—";
  const sign = ms < 0 ? "−" : "+";
  return `${sign}${formatDurationMs(Math.abs(ms))}`;
}

export function formatSignedUsd(usd) {
  if (!Number.isFinite(usd)) return "—";
  const sign = usd < 0 ? "−" : "+";
  return `${sign}${formatUsd(Math.abs(usd))}`;
}

export function formatSignedTokens(count) {
  if (!Number.isFinite(count)) return "—";
  const sign = count < 0 ? "−" : "+";
  return `${sign}${formatTokens(Math.abs(count))}`;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function percent(value, total) {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
  return clamp((value / total) * 100, 0, 100);
}

export function shortSha(value) {
  const text = String(value ?? "");
  return text ? text.slice(0, 8) : "—";
}

export function titleCaseToken(value) {
  return String(value ?? "")
    .replaceAll("_", " ")
    .replaceAll("-", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}
