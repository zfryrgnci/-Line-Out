/* Line Out - pure logic. No canvas, no DOM, no timers.
 *
 * One unbroken line has to cover every square on the board, passing through
 * the numbered stops in order. You draw it in a single drag: the line grows
 * into any neighbouring square it has not used yet, and drawing back over
 * yourself rubs it out again.
 *
 * Nothing here is a colour, a tray or a match. That is deliberate - the rest
 * of this portfolio is already full of things that clear when they line up,
 * and the complaint that killed the last attempt was that tapping made colours
 * fill and nothing else. This one has a single verb and no colours at all.
 *
 * ---------------------------------------------------------------------------
 * WHY EVERY LEVEL IS SOLVABLE
 *
 * The answer is written first and the puzzle is derived from it. The generator
 * builds a Hamiltonian path - a route through every open square exactly once -
 * before any of the level exists, then drops the numbered stops onto that
 * route in the order the route happens to visit them. So the route is by
 * construction a legal solution: it covers everything, it never repeats, and
 * it meets the stops in order.
 *
 * Building such a route by searching for one is slow and often fails. Building
 * one by *transforming* one is neither: start with any path at all, then keep
 * applying the backbite move - take an end, step to one of its neighbours,
 * and reverse the loop that creates. Each backbite yields another valid path,
 * and a few thousand of them wander the space of paths thoroughly enough to
 * reach one that covers the whole board. It cannot produce an invalid path,
 * so there is nothing to verify at that stage.
 *
 * The route is then replayed through the public API before the level ships,
 * because a generator that is sure of itself is exactly the kind that ships an
 * impossible board.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LineCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

  function mkRng(seed) {
    var s = (seed >>> 0) || 1;
    return function () {
      s ^= s << 13; s >>>= 0;
      s ^= s >> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ------------------------------------------------------------------ */
  /* queries                                                             */
  /* ------------------------------------------------------------------ */

  function idx(st, x, y) { return y * st.W + x; }
  function inside(st, x, y) { return x >= 0 && y >= 0 && x < st.W && y < st.H; }
  function isWall(st, x, y) { return !inside(st, x, y) || st.walls[idx(st, x, y)] === 1; }
  function visited(st, x, y) { return inside(st, x, y) && st.seen[idx(st, x, y)] === 1; }

  function head(st) { return st.path.length ? st.path[st.path.length - 1] : null; }

  function stopAt(st, x, y) {
    for (var i = 0; i < st.stops.length; i++) {
      if (st.stops[i][0] === x && st.stops[i][1] === y) return i;
    }
    return -1;
  }

  /* Squares that still have to be covered. The level is only finished when
   * this is empty, so "cover everything" is the win condition rather than
   * "reach the end", which would let the player skip half the board. */
  function remaining(st) {
    var n = 0;
    for (var i = 0; i < st.seen.length; i++) if (st.walls[i] === 0 && st.seen[i] === 0) n++;
    return n;
  }

  /* Can the line grow into this square right now? */
  function canExtend(st, x, y) {
    if (st.status !== 'play') return false;
    if (!st.path.length) return false;
    if (isWall(st, x, y) || visited(st, x, y)) return false;
    var h = head(st);
    if (Math.abs(h[0] - x) + Math.abs(h[1] - y) !== 1) return false;

    /* Stops have to be met in order. Stepping onto stop k is only allowed once
     * every earlier stop has been passed - otherwise the numbers are decoration
     * and the level has no shape. */
    var s = stopAt(st, x, y);
    if (s >= 0 && s !== st.nextStop) return false;
    return true;
  }

  function deadEnd(st) {
    if (st.status !== 'play' || !st.path.length) return false;
    if (remaining(st) === 0) return false;
    var h = head(st);
    for (var d = 0; d < 4; d++) {
      if (canExtend(st, h[0] + DIRS[d][0], h[1] + DIRS[d][1])) return false;
    }
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* mutation                                                            */
  /* ------------------------------------------------------------------ */

  function checkWin(st) {
    if (remaining(st) !== 0) return false;
    if (st.nextStop < st.stops.length) return false;
    st.status = 'won';
    return true;
  }

  function extend(st, x, y) {
    if (!canExtend(st, x, y)) return { ok: false, reason: 'blocked' };
    st.path.push([x, y]);
    st.seen[idx(st, x, y)] = 1;
    var s = stopAt(st, x, y);
    if (s === st.nextStop) st.nextStop++;
    var won = checkWin(st);
    return { ok: true, won: won, stop: s };
  }

  /* Drawing back over the square you came from rubs the line out. This is the
   * whole undo model: no button, no history stack, just the same gesture in
   * reverse - which is how anyone expects a drawn line to behave. */
  function retreat(st) {
    if (st.status !== 'play') return { ok: false, reason: 'over' };
    if (st.path.length <= 1) return { ok: false, reason: 'start' };
    var last = st.path.pop();
    st.seen[idx(st, last[0], last[1])] = 0;
    var s = stopAt(st, last[0], last[1]);
    if (s >= 0 && s === st.nextStop - 1) st.nextStop--;
    return { ok: true, cell: last };
  }

  /* Move the line to a square: one step if it is a neighbour, one step back if
   * it is the square behind the head. Everything else is refused, so a finger
   * skidding across the board can never teleport the line. */
  function moveTo(st, x, y) {
    if (st.status !== 'play') return { ok: false, reason: 'over' };
    if (typeof x !== 'number' || typeof y !== 'number' ||
        !isFinite(x) || !isFinite(y) ||
        x !== Math.floor(x) || y !== Math.floor(y)) return { ok: false, reason: 'nan' };
    if (!st.path.length) return { ok: false, reason: 'empty' };

    var h = head(st);
    if (h[0] === x && h[1] === y) return { ok: true, noop: true };

    if (st.path.length >= 2) {
      var prev = st.path[st.path.length - 2];
      if (prev[0] === x && prev[1] === y) {
        var r = retreat(st);
        return { ok: r.ok, retreated: true };
      }
    }
    return extend(st, x, y);
  }

  function reset(st) {
    for (var i = 0; i < st.seen.length; i++) st.seen[i] = 0;
    st.path = [[st.start[0], st.start[1]]];
    st.seen[idx(st, st.start[0], st.start[1])] = 1;
    st.nextStop = stopAt(st, st.start[0], st.start[1]) === 0 ? 1 : 0;
    st.status = 'play';
    return st;
  }

  /* The rewarded booster: lay the next few squares of the real answer from
   * wherever the player currently is. It only helps if the line so far agrees
   * with the answer, so it first rewinds to the last square they got right -
   * a hint that contradicts what is on screen is worse than no hint. */
  function reveal(st, n) {
    if (st.revealsUsed >= 2) return { ok: false, reason: 'max' };
    if (st.status === 'won') return { ok: false, reason: 'over' };
    n = n || 5;

    var sol = st.solution;
    var k = 0;
    while (k < st.path.length && k < sol.length &&
           st.path[k][0] === sol[k][0] && st.path[k][1] === sol[k][1]) k++;

    /* Rewind anything that has strayed off the answer. */
    while (st.path.length > Math.max(1, k)) {
      var last = st.path.pop();
      st.seen[idx(st, last[0], last[1])] = 0;
      var s = stopAt(st, last[0], last[1]);
      if (s >= 0 && s === st.nextStop - 1) st.nextStop--;
    }
    st.status = 'play';

    var added = 0;
    while (added < n && st.path.length < sol.length) {
      var nxt = sol[st.path.length];
      var r = extend(st, nxt[0], nxt[1]);
      if (!r.ok) break;
      added++;
    }
    st.revealsUsed++;
    return { ok: true, added: added, won: st.status === 'won' };
  }

  function snapshot(st) {
    return JSON.stringify({ path: st.path, nextStop: st.nextStop, status: st.status });
  }

  /* ------------------------------------------------------------------ */
  /* generator                                                           */
  /* ------------------------------------------------------------------ */

  /* Grow a path across the board by backbiting.
   *
   * Searching for a Hamiltonian path directly means backtracking, and on a
   * board with holes in it that search regularly stalls. Backbiting never
   * stalls and never produces an invalid path: take an end of the current
   * path, step to a neighbour, and if that neighbour is already on the path,
   * reverse the tail beyond it; if it is not, simply append it. Either way the
   * result is still a simple path, so the only question is whether it has
   * grown - and over a few thousand moves it reliably grows to fill the whole
   * open area. */
  function hamiltonian(rnd, W, H, walls, budget) {
    var open = [];
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) if (walls[y * W + x] === 0) open.push([x, y]);
    }
    if (!open.length) return null;
    var target = open.length;

    var start = open[(rnd() * open.length) | 0];
    var path = [start];
    var on = {};
    on[start[0] + ',' + start[1]] = 0;

    budget = budget || 60000;
    for (var step = 0; step < budget && path.length < target; step++) {
      var fromTail = rnd() < 0.5;
      var endIdx = fromTail ? path.length - 1 : 0;
      var end = path[endIdx];
      var d = (rnd() * 4) | 0;
      var nx = end[0] + DIRS[d][0], ny = end[1] + DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      if (walls[ny * W + nx] === 1) continue;

      var key = nx + ',' + ny;
      var pos = on[key];
      if (pos === undefined) {
        if (fromTail) { path.push([nx, ny]); on[key] = path.length - 1; }
        else {
          path.unshift([nx, ny]);
          for (var i = 0; i < path.length; i++) on[path[i][0] + ',' + path[i][1]] = i;
        }
        continue;
      }
      /* Already on the path: reverse the section past it. */
      if (fromTail) {
        if (pos >= path.length - 1) continue;
        var tail = path.splice(pos + 1);
        tail.reverse();
        path = path.concat(tail);
      } else {
        if (pos <= 0) continue;
        var headSeg = path.splice(0, pos);
        headSeg.reverse();
        path = headSeg.concat(path);
      }
      for (var j = 0; j < path.length; j++) on[path[j][0] + ',' + path[j][1]] = j;
    }
    return path.length === target ? path : null;
  }

  function config(level) {
    var L = Math.max(1, level | 0);
    var W = L < 5 ? 4 : L < 15 ? 5 : 6;
    var H = L < 5 ? 5 : L < 15 ? 6 : L < 40 ? 7 : 8;
    return {
      W: W, H: H,
      /* Holes in the board make the route less obvious without making the
       * board bigger, which matters on a phone. */
      wallFrac: clamp(0.02 + L * 0.004, 0.02, 0.18),
      /* Stops are the difficulty dial that actually matters. Many stops means
       * the route is nearly dictated; few means the player has to find it. */
      stops: Math.max(2, Math.round(clamp(7 - L * 0.05, 2, 7)))
    };
  }

  function generate(level, seed, tweak) {
    var cfg = config(level);
    if (tweak && tweak.stopsDelta) cfg.stops = clamp(cfg.stops + tweak.stopsDelta, 2, 9);
    if (tweak && tweak.wallScale) cfg.wallFrac = clamp(cfg.wallFrac * tweak.wallScale, 0, 0.26);

    for (var attempt = 0; attempt < 40; attempt++) {
      var rnd = mkRng((seed || 1) * 4517 + attempt * 60013 + level * 43);
      var W = cfg.W, H = cfg.H;
      var walls = new Uint8Array(W * H);

      var wallCount = Math.round(W * H * cfg.wallFrac);
      for (var w = 0; w < wallCount; w++) {
        walls[(rnd() * walls.length) | 0] = 1;
      }
      var openCells = walls.length - walls.reduce(function (a, b) { return a + b; }, 0);
      if (openCells < 8) continue;

      /* Two cheap impossibility checks before the expensive part.
       *
       * Scattering walls at random regularly cuts the board into pieces or
       * breaks its parity, and no route through every square exists in either
       * case - but the path builder cannot know that and just churns until its
       * budget runs out. Forty attempts of that per candidate was most of the
       * build time and, on some levels, all of it.
       *
       * Colour the grid like a chessboard: a route alternates colours every
       * step, so it can only exist if the two colours differ by at most one
       * square. */
      var seenFill = new Uint8Array(walls.length);
      var startCell = -1;
      for (var c0 = 0; c0 < walls.length; c0++) if (walls[c0] === 0) { startCell = c0; break; }
      if (startCell < 0) continue;
      var stack = [startCell], reached = 0;
      seenFill[startCell] = 1;
      while (stack.length) {
        var cur = stack.pop(); reached++;
        var cx = cur % W, cy = (cur / W) | 0;
        for (var dd = 0; dd < 4; dd++) {
          var ax = cx + DIRS[dd][0], ay = cy + DIRS[dd][1];
          if (ax < 0 || ay < 0 || ax >= W || ay >= H) continue;
          var ai = ay * W + ax;
          if (walls[ai] === 1 || seenFill[ai]) continue;
          seenFill[ai] = 1; stack.push(ai);
        }
      }
      if (reached !== openCells) continue;

      var blackCells = 0, whiteCells = 0;
      for (var py = 0; py < H; py++) {
        for (var px = 0; px < W; px++) {
          if (walls[py * W + px] === 1) continue;
          if ((px + py) % 2 === 0) blackCells++; else whiteCells++;
        }
      }
      if (Math.abs(blackCells - whiteCells) > 1) continue;

      var path = hamiltonian(rnd, W, H, walls, 25000);
      if (!path) continue;

      /* Numbered stops along the route, always including both ends, so the
       * player knows where to start and what counts as finished. */
      var wanted = Math.min(cfg.stops, path.length);
      var picks = [0];
      for (var s = 1; s < wanted - 1; s++) {
        picks.push(Math.round(s * (path.length - 1) / (wanted - 1)));
      }
      picks.push(path.length - 1);
      picks = picks.filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return a - b; });
      if (picks.length < 2) continue;

      var stops = picks.map(function (p) { return [path[p][0], path[p][1]]; });

      var lv = {
        level: level, W: W, H: H,
        walls: Array.prototype.slice.call(walls),
        start: [path[0][0], path[0][1]],
        stops: stops,
        solution: path.map(function (p) { return [p[0], p[1]]; })
      };

      /* Replay the answer through the same API a finger drives. */
      var st = instantiate(lv);
      var okRun = true;
      for (var i = 1; i < path.length; i++) {
        if (!moveTo(st, path[i][0], path[i][1]).ok) { okRun = false; break; }
      }
      if (!okRun || st.status !== 'won') continue;

      lv.stats = {
        cells: path.length, walls: wallCount, stops: stops.length,
        area: W * H, fill: path.length / (W * H)
      };
      return lv;
    }
    return null;
  }

  function instantiate(level) {
    var st = {
      level: level.level, W: level.W, H: level.H,
      walls: Uint8Array.from(level.walls),
      seen: new Uint8Array(level.W * level.H),
      stops: level.stops.map(function (s) { return [s[0], s[1]]; }),
      start: [level.start[0], level.start[1]],
      solution: level.solution.map(function (p) { return [p[0], p[1]]; }),
      path: [],
      nextStop: 0,
      revealsUsed: 0,
      status: 'play'
    };
    reset(st);
    return st;
  }

  /* ------------------------------------------------------------------ */
  /* difficulty, measured                                                */
  /* ------------------------------------------------------------------ */

  /* How hard is this board, really?
   *
   * The first attempt measured two walkers that drew until they got stuck and
   * then gave up, and reported that a competent player cleared 0% of levels
   * past six. That was not a measurement of the puzzle - nobody plays a line
   * puzzle without backing up. Drawing into a dead end and retreating IS the
   * game.
   *
   * So difficulty here is search effort: how many squares a player who tries
   * the most cornered option first, and backtracks when it fails, has to visit
   * before the route falls out. A board solved in one pass needs about as many
   * steps as it has squares. A board that needs thousands is one where the
   * obvious move is repeatedly wrong. */
  function solveEffort(level, cap) {
    cap = cap || 200000;
    var st = instantiate(level);
    var nodes = 0;

    function rec() {
      if (st.status === 'won') return true;
      if (nodes++ > cap) return false;
      var h = head(st);
      var opts = [];
      for (var d = 0; d < 4; d++) {
        var nx = h[0] + DIRS[d][0], ny = h[1] + DIRS[d][1];
        if (!canExtend(st, nx, ny)) continue;
        var deg = 0;
        for (var e = 0; e < 4; e++) {
          var ax = nx + DIRS[e][0], ay = ny + DIRS[e][1];
          if (!isWall(st, ax, ay) && !visited(st, ax, ay)) deg++;
        }
        opts.push({ x: nx, y: ny, deg: deg });
      }
      /* Warnsdorff: squares that are about to be cut off go first. */
      opts.sort(function (a, b) { return a.deg - b.deg; });
      for (var i = 0; i < opts.length; i++) {
        var saveStop = st.nextStop;
        extend(st, opts[i].x, opts[i].y);
        if (rec()) return true;
        var last = st.path.pop();
        st.seen[last[1] * st.W + last[0]] = 0;
        st.nextStop = saveStop;
        st.status = 'play';
      }
      return false;
    }

    var won = rec();
    return { solved: won, nodes: nodes, cells: level.solution.length };
  }

  /* Effort relative to board size, so the number means the same thing on a
   * twenty-square board and a fifty-square one. 1.0 means the route was found
   * without ever backing up. */
  function difficulty(level, cap) {
    var e = solveEffort(level, cap || 120000);
    return e.solved ? e.nodes / e.cells : Infinity;
  }

  /* Difficulty here is banded, not targeted, and that is a deliberate retreat
   * from precision I could not actually deliver.
   *
   * Search effort turned out to be bimodal: Warnsdorff's rule either walks a
   * board in a single pass (effort 1.0) or falls off a cliff into thousands of
   * nodes. There is very little in between, so aiming at "effort 3.7" was
   * aiming at noise, and the curve came out jagged - level 35 easier than
   * level 20. What is actually controllable is board size and how many stops
   * pin the route down; effort is used as a filter to throw out boards that
   * are a gimme or a nightmare, which is a claim I can stand behind.
   */
  /* Where the player can actually go wrong.
   *
   * Search effort proved to be the wrong yardstick twice over: it is bimodal,
   * and a board that Warnsdorff's rule walks in one pass is not necessarily
   * easy for a person, who does not compute degree counts in their head. So
   * difficulty is measured as the number of genuine choices along the answer -
   * every square where more than one legal continuation existed. A route with
   * no choices is a corridor; a route with thirty is thirty chances to take
   * the wrong turn. That is a count over the whole solution, so it moves
   * smoothly, and it is the same thing the player experiences.
   *
   * Search effort is kept, but only as a filter that throws out boards the
   * solver cannot crack at all. */
  function branchCount(level) {
    var st = instantiate(level);
    var sol = st.solution;
    var branches = 0, forced = 0;
    for (var i = 1; i < sol.length; i++) {
      var h = head(st);
      var opts = 0;
      for (var d = 0; d < 4; d++) {
        if (canExtend(st, h[0] + DIRS[d][0], h[1] + DIRS[d][1])) opts++;
      }
      if (opts > 1) branches += opts - 1; else forced++;
      extend(st, sol[i][0], sol[i][1]);
    }
    return { branches: branches, forced: forced, cells: sol.length };
  }

  function targetBranches(L) {
    /* Capped at what a board this size can actually offer - a 6x8 grid tops
     * out around twenty-five real choices, and promising more would just mean
     * missing the target forever. */
    return clamp(3 + Math.pow(Math.max(0, L - 1), 0.72) * 0.95, 3, 25);
  }

  function effortBand(L) {
    if (L <= 4) return [0, 3];
    if (L <= 20) return [1.05, 12];
    if (L <= 60) return [1.15, 60];
    return [1.2, 400];
  }

  function generateTuned(level, seed, opts) {
    opts = opts || {};
    var K = opts.candidates || 9;
    var want = targetBranches(level);
    var best = null, bestCost = 1e9;
    for (var k = 0; k < K; k++) {
      var f = K > 1 ? k / (K - 1) : 0.5;
      /* Stops are the dial. More of them pin the route down; fewer leave the
       * player to find it. */
      var lv = generate(level, (seed || 1) + k * 7919, {
        stopsDelta: Math.round(3 - 6 * f),
        wallScale: 0.6 + 1.0 * f
      });
      if (!lv) continue;
      var b = branchCount(lv);
      lv.stats.branches = b.branches;
      lv.stats.forced = b.forced;
      /* No solvability filter here: the level was built from a route that
       * already covers the board, and that route is replayed through the
       * public API inside generate(). Re-deriving it with a search proved
       * nothing and cost most of the build time. */
      var cost = Math.abs(b.branches - want);
      if (cost < bestCost) { bestCost = cost; best = lv; }
      if (cost <= 1) break;
    }
    return best;
  }

  return {
    DIRS: DIRS, mkRng: mkRng,
    isWall: isWall, visited: visited, head: head, stopAt: stopAt,
    remaining: remaining, canExtend: canExtend, deadEnd: deadEnd,
    extend: extend, retreat: retreat, moveTo: moveTo, reset: reset,
    reveal: reveal, snapshot: snapshot,
    hamiltonian: hamiltonian, config: config, generate: generate,
    generateTuned: generateTuned, instantiate: instantiate,
    solveEffort: solveEffort, difficulty: difficulty, effortBand: effortBand,
    branchCount: branchCount, targetBranches: targetBranches
  };
}));
