'use strict';
/* Play mode on the globe: the connection to judge, the shield that shows the player's lives, and
   what each decision looks like. Positions are in globe radii from the globe's centre. */
const Arena = (() => {
  const TAU = Math.PI * 2;
  const SHIELD = 1.17;
  const BLUE = [87, 185, 255];
  const RED = [255, 87, 125];
  const PALE = [255, 204, 220];
  const AMBER = [255, 192, 92];
  const WHITE = [246, 241, 245];
  const rgba = (colour, alpha) => `rgba(${colour}, ${Math.max(0, alpha)})`;

  let on = false; // the game screen is open
  let live = false; // a round has started, so the ring shows the shield
  let view = { x0: 0, y0: 0, radius: 1, width: 1, height: 1, textEdge: 0 };
  let packet = null;
  let hint = false;
  let lives = 5;
  let power = 0; // streak bonus, 0 to 1
  let clock = 0;
  let effects = [];
  let grabbed = false;
  let zone = ''; // what letting go now would do
  let choose = () => {};

  const scale = () => Math.min(1.15, Math.max(0.65, view.radius / 125));
  const screen = ([x, y]) => [view.x0 + x * view.radius, view.y0 + y * view.radius];
  const world = ([x, y]) => [(x - view.x0) / view.radius, (y - view.y0) / view.radius];
  const far = (at) => Math.hypot(...at);
  const toward = (at, distance) => { const length = far(at) || 1; return at.map((value) => (value / length) * distance); };

  /** Where the packet flies when nobody is holding it. */
  function track() {
    const distance = packet.start + (SHIELD * 1.12 - packet.start) * Math.min(1, packet.part);
    return [Math.cos(packet.angle) * distance, Math.sin(packet.angle) * distance];
  }
  const where = () => packet.held || track();

  function hexagon(pen, x, y, size, turn = 0) {
    pen.beginPath();
    for (let k = 0; k < 6; k++) pen.lineTo(x + Math.cos(turn + Math.PI / 6 + (k * TAU) / 6) * size, y + Math.sin(turn + Math.PI / 6 + (k * TAU) / 6) * size);
    pen.closePath();
  }
  function words(pen, text, x, height, size, colour, alpha = 1) {
    const y = Math.min(view.height * 0.85, Math.max(view.height * 0.13, height)); // the edges fade out
    pen.font = `700 ${size}px Rajdhani, 'Segoe UI', sans-serif`;
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    const half = pen.measureText(text).width / 2 + 8;
    const left = Math.min(view.width - half, Math.max(view.textEdge + half, x));
    pen.lineWidth = 5;
    pen.lineJoin = 'round';
    pen.strokeStyle = rgba([2, 10, 24], alpha * 0.85);
    pen.strokeText(text, left, y);
    pen.fillStyle = rgba(colour, alpha);
    pen.fillText(text, left, y);
  }

  /** The ring around the globe: five segments, one for each part of the shield that is left. */
  function ring(pen, alarm) {
    if (!on || !live) return false;
    const { x0, y0, radius } = view;
    const colour = alarm > 0.35 ? RED : PALE;
    for (let k = 0; k < 5; k++) {
      const from = (k * TAU) / 5 - Math.PI / 2 + 0.06;
      const whole = k < lives;
      pen.strokeStyle = rgba(whole ? colour : [140, 160, 190], whole ? 0.9 : 0.25);
      pen.lineWidth = whole ? 5 : 1.5;
      pen.setLineDash(whole ? [] : [3, 6]);
      pen.beginPath();
      pen.arc(x0, y0, radius * SHIELD, from, from + TAU / 5 - 0.12);
      pen.stroke();
    }
    pen.setLineDash([]);
    if (power > 0) {
      // A streak wraps the shield in light.
      const glow = pen.createRadialGradient(x0, y0, radius * SHIELD, x0, y0, radius * SHIELD * 1.22);
      glow.addColorStop(0, rgba(BLUE, 0.45 * power));
      glow.addColorStop(1, rgba(BLUE, 0));
      pen.fillStyle = glow;
      pen.beginPath();
      pen.arc(x0, y0, radius * SHIELD * 1.22, 0, TAU);
      pen.arc(x0, y0, radius * SHIELD, 0, TAU, true);
      pen.fill();
      pen.fillStyle = rgba(WHITE, 0.9);
      const sparks = Math.round(power * 15);
      for (let k = 0; k < sparks; k++) {
        const angle = clock * (0.9 + power) + (k * TAU) / sparks;
        pen.beginPath();
        pen.arc(x0 + Math.cos(angle) * radius * SHIELD * 1.08, y0 + Math.sin(angle) * radius * SHIELD * 1.08, 1.8, 0, TAU);
        pen.fill();
      }
    }
    return true;
  }

  function drawPacket(pen) {
    const at = where();
    const [x, y] = screen(at);
    const k = scale();
    const size = packet.size * k;
    const late = packet.timed && packet.part > 0.7;
    const colour = zone === 'allow' ? BLUE : zone === 'block' ? RED : late ? AMBER : WHITE;

    // The path it is on, or the choice being made.
    const edge = screen(toward(at, SHIELD));
    pen.strokeStyle = rgba(colour, 0.45);
    pen.lineWidth = 1.5;
    pen.setLineDash([4, 7]);
    pen.lineDashOffset = clock * 30;
    pen.beginPath();
    pen.moveTo(x, y);
    pen.lineTo(...edge);
    pen.stroke();
    pen.setLineDash([]);

    if (grabbed) {
      const { x0, y0, radius } = view;
      pen.fillStyle = rgba(BLUE, zone === 'allow' ? 0.3 : 0.1);
      pen.beginPath();
      pen.arc(x0, y0, radius * SHIELD, 0, TAU);
      pen.fill();
      words(pen, zone === 'allow' ? 'Let go to allow' : zone === 'block' ? 'Let go to block' : 'In to allow, away to block', x, y - size - 30 * k, 20, zone ? colour : WHITE);
    } else if (hint) {
      const slide = (clock * 0.8) % 1;
      const unit = toward(at, 1);
      for (const [way, tint, name] of [[-1, BLUE, 'Allow'], [1, RED, 'Block']]) {
        for (let n = 0; n < 3; n++) {
          const reach = (size + 16 + ((n + slide) % 3) * 11) * way;
          const [ax, ay] = [x + unit[0] * reach, y + unit[1] * reach];
          const angle = Math.atan2(unit[1] * way, unit[0] * way);
          pen.strokeStyle = rgba(tint, 1 - ((n + slide) % 3) / 3.4);
          pen.lineWidth = 3;
          pen.beginPath();
          pen.moveTo(ax + Math.cos(angle + 2.4) * 8, ay + Math.sin(angle + 2.4) * 8);
          pen.lineTo(ax, ay);
          pen.lineTo(ax + Math.cos(angle - 2.4) * 8, ay + Math.sin(angle - 2.4) * 8);
          pen.stroke();
        }
        words(pen, name, x + unit[0] * way * (size + 40), y + unit[1] * way * (size + 40) + 30, 18, tint);
      }
    }

    // One dot for each recent connection between the same two computers, up to eight.
    pen.fillStyle = rgba(colour, 0.85);
    for (let n = 0; n < packet.repeats; n++) {
      const angle = clock * 1.4 + (n * TAU) / packet.repeats;
      pen.beginPath();
      pen.arc(x + Math.cos(angle) * (size + 14 * k), y + Math.sin(angle) * (size + 14 * k), 2.4, 0, TAU);
      pen.fill();
    }
    if (packet.timed) {
      pen.strokeStyle = rgba(colour, 0.95);
      pen.lineWidth = 3;
      pen.beginPath();
      pen.arc(x, y, size + 7 * k, -Math.PI / 2, -Math.PI / 2 + TAU * Math.max(0, 1 - packet.part));
      pen.stroke();
    }
    hexagon(pen, x, y, size, grabbed ? clock * 2 : 0);
    pen.fillStyle = 'rgb(4, 20, 40)';
    pen.fill();
    pen.strokeStyle = rgba(colour, 1);
    pen.lineWidth = 2.5;
    pen.stroke();
    if (packet.answered) {
      hexagon(pen, x, y, size * 0.5, grabbed ? clock * 2 : 0);
      pen.fillStyle = rgba(colour, 1);
      pen.fill();
    }
  }

  const burst = (at, colour, amount, speed) => {
    for (let n = 0; n < amount; n++) {
      const angle = Math.random() * TAU;
      const pace = speed * (0.35 + Math.random());
      effects.push({ kind: 'shard', at: [...at], move: [Math.cos(angle) * pace, Math.sin(angle) * pace], turn: Math.random() * 6, size: 2 + Math.random() * 5, colour, age: 0, life: 0.6 + Math.random() * 0.5 });
    }
  };
  const wave = (at, colour, reach, wait = 0) => effects.push({ kind: 'wave', at, colour, reach, age: -wait, life: 0.7 });
  const say = (text, at, colour, size = 26, life = 1.2) => effects.push({ kind: 'text', text, at, colour, size, age: 0, life });

  const paint = {
    shard(pen, item, t) {
      hexagon(pen, ...screen(item.at), item.size * scale() * (1 - t * 0.6), item.turn + item.age * 7);
      pen.fillStyle = rgba(item.colour, 1 - t);
      pen.fill();
    },
    wave(pen, item, t) {
      hexagon(pen, ...screen(item.at), view.radius * item.reach * (1 - (1 - t) ** 3));
      pen.strokeStyle = rgba(item.colour, 1 - t);
      pen.lineWidth = 1 + (1 - t) * 5;
      pen.stroke();
    },
    beam(pen, item, t) {
      pen.lineCap = 'round';
      for (const [wide, alpha, colour] of [[14, 0.3, BLUE], [4, 1, WHITE]]) {
        pen.strokeStyle = rgba(colour, alpha * (1 - t));
        pen.lineWidth = wide * scale();
        pen.beginPath();
        pen.moveTo(...screen(toward(item.at, SHIELD)));
        pen.lineTo(...screen(item.at));
        pen.stroke();
      }
      pen.lineCap = 'butt';
    },
    fly(pen, item, t) {
      for (let n = 0; n < 7; n++) {
        const part = Math.max(0, t - n * 0.05) ** 2;
        hexagon(pen, ...screen(item.at.map((value, k) => value + (item.to[k] - value) * part)), item.size * scale() * (1 - part * 0.5));
        pen.fillStyle = rgba(item.colour, n ? 0.4 - n * 0.05 : 1);
        pen.fill();
      }
    },
    text(pen, item, t) {
      const [x, y] = screen(item.at);
      words(pen, item.text, x, y - 24 - t * 34, item.size * Math.max(0.8, scale()), item.colour, Math.min(1, (1 - t) * 3));
    },
  };

  function front(pen) {
    if (!on) return;
    if (packet) drawPacket(pen);
    for (const item of effects) if (item.age >= 0) paint[item.kind](pen, item, item.age / item.life);
  }

  function step(seconds) {
    clock += seconds;
    // Let go in between: it glides back to its path.
    if (packet?.held && !grabbed) {
      const home = track();
      packet.held = packet.held.map((value, k) => value + (home[k] - value) * Math.min(1, seconds * 12));
      if (far([packet.held[0] - home[0], packet.held[1] - home[1]]) < 0.02) packet.held = null;
    }
    const arrived = [];
    for (const item of effects) {
      item.age += seconds;
      if (item.kind === 'shard') item.at = item.at.map((value, k) => value + item.move[k] * seconds);
      if (item.kind === 'fly' && item.age >= item.life) arrived.push(item);
    }
    effects = effects.filter((item) => item.age < item.life);
    for (const item of arrived) item.done();
  }

  const spot = (event) => { const box = document.getElementById('globe').getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };
  function near(event) {
    if (!on || !packet) return false;
    const [x, y] = spot(event);
    const [px, py] = screen(where());
    return Math.hypot(x - px, y - py) < Math.max(34, packet.size * scale() + 18);
  }

  return {
    start(onChoice) {
      choose = onChoice;
      const scene = document.querySelector('.scene');
      let begin = [0, 0];
      let moved = false;
      scene.addEventListener('pointerdown', (event) => {
        if (event.button || event.target.closest('button, input, label') || !near(event)) return;
        event.preventDefault();
        scene.setPointerCapture(event.pointerId);
        packet.held = where();
        begin = world(spot(event));
        packet.grip = begin.map((value, k) => value - packet.held[k]);
        packet.from = far(packet.held);
        grabbed = true;
        moved = false;
        scene.style.cursor = 'grabbing';
        Globe.redraw();
      });
      scene.addEventListener('pointermove', (event) => {
        if (!grabbed || !packet) { scene.style.cursor = near(event) ? 'grab' : ''; return; }
        const at = world(spot(event));
        packet.held = at.map((value, k) => value - packet.grip[k]);
        if (far([at[0] - begin[0], at[1] - begin[1]]) > 0.06) moved = true;
        const distance = far(packet.held);
        zone = distance < SHIELD * 0.98 ? 'allow' : distance > packet.from + 0.3 ? 'block' : '';
        Globe.redraw();
      });
      const drop = (event) => {
        if (!grabbed) return;
        const choice = event.type === 'pointerup' ? zone : '';
        grabbed = false;
        zone = '';
        scene.style.cursor = '';
        if (packet && choice) choose(choice);
        else if (packet && !moved) say('Drag it in or away', where(), WHITE, 20, 1.4);
        Globe.redraw();
      };
      scene.addEventListener('pointerup', drop);
      scene.addEventListener('pointercancel', drop);
    },
    /** A new connection to judge. Its look comes from its real numbers. */
    meet({ sent, received, repeats, timed, practice }) {
      const right = (view.width - view.x0 - 34) / view.radius;
      const left = (view.x0 - view.textEdge - 34) / view.radius;
      const side = left > 1.5 && Math.random() < 0.5 ? -1 : 1;
      const angle = (Math.random() - 0.5) * 1.1;
      packet = {
        angle: side > 0 ? angle : Math.PI - angle,
        start: Math.max(SHIELD * 1.12, Math.min(2, (side > 0 ? right : left) / Math.cos(angle))),
        size: Math.min(24, 9 + Math.log10(1 + sent) * 3),
        answered: received > 0,
        repeats: Math.min(8, repeats || 0),
        timed,
        part: timed ? 0 : 0.35,
        held: null,
      };
      hint = practice;
      grabbed = false;
      zone = '';
      Globe.redraw();
    },
    /** How close it is, from 0 (far away) to 1 (at the shield). */
    approach(part) {
      if (packet) packet.part = part;
      Globe.redraw();
    },
    status(left, times) { lives = left; power = (times - 1) / 3; live = true; },
    banner(text) { if (Globe.moving()) say(text, [0, 0.1], WHITE, 36, 1.5); },
    /** Show what a decision did: 'stop', 'false', 'pass' or 'breach'. */
    resolve(kind, text) {
      if (!packet) return;
      const at = where();
      const { size } = packet;
      packet = null;
      grabbed = false;
      zone = '';
      document.querySelector('.scene').style.cursor = '';
      if (!Globe.moving()) { Globe.redraw(); return; }
      if (kind === 'stop' || kind === 'false') {
        const colour = kind === 'stop' ? RED : AMBER;
        // Something dropped very close to the globe still gets a visible beam.
        const hit = far(at) < SHIELD * 1.2 ? toward(at, SHIELD * 1.2) : [...at];
        // Keep the burst off the text and inside the picture.
        const [least] = world([view.textEdge + 60, 0]);
        const [most] = world([view.width - 30, 0]);
        hit[0] = Math.min(most, Math.max(least, hit[0]));
        effects.push({ kind: 'beam', at: hit, age: 0, life: 0.35 });
        burst(hit, colour, kind === 'stop' ? 26 : 12, 0.9);
        wave(hit, colour, 0.45);
        say(text, hit, kind === 'stop' ? BLUE : AMBER);
      } else {
        const breach = kind === 'breach';
        const to = breach ? toward(at, 0.7) : [0, 0];
        effects.push({ kind: 'fly', at, to, size, colour: breach ? RED : BLUE, age: 0, life: breach ? 0.3 : 0.45, done() {
          if (breach) {
            Globe.alarm(1);
            burst(to, RED, 40, 1.3);
            for (let n = 0; n < 3; n++) wave(to, RED, 1 + n * 0.45, n * 0.1);
            say(text, to, RED, 32);
          } else {
            wave(to, BLUE, 1.05);
            say(text, to, BLUE);
          }
        } });
      }
    },
    celebrate() {
      if (!Globe.moving()) return;
      for (let n = 0; n < 5; n++) {
        const at = [Math.cos((n * TAU) / 5 - 1.57) * SHIELD, Math.sin((n * TAU) / 5 - 1.57) * SHIELD];
        burst(at, [BLUE, PALE, AMBER][n % 3], 16, 1.1);
        wave(at, BLUE, 0.7, n * 0.12);
      }
    },
    /** Put the game away, for example when the traffic behind it changes. */
    forget() { packet = null; effects = []; grabbed = false; live = false; Globe.redraw(); },
    /** Drop anything half finished, so nothing is left hanging when the globe stops. */
    still() { effects = []; },
    game(open) { on = open; effects = []; Globe.redraw(); },
    place(now) { view = now; },
    ring,
    front,
    step,
  };
})();
