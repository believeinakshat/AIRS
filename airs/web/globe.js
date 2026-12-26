'use strict';
/* The protected network, drawn as a dotted globe inside a shield. Each checked connection flies
   in: normal traffic passes through, flagged traffic hits the shield and bounces off.
   Positions are random and do not show real places. */
const Globe = (() => {
  const TAU = Math.PI * 2;
  const SHIELD = 1.17; // shield radius, in globe radii
  const DISTANCE = 4.8; // camera distance, in globe radii
  const FLIGHT = 0.95; // seconds from edge to shield
  const SAFE = [10, 156, 245];
  const ATTACK = [255, 24, 76];
  const SHIELD_CALM = [255, 204, 220];
  const rgba = (colour, alpha) => `rgba(${colour.map(Math.round)}, ${alpha})`;
  const mix = (a, b, t) => a.map((value, k) => value + (b[k] - value) * t);
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  let canvas;
  let pen;
  let scene;
  let spot;
  let width = 0;
  let height = 0;
  let x0 = 0;
  let y0 = 0;
  let radius = 1;
  let textEdge = 0;
  let spin = 0;
  let tiltX = 0.35;
  let tiltY = 0;
  let aimX = 0;
  let aimY = 0;
  let heat = 0; // 0 calm, 1 mostly attacks
  let moving = true;
  let visible = true;
  let frame = 0;
  let last = 0;
  let flights = [];
  let ripples = [];

  const surface = Array.from({ length: 900 }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / 900;
    const ring = Math.sqrt(1 - y * y);
    return [ring * Math.cos(i * 2.39996), y, ring * Math.sin(i * 2.39996)];
  });
  const direction = () => {
    const angle = Math.random() * TAU;
    const z = Math.random() * 2 - 1;
    const ring = Math.sqrt(1 - z * z);
    return [ring * Math.cos(angle), ring * Math.sin(angle), z];
  };
  const dust = Array.from({ length: 620 }, () => {
    const far = 1.45 + Math.random() * 4.5;
    return { at: direction().map((value) => value * far), warm: Math.random() < 0.18, size: 0.7 + Math.random() * 1.1 };
  });

  function turn([x, y, z], angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const x1 = x * c + z * s;
    const z1 = z * c - x * s;
    const ct = Math.cos(tiltX);
    const st = Math.sin(tiltX);
    return [x1, y * ct - z1 * st, y * st + z1 * ct];
  }
  function project([x, y, z]) {
    const near = DISTANCE - z;
    if (near < 0.4) return null;
    const scale = (radius * DISTANCE) / near;
    return [x0 + x * scale, y0 + y * scale, DISTANCE / near];
  }
  /** Fewer particles behind the text, so it stays easy to read. */
  const clear = (x) => (textEdge ? 0.12 + 0.88 * smooth(textEdge, textEdge * 1.18, x) : 1);

  function dots(list, fill) {
    pen.fillStyle = fill;
    pen.beginPath();
    for (const [x, y, size] of list) {
      pen.moveTo(x + size, y);
      pen.arc(x, y, size, 0, TAU);
    }
    pen.fill();
  }

  function draw() {
    pen.clearRect(0, 0, width, height);
    const alarm = Math.min(1, heat * 1.3);

    // Drifting particles, grouped so each group is one drawing call.
    const groups = {};
    for (const grain of dust) {
      const at = project(turn(grain.at, spin * 0.17 + tiltY));
      if (!at || at[0] < 0 || at[0] > width || at[1] < 0 || at[1] > height) continue;
      const fade = Math.round(Math.min(1, at[2]) * clear(at[0]) * 4);
      if (fade) (groups[`${grain.warm ? 'w' : 'c'}${fade}`] ||= []).push([at[0], at[1], grain.size * Math.min(2, at[2])]);
    }
    for (const [key, list] of Object.entries(groups)) dots(list, rgba(key[0] === 'w' ? ATTACK : [140, 180, 225], key[1] * 0.15));

    // Shield and globe body: soft edges, dark centre.
    const edge = radius * SHIELD * 1.03;
    // The globe stays blue; attacks light up the shield around it.
    for (const [colour, power] of [[SAFE, 0.8 - alarm * 0.6], [ATTACK, alarm]]) {
      const halo = pen.createRadialGradient(x0, y0, radius * 0.9, x0, y0, edge * 1.22);
      halo.addColorStop(0, rgba(colour, 0.2 * power));
      halo.addColorStop(0.5, rgba(colour, 0.12 * power));
      halo.addColorStop(1, rgba(colour, 0));
      pen.fillStyle = halo;
      pen.beginPath();
      pen.arc(x0, y0, edge * 1.22, 0, TAU);
      pen.fill();
    }
    const body = pen.createRadialGradient(x0, y0, 0, x0, y0, radius);
    body.addColorStop(0, 'rgb(3, 12, 28)');
    body.addColorStop(0.72, `rgb(${mix([3, 20, 44], SAFE, 0.05).map(Math.round)})`);
    body.addColorStop(1, `rgb(${mix([0, 48, 98], SAFE, 0.42).map(Math.round)})`);
    pen.fillStyle = body;
    pen.beginPath();
    pen.arc(x0, y0, radius, 0, TAU);
    pen.fill();
    // The shield: broken segments that turn slowly around a thin ring. The game draws its own.
    if (!Arena.ring(pen, alarm)) for (const [colour, power] of [[SHIELD_CALM, 0.75 * (1 - alarm)], [ATTACK, 0.95 * alarm]]) {
      pen.strokeStyle = rgba(colour, power * 0.4);
      pen.lineWidth = 1;
      pen.beginPath();
      pen.arc(x0, y0, radius * SHIELD, 0, TAU);
      pen.stroke();
      pen.strokeStyle = rgba(colour, power);
      pen.lineWidth = 3;
      for (const [from, length] of [[0, 0.5], [0.75, 0.12], [2.1, 0.8], [3.5, 0.2], [4.2, 0.65], [5.4, 0.1]]) {
        pen.beginPath();
        pen.arc(x0, y0, radius * SHIELD, from - spin * 0.5, from - spin * 0.5 + length);
        pen.stroke();
      }
    }

    const layers = [[], [], []];
    for (const point of surface) {
      const at = turn(point, spin + tiltY);
      if (at[2] < 0) continue;
      const [x, y] = project(at);
      layers[Math.min(2, Math.floor(at[2] * 3))].push([x, y, radius * 0.0085 * (0.75 + at[2] * 0.5)]);
    }
    layers.forEach((list, k) => dots(list, rgba([214, 232, 250], 0.4 + k * 0.2)));

    for (const flight of flights) {
      const [head, tail, alpha] = [place(flight, flight.age), place(flight, flight.age - 0.09), strength(flight)];
      const a = project(head);
      const b = project(tail);
      if (!a || !b) continue;
      const colour = flight.attack ? ATTACK : SAFE;
      const shade = alpha * clear(a[0]);
      pen.strokeStyle = rgba(colour, shade * 0.5);
      pen.lineWidth = 1.6;
      pen.beginPath();
      pen.moveTo(b[0], b[1]);
      pen.lineTo(a[0], a[1]);
      pen.stroke();
      dots([[a[0], a[1], 2.5 * Math.min(1.5, a[2])]], rgba(colour, shade));
    }
    for (const ripple of ripples) {
      const at = project(ripple.at);
      const t = ripple.age / 0.6;
      pen.strokeStyle = rgba(ATTACK, (1 - t) * 0.85);
      pen.lineWidth = 1.75;
      pen.beginPath();
      for (let k = 0; k < 6; k++) {
        const angle = Math.PI / 6 + (k * Math.PI) / 3;
        pen.lineTo(at[0] + Math.cos(angle) * radius * (0.05 + t * 0.13), at[1] + Math.sin(angle) * radius * (0.05 + t * 0.13));
      }
      pen.closePath();
      pen.stroke();
    }
    Arena.front(pen);
  }

  /** Where a connection is at a given age: in to the shield, then on to the globe or away again. */
  function place(flight, age) {
    const t = Math.max(0, age) / FLIGHT;
    if (t <= 1) return flight.from.map((value, k) => value + (flight.hit[k] - value) * t);
    if (flight.attack) return flight.hit.map((value, k) => value + flight.away[k] * (t - 1) * 1.3);
    return flight.hit.map((value) => value * (1 - Math.min(1, (t - 1) * 3) * (1 - 1 / SHIELD)));
  }
  const strength = ({ age, attack }) => {
    const t = age / FLIGHT;
    return Math.min(1, t * 4) * (t <= 1 ? 1 : Math.max(0, 1 - (t - 1) * (attack ? 1.5 : 2.5)));
  };

  function step(now) {
    const seconds = Math.min(0.05, Math.max(0, now - last) / 1000);
    last = now;
    spin += seconds * 0.18;
    tiltY += (aimX * 0.7 - tiltY) * 0.06;
    tiltX += (0.35 + aimY * 0.4 - tiltX) * 0.06;
    heat += (0 - heat) * seconds * 0.35;
    for (const flight of flights) {
      const before = flight.age;
      flight.age += seconds;
      if (before < FLIGHT && flight.age >= FLIGHT) {
        if (flight.attack) ripples.push({ at: flight.hit, age: 0 });
        heat += ((flight.attack ? 1 : 0) - heat) * 0.09;
      }
    }
    for (const ripple of ripples) ripple.age += seconds;
    flights = flights.filter((flight) => flight.age < FLIGHT * 1.7);
    ripples = ripples.filter((ripple) => ripple.age < 0.6);
    Arena.step(seconds);
    draw();
    frame = requestAnimationFrame(step);
  }

  function wake() {
    cancelAnimationFrame(frame);
    if (!moving || !visible || !width) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }

  function layout() {
    const box = canvas.getBoundingClientRect();
    if (!box.width) return;
    const target = spot.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio, 2);
    width = box.width;
    height = box.height;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    x0 = target.left - box.left + target.width / 2;
    y0 = target.top - box.top + target.height / 2;
    radius = Math.min(target.width, target.height) / 2 / (SHIELD * 1.06);
    textEdge = target.left - box.left > width * 0.3 ? target.left - box.left : 0;
    Arena.place({ x0, y0, radius, width, height, textEdge });
    draw();
  }

  return {
    start(on) {
      canvas = document.getElementById('globe');
      scene = canvas.parentElement;
      spot = scene.querySelector('.globe-spot');
      pen = canvas.getContext('2d');
      moving = on;
      scene.addEventListener('pointermove', (event) => {
        const box = scene.getBoundingClientRect();
        aimX = (event.clientX - box.left) / box.width - 0.5;
        aimY = (event.clientY - box.top) / box.height - 0.5;
      });
      const sizes = new ResizeObserver(() => { layout(); wake(); });
      sizes.observe(scene);
      sizes.observe(spot);
      new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); }).observe(scene);
    },
    /** Send one connection towards the globe. */
    send(attack) {
      if (!moving || !visible || flights.length > 140) return;
      // Aim at the half facing the viewer, so every hit can be seen.
      const [x, y, z] = direction();
      const out = [x, y, Math.abs(z) * 0.8];
      const length = Math.hypot(...out);
      const hit = out.map((value) => (value / length) * SHIELD);
      const side = direction();
      const from = hit.map((value, k) => value * 2.3 + side[k] * 0.7);
      from[2] = Math.min(from[2], 2.4);
      flights.push({ attack, hit, from, away: hit.map((value, k) => value * 0.8 - side[k] * 0.9), age: 0 });
    },
    alarm(level) { heat = level; },
    moving: () => moving,
    /** Draw now if nothing is animating; otherwise the next frame does it. */
    redraw() { if (!moving && width) draw(); },
    move(on) {
      moving = on;
      if (!on) { flights = []; ripples = []; heat = 0; Arena.still(); draw(); }
      wake();
    },
  };
})();
