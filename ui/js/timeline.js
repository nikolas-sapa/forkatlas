import { clamp, escapeHtml, formatDurationMs } from "./format.js";
import { pauseIcon, playIcon } from "./icons.js";

function markerKind(event) {
  if (event.kind !== "verify") return `event-marker--${event.kind}`;
  if (event.verdict === "pass") return "event-marker--verify-pass";
  if (event.verdict === "fail" || event.verdict === "harness_error") return "event-marker--verify-fail";
  if (event.verdict === "rejected_test_tampering") return "event-marker--verify-rejected";
  if (event.verdict === "invalid_fork") return "event-marker--verify-invalid";
  if (event.verdict === "timeout") return "event-marker--verify-timeout";
  return "event-marker--verify-neutral";
}

function compressedDurationMs(domainMs) {
  const minutes = domainMs / 60000;
  return clamp(Math.round(minutes * 1400), 7000, 20000);
}

export class TimelineScrubber {
  constructor(container, analysis, onTime) {
    this.container = container;
    this.analysis = analysis;
    this.onTime = onTime;
    this.currentMs = analysis.endMs;
    this.playing = false;
    this.rate = 1;
    this.rafId = null;
    this.lastFrameNow = null;
    this.compressedMs = compressedDurationMs(analysis.endMs - analysis.startMs);
    this.render();
    this.setTime(this.currentMs, { emit: false });
  }

  render() {
    const { startMs, endMs, events } = this.analysis;
    const domainMs = Math.max(1, endMs - startMs);
    const compressionRatio = Math.max(1, Math.round(domainMs / this.compressedMs));
    const markers = events.map((event) => {
      const left = clamp(((event.timeMs - startMs) / domainMs) * 100, 0, 100);
      const laneOffset = 4 + (event.branch.branchIndex % 3) * 6;
      return `<i class="event-marker ${markerKind(event)}" data-time="${event.timeMs}"
        style="left:${left.toFixed(3)}%;top:${laneOffset}px"
        title="${escapeHtml(event.label)} · ${formatDurationMs(event.timeMs - startMs)}"></i>`;
    }).join("");

    this.container.innerHTML = `
      <div class="scrubber-top">
        <div class="scrubber-controls">
          <button class="replay-button" type="button" aria-label="Replay compressed timeline">
            <span class="replay-button__icon">${playIcon()}</span>
            <span class="replay-button__text">Replay</span>
          </button>
          <select class="speed-select" aria-label="Playback speed">
            <option value="0.5">0.5×</option>
            <option value="1" selected>1×</option>
            <option value="2">2×</option>
            <option value="4">4×</option>
          </select>
        </div>
        <div class="scrubber-readout">
          <strong class="scrubber-time">${formatDurationMs(endMs - startMs)}</strong>
          <span>compressed ${compressionRatio}× · real relative timestamps</span>
        </div>
      </div>
      <div class="scrubber-track-wrap">
        <div class="scrubber-track">
          <div class="scrubber-progress"></div>
          <div class="scrubber-needle"></div>
          ${markers}
          <input class="scrubber-input" type="range" min="0" max="1000" value="1000" aria-label="Scrub run timeline">
        </div>
        <div class="scrubber-scale">
          <span>t+0s</span>
          <span>${formatDurationMs(domainMs)}</span>
        </div>
      </div>`;

    this.button = this.container.querySelector(".replay-button");
    this.buttonIcon = this.container.querySelector(".replay-button__icon");
    this.buttonText = this.container.querySelector(".replay-button__text");
    this.input = this.container.querySelector(".scrubber-input");
    this.progress = this.container.querySelector(".scrubber-progress");
    this.needle = this.container.querySelector(".scrubber-needle");
    this.timeOutput = this.container.querySelector(".scrubber-time");
    this.markers = [...this.container.querySelectorAll(".event-marker")];
    this.speedSelect = this.container.querySelector(".speed-select");

    this.button.addEventListener("click", () => this.togglePlayback());
    this.input.addEventListener("input", () => {
      this.pause();
      const progress = Number(this.input.value) / 1000;
      this.setTime(this.analysis.startMs + progress * (this.analysis.endMs - this.analysis.startMs));
    });
    this.speedSelect.addEventListener("change", () => {
      this.rate = Number(this.speedSelect.value) || 1;
    });
  }

  togglePlayback() {
    if (this.playing) {
      this.pause();
      return;
    }
    if (this.currentMs >= this.analysis.endMs - 1) this.setTime(this.analysis.startMs);
    this.playing = true;
    this.lastFrameNow = null;
    this.buttonText.textContent = "Pause";
    this.buttonIcon.innerHTML = pauseIcon();
    this.rafId = requestAnimationFrame((now) => this.step(now));
  }

  pause() {
    this.playing = false;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.lastFrameNow = null;
    if (this.buttonText) this.buttonText.textContent = "Replay";
    if (this.buttonIcon) this.buttonIcon.innerHTML = playIcon();
  }

  step(now) {
    if (!this.playing) return;
    if (this.lastFrameNow === null) this.lastFrameNow = now;
    const elapsedRealMs = now - this.lastFrameNow;
    this.lastFrameNow = now;
    const domainMs = this.analysis.endMs - this.analysis.startMs;
    const virtualMsPerRealMs = domainMs / this.compressedMs;
    this.setTime(this.currentMs + elapsedRealMs * virtualMsPerRealMs * this.rate);
    if (this.currentMs >= this.analysis.endMs) {
      this.setTime(this.analysis.endMs);
      this.pause();
      return;
    }
    this.rafId = requestAnimationFrame((next) => this.step(next));
  }

  setTime(ms, options = {}) {
    this.currentMs = clamp(ms, this.analysis.startMs, this.analysis.endMs);
    const domainMs = Math.max(1, this.analysis.endMs - this.analysis.startMs);
    const progress = clamp((this.currentMs - this.analysis.startMs) / domainMs, 0, 1);
    if (this.input) this.input.value = String(Math.round(progress * 1000));
    if (this.progress) this.progress.style.width = `${(progress * 100).toFixed(2)}%`;
    if (this.needle) this.needle.style.left = `${(progress * 100).toFixed(2)}%`;
    if (this.timeOutput) this.timeOutput.textContent = formatDurationMs(this.currentMs - this.analysis.startMs);
    for (const marker of this.markers) {
      marker.classList.toggle("is-past", Number(marker.dataset.time) <= this.currentMs);
    }
    if (options.emit !== false) this.onTime(this.currentMs);
  }

  destroy() {
    this.pause();
    this.container.innerHTML = "";
  }
}
