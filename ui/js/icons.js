export function verdictIcon(verdict) {
  if (verdict === "pass") {
    return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.2 8.4 3 3 6.6-7" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  if (verdict === "fail" || verdict === "harness_error") {
    return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.2 4.2 7.6 7.6m0-7.6-7.6 7.6" fill="none" stroke="currentColor" stroke-linecap="round"/></svg>';
  }
  if (verdict === "timeout") {
    return '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.8" fill="none" stroke="currentColor"/><path d="M8 5.2V8l2 1.7" fill="none" stroke="currentColor" stroke-linecap="round"/></svg>';
  }
  if (verdict === "rejected_test_tampering" || verdict === "invalid_fork") {
    return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.4 14 13H2L8 2.4Z" fill="none" stroke="currentColor" stroke-linejoin="round"/><path d="M8 6v3.2" stroke="currentColor" stroke-linecap="round"/><circle cx="8" cy="11" r=".7" fill="currentColor"/></svg>';
  }
  return '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="4.5" fill="none" stroke="currentColor" stroke-dasharray="2 2"/></svg>';
}

export function crownIcon() {
  return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m2.5 11.5 1-6 3 2.7L8 4l1.5 4.2 3-2.7 1 6h-11Z" fill="none" stroke="currentColor" stroke-linejoin="round"/><path d="M3 13.5h10" stroke="currentColor" stroke-linecap="round"/></svg>';
}

export function playIcon() {
  return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6c0 .8.9 1.3 1.6.9l7-4.8c.6-.4.6-1.4 0-1.8l-7-4.8c-.7-.4-1.6.1-1.6.9Z"/></svg>';
}

export function pauseIcon() {
  return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3h2.4v10H4.5zM9.1 3h2.4v10H9.1z"/></svg>';
}
