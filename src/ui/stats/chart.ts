import type { TimelinePoint } from "../../shared/contract";
import {
  escapeHtml,
  formatCompact,
  formatCount,
  formatDayLong,
  formatDayShort,
  pluralize,
} from "./format";

/**
 * The scans timeline as a hand-built inline SVG bar chart. Pure: timeline in,
 * markup out. The numbers never depend on hover: the busiest bar is labelled,
 * the axis carries the scale, the SVG has a text summary and the same data
 * follows the chart as a table.
 */

export type TimelineUnit = "day" | "week";

export interface TimelineBucket {
  /** Full label for the readout, the summary and the table: "5 Nov 2026". */
  label: string;
  /** Axis label: "5 Nov". */
  tick: string;
  scans: number;
}

export interface TimelineSeries {
  unit: TimelineUnit;
  buckets: TimelineBucket[];
  total: number;
}

/** Longest timeline drawn one bar per day; longer windows are grouped by week. */
export const DAILY_BAR_LIMIT = 92;

/**
 * Turns the contract's daily timeline into the bars to draw. Weeks are counted
 * back from the newest day so the latest bar is always a full week; the oldest
 * one takes whatever days are left.
 */
export function buildTimelineSeries(timeline: readonly TimelinePoint[]): TimelineSeries {
  const total = timeline.reduce((sum, point) => sum + point.scans, 0);
  if (timeline.length <= DAILY_BAR_LIMIT) {
    return {
      unit: "day",
      total,
      buckets: timeline.map((point) => ({
        label: formatDayLong(point.day),
        tick: formatDayShort(point.day),
        scans: point.scans,
      })),
    };
  }
  const buckets: TimelineBucket[] = [];
  for (let end = timeline.length; end > 0; end -= 7) {
    const week = timeline.slice(Math.max(0, end - 7), end);
    const first = week[0];
    if (!first) continue;
    buckets.unshift({
      label: `Week of ${formatDayLong(first.day)}`,
      tick: formatDayShort(first.day),
      scans: week.reduce((sum, point) => sum + point.scans, 0),
    });
  }
  return { unit: "week", total, buckets };
}

export interface AxisScale {
  top: number;
  ticks: number[];
}

/** A y-axis from zero to a round number at or above `max`, in whole-scan steps. */
export function axisScale(max: number): AxisScale {
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  const raw = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const factor = [1, 2, 5, 10].find((candidate) => candidate * magnitude >= raw) ?? 10;
  const step = Math.max(1, Math.round(factor * magnitude));
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= top; value += step) ticks.push(value);
  return { top, ticks };
}

/** One sentence that says what the chart shows, for people who cannot see it. */
export function timelineSummary(series: TimelineSeries): string {
  const first = series.buckets[0];
  const last = series.buckets[series.buckets.length - 1];
  if (!first || !last) return "No scans to chart.";
  const peak = series.buckets.reduce((best, bucket) => (bucket.scans > best.scans ? bucket : best));
  const range = `${first.label} to ${last.label}`;
  if (series.total === 0) return `Scans per ${series.unit}, ${range}: no scans.`;
  return (
    `Scans per ${series.unit}, ${range}: ${pluralize(series.total, "scan")} in total. ` +
    `Busiest ${series.unit}: ${peak.label} with ${pluralize(peak.scans, "scan")}.`
  );
}

const WIDTH = 720;
const HEIGHT = 240;
const PLOT = { left: 44, right: 12, top: 24, bottom: 28 };
const MAX_BAR_WIDTH = 24;
const BAR_GAP = 2;
const MAX_X_LABELS = 6;

function n(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function xLabelIndexes(count: number): number[] {
  if (count <= MAX_X_LABELS + 1) return Array.from({ length: count }, (_, index) => index);
  const indexes = new Set<number>();
  for (let i = 0; i < MAX_X_LABELS; i++) {
    indexes.add(Math.round((i * (count - 1)) / (MAX_X_LABELS - 1)));
  }
  return [...indexes];
}

/** A bar with a rounded data end and a square foot on the baseline. */
function barPath(x: number, y: number, width: number, height: number): string {
  const r = Math.min(4, width / 2, height);
  const right = x + width;
  const bottom = y + height;
  return (
    `M${n(x)},${n(bottom)}V${n(y + r)}Q${n(x)},${n(y)} ${n(x + r)},${n(y)}` +
    `H${n(right - r)}Q${n(right)},${n(y)} ${n(right)},${n(y + r)}V${n(bottom)}Z`
  );
}

/**
 * The chart's SVG. Callers show an empty state instead when the series has no
 * scans, but an all-zero series still draws a valid (empty) plot.
 */
export function renderTimelineChart(series: TimelineSeries): string {
  const { buckets } = series;
  const plotWidth = WIDTH - PLOT.left - PLOT.right;
  const plotHeight = HEIGHT - PLOT.top - PLOT.bottom;
  const baseline = PLOT.top + plotHeight;
  const max = buckets.reduce((highest, bucket) => Math.max(highest, bucket.scans), 0);
  const scale = axisScale(max);
  const tickLabel = scale.top >= 10_000 ? formatCompact : formatCount;
  const slot = buckets.length > 0 ? plotWidth / buckets.length : plotWidth;
  const barWidth = Math.max(1, Math.min(MAX_BAR_WIDTH, slot - BAR_GAP));
  const yFor = (value: number) => baseline - (value / scale.top) * plotHeight;

  const grid = scale.ticks
    .map((tick) => {
      const y = n(yFor(tick));
      const line = `<line class="${tick === 0 ? "chart-baseline" : "chart-grid"}" x1="${PLOT.left}" x2="${WIDTH - PLOT.right}" y1="${y}" y2="${y}"/>`;
      return `${line}<text class="chart-tick" x="${PLOT.left - 8}" y="${y}" dy="0.32em" text-anchor="end">${escapeHtml(tickLabel(tick))}</text>`;
    })
    .join("");

  const peakIndex = max > 0 ? buckets.findIndex((bucket) => bucket.scans === max) : -1;
  let peakLabel = "";

  const bars = buckets
    .map((bucket, index) => {
      const slotX = PLOT.left + index * slot;
      const x = slotX + (slot - barWidth) / 2;
      const height = bucket.scans > 0 ? Math.max(2, (bucket.scans / scale.top) * plotHeight) : 0;
      const y = baseline - height;
      const readout = `${bucket.label}: ${pluralize(bucket.scans, "scan")}`;
      if (index === peakIndex) {
        const centre = Math.min(
          Math.max(x + barWidth / 2, PLOT.left + 16),
          WIDTH - PLOT.right - 16,
        );
        peakLabel = `<text class="chart-value" x="${n(centre)}" y="${n(y - 6)}" text-anchor="middle">${escapeHtml(formatCount(bucket.scans))}</text>`;
      }
      const mark =
        height > 0 ? `<path class="chart-bar" d="${barPath(x, y, barWidth, height)}"/>` : "";
      return (
        `<g class="chart-slot" data-readout="${escapeHtml(readout)}">` +
        `<title>${escapeHtml(readout)}</title>` +
        `<rect class="chart-hit" x="${n(slotX)}" y="${PLOT.top}" width="${n(slot)}" height="${plotHeight}"/>` +
        `${mark}</g>`
      );
    })
    .join("");

  const lastIndex = buckets.length - 1;
  const xLabels = xLabelIndexes(buckets.length)
    .map((index) => {
      const bucket = buckets[index];
      if (!bucket) return "";
      const centre = PLOT.left + index * slot + slot / 2;
      // The outermost labels hang inwards so they never leave the plot.
      const crowded = buckets.length > MAX_X_LABELS + 1;
      const anchor =
        crowded && index === 0 ? "start" : crowded && index === lastIndex ? "end" : "middle";
      const x = anchor === "start" ? PLOT.left : anchor === "end" ? WIDTH - PLOT.right : centre;
      return `<text class="chart-tick" x="${n(x)}" y="${baseline + 18}" text-anchor="${anchor}">${escapeHtml(bucket.tick)}</text>`;
    })
    .join("");

  return (
    `<svg class="chart" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeHtml(timelineSummary(series))}">` +
    `<g aria-hidden="true">${grid}${bars}${peakLabel}${xLabels}</g>` +
    `</svg>`
  );
}

/** The chart's data as a table: the text alternative that needs no pointer. */
export function renderTimelineTable(series: TimelineSeries): string {
  const heading = series.unit === "day" ? "Day (UTC)" : "Week (UTC)";
  const rows = series.buckets
    .map(
      (bucket) =>
        `<tr><th scope="row">${escapeHtml(bucket.label)}</th><td class="num">${escapeHtml(formatCount(bucket.scans))}</td></tr>`,
    )
    .join("");
  return (
    `<table class="data-table"><thead><tr><th scope="col">${heading}</th>` +
    `<th scope="col" class="num">Scans</th></tr></thead><tbody>${rows}</tbody></table>`
  );
}
