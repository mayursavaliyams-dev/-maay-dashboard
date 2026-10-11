/* ═══════════════════════════════════════════════════════════════════════════
   reels-player.js — the scene-by-scene player of /reels.html (T28, docs/238-REELS-PLAYER.md).

   Pure logic (node-testable, no DOM): the scene timeline, the play/pause/advance state machine with an
   injectable clock, the keyboard map, the bar-race frame ordering, null → "—", HTML escaping and the
   fixture rule (the fixture is used ONLY when the API answers 404).
   One DOM helper (RP.Race) draws a bar race into a container with plain divs + CSS transitions;
   prefers-reduced-motion is honoured by the page's CSS (transitions off).

   Nothing here invents data: a missing value is "—" and sits at the bottom of its frame; a scene without a
   series shows its own on-screen text only. Educational: the player never says buy or sell.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  var RP = factory();
  if (typeof module === 'object' && module.exports) module.exports = RP;
  else root.ReelsPlayer = RP;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULT_DUR = 4;          // seconds for a scene whose dur is missing / not positive (flagged, never hidden)

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  /* a value for display: null / undefined / NaN / '' → "—"; numbers in English digits, up to 2 decimals */
  function fmtVal(v, unit) {
    if (!isNum(v)) return '—';
    var r = Math.round(v * 100) / 100;
    var s = (r > 0 && unit === '%' ? '+' : '') + String(r);
    return unit ? s + (unit === '%' ? '%' : ' ' + unit) : s;
  }

  /* ── timeline: scenes play back to back; t is honoured when it is a number, else the running sum ── */
  function timeline(scenes) {
    var out = [], at = 0;
    (Array.isArray(scenes) ? scenes : []).forEach(function (sc, i) {
      var okDur = sc && isNum(sc.dur) && sc.dur > 0;
      var dur = okDur ? sc.dur : DEFAULT_DUR;
      var start = sc && isNum(sc.t) && sc.t >= at - 1e-9 ? sc.t : at;
      out.push({ i: i, id: sc && sc.id != null ? String(sc.id) : 's' + (i + 1), start: start, dur: dur, end: start + dur, durGuessed: !okDur });
      at = start + dur;
    });
    return { scenes: out, total: at };
  }
  /* which scene is on screen at second `sec` (clamped to the reel) */
  function sceneAt(tl, sec) {
    var S = tl.scenes; if (!S.length) return -1;
    if (!(sec > 0)) return 0;
    for (var i = 0; i < S.length; i++) if (sec < S[i].end) return i;
    return S.length - 1;
  }
  /* 0..1 progress of scene i at second sec */
  function sceneProgress(tl, i, sec) {
    var s = tl.scenes[i]; if (!s) return 0;
    return Math.max(0, Math.min(1, (sec - s.start) / s.dur));
  }

  /* ── state machine. clock() returns ms; tick() is called by the page each animation frame ── */
  function Player(tl, opts) {
    opts = opts || {};
    this.tl = tl;
    this.clock = opts.clock || function () { return Date.now(); };
    this.onChange = opts.onChange || function () {};
    this.sec = 0; this.playing = false; this.ended = false; this.idx = tl.scenes.length ? 0 : -1;
    this._t0 = null; this._sec0 = 0;
  }
  Player.prototype._emit = function (why) { this.onChange(this, why); };
  Player.prototype.play = function () {
    if (!this.tl.scenes.length) return;
    if (this.ended || this.sec >= this.tl.total) { this.sec = 0; this.idx = 0; this.ended = false; }
    this.playing = true; this._t0 = this.clock(); this._sec0 = this.sec; this._emit('play');
  };
  Player.prototype.pause = function () {
    if (this.playing) this._advanceTo(this._now());
    this.playing = false; this._t0 = null; this._emit('pause');
  };
  Player.prototype.toggle = function () { if (this.playing) this.pause(); else this.play(); };
  Player.prototype._now = function () { return this._sec0 + (this.clock() - this._t0) / 1000; };
  Player.prototype._advanceTo = function (sec) {
    var total = this.tl.total;
    if (sec >= total) { this.sec = total; this.idx = this.tl.scenes.length - 1; this.playing = false; this.ended = true; this._t0 = null; return 'end'; }
    var before = this.idx;
    this.sec = Math.max(0, sec); this.idx = sceneAt(this.tl, this.sec);
    return this.idx !== before ? 'scene' : 'tick';
  };
  Player.prototype.tick = function () {
    if (!this.playing) return 'idle';
    var why = this._advanceTo(this._now());
    this._emit(why);
    return why;
  };
  Player.prototype.seek = function (sec) {
    var playing = this.playing;
    this.ended = false;
    this._advanceTo(Math.min(Math.max(0, sec), Math.max(0, this.tl.total - 1e-6)));
    if (playing) { this.playing = true; this._t0 = this.clock(); this._sec0 = this.sec; }
    this._emit('seek');
  };
  Player.prototype.goto = function (i) {
    var s = this.tl.scenes[Math.max(0, Math.min(this.tl.scenes.length - 1, i))];
    if (s) this.seek(s.start);
  };
  Player.prototype.next = function () { if (this.idx < this.tl.scenes.length - 1) this.goto(this.idx + 1); else { this._advanceTo(this.tl.total); this._emit('end'); } };
  /* prev: more than 1.5 s into a scene → its start; else the scene before */
  Player.prototype.prev = function () {
    var s = this.tl.scenes[this.idx];
    if (s && this.sec - s.start > 1.5 && !this.ended) this.goto(this.idx);
    else this.goto(this.ended ? this.idx : this.idx - 1);
  };

  /* ── keyboard: key → action (null = not ours). Typing in a field is never hijacked. ── */
  var KEYS = { ' ': 'toggle', Spacebar: 'toggle', k: 'toggle', K: 'toggle', ArrowRight: 'next', ArrowLeft: 'prev', Home: 'first', End: 'last' };
  function keyAction(e) {
    if (!e || e.altKey || e.ctrlKey || e.metaKey) return null;
    var t = e.target, tag = t && t.tagName ? String(t.tagName).toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return null;
    /* space on a focused button already clicks it — only take it when the button is a player button */
    if ((e.key === ' ' || e.key === 'Spacebar') && tag === 'BUTTON' && !(t.getAttribute && t.getAttribute('data-rp'))) return null;
    return KEYS[e.key] || null;
  }
  function runAction(p, a) {
    if (a === 'toggle') p.toggle(); else if (a === 'next') p.next(); else if (a === 'prev') p.prev();
    else if (a === 'first') p.goto(0); else if (a === 'last') p.goto(p.tl.scenes.length - 1);
    return !!a;
  }

  /* ── bar race ── */
  /* one frame, ordered: largest value first, nulls last, ties by label; every item keeps its label */
  function orderFrame(frame, unit) {
    var items = (frame && Array.isArray(frame.items) ? frame.items : []).map(function (it) {
      var v = it && isNum(it.value) ? it.value : null;
      return { label: it && it.label != null ? String(it.label) : '—', value: v, text: fmtVal(v, unit) };
    });
    items.sort(function (a, b) {
      if (a.value === null && b.value === null) return a.label < b.label ? -1 : a.label > b.label ? 1 : 0;
      if (a.value === null) return 1;
      if (b.value === null) return -1;
      return b.value - a.value || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0);
    });
    items.forEach(function (it, r) { it.rank = r; });
    return items;
  }
  /* the value range over ALL frames (so a bar's length means the same thing in every frame); always spans 0 */
  function raceRange(visual) {
    var lo = 0, hi = 0;
    ((visual && visual.frames) || []).forEach(function (f) { ((f && f.items) || []).forEach(function (it) {
      if (it && isNum(it.value)) { lo = Math.min(lo, it.value); hi = Math.max(hi, it.value); }
    }); });
    if (hi === lo) hi = lo + 1;
    return { lo: lo, hi: hi };
  }
  /* bar geometry as % of the track: left edge and width, from zero */
  function barGeom(v, rg) {
    if (!isNum(v)) return { left: (0 - rg.lo) / (rg.hi - rg.lo) * 100, width: 0 };
    var span = rg.hi - rg.lo;
    return { left: (Math.min(0, v) - rg.lo) / span * 100, width: Math.abs(v) / span * 100 };
  }
  /* frame shown at a point of the scene: frames share the scene time equally */
  function frameAt(nFrames, progress) {
    if (!(nFrames > 0)) return -1;
    return Math.max(0, Math.min(nFrames - 1, Math.floor(progress * nFrames)));
  }
  /* frames in date order (oldest first). Labels are 'YYYY-MM-DD' (docs/225 §12); a frame whose label is not a
     date keeps its API position after the dated ones. Stable; the API's array is never mutated. */
  var DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  function sortFrames(frames) {
    return (Array.isArray(frames) ? frames : []).map(function (f, i) { return { f: f, i: i, d: f && typeof f.label === 'string' && DAY_RE.test(f.label) ? f.label : null }; })
      .sort(function (a, b) {
        if (a.d && b.d) return a.d < b.d ? -1 : a.d > b.d ? 1 : a.i - b.i;
        if (a.d) return -1; if (b.d) return 1;
        return a.i - b.i;
      }).map(function (x) { return x.f; });
  }
  /* a scene's series (T50):
     - scenes[].visual present (T34, live API) → its own frames, sorted by date; every frame is played.
       A visual that is present but not a usable barRace → { visual:null, bad:reason } (text only, never the fallback).
     - scenes[].visual MISSING → ONE frame built from the scene's own dataRef fields whose path names a symbol —
       real values only (derived:true, said on the stage); null when there is nothing to race */
  function raceOf(scene) {
    var v = scene && scene.visual;
    if (v != null) {
      if (v.kind !== 'barRace') return { visual: null, derived: false, bad: 'visual.kind ' + String(v.kind) + ' is not drawn here' };
      if (!Array.isArray(v.frames) || !v.frames.length) return { visual: null, derived: false, bad: 'visual has no frames' };
      var out = {}; Object.keys(v).forEach(function (k) { out[k] = v[k]; });
      out.frames = sortFrames(v.frames);
      return { visual: out, derived: false };
    }
    var d = scene && scene.dataRef, fields = d && Array.isArray(d.fields) ? d.fields : [];
    var items = [], seen = {}, field = null;
    fields.forEach(function (f) {
      var m = f && typeof f.path === 'string' ? /\[symbol=([^\],]+)\]\.(\w+)$/.exec(f.path) : null;
      if (!m || m[2] === 'symbol' || seen[m[1]]) return;
      seen[m[1]] = 1; if (!field) field = m[2];
      items.push({ label: m[1], value: isNum(f.value) ? f.value : null });
    });
    if (items.length < 2) return null;
    var srcs = d.sources || [];
    return { derived: true, visual: { kind: 'barRace', title: null, unit: field === 'priceChg' ? '%' : '', source: srcs.join(' · ') + ' · ' + field,
      asOf: null, frames: [{ label: null, items: items }] } };
  }

  /* ── fixture rule ── */
  function useFixture(status, forced) { return !!forced || status === 404; }

  /* ── DOM: a bar race in `el` (plain divs; the page's CSS animates transform/width unless reduced motion) ── */
  function Race(el, visual) {
    this.el = el; this.v = visual; this.rg = raceRange(visual); this.rows = {}; this.shown = -1;
    var labels = {};
    (visual.frames || []).forEach(function (f) { (f.items || []).forEach(function (it) { if (it) labels[String(it.label)] = 1; }); });
    this.n = Object.keys(labels).length;
    var h = '<div class="rr-hd">' + (visual.title ? '<div class="rr-ttl">' + esc(visual.title) + '</div>' : '') + '<div class="rr-frame num" data-rr-frame></div></div>'
      + '<div class="rr-track" data-rr-track style="height:' + (this.n * 2.1) + 'em;--z:' + barGeom(0, this.rg).left.toFixed(2) + '%">';
    Object.keys(labels).forEach(function (lb) {
      h += '<div class="rr-row" data-rr="' + esc(lb) + '"><span class="rr-lb">' + esc(lb) + '</span><span class="rr-bar"><i></i></span><span class="rr-v num">—</span></div>';
    });
    h += '</div><div class="rr-src">Source: ' + esc(visual.source || '—') + ' · as of ' + esc(visual.asOf || '—') + '</div>';
    el.innerHTML = h;
    var self = this;
    Array.prototype.forEach.call(el.querySelectorAll('[data-rr]'), function (r) { self.rows[r.getAttribute('data-rr')] = r; });
  }
  Race.prototype.show = function (fi) {
    var f = this.v.frames[fi]; if (!f || fi === this.shown) return;
    this.shown = fi;
    var ord = orderFrame(f, this.v.unit), self = this, present = {};
    ord.forEach(function (it) {
      present[it.label] = 1;
      var r = self.rows[it.label]; if (!r) return;
      var g = barGeom(it.value, self.rg);
      r.style.transform = 'translateY(' + (it.rank * 2.1) + 'em)';
      r.style.opacity = '1';
      var bar = r.querySelector('.rr-bar i');
      bar.style.left = g.left.toFixed(2) + '%'; bar.style.width = g.width.toFixed(2) + '%';
      bar.className = it.value === null ? 'nul' : it.value < 0 ? 'neg' : 'pos';
      r.querySelector('.rr-v').textContent = it.text;
    });
    Object.keys(this.rows).forEach(function (lb) {   // a label absent from this frame: "—" at the bottom, faded
      if (present[lb]) return;
      var r = self.rows[lb]; r.style.transform = 'translateY(' + ((self.n - 1) * 2.1) + 'em)'; r.style.opacity = '.45';
      r.querySelector('.rr-v').textContent = '—'; r.querySelector('.rr-bar i').style.width = '0%';
    });
    var fr = this.el.querySelector('[data-rr-frame]');
    if (fr) fr.textContent = (f.label != null ? f.label + ' · ' : '') + (f.stored === false ? 'no stored file · ' : '') + 'frame ' + (fi + 1) + '/' + this.v.frames.length;
  };

  return { DEFAULT_DUR: DEFAULT_DUR, esc: esc, fmtVal: fmtVal, timeline: timeline, sceneAt: sceneAt, sceneProgress: sceneProgress,
    Player: Player, keyAction: keyAction, runAction: runAction, KEYS: KEYS,
    orderFrame: orderFrame, raceRange: raceRange, barGeom: barGeom, frameAt: frameAt, sortFrames: sortFrames, raceOf: raceOf, useFixture: useFixture, Race: Race };
}));
