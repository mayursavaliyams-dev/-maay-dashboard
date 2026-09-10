'use strict';

const MIN_BARS = 120;

function finite(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function clamp(value, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, value));
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function trueRanges(bars) {
  return bars.map((bar, index) => {
    if (index === 0) return bar.high - bar.low;
    const previous = bars[index - 1].close;
    return Math.max(bar.high - bar.low, Math.abs(bar.high - previous), Math.abs(bar.low - previous));
  });
}

function rollingAtr(bars, period = 14) {
  const ranges = trueRanges(bars);
  return ranges.map((_, index) => {
    const start = Math.max(0, index - period + 1);
    const sample = ranges.slice(start, index + 1);
    return sample.reduce((sum, value) => sum + value, 0) / sample.length;
  });
}

function normalizeBars(rows) {
  const bars = rows.map((row) => ({
    date: String(row.date || row.timestamp || row.time || '').slice(0, 10),
    open: finite(row.open ?? row.o),
    high: finite(row.high ?? row.h),
    low: finite(row.low ?? row.l),
    close: finite(row.close ?? row.c),
    volume: finite(row.volume ?? row.v) ?? 0,
  })).filter((bar) => bar.date && [bar.open, bar.high, bar.low, bar.close].every(Number.isFinite));

  bars.sort((a, b) => a.date.localeCompare(b.date));
  return bars.filter((bar, index) => index === 0 || bar.date !== bars[index - 1].date);
}

function validateDataset(rows, metadata = {}) {
  const bars = normalizeBars(rows);
  const sources = new Set(rows.map((row) => String(row.source || metadata.source || '').toLowerCase()));
  const errors = [];
  if (bars.length < MIN_BARS) errors.push(`INSUFFICIENT_DATA: ${bars.length} valid bars; minimum ${MIN_BARS}`);
  if ([...sources].some((source) => source.includes('synthetic'))) errors.push('SYNTHETIC_DATA_REJECTED');
  if (metadata.adjusted !== true && metadata.adjusted !== 'true') errors.push('ADJUSTMENT_STATUS_UNVERIFIED');
  if (!metadata.source) errors.push('SOURCE_PROVENANCE_MISSING');
  if (bars.some((bar) => !(bar.low > 0 && bar.high >= bar.low && bar.open >= bar.low && bar.open <= bar.high && bar.close >= bar.low && bar.close <= bar.high))) {
    errors.push('INVALID_OHLC_RELATIONSHIP');
  }
  return { ok: errors.length === 0, bars, errors };
}

function histogramCandidate(bars, targetShare = 0.70) {
  const closes = bars.map((bar) => bar.close);
  const q1 = percentile(closes, 0.25);
  const q3 = percentile(closes, 0.75);
  const iqr = q3 - q1;
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  if (!(max > min)) return null;
  const fdWidth = iqr > 0 ? 2 * iqr / Math.cbrt(closes.length) : (max - min) / Math.sqrt(closes.length);
  const bins = Math.max(12, Math.min(100, Math.ceil((max - min) / Math.max(fdWidth, Number.EPSILON))));
  const width = (max - min) / bins;
  const counts = new Array(bins).fill(0);
  const volumes = new Array(bins).fill(0);
  bars.forEach((bar) => {
    const index = Math.min(bins - 1, Math.floor((bar.close - min) / width));
    counts[index] += 1;
    volumes[index] += bar.volume;
  });
  const peak = counts.indexOf(Math.max(...counts));
  let left = peak;
  let right = peak;
  let accepted = counts[peak];
  while (accepted / bars.length < targetShare && (left > 0 || right < bins - 1)) {
    const lowDensity = left > 0 ? counts[left - 1] : -1;
    const highDensity = right < bins - 1 ? counts[right + 1] : -1;
    if (highDensity >= lowDensity) accepted += counts[++right];
    else accepted += counts[--left];
  }
  return {
    lower: min + left * width,
    upper: min + (right + 1) * width,
    pointOfControl: min + (peak + 0.5) * width,
    closeAcceptance: accepted / bars.length,
    binWidth: width,
    method: 'freedman-diaconis-time-at-price',
  };
}

function countVisits(bars, candidate, atrValues, exitAtr = 0.5, minSeparation = 2) {
  const visits = [];
  let active = null;
  let outsideDays = 0;
  bars.forEach((bar, index) => {
    const atr = atrValues[index] || 0;
    const inside = bar.close >= candidate.lower && bar.close <= candidate.upper;
    const clearlyOutside = bar.close < candidate.lower - atr * exitAtr || bar.close > candidate.upper + atr * exitAtr;
    if (inside) {
      if (!active && outsideDays >= minSeparation) active = { start: index, end: index };
      else if (!active && visits.length === 0) active = { start: index, end: index };
      if (active) active.end = index;
      outsideDays = 0;
    } else if (clearlyOutside) {
      outsideDays += 1;
      if (active && outsideDays >= minSeparation) {
        visits.push(active);
        active = null;
      }
    }
  });
  if (active) visits.push(active);
  const lengths = visits.map((visit) => visit.end - visit.start + 1);
  return {
    count: visits.length,
    averageStay: lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0,
    medianStay: percentile(lengths, 0.5) || 0,
    longestStay: lengths.length ? Math.max(...lengths) : 0,
    lastVisit: visits.length ? bars[visits.at(-1).end].date : null,
    segments: visits.map((visit) => ({ start: bars[visit.start].date, end: bars[visit.end].date })),
  };
}

function scoreRange(bars, candidate, visits, atrValues) {
  const width = candidate.upper - candidate.lower;
  const lastAtr = atrValues.at(-1) || width;
  const overlap = bars.filter((bar) => bar.high >= candidate.lower && bar.low <= candidate.upper).length / bars.length;
  const fullCandle = bars.filter((bar) => bar.low >= candidate.lower && bar.high <= candidate.upper).length / bars.length;
  const visitQuality = clamp(visits.count / 8) * 0.6 + clamp(visits.medianStay / 10) * 0.4;
  const totalVolume = bars.reduce((sum, bar) => sum + bar.volume, 0);
  const rangeVolume = bars.filter((bar) => bar.close >= candidate.lower && bar.close <= candidate.upper)
    .reduce((sum, bar) => sum + bar.volume, 0);
  const volumeParticipation = totalVolume > 0 ? rangeVolume / totalVolume : 0;
  const compactness = 1 - clamp((width / Math.max(lastAtr, Number.EPSILON) - 2) / 10);
  const boundaryTolerance = lastAtr * 0.35;
  const lowerTouches = bars.filter((bar) => Math.abs(bar.low - candidate.lower) <= boundaryTolerance).length;
  const upperTouches = bars.filter((bar) => Math.abs(bar.high - candidate.upper) <= boundaryTolerance).length;
  const boundaryQuality = clamp(Math.min(lowerTouches, upperTouches) / 6);
  const recencyDays = visits.lastVisit ? Math.max(0, (Date.parse(bars.at(-1).date) - Date.parse(visits.lastVisit)) / 86400000) : 9999;
  const recency = Math.exp(-recencyDays / 180);
  const strength = 25 * candidate.closeAcceptance + 18 * visitQuality + 14 * volumeParticipation
    + 14 * boundaryQuality + 9 * (1 - clamp(Math.abs(lowerTouches - upperTouches) / Math.max(1, lowerTouches + upperTouches)))
    + 8 * recency + 7 * compactness + 5 * clamp((overlap + fullCandle) / 1.4);
  return {
    strength: Math.round(clamp(strength / 100) * 1000) / 10,
    components: { closeAcceptance: candidate.closeAcceptance, overlap, fullCandle, visitQuality, volumeParticipation, boundaryQuality, recency, compactness },
  };
}

function analyze(rows, metadata = {}) {
  const validation = validateDataset(rows, metadata);
  if (!validation.ok) return { status: 'DATA UNAVAILABLE / INSUFFICIENT DATA', errors: validation.errors, bars: validation.bars.length };
  const bars = validation.bars;
  const atrValues = rollingAtr(bars);
  const candidate = histogramCandidate(bars);
  if (!candidate) return { status: 'NO_VALID_RANGE', errors: ['DEGENERATE_PRICE_SERIES'], bars: bars.length };
  const visits = countVisits(bars, candidate, atrValues);
  const score = scoreRange(bars, candidate, visits, atrValues);
  return {
    status: visits.count >= 3 ? 'VALID_RANGE_CANDIDATE' : 'LOW_CONFIDENCE_RANGE',
    bars: bars.length,
    from: bars[0].date,
    to: bars.at(-1).date,
    range: { lower: candidate.lower, upper: candidate.upper, widthPct: ((candidate.upper - candidate.lower) / candidate.lower) * 100, pointOfControl: candidate.pointOfControl, method: candidate.method },
    visits,
    score,
    current: { close: bars.at(-1).close, inside: bars.at(-1).close >= candidate.lower && bars.at(-1).close <= candidate.upper },
    provenance: { source: metadata.source, adjusted: true },
  };
}

module.exports = { MIN_BARS, analyze, countVisits, histogramCandidate, normalizeBars, rollingAtr, scoreRange, validateDataset };
