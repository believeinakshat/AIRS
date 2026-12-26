'use strict';
/* Play mode: the player judges real test connections, and AIRS judges the same ones.
   Loaded before app.js and shares its helpers ($, make, percent, clueRows, flagged and so on). */
const Game = (() => {
  const ROUND = 20;
  const LIVES = 5;
  const FIRST_GOAL = 12; // right answers; after that, the goal is one more than the player's best
  const WAVES = [{ until: 6, seconds: 15 }, { until: 13, seconds: 12 }, { until: ROUND, seconds: 9 }];
  const RANKS = [[18, 'Cyber guardian'], [15, 'Threat hunter'], [11, 'Analyst'], [0, 'Trainee']];

  // In a small frame (index.html?card) there are no clue bars: players judge by how the connection looks.
  const card = document.documentElement.classList.contains('in-card');
  const looksBad = (row) => !row.dbytes || row.ct_dst_src_ltm >= 8;

  let phase = 'idle'; // idle, live, shown, paused, over
  let deck = [];
  let at = 0;
  let score = 0;
  let streak = 0;
  let lives = LIVES;
  let scans = 3;
  let scanned = false;
  let calls = [];
  let left = 0;
  let last = 0;
  let relaxed = false;
  let practice = false;
  let sound = false;
  let audio;
  let next = 0; // timer for moving on

  const remember = (key, value) => { try { localStorage.setItem(`airs-${key}`, value); } catch { /* private window */ } };
  const recall = (key) => { try { return localStorage.getItem(`airs-${key}`); } catch { return null; } };
  const wave = () => WAVES.findIndex((item) => at < item.until);
  const times = () => Math.min(4, 1 + Math.floor(streak / 3));
  const best = () => Number(recall('best')) || 0;
  const goal = () => Math.min(ROUND, Math.max(FIRST_GOAL, (Number(recall('right')) || 0) + 1));
  const timed = () => !relaxed && !practice;
  const mine = () => calls.filter((call) => call.right).length;

  function beep(...notes) {
    if (!sound) return;
    audio ||= new AudioContext();
    notes.forEach((pitch, k) => {
      const start = audio.currentTime + k * 0.09;
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.type = 'triangle';
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0.09, start);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
      tone.connect(volume).connect(audio.destination);
      tone.start(start);
      tone.stop(start + 0.17);
    });
  }

  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  /** Between 8 and 12 attacks, so counting them does not help. */
  function deal() {
    const all = shuffle(run.map((_, i) => i));
    const attacks = 8 + Math.floor(Math.random() * 5);
    return shuffle([
      ...all.filter((i) => run[i].label === 1).slice(0, attacks),
      ...all.filter((i) => run[i].label === 0).slice(0, ROUND - attacks),
    ]);
  }

  /** Three clear examples: AIRS is right about them and most of their clues agree. */
  function examples() {
    const clear = (i, label) => run[i].label === label && flagged(i) === (label === 1) && (!card || looksBad(run[i]) === (label === 1))
      && clueRows(run[i], 4, true).filter((item) => item.dataset.like === (label ? 'attack' : 'normal')).length >= 3;
    const all = shuffle(run.map((_, i) => i));
    const pick = (label, most) => { const found = []; for (const i of all) { if (found.length === most) break; if (clear(i, label)) found.push(i); } return found; };
    return shuffle([...pick(1, 2), ...pick(0, 1)]);
  }

  function stage(name) {
    phase = name;
    $('g-start').hidden = name !== 'idle';
    $('g-live').hidden = name !== 'live' && name !== 'shown';
    $('g-paused').hidden = name !== 'paused';
    $('g-over').hidden = name !== 'over';
    $('g-review').hidden = name !== 'over';
    $('g-rules').hidden = name === 'over';
    if (name === 'idle') {
      const done = recall('practised') === 'yes';
      $('g-goal').textContent = done ? `Your goal: get ${goal()} of ${ROUND} right.` : 'You start with three practice connections. No timer, no score.';
      $('g-practise').hidden = !done;
    }
    document.querySelector('.scene').classList.toggle('in-round', name === 'live' || name === 'shown');
  }

  function hud() {
    $('g-score').textContent = count(score);
    $('g-times').textContent = `×${times()}`;
    $('g-best').textContent = count(Math.max(best(), score));
    $('g-shield').replaceChildren(...Array.from({ length: LIVES }, (_, k) => make('i', k < lives ? 'on' : '')));
    Arena.status(lives, times());
    $('g-shield-text').textContent = `shield, ${lives} of ${LIVES}`;
  }

  function start() {
    if (recall('practised') === 'yes') begin();
    else practise();
  }

  function practise() {
    deck = examples();
    if (!deck.length) { begin(); return; }
    practice = true;
    at = 0; score = 0; streak = 0; lives = LIVES; calls = [];
    ask();
    $('g-allow').focus({ preventScroll: true });
  }

  function begin() {
    if (practice) remember('practised', 'yes');
    practice = false;
    relaxed = $('g-relaxed').checked;
    deck = deal();
    at = 0; score = 0; streak = 0; lives = LIVES; scans = 3; calls = [];
    Arena.still();
    Globe.alarm(0);
    beep(330, 440, 660);
    ask();
    $('g-allow').focus({ preventScroll: true });
  }

  function ask() {
    scanned = false;
    left = WAVES[wave()].seconds;
    stage('live');
    hud();
    const row = run[deck[at]];
    Arena.meet({ sent: row.sbytes, received: row.dbytes, repeats: row.ct_dst_src_ltm, timed: timed(), practice });
    if (timed() && (at === 0 || WAVES.some((item) => item.until === at))) Arena.banner(`Wave ${wave() + 1}: ${WAVES[wave()].seconds} seconds each`);
    $('g-title').textContent = `${practice ? 'Practice' : 'Connection'} ${at + 1} of ${deck.length}`;
    $('g-wave').textContent = practice ? (card ? 'Drag it, or use the buttons' : `Protocol ${row.proto}. Closer to blue or red?`) : `${card ? '' : `Protocol ${row.proto}. `}${mine()} right, goal ${goal()}`;
    $('g-clues').replaceChildren(...clueRows(row, 4));
    $('g-say').textContent = '';
    $('g-say').className = '';
    $('g-scan').textContent = `Ask AIRS (${scans} left)`;
    $('g-scan').disabled = scans === 0;
    $('g-scan').hidden = practice;
    $('g-skip').hidden = !practice;
    $('g-next').hidden = true;
    $('g-calls').hidden = false;
    $('g-time').hidden = !timed();
    $('g-time-fill').style.transform = 'scaleX(1)';
    last = performance.now();
    if (timed()) requestAnimationFrame(tick);
  }

  function tick(now) {
    if (phase !== 'live' || !timed()) return;
    left -= Math.min(0.25, Math.max(0, now - last) / 1000);
    last = now;
    Arena.approach(1 - left / WAVES[wave()].seconds);
    $('g-time-fill').style.transform = `scaleX(${Math.max(0, left / WAVES[wave()].seconds)})`;
    $('g-time').classList.toggle('low', left < 4);
    if (left <= 0) decide(null);
    else requestAnimationFrame(tick);
  }

  /** Practice: say what it was and which clues gave it away. Nothing is scored. */
  function explain(choice) {
    const row = run[deck[at]];
    const attack = row.label === 1;
    const right = (choice === 'block') === attack;
    const rows = clueRows(row, 4, true);
    const like = attack ? 'attack' : 'normal';
    const agree = rows.filter((item) => item.dataset.like === like).length;
    Arena.resolve(attack ? (right ? 'stop' : 'breach') : right ? 'pass' : 'false', right ? 'Right' : attack ? 'It got in' : 'False alarm');
    stage('shown');
    $('g-clues').replaceChildren(...rows);
    const why = !card ? `${agree} of its ${rows.length} clues look ${attack ? 'like an attack' : 'normal'}`
      : !attack ? 'solid, because it got an answer' : row.dbytes ? 'many repeats between the same two computers' : 'hollow, because nothing came back';
    $('g-say').textContent = `${right ? 'Right' : 'Not this time'}. It ${attack ? 'was an attack' : 'was normal traffic'}: ${why}.`;
    $('g-say').className = right ? 'good' : 'bad';
    beep(...(right ? [520, 880] : [260, 220]));
    $('g-calls').hidden = true;
    $('g-next').hidden = false;
    $('g-next').textContent = at === deck.length - 1 ? 'Start the real round' : 'Next';
    $('g-next').focus({ preventScroll: true });
  }

  /** choice is 'block', 'allow' or null when time ran out, which lets the connection in. */
  function decide(choice) {
    if (phase !== 'live') return;
    if (practice) { explain(choice); return; }
    const i = deck[at];
    const row = run[i];
    const attack = row.label === 1;
    const right = (choice === 'block') === attack && choice !== null;
    const type = attack && row.attack_cat ? `${row.attack_cat.trim()} attack` : 'attack';
    calls.push({ i, choice, right, airs: flagged(i) === attack });
    let say;
    let points = 0;
    if (right) {
      const speed = relaxed ? 0 : Math.round((left / WAVES[wave()].seconds) * 50);
      streak += 1;
      points = (scanned ? 50 : 100) * times() + speed;
      score += points;
      say = attack ? `Stopped: ${type}. +${points}` : `Right, that was normal. +${points}`;
      if (streak % 3 === 0 && lives < LIVES) { lives += 1; say += '. Shield repaired'; }
      beep(520, streak % 3 ? 660 : 880);
    } else {
      streak = 0;
      if (attack) {
        lives -= 1;
        say = `${choice ? '' : 'Too slow. '}${type[0].toUpperCase()}${type.slice(1)} got in.`;
        shake();
        beep(180, 120);
      } else {
        say = choice ? 'False alarm. That was normal traffic.' : 'Too slow. It was normal traffic, no harm done.';
        beep(260, 220);
      }
    }
    const float = right ? `+${points}${times() > 1 ? ` (×${times()})` : ''}` : attack ? 'Shield hit' : choice ? 'False alarm' : 'Too slow';
    Arena.resolve(attack ? (choice === 'block' ? 'stop' : 'breach') : choice === 'block' ? 'false' : 'pass', float);
    stage('shown');
    hud();
    $('g-say').textContent = say;
    $('g-say').className = right ? 'good' : 'bad';
    $('g-calls').hidden = true;
    $('g-next').hidden = false;
    $('g-next').textContent = lives === 0 || at === deck.length - 1 ? 'See result' : 'Next';
    $('g-next').focus({ preventScroll: true });
    clearTimeout(next);
    if (!relaxed) next = setTimeout(advance, right ? 1500 : 2300);
  }

  function advance() {
    clearTimeout(next);
    if (phase !== 'shown') return;
    at += 1;
    if (practice && at >= deck.length) { begin(); return; }
    if (lives === 0 || at >= deck.length) { finish(); return; }
    ask();
    $('g-allow').focus({ preventScroll: true });
  }

  function scan() {
    if (phase !== 'live' || practice || scanned || scans === 0) return;
    scans -= 1;
    scanned = true;
    $('g-scan').textContent = `Ask AIRS (${scans} left)`;
    $('g-scan').disabled = true;
    $('g-say').textContent = `AIRS is ${certainty(run[deck[at]].confidence)} sure it is an attack. It can be wrong.`;
    $('g-allow').focus({ preventScroll: true });
    beep(700);
  }

  function shake() {
    if (calm) return;
    const scene = document.querySelector('.scene');
    scene.classList.remove('hit');
    void scene.offsetWidth; // restart the animation
    scene.classList.add('hit');
  }

  function finish() {
    const right = mine();
    const target = goal();
    const airs = calls.filter((call) => call.airs).length;
    const record = score > best();
    if (record) remember('best', score);
    if (right > (Number(recall('right')) || 0)) remember('right', right);
    stage('over');
    if (right >= target && lives) Arena.celebrate();
    hud();
    $('g-result').textContent = lives === 0 ? 'They got in.' : right > airs ? 'You beat AIRS. That is rare.' : right === airs ? 'You matched AIRS.' : `You held the network. AIRS got ${airs - right} more right.`;
    const aim = right >= target ? `Goal reached: you needed ${target}.` : `${target - right} short of your goal of ${target}.`;
    $('g-aim').textContent = `${aim}${goal() > target ? ` Next goal: ${goal()}.` : ''}`;
    $('g-rank').textContent = `Rank: ${lives === 0 ? 'Trainee' : RANKS.find(([least]) => right >= least)[1]}`;
    $('g-you').textContent = `${right} of ${calls.length}`;
    $('g-airs').textContent = `${airs} of ${calls.length}`;
    $('g-record').textContent = `${count(score)} points${record ? ', a new best' : ''}`;
    $('g-review-list').replaceChildren(...calls.map(({ i, choice, right, airs: ok }, k) => {
      const row = run[i];
      const item = make('tr');
      const title = make('th', '', String(k + 1));
      title.scope = 'row';
      const what = row.label === 1 ? (row.attack_cat || 'Attack').trim() : 'Normal';
      const you = `${choice === 'block' ? 'Blocked' : choice === 'allow' ? 'Allowed' : 'Too slow'}, ${right ? 'right' : 'wrong'}`;
      item.append(title, make('td', '', what), make('td', right ? 'better' : 'worse', you), make('td', ok ? 'better' : 'worse', ok ? 'Right' : 'Wrong'));
      return item;
    }));
    $('g-again').focus({ preventScroll: true });
    beep(...(right >= target ? [440, 550, 660, 880] : [440, 330, 260]));
  }

  function pause() {
    if (phase === 'shown' && !practice) advance();
    if (phase !== 'live') return;
    stage('paused');
  }
  /** Start over, for when the traffic behind the game changes. */
  function reset() {
    clearTimeout(next);
    practice = false;
    score = 0; streak = 0; lives = LIVES;
    stage('idle');
    hud();
    Arena.forget();
  }
  function resume() {
    stage('live');
    last = performance.now();
    if (timed()) requestAnimationFrame(tick);
    $('g-allow').focus({ preventScroll: true });
  }

  function setSound(on) {
    sound = on;
    remember('sound', on ? 'on' : 'off');
    $('g-sound').textContent = `Sound: ${on ? 'on' : 'off'}`;
    $('g-sound').setAttribute('aria-pressed', on);
  }

  return {
    start() {
      Arena.start((choice) => decide(choice));
      $('g-go').onclick = start;
      $('g-practise').onclick = practise;
      $('g-skip').onclick = begin;
      $('g-tour').onclick = () => { show('results'); $('tab-results').focus({ preventScroll: true }); scrollTo(0, 0); };
      $('g-again').onclick = begin;
      $('g-resume').onclick = resume;
      $('g-block').onclick = () => decide('block');
      $('g-allow').onclick = () => decide('allow');
      $('g-scan').onclick = scan;
      $('g-next').onclick = advance;
      $('g-sound').onclick = () => { setSound(!sound); beep(520, 660); };
      setSound(recall('sound') === 'on');
      document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
      // In a small frame, scrolling away pauses the round.
      if (card) new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) pause(); }).observe($('arena'));
      document.addEventListener('keydown', (event) => {
        if (view !== 'game' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
        const key = event.key.toLowerCase();
        if (key === 'a') decide('allow');
        else if (key === 'b') decide('block');
        else if (key === 's') scan();
        else if (key === 'p') { if (phase === 'paused') resume(); else pause(); }
      });
      stage('idle');
      hud();
      Arena.forget();
    },
    pause,
    reset,
  };
})();
