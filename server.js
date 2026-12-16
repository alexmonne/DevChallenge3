const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;

// ---------------------------------------------------------------------------
// Dificultades de bots (la dificultad solo afecta a toma de decisiones/rutas,
// NUNCA a la velocidad base, que es igual para todos)
//
// velocidad de movimiento base compartida por jugadores reales y bots
const VELOCIDAD_BASE = 4;

const DIFICULTADES = [
  { id: 'facil', nombre: 'Fácil', reaccion: 60, radioObjeto: 220, ruido: 0.5 },
  { id: 'medio', reaccion: 45, radioObjeto: 300, ruido: 0.25 },
  { id: 'dificil', reaccion: 30, radioObjeto: 450, ruido: 0.08 },
  { id: 'extremo', reaccion: 12, radioObjeto: Infinity, ruido: 0 }
];
const DIFICULTAD_DEFAULT = 'medio';

function dificultadDeSala(sala) {
  return DIFICULTADES.find(d => d.id === sala.dificultad) || DIFICULTADES.find(d => d.id === DIFICULTAD_DEFAULT);
}

// ---------------------------------------------------------------------------
// Habilidades especiales (6, otorgadas por el cofre previo a la partida)
// ---------------------------------------------------------------------------
const HABILIDADES = {
  sprint: { id: 'sprint', nombre: 'Sprint de Obra', emoji: '⚡', dur: 5000, descripcion: '+65% velocidad durante 5s' },
  casco: { id: 'casco', nombre: 'Casco Blindado', emoji: '🛡️', dur: 6000, descripcion: 'Inmune a trampas 6s' },
  iman: { id: 'iman', nombre: 'Imán de Contratos', emoji: '🧲', dur: 5000, descripcion: 'Atrae contratos cercanos 5s' },
  plano: { id: 'plano', nombre: 'Fantasma', emoji: '👻', dur: 4000, descripcion: 'Atraviesa muros 4s' },
  doble: { id: 'doble', nombre: 'Doble Firma', emoji: '✍️', dur: 5000, descripcion: 'Contratos valen doble 5s' },
  dron: { id: 'dron', nombre: 'Dron Topográfico', emoji: '📡', dur: 7000, descripcion: 'Flecha al contrato más cercano 7s' }
};
const HABILIDAD_IDS = Object.keys(HABILIDADES);
const HABILIDAD_ENFRIAMIENTO_MS = 18000;

const PERSONAJES = [
  { nombre: 'Severo', rol: 'Arquitecto Jefe', color: '#2ecc71', avatar: '🏗️' },
  { nombre: 'Nígel', rol: 'Aparejadora', color: '#e67e22', avatar: '👷‍♀️' },
  { nombre: 'Gragras', rol: 'Jefe de Obra', color: '#c0392b', avatar: '👨‍🏭' },
  { nombre: 'Inés', rol: 'Diseñadora', color: '#2980b9', avatar: '👩‍🎨' },
  { nombre: 'Larin', rol: 'Sablador', color: '#f39c12', avatar: '👨‍🔧' },
  { nombre: 'Alfonso', rol: 'Promotor', color: '#95a5a6', avatar: '💼' },
  { nombre: 'Aarón', rol: 'Salvador', color: '#e74c3c', avatar: '🦺' },
  { nombre: 'Marta', rol: 'Topógrafo', color: '#27ae60', avatar: '🧭' },
  { nombre: 'Pedro', rol: 'Oficial Primera', color: '#3498db', avatar: '🔨' },
  { nombre: 'Domingo', rol: 'Delineante', color: '#8e44ad', avatar: '📐' },
  { nombre: 'Yara', rol: 'Ingeniera', color: '#16a085', avatar: '👩‍🔧' },
  { nombre: 'César', rol: 'Becario', color: '#7f8c8d', avatar: '📋' },
  { nombre: 'Estefanía', rol: 'Inspectora', color: '#d35400', avatar: '🔍' },
  { nombre: 'Mateo', rol: 'Constructora', color: '#c0392b', avatar: '🚧' },
  { nombre: 'Teresa', rol: 'Oficial de Seguridad', color: '#9b59b6', avatar: '🛠️' }
];

// ---------------------------------------------------------------------------
// Constantes del mapa y juego
// ---------------------------------------------------------------------------
const MAP_SIZE = 2400;
const CONTRATOS_TOTAL = 50;
const CONTRATOS_MAX = 60;
const CONTRATOS_GANAR = 20;
const CONTRATO_RESPAWN_MS = 2000;   // respawn 2s tras recogida
const COFRES_NORMALES_TOTAL = 36;   // sustituyen a las trampas visibles (puntos discretos)
const COFRES_SORPRESA_TOTAL = 3;    // dorados, sabotaje garantizado a rivales
const COFRE_RESPAWN_MS = 15000;     // cofres normales: reaparecen a los 15s
const COFRE_SORPRESA_RESPAWN_MS = 20000; // cofres sorpresa dorados: reaparecen a los 20s en nueva posición libre

const TRAMPA_TIEMPO = { inspeccion: 5000, cemento: 4000, multa: 4000, luz: 5000 };
const TIPOS_TRAMPA = ['inspeccion', 'cemento', 'multa', 'luz'];
const PICKUP_RADIUS = 40; // radio efectivo de recogida (centro a centro)

// Anti-atasco de bots: si no avanza mas de 0.8s recalcula angulo de rodeo u objetivo
const ANTI_STUCK_MS = 800;
const ANTI_STUCK_UMBRAL_MOVIMIENTO = 10;

// Cofre Normal misterioso: 60% trampa individual, 35% habilidad aleatoria, 5% cheque en blanco
const COFRE_NORMAL_P_TRAMPA = 0.60;
const COFRE_NORMAL_P_HABILIDAD = 0.35;

const TRAMPA_NOMBRE = {
  inspeccion: 'Inspección de Trabajo',
  cemento: 'Cemento Fresco',
  multa: 'Multa Urbanística',
  luz: 'Corte de Luz'
};

const salas = {};

app.post('/api/game/finish', (req, res) => {
  const { sala, jugadores } = req.body;
  if (!sala || !jugadores || !Array.isArray(jugadores)) {
    return res.status(400).json({ error: 'Datos incompletos' });
  }
  const ranking = [...jugadores]
    .filter(j => j.contratos > 0)
    .sort((a, b) => b.contratos - a.contratos || (a.tiempo || 0) - (b.tiempo || 0))
    .slice(0, 3)
    .map((j, i) => ({
      puesto: i + 1,
      jugador: j.nombre,
      personaje: j.personaje,
      contratos: j.contratos,
      tiempo: j.tiempo || 0
    }));
  res.json({ podio: ranking, sala, estado: 'oficial', timestamp: Date.now() });
});

function generarCodigoSala() {
  let codigo;
  do {
    codigo = Math.random().toString(36).substring(2, 6).toUpperCase();
  } while (salas[codigo]);
  return codigo;
}

function rectaSolapada(r1, r2) {
  return r1.x < r2.x + r2.w && r1.x + r1.w > r2.x && r1.y < r2.y + r2.h && r1.y + r1.h > r2.y;
}

function colisionRect(r1, r2) {
  return r1.x < r2.x + r2.w && r1.x + r1.w > r2.x && r1.y < r2.y + r2.h && r1.y + r1.h > r2.y;
}

const RESCATE_FANTASMA_MS = 7000;
const COSTE_RESCATE_FANTASMA = 5;
const HITBOX_JUGADOR = 24;

function hitboxJugador(x, y) {
  return {
    x: x - HITBOX_JUGADOR / 2,
    y: y - HITBOX_JUGADOR / 2,
    w: HITBOX_JUGADOR,
    h: HITBOX_JUGADOR
  };
}

function estaDentroDeEdificio(jugador, mapa) {
  if (!jugador || !mapa || !Array.isArray(mapa.paredes)) return false;
  const rect = hitboxJugador(jugador.x, jugador.y);
  return mapa.paredes.some(pared => colisionRect(rect, pared));
}

function puntoLibreJugador(x, y, mapa) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (x < HITBOX_JUGADOR / 2 || x > MAP_SIZE - HITBOX_JUGADOR / 2) return false;
  if (y < HITBOX_JUGADOR / 2 || y > MAP_SIZE - HITBOX_JUGADOR / 2) return false;
  const rect = hitboxJugador(x, y);
  return !(mapa.paredes || []).some(pared => colisionRect(rect, pared));
}

function liberarDeEdificio(jugador, mapa) {
  if (!jugador || !mapa) return;
  const inicioX = Number.isFinite(jugador.x) ? jugador.x : MAP_SIZE / 2;
  const inicioY = Number.isFinite(jugador.y) ? jugador.y : MAP_SIZE / 2;

  if (puntoLibreJugador(inicioX, inicioY, mapa)) {
    jugador.isTrapped = false;
    jugador.trappedUntil = 0;
    return;
  }

  const paso = 8;
  const radioMax = Math.ceil(Math.hypot(MAP_SIZE, MAP_SIZE));
  for (let radio = paso; radio <= radioMax; radio += paso) {
    const pasos = Math.max(12, Math.ceil((2 * Math.PI * radio) / paso));
    const desfase = radio % (2 * paso) === 0 ? Math.PI / pasos : 0;
    for (let i = 0; i < pasos; i++) {
      const angulo = (i / pasos) * Math.PI * 2 + desfase;
      const x = inicioX + Math.cos(angulo) * radio;
      const y = inicioY + Math.sin(angulo) * radio;
      if (puntoLibreJugador(x, y, mapa)) {
        jugador.x = x;
        jugador.y = y;
        jugador.isTrapped = false;
        jugador.trappedUntil = 0;
        return;
      }
    }
  }

  const spawns = Array.isArray(mapa.spawns) ? mapa.spawns : [];
  let mejorSpawn = null;
  let mejorDistancia = Infinity;
  for (const spawn of spawns) {
    if (!puntoLibreJugador(spawn.x, spawn.y, mapa)) continue;
    const d = Math.hypot(spawn.x - inicioX, spawn.y - inicioY);
    if (d < mejorDistancia) {
      mejorDistancia = d;
      mejorSpawn = spawn;
    }
  }
  if (mejorSpawn) {
    jugador.x = mejorSpawn.x;
    jugador.y = mejorSpawn.y;
  }
  jugador.isTrapped = false;
  jugador.trappedUntil = 0;
}

// Posición libre de paredes y de otros objetos
function posicionLibre(mapa, excluir = []) {
  const margin = 100;
  for (let intentos = 0; intentos < 100; intentos++) {
    const x = margin + Math.random() * (MAP_SIZE - margin * 2 - 30);
    const y = margin + Math.random() * (MAP_SIZE - margin * 2 - 30);
    const okPared = mapa.paredes.every(p => !rectaSolapada({ x, y, w: 30, h: 30 }, p));
    const okResto = excluir.every(o => !rectaSolapada({ x, y, w: 30, h: 30 }, o));
    if (okPared && okResto) return { x, y };
  }
  return null;
}

function mapaExcluir(mapa) {
  return [
    ...mapa.contratos.filter(c => !c.recogido).map(c => ({ x: c.x - 12, y: c.y - 12, w: 24, h: 24 })),
    ...mapa.cofres.filter(c => c.activa && !c.recogido).map(c => ({ x: c.x - 12, y: c.y - 12, w: 24, h: 24 })),
    ...mapa.cofresSorpresa.filter(c => c.activa && !c.recogido).map(c => ({ x: c.x - 12, y: c.y - 12, w: 24, h: 24 }))
  ];
}

function generarMapa(numSpawns) {
  const spawns = [];
  const margin = 250;
  const cols = Math.ceil(Math.sqrt(numSpawns));
  const rows = Math.ceil(numSpawns / cols);
  const stepX = (MAP_SIZE - margin * 2) / cols;
  const stepY = (MAP_SIZE - margin * 2) / rows;
  for (let i = 0; i < numSpawns; i++) {
    spawns.push({
      x: margin + (i % cols) * stepX + stepX / 2,
      y: margin + Math.floor(i / cols) * stepY + stepY / 2
    });
  }

  const paredes = [];
  const numParedes = 45;
  for (let i = 0; i < numParedes && paredes.length < numParedes; i++) {
    for (let intentos = 0; intentos < 20; intentos++) {
      const p = {
        id: 'p' + i,
        x: Math.floor(Math.random() * (MAP_SIZE - 300)),
        y: Math.floor(Math.random() * (MAP_SIZE - 300)),
        w: 50 + Math.random() * 120,
        h: 50 + Math.random() * 120,
        tipo: Math.random() > 0.5 ? 'muro' : 'valla'
      };
      const avoid = spawns.some(s => rectaSolapada(
        { x: p.x - 35, y: p.y - 35, w: p.w + 70, h: p.h + 70 },
        { x: s.x - 35, y: s.y - 35, w: 70, h: 70 }
      ));
      if (!paredes.some(p2 => rectaSolapada(p, p2)) && !avoid) {
        paredes.push(p);
        break;
      }
    }
  }

  const contratos = [];
  for (let i = 0; i < CONTRATOS_TOTAL; i++) {
    const pos = posicionLibre({ paredes, spawns }, contratos.map(c => ({ x: c.x - 12, y: c.y - 12, w: 24, h: 24 })));
    const x = pos ? pos.x : margin + Math.random() * (MAP_SIZE - margin * 2);
    const y = pos ? pos.y : margin + Math.random() * (MAP_SIZE - margin * 2);
    contratos.push({ id: 'c' + i, x, y, recogido: false });
  }

  const emojisTrampa = { inspeccion: '👮‍♂️', cemento: '🥣', multa: '💸', luz: '🔌' };

  function sortearTrampa() {
    return TIPOS_TRAMPA[Math.floor(Math.random() * TIPOS_TRAMPA.length)];
  }

  // Cofres normales misteriosos (sustituyen a las trampas visibles): 60% trampa individual, 35% habilidad, 5% cheque en blanco
  const cofres = [];
  const excluirCofres = [];
  for (let i = 0; i < COFRES_NORMALES_TOTAL; i++) {
    const pos = posicionLibre({ paredes, spawns }, excluirCofres);
    const x = pos ? pos.x : margin + Math.random() * (MAP_SIZE - margin * 2);
    const y = pos ? pos.y : margin + Math.random() * (MAP_SIZE - margin * 2);
    if (pos) excluirCofres.push({ x: x - 12, y: y - 12, w: 24, h: 24 });
    cofres.push({ id: 'k' + i, x, y, activa: true, recogido: false, reaparicion: 0, tipo: 'normal', sorpresa: false, trampa: sortearTrampa() });
  }

  // 3 Cofres Sorpresa dorados: sabotaje 100% a todos los demás (abridor inmune)
  const cofresSorpresa = [];
  const excluirSorpresa = [...excluirCofres];
  for (let i = 0; i < COFRES_SORPRESA_TOTAL; i++) {
    const pos = posicionLibre({ paredes, spawns }, excluirSorpresa);
    const x = pos ? pos.x : margin + Math.random() * (MAP_SIZE - margin * 2);
    const y = pos ? pos.y : margin + Math.random() * (MAP_SIZE - margin * 2);
    if (pos) excluirSorpresa.push({ x: x - 12, y: y - 12, w: 24, h: 24 });
    cofresSorpresa.push({ id: 's' + i, x, y, activa: true, recogido: false, reaparicion: 0, tipo: 'sorpresa', sorpresa: true, trampa: sortearTrampa() });
  }

  return { paredes, spawns, contratos, cofres, cofresSorpresa, trampas: [] };
}

// ---------------------------------------------------------------------------
// Trampas y cofres
// ---------------------------------------------------------------------------
function aplicarTrampa(jugador, tipo, codigo) {
  const sala = salas[codigo];
  if (!sala) return;
  // Casco Blindado: inmune a cualquier trampa y anula efectos negativos activos
  if (jugador.habilidadActiva && jugador.habilidad.id === 'casco') return;
  const mapa = sala.partida.mapa;
  if (tipo === 'inspeccion') {
    jugador.efectoCongelado = true;
    setTimeout(() => { jugador.efectoCongelado = false; }, TRAMPA_TIEMPO.inspeccion);
  } else if (tipo === 'cemento') {
    jugador.efectoCemento = true;
    setTimeout(() => { jugador.efectoCemento = false; }, TRAMPA_TIEMPO.cemento);
  } else if (tipo === 'multa') {
    const perder = Math.min(4, jugador.contratos);
    jugador.contratos -= perder;
    for (let k = 0; k < perder; k++) {
      const pos = posicionLibre(mapa, mapaExcluir(mapa));
      if (pos) {
        const contratoNuevo = { id: 'cR_' + Date.now() + '_' + k, x: pos.x, y: pos.y, recogido: false };
        mapa.contratos.push(contratoNuevo);
        io.to(codigo).emit('contratoCreado', { contratoId: contratoNuevo.id, x: pos.x, y: pos.y });
      }
    }
    io.to(codigo).emit('contratosPerdidos', { jugadorId: jugador.id, contratos: jugador.contratos, perder });
  } else if (tipo === 'luz') {
    jugador.efectoLuz = true;
    setTimeout(() => { jugador.efectoLuz = false; }, TRAMPA_TIEMPO.luz);
  }
}

function recogerCofre(sala, jugadorId, cofre, codigo) {
  cofre.activa = false;
  cofre.recogido = true;
  cofre.reaparicion = Date.now() + (cofre.sorpresa === true ? COFRE_SORPRESA_RESPAWN_MS : COFRE_RESPAWN_MS);

  const jugador = sala.jugadores.find(j => j.id === jugadorId);
  const nombreJugador = jugador ? jugador.nombre : '';

  const esSorpresa = cofre.sorpresa === true;

  if (esSorpresa) {
    // Cofre Sorpresa dorado: sabotaje 100% a TODOS los demás, abridor inmune
    (sala.jugadores || []).forEach(other => {
      if (other.id === jugadorId) return;
      aplicarTrampa(other, cofre.trampa, codigo);
      io.to(other.id).emit('trampaPisada', { jugadorId: other.id, tipo: cofre.trampa, cofreId: cofre.id, sorpresa: true });
    });
    io.to(codigo).emit('cofreRecogido', { cofreId: cofre.id, jugadorId, nombre: nombreJugador, tipo: cofre.trampa, sorpresa: true });
    return;
  }

  // Cofre Normal misterioso: 60% trampa individual, 35% habilidad aleatoria, 5% cheque en blanco
  const r = Math.random();

  if (r < COFRE_NORMAL_P_TRAMPA) {
    // 60% trampa individual al abridor
    aplicarTrampa(jugador, cofre.trampa, codigo);
    io.to(jugadorId).emit('trampaPisada', { jugadorId, tipo: cofre.trampa, cofreId: cofre.id, sorpresa: false });
    io.to(jugadorId).emit('cofreNormalResultado', {
      resultado: 'trampa',
      trampa: cofre.trampa,
      nombre: TRAMPA_NOMBRE[cofre.trampa] || cofre.trampa
    });
  } else if (r < COFRE_NORMAL_P_TRAMPA + COFRE_NORMAL_P_HABILIDAD) {
    // 35% habilidad aleatoria: asignar/sustituir y resetear enfriamiento para uso instantaneo
    const habilidadId = HABILIDAD_IDS[Math.floor(Math.random() * HABILIDAD_IDS.length)];
    const habilidad = HABILIDADES[habilidadId];
    if (jugador) {
      jugador.habilidad = habilidad;
      jugador.habilidadActiva = false;
      jugador.habilidadUsada = 0;
      jugador.habilidadGastada = false;
    }
    io.to(jugadorId).emit('cofreNormalResultado', {
      resultado: 'habilidad',
      habilidad: { id: habilidad.id, nombre: habilidad.nombre, emoji: habilidad.emoji }
    });
  } else {
    // 5% cheque en blanco: +6 contratos de golpe
    if (jugador) {
      jugador.contratos = Math.min(20, jugador.contratos + 6);
      if (jugador.contratos >= CONTRATOS_GANAR && !sala.partida.fin) {
        sala.partida.fin = true; sala.partida.ganador = jugador; finalizarPartida(codigo);
        return;
      }
    }
    io.to(jugadorId).emit('cofreNormalResultado', {
      resultado: 'cheque',
      contratos: 6
    });
  }
}

// ---------------------------------------------------------------------------
// IA de bots
// ---------------------------------------------------------------------------
function buscarObjetivoBot(sala, j, confDif, tipoObjeto = 'contrato') {
  let objetivo = null;
  let mejorDistancia = Infinity;
  const lista = tipoObjeto === 'contrato'
    ? sala.partida.mapa.contratos.filter(c => !c.recogido)
    : tipoObjeto === 'cofre'
      ? [...sala.partida.mapa.cofres, ...sala.partida.mapa.cofresSorpresa].filter(c => c.activa && !c.recogido)
      : [];
  for (const obj of lista) {
    const d = Math.hypot(j.x - obj.x, j.y - obj.y);
    if (d <= confDif.radioObjeto && d < mejorDistancia) {
      mejorDistancia = d;
      objetivo = obj;
    }
  }
  return { objetivo, mejorDistancia };
}

// Ángulos de escape en abanico cuando hay colisión inminente
const ANGULOS_ESCAPE = [35, -35, 70, -70, 110, -110, 150];

function decidirDireccionBot(sala, j) {
  const confDif = dificultadDeSala(sala);
  const { objetivo, mejorDistancia } = buscarObjetivoBot(sala, j, confDif, 'contrato');

  let angulo;
  if (objetivo && mejorDistancia > 0) {
    angulo = Math.atan2(objetivo.y - j.y, objetivo.x - j.x);
    angulo += (Math.random() - 0.5) * confDif.ruido * 2;
  } else {
    angulo = Math.random() * Math.PI * 2;
  }

  const sensor = 14 + 15 + Math.max(1, VELOCIDAD_BASE) * 2; // radio + margen 15px
  const pruebaDireccion = (a) => {
    const dx = Math.cos(a), dy = Math.sin(a);
    const rx = j.x + dx * sensor, ry = j.y + dy * sensor;
    const rrect = { x: rx - 12, y: ry - 12, w: 24, h: 24 };
    for (const pared of sala.partida.mapa.paredes) {
      if (colisionRect(rrect, pared)) return false;
    }
    // bordes del mapa
    if (rx < 10 || rx > MAP_SIZE - 10 || ry < 10 || ry > MAP_SIZE - 10) return false;
    return true;
  };

  let dirX = Math.cos(angulo), dirY = Math.sin(angulo);
  if (!pruebaDireccion(angulo)) {
    for (const deg of ANGULOS_ESCAPE) {
      const a = angulo + (deg * Math.PI / 180);
      if (pruebaDireccion(a)) { dirX = Math.cos(a); dirY = Math.sin(a); break; }
    }
    // si ninguno sirve, buscar cualquiera de 360°
    if (dirX === Math.cos(angulo) && dirY === Math.sin(angulo) && !pruebaDireccion(angulo)) {
      for (let k = 0; k < 12; k++) {
        const a = angulo + (k * 30 * Math.PI / 180);
        if (pruebaDireccion(a)) { dirX = Math.cos(a); dirY = Math.sin(a); break; }
      }
    }
  }

  const norm = Math.hypot(dirX, dirY) || 1;
  j.dirX = dirX / norm;
  j.dirY = dirY / norm;
  j.cambiarDir = confDif.reaccion + Math.floor(Math.random() * 20);
}

// ---------------------------------------------------------------------------
// Bucle de juego
// ---------------------------------------------------------------------------
function iniciarLoopJuego(codigo) {
  const intervalo = setInterval(() => {
    const sala = salas[codigo];
    if (!sala || sala.estado !== 'juego') { clearInterval(intervalo); return; }
    if (sala.partida.pausada) return;

    const confDif = dificultadDeSala(sala);
    const mapaDin = sala.partida.mapa;
    const ahora = Date.now();

    // Spawn dinámico de contratos (máximo CONTRATOS_MAX)
    if (mapaDin.contratos.filter(c => !c.recogido).length < CONTRATOS_MAX &&
      ahora - sala.partida.ultimoSpawnContrato > sala.partida.intervaloSpawnContrato) {
      sala.partida.ultimoSpawnContrato = ahora;
      sala.partida.intervaloSpawnContrato = Math.max(4000, sala.partida.intervaloSpawnContrato - 500);
      const pos = posicionLibre(mapaDin, mapaExcluir(mapaDin));
      if (pos) {
        const contratoNuevo = { id: 'cDyn_' + ahora + '_' + Math.floor(Math.random() * 1000), x: pos.x, y: pos.y, recogido: false };
        mapaDin.contratos.push(contratoNuevo);
        io.to(codigo).emit('contratoCreado', { contratoId: contratoNuevo.id, x: pos.x, y: pos.y });
      }
    }

    // Respawn de contratos recogidos (2s, nunca desaparecen solos)
    (mapaDin.contratos || []).forEach(c => {
      if (c.recogido && c.reaparicion && ahora > c.reaparicion) {
        const pos = posicionLibre(mapaDin, mapaExcluir(mapaDin));
        if (pos) {
          c.x = pos.x; c.y = pos.y; c.recogido = false; c.reaparicion = 0;
          io.to(codigo).emit('contratoCreado', { contratoId: c.id, x: pos.x, y: pos.y });
        }
      }
    });

    // Respawn de cofres normales (15s) y sorpresa dorada (20s, nueva posicion libre aleatoria)
    [...(mapaDin.cofres || []), ...(mapaDin.cofresSorpresa || [])].forEach(cofre => {
      if (cofre.recogido && cofre.reaparicion && ahora > cofre.reaparicion) {
        const pos = posicionLibre(mapaDin, mapaExcluir(mapaDin));
        if (pos) {
          cofre.x = pos.x; cofre.y = pos.y; cofre.activa = true; cofre.recogido = false; cofre.reaparicion = 0;
          io.to(codigo).emit('cofreCreado', { cofreId: cofre.id, x: pos.x, y: pos.y });
        }
      }
    });

    // Respawn de trampas consumidas (tras unos segundos)
    (mapaDin.trampas || []).forEach(trampa => {
      if (!trampa.activa && trampa.reaparicion && ahora > trampa.reaparicion) {
        const pos = posicionLibre(mapaDin, mapaExcluir(mapaDin));
        if (pos) {
          trampa.x = pos.x; trampa.y = pos.y; trampa.activa = true; trampa.reaparicion = 0;
          io.to(codigo).emit('trampaReaparicion', { trampaId: trampa.id, x: pos.x, y: pos.y, tipo: trampa.tipo });
        }
      }
    });

    // Fin de habilidad Fantasma: si la hitbox sigue dentro de un edificio, el jugador queda atrapado
    (sala.jugadores || []).forEach(j => {
      if (j.habilidadActiva && j.habilidadFin && ahora >= j.habilidadFin) {
        const eraFantasma = !!(j.habilidad && j.habilidad.id === 'plano');
        j.habilidadActiva = false;
        if (eraFantasma && !j.isTrapped && estaDentroDeEdificio(j, mapaDin)) {
          j.isTrapped = true;
          j.trappedUntil = ahora + RESCATE_FANTASMA_MS;
        }
      }
      if (j.isTrapped) {
        if (!j.trappedUntil) j.trappedUntil = ahora + RESCATE_FANTASMA_MS;
        if (ahora >= j.trappedUntil) {
          liberarDeEdificio(j, mapaDin);
        }
      }
    });

    (sala.jugadores || []).forEach(j => {
      if (!j.bot || sala.partida.fin) return;
      if (j.isTrapped) return;
      if (j.efectoCongelado) return;

      // ----- Anti-atasco: si no avanza mas de 0.8s, recalcula angulo de rodeo o cambia de objetivo -----
      if (!j._ultimoCheck) j._ultimoCheck = ahora;
      if (ahora - j._ultimoCheck >= ANTI_STUCK_MS) {
        if (!j._ultimaPos) j._ultimaPos = { x: j.x, y: j.y };
        const movido = Math.hypot(j.x - j._ultimaPos.x, j.y - j._ultimaPos.y);
        if (movido < ANTI_STUCK_UMBRAL_MOVIMIENTO) {
          j._escapeHasta = ahora + 800;
          const base = Math.atan2(j.dirY || 0, j.dirX || 1);
          const escape = base + Math.PI / 2 + (Math.random() > 0.5 ? Math.PI : 0);
          j.dirX = Math.cos(escape); j.dirY = Math.sin(escape);
          // recalcular inmediatamente un nuevo objetivo/angulo tras el rodeo
          j.cambiarDir = 0;
        }
        j._ultimaPos = { x: j.x, y: j.y };
        j._ultimoCheck = ahora;
      }
      if (j._escapeHasta && ahora < j._escapeHasta) j.cambiarDir = Math.max(j.cambiarDir, 1);
      else if (j._escapeHasta && ahora >= j._escapeHasta) j._escapeHasta = 0;

      if (j.cambiarDir <= 0) decidirDireccionBot(sala, j);
      j.cambiarDir--;

      let vel = VELOCIDAD_BASE;
      if (j.habilidadActiva && j.habilidad.id === 'sprint') vel *= 1.65;
      if (j.efectoCemento) vel *= 0.5;
      let nx = j.x + j.dirX * vel;
      let ny = j.y + j.dirY * vel;
      const rect = { x: nx - 14, y: ny - 14, w: 28, h: 28 };
      let col = false;
      if (!(j.habilidadActiva && j.habilidad.id === 'plano')) {
        for (const pared of mapaDin.paredes) {
          if (colisionRect(rect, { x: pared.x - 2, y: pared.y - 2, w: pared.w + 4, h: pared.h + 4 })) { col = true; break; }
        }
      }
      if (!col && nx >= 10 && nx <= MAP_SIZE - 10 && ny >= 10 && ny <= MAP_SIZE - 10) {
        j.x = nx;
        j.y = ny;
      } else {
        j.cambiarDir = 0;
        decidirDireccionBot(sala, j);
        const nx2 = j.x + j.dirX * vel;
        const ny2 = j.y + j.dirY * vel;
        const rect2 = { x: nx2 - 14, y: ny2 - 14, w: 28, h: 28 };
        let col2 = false;
        if (!(j.habilidadActiva && j.habilidad.id === 'plano')) {
          for (const pared of mapaDin.paredes) {
            if (colisionRect(rect2, { x: pared.x - 2, y: pared.y - 2, w: pared.w + 4, h: pared.h + 4 })) { col2 = true; break; }
          }
        }
        if (!col2 && nx2 >= 10 && nx2 <= MAP_SIZE - 10 && ny2 >= 10 && ny2 <= MAP_SIZE - 10) {
          j.x = nx2; j.y = ny2;
        }
      }

      // Ir por cofres (Medio+)
      if (confDif.id !== 'facil') {
        const { objetivo: cofreObj } = buscarObjetivoBot(sala, j, confDif, 'cofre');
        if (cofreObj && Math.hypot(j.x - cofreObj.x, j.y - cofreObj.y) < confDif.radioObjeto) {
          const a = Math.atan2(cofreObj.y - j.y, cofreObj.x - j.x);
          j.dirX = Math.cos(a); j.dirY = Math.sin(a);
          j.cambiarDir = 0;
        }
      }

      // Recoger contratos (bot) - iteración hacia atrás para recogida segura
      const contratosBot = mapaDin.contratos;
      for (let i = contratosBot.length - 1; i >= 0; i--) {
        const contrato = contratosBot[i];
        if (!contrato.recogido && Math.hypot(j.x - contrato.x, j.y - contrato.y) < PICKUP_RADIUS) {
          contrato.recogido = true;
          contrato.reaparicion = ahora + CONTRATO_RESPAWN_MS;
          const ganancia = (j.habilidadActiva && j.habilidad && j.habilidad.id === 'doble') ? 2 : 1;
          j.contratos = Math.min(20, j.contratos + ganancia);
          sala.partida.contratosRecogidos[contrato.id] = j.id;
          io.to(codigo).emit('contratoRecogido', { contratoId: contrato.id, jugadorId: j.id, contratos: j.contratos });
          if (j.contratos >= CONTRATOS_GANAR && !sala.partida.fin) {
            sala.partida.fin = true; sala.partida.ganador = j; finalizarPartida(codigo);
          }
        }
      }

      // Recoger cofres (bot - normales y sorpresa)
      for (const cofre of [...mapaDin.cofres, ...mapaDin.cofresSorpresa]) {
        if (cofre.activa && !cofre.recogido && Math.hypot(j.x - cofre.x, j.y - cofre.y) < PICKUP_RADIUS) {
          recogerCofre(sala, j.id, cofre, codigo);
        }
      }
    });

    // Imán de Contratos: atrae contratos cercanos hacia los usuarios con la habilidad activa
    const imanJugadores = sala.jugadores.filter(j => j.habilidadActiva && j.habilidad && j.habilidad.id === 'iman');
    if (imanJugadores.length) {
    (mapaDin.contratos || []).forEach(c => {
        if (c.recogido) return;
        let movido = false;
        for (const j of imanJugadores) {
          const dx = j.x - c.x, dy = j.y - c.y;
          const d = Math.hypot(dx, dy);
          if (d > 0 && d < 220) {
            c.x += (dx / d) * 1.4;
            c.y += (dy / d) * 1.4;
            movido = true;
          }
        }
      });
    }

    if (!sala.partida.fin) {
      const ahoraEstado = Date.now();
      io.to(codigo).emit('estadoJuego', {
        jugadores: sala.jugadores.map(j => {
          return {
            id: j.id, nombre: j.nombre, personaje: j.personaje, rol: j.rol || null,
            color: j.color, avatar: j.avatar, x: j.x, y: j.y,
            contratos: j.contratos, bot: j.bot,
            efectoCongelado: j.efectoCongelado, efectoCemento: j.efectoCemento, efectoLuz: j.efectoLuz,
            habilidad: j.habilidad ? { id: j.habilidad.id, nombre: j.habilidad.nombre, emoji: j.habilidad.emoji, dur: j.habilidad.dur } : null,
            habilidadActiva: !!j.habilidadActiva,
            habilidadGastada: !!j.habilidadGastada,
            skillEndTime: j.habilidadFin || 0,
            isTrapped: !!j.isTrapped,
            trappedUntil: j.trappedUntil || 0,
            rescateRestante: j.isTrapped ? Math.max(0, (j.trappedUntil || 0) - ahoraEstado) : 0
          };
        }),
        contratos: mapaDin.contratos.map(c => ({ id: c.id, x: c.x, y: c.y, recogido: c.recogido })),
        cofres: mapaDin.cofres.map(c => ({ id: c.id, x: c.x, y: c.y, activa: c.activa && !c.recogido, sorpresa: !!c.sorpresa })),
        cofresSorpresa: mapaDin.cofresSorpresa.map(c => ({ id: c.id, x: c.x, y: c.y, activa: c.activa && !c.recogido, sorpresa: true }))
      });
    }
  }, 1000 / 30);
}

function finalizarPartida(codigo) {
  const sala = salas[codigo];
  if (!sala) return;
  sala.estado = 'fin';
  (sala.jugadores || []).forEach(j => {
    j.habilidad = null;
    j.habilidadActiva = false;
    j.habilidadUsada = 0;
    j.habilidadGastada = false;
    j.isTrapped = false;
    j.trappedUntil = 0;
  });
  const jugadoresRanking = sala.jugadores
    .sort((a, b) => b.contratos - a.contratos)
    .map(j => ({
      nombre: j.nombre, personaje: j.personaje, rol: j.rol || null,
      contratos: j.contratos, avatar: j.avatar, bot: j.bot
    }));
  io.to(codigo).emit('partidaFinalizada', {
    podio: jugadoresRanking.slice(0, 3), sala: codigo, todos: jugadoresRanking
  });
}

// ---------------------------------------------------------------------------
// Flujo: Cofre de Habilidad (10s) → Cuenta atrás (5s) → Juego
// ---------------------------------------------------------------------------
function avanzarACofreHabilidad(codigo) {
  const sala = salas[codigo];
  if (!sala) return;
  sala.estado = 'cofreHabilidad';
  sala.cofreHabilidad = { abiertos: new Set(), habilidadPorJugador: {}, timer: null };
  io.to(codigo).emit('mostrarCofreHabilidad', {
    codigo,
    jugadores: sala.jugadores.map(j => ({ id: j.id, nombre: j.nombre, bot: j.bot, abierto: false, habilidad: null })),
    tiempo: 10000
  });
  // Bots abren su cofre automáticamente a los 1-2s
  sala.jugadores.filter(j => j.bot).forEach(j => {
    const t = 1000 + Math.floor(Math.random() * 1000);
    setTimeout(() => {
      const s = salas[codigo];
      if (!s || s.estado !== 'cofreHabilidad' || s.cofreHabilidad.abiertos.has(j.id)) return;
      abrirCofreHabilidad(s, j.id, codigo);
    }, t);
  });
  // Avance automático a los 10s si el anfitrión no pulsa Continuar
  sala.cofreHabilidad.timer = setTimeout(() => {
    const s = salas[codigo];
    if (!s || s.estado !== 'cofreHabilidad') return;
    avanzarACountdown(codigo);
  }, 10000);
}

function abrirCofreHabilidad(sala, jugadorId, codigo) {
  if (sala.cofreHabilidad.abiertos.has(jugadorId)) return;
  sala.cofreHabilidad.abiertos.add(jugadorId);
  const jugador = sala.jugadores.find(j => j.id === jugadorId);
  const habilidadId = HABILIDAD_IDS[Math.floor(Math.random() * HABILIDAD_IDS.length)];
  const habilidad = HABILIDADES[habilidadId];
  jugador.habilidad = habilidad;
  jugador.habilidadActiva = false;
  jugador.habilidadUsada = 0;
  jugador.habilidadGastada = false;
  sala.cofreHabilidad.habilidadPorJugador[jugadorId] = habilidadId;
  io.to(codigo).emit('cofreHabilidadAbierto', {
    jugadorId,
    habilidad: { id: habilidad.id, nombre: habilidad.nombre, emoji: habilidad.emoji },
    abiertos: Array.from(sala.cofreHabilidad.abiertos)
  });
}

function avanzarACountdown(codigo) {
  const sala = salas[codigo];
  if (!sala) return;
  if (sala.cofreHabilidad && sala.cofreHabilidad.timer) {
    clearTimeout(sala.cofreHabilidad.timer);
    sala.cofreHabilidad.timer = null;
  }
  sala.estado = 'countdown';
  io.to(codigo).emit('iniciarCuentaAtras', { codigo });
  setTimeout(() => {
    const s2 = salas[codigo];
    if (!s2 || s2.estado !== 'countdown') return;
    iniciarJuego(codigo);
  }, 5000);
}

function iniciarJuego(codigo) {
  const sala = salas[codigo];
  if (!sala) return;
  sala.estado = 'juego';
  sala.jugadores.forEach(j => {
    j.habilidadActiva = false;
    j.habilidadUsada = 0;
    j.habilidadGastada = false;
    j.isTrapped = false;
    j.trappedUntil = 0;
  });
  io.to(sala.codigo).emit('comenzarJuego', {
    mapa: sala.partida.mapa, dificultad: sala.dificultad,
    jugadores: sala.jugadores.map(j => ({
      id: j.id, nombre: j.nombre, personaje: j.personaje, rol: j.rol || null,
      color: j.color, avatar: j.avatar, x: j.x, y: j.y,
      contratos: j.contratos, bot: j.bot,
      habilidad: j.habilidad ? { id: j.habilidad.id, nombre: j.habilidad.nombre, emoji: j.habilidad.emoji, dur: j.habilidad.dur } : null,
      habilidadActiva: !!j.habilidadActiva,
      habilidadGastada: !!j.habilidadGastada,
      isTrapped: !!j.isTrapped,
      trappedUntil: j.trappedUntil || 0,
      rescateRestante: 0
    }))
  });
  iniciarLoopJuego(codigo);
}

// ---------------------------------------------------------------------------
// Socket.io
// ---------------------------------------------------------------------------
io.on('connection', (socket) => {
  let jugadorActual = null;
  let salaActual = null;

  socket.on('crearSala', ({ nombre, max, dificultad, modoBots }) => {
    const codigo = generarCodigoSala();
    const dif = DIFICULTADES.find(d => d.id === dificultad);
    const jugador = {
      id: socket.id, nombre, personaje: null, rol: null,
      color: null, avatar: null, habilidad: null,
      habilidadActiva: false, habilidadUsada: 0, habilidadGastada: false, ready: false, host: true,
      contratos: 0, x: 0, y: 0, bot: false, isTrapped: false, trappedUntil: 0
    };
    salas[codigo] = {
      codigo, host: socket.id, max: parseInt(max) || 10,
      dificultad: dif ? dif.id : DIFICULTAD_DEFAULT, modoBots: !!modoBots,
      jugadores: [jugador], estado: 'lobby', partida: null
    };
    jugadorActual = jugador; salaActual = codigo;
    socket.join(codigo);
    socket.emit('salaCreada', { codigo, jugador, personajes: PERSONAJES, modoBots: !!modoBots });
    io.to(codigo).emit('actualizarLobby', salas[codigo]);
  });

  socket.on('unirseSala', ({ nombre, codigo }) => {
    const sala = salas[codigo];
    if (!sala) return socket.emit('errorSala', '⚠️ Código incorrecto: no existe ninguna sala con ese código');
    if (sala.jugadores.length >= sala.max) return socket.emit('errorSala', '⚠️ La sala está llena');
    if (sala.estado !== 'lobby') return socket.emit('errorSala', '⚠️ Partida en curso');
    const jugador = {
      id: socket.id, nombre, personaje: null, rol: null,
      color: null, avatar: null, habilidad: null,
      habilidadActiva: false, habilidadUsada: 0, habilidadGastada: false, ready: false, host: false,
      contratos: 0, x: 0, y: 0, bot: false, isTrapped: false, trappedUntil: 0
    };
    sala.jugadores.push(jugador);
    jugadorActual = jugador; salaActual = codigo;
    socket.join(codigo);
    socket.emit('salaEncontrada', { codigo });
    setTimeout(() => {
      const s = salas[codigo];
      if (!s || s.estado !== 'lobby') return;
      if (!s.jugadores.find(j => j.id === socket.id)) return;
      socket.emit('salaUnida', { codigo, jugador, personajes: PERSONAJES });
      io.to(codigo).emit('actualizarLobby', s);
    }, 3000);
  });

  socket.on('elegirDificultad', ({ codigo, dificultad }) => {
    const sala = salas[codigo];
    if (!sala || sala.estado !== 'lobby') return;
    const dif = DIFICULTADES.find(d => d.id === dificultad);
    if (dif) sala.dificultad = dif.id;
  });

  socket.on('elegirPersonaje', ({ codigo, nombrePersonaje }) => {
    const sala = salas[codigo];
    if (!sala) return;
    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (!jugador) return;
    const ocupado = sala.jugadores.find(j => j.id !== socket.id && j.personaje === nombrePersonaje);
    if (ocupado) return socket.emit('personajeOcupado', nombrePersonaje);
    const p = PERSONAJES.find(p => p.nombre === nombrePersonaje);
    if (p) {
      jugador.personaje = p.nombre; jugador.rol = p.rol || null;
      jugador.color = p.color; jugador.avatar = p.avatar;
      jugador.habilidad = p.habilidad || null;
      io.to(codigo).emit('actualizarLobby', sala);
    }
  });

  socket.on('toggleListo', ({ codigo, ready }) => {
    const sala = salas[codigo];
    if (!sala) return;
    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (jugador && !jugador.bot && jugador.personaje) {
      jugador.ready = typeof ready === 'boolean' ? ready : !jugador.ready;
      io.to(codigo).emit('actualizarLobby', sala);
    }
  });

  socket.on('iniciarPartida', ({ codigo, dificultad }) => {
    const sala = salas[codigo];
    if (!sala || sala.host !== socket.id) return;
    if (sala.estado !== 'lobby') return;

    if (!sala.modoBots) {
      const humanos = sala.jugadores.filter(j => !j.bot);
      if (humanos.length < 2) {
        return socket.emit('errorInicioPartida', '👥 Se necesitan al menos 2 jugadores reales en la sala para iniciar la partida');
      }
      if (humanos.some(j => !j.personaje || !j.ready)) {
        return socket.emit('errorInicioPartida', 'Todos los jugadores conectados deben tener un personaje seleccionado y estar listos para iniciar');
      }
    }

    const dif = DIFICULTADES.find(d => d.id === dificultad);
    if (dif) sala.dificultad = dif.id;

    if (sala.modoBots) {
      const maxBots = Math.min(sala.max, 10);
      while (sala.jugadores.filter(j => !j.bot).length < maxBots) {
        const ocupados = sala.jugadores.map(j => j.personaje);
        const libres = PERSONAJES.filter(p => !ocupados.includes(p.nombre));
        if (libres.length === 0) break;
        const p = libres[Math.floor(Math.random() * libres.length)];
        sala.jugadores.push({
          id: 'bot_' + Date.now() + '_' + Math.floor(Math.random() * 10000),
          nombre: p.rol, personaje: p.nombre, rol: p.rol || null,
          color: p.color, avatar: p.avatar, habilidad: p.habilidad || null,
          habilidadActiva: false, habilidadUsado: 0, habilidadGastada: false, ready: true, host: false,
          contratos: 0, x: 0, y: 0, bot: true, isTrapped: false, trappedUntil: 0,
          dirX: 0, dirY: 0, cambiarDir: 0, ultimoX: 0, ultimoY: 0, ultimoMove: 0
        });
      }
    }

    const jugadoresTablero = sala.modoBots ? sala.jugadores : sala.jugadores.filter(j => !j.bot);

    sala.partida = {
      mapa: generarMapa(jugadoresTablero.length), spawnsAsignados: {},
      contratosRecogidos: {}, fin: false, ganador: null,
      tiempoInicio: Date.now(), pausada: false,
      ultimoSpawnContrato: 0, intervaloSpawnContrato: 12000
    };

    jugadoresTablero.forEach((j, i) => {
      const spawn = sala.partida.mapa.spawns[i % sala.partida.mapa.spawns.length];
      sala.partida.spawnsAsignados[j.id] = { x: spawn.x, y: spawn.y };
      j.x = spawn.x; j.y = spawn.y; j.contratos = 0;
      j.isTrapped = false; j.trappedUntil = 0; j.habilidadFin = 0;
      if (j.bot) { j.ultimoX = j.x; j.ultimoY = j.y; j.ultimoMove = Date.now(); }
    });

    // Salta directamente a la pantalla del cofre de habilidad (10s)
    avanzarACofreHabilidad(codigo);
  });

  socket.on('abrirCofreHabilidad', ({ codigo }) => {
    const sala = salas[codigo];
    if (!sala || sala.estado !== 'cofreHabilidad') return;
    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (!jugador || jugador.bot) return;
    abrirCofreHabilidad(sala, socket.id, codigo);
  });

  socket.on('continuarPartida', ({ codigo }) => {
    const sala = salas[codigo];
    if (!sala || sala.estado !== 'cofreHabilidad') return;
    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (!jugador || !jugador.host) return;
    avanzarACountdown(codigo);
  });

  socket.on('input', ({ codigo, teclas }) => {
    const sala = salas[codigo];
    if (!sala || sala.estado !== 'juego' || sala.partida.fin) return;
    if (sala.partida.pausada) return;
    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (!jugador || jugador.bot) return;
    if (jugador.isTrapped) return;

    let vel = VELOCIDAD_BASE;
    if (jugador.habilidadActiva && jugador.habilidad.id === 'sprint') vel *= 1.65;
    if (jugador.efectoCemento) vel *= 0.5;
    if (jugador.efectoCongelado) vel = 0;

    let dx = 0, dy = 0;
    if (teclas.ArrowUp || teclas.w) dy = -1;
    if (teclas.ArrowDown || teclas.s) dy = 1;
    if (teclas.ArrowLeft || teclas.a) dx = -1;
    if (teclas.ArrowRight || teclas.d) dx = 1;
    if (jugador.efectoLuz) { dx = -dx; dy = -dy; }

    const nx = jugador.x + dx * vel;
    const ny = jugador.y + dy * vel;
    const colisionJugador = (x, y) => {
      if (jugador.habilidadActiva && jugador.habilidad.id === 'plano') return false;
      return sala.partida.mapa.paredes.some(pared =>
        colisionRect({ x: x - 12, y: y - 12, w: 24, h: 24 }, pared)
      );
    };
    const colisionActual = colisionJugador(jugador.x, jugador.y);
    const colisionObjetivo = colisionJugador(nx, ny);

    if (!colisionObjetivo || !colisionActual) {
      jugador.x = Math.max(0, Math.min(MAP_SIZE, nx));
      jugador.y = Math.max(0, Math.min(MAP_SIZE, ny));
    }

    // Contratos (hitbox unificada PICKUP_RADIUS) - iteración hacia atrás para recogida segura
    const contratosMapa = sala.partida.mapa.contratos;
    for (let i = contratosMapa.length - 1; i >= 0; i--) {
      const contrato = contratosMapa[i];
      if (!contrato.recogido && Math.hypot(jugador.x - contrato.x, jugador.y - contrato.y) < PICKUP_RADIUS) {
        contrato.recogido = true;
        contrato.reaparicion = Date.now() + CONTRATO_RESPAWN_MS;
        const ganancia = (jugador.habilidadActiva && jugador.habilidad && jugador.habilidad.id === 'doble') ? 2 : 1;
        jugador.contratos = Math.min(20, jugador.contratos + ganancia);
        sala.partida.contratosRecogidos[contrato.id] = socket.id;
        io.to(codigo).emit('contratoRecogido', { contratoId: contrato.id, jugadorId: socket.id, contratos: jugador.contratos });
        if (jugador.contratos >= CONTRATOS_GANAR && !sala.partida.fin) {
          sala.partida.fin = true; sala.partida.ganador = jugador; finalizarPartida(codigo);
        }
      }
    }

    // Cofres (normales y sorpresa)
    for (const cofre of [...sala.partida.mapa.cofres, ...sala.partida.mapa.cofresSorpresa]) {
      if (cofre.activa && !cofre.recogido && Math.hypot(jugador.x - cofre.x, jugador.y - cofre.y) < PICKUP_RADIUS) {
        recogerCofre(sala, socket.id, cofre, codigo);
      }
    }
  });

  socket.on('pagarRescateFantasma', (data) => {
    const codigo = (data && data.codigo) || salaActual;
    const sala = salas[codigo];
    if (!sala || sala.estado !== 'juego' || !sala.partida || sala.partida.fin) return;
    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (!jugador || jugador.bot) return;
    if (!jugador.isTrapped || jugador.contratos < COSTE_RESCATE_FANTASMA) return;
    jugador.contratos -= COSTE_RESCATE_FANTASMA;
    liberarDeEdificio(jugador, sala.partida.mapa);
    io.to(codigo).emit('rescateFantasmaResuelto', {
      jugadorId: jugador.id,
      x: jugador.x,
      y: jugador.y,
      contratos: jugador.contratos
    });
  });

  socket.on('usarHabilidad', (data) => {
    const codigo = (data && data.codigo) || Object.keys(salas).find(k => salas[k].jugadores.some(j => j.id === socket.id));
    const sala = salas[codigo];
    if (!sala || sala.estado !== 'juego' || sala.partida.fin) return;
    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (!jugador || jugador.bot || !jugador.habilidad) return;
    if (jugador.habilidadUsada || jugador.habilidadGastada || jugador.habilidadActiva) return;
    const h = jugador.habilidad;
    jugador.habilidadGastada = true;
    jugador.habilidadActiva = true;
    jugador.habilidadFin = Date.now() + (h.dur || 5000);

    if (h.id === 'casco') {
      // Inmune y anula efectos negativos ya activos
      jugador.efectoCongelado = false;
      jugador.efectoCemento = false;
      jugador.efectoLuz = false;
    }
    
    // Ejecución real de efectos inmediatos en server.js

    io.to(codigo).emit('habilidadActivada', { jugadorId: jugador.id, habilidad: h.id });
  });

  socket.on('pausarPartida', ({ codigo }) => {
    const sala = salas[codigo];
    if (!sala || sala.estado !== 'juego' || sala.partida.fin) return;
    sala.partida.pausada = true; io.to(codigo).emit('partidaPausada');
  });

  socket.on('reanudarPartida', ({ codigo }) => {
    const sala = salas[codigo];
    if (!sala || sala.estado !== 'juego' || sala.partida.fin) return;
    sala.partida.pausada = false; io.to(codigo).emit('partidaReanudada');
  });

  socket.on('volverLobby', ({ codigo }) => {
    const sala = salas[codigo];
    if (!sala) return;
    sala.estado = 'lobby'; sala.partida = null;
    sala.jugadores = sala.jugadores.filter(j => !j.bot);
    (sala.jugadores || []).forEach(j => {
      j.ready = false;
      j.contratos = 0;
      j.efectoCongelado = false; j.efectoCemento = false; j.efectoLuz = false;
      j.habilidadActiva = false; j.habilidadUsada = 0; j.habilidadGastada = false; j.habilidad = null;
      j.habilidadFin = 0;
      j.isTrapped = false; j.trappedUntil = 0;
      delete j.x; delete j.y;
    });
    io.to(codigo).emit('actualizarLobby', sala);
  });

  socket.on('volverMenu', () => {
    if (salaActual && salas[salaActual]) {
      const sala = salas[salaActual];
      const jugadorQueSale = sala.jugadores.find(j => j.id === socket.id);
      const nombreQueSale = jugadorQueSale ? jugadorQueSale.nombre : '';
      const estabaEnJuego = sala.estado === 'juego';
      sala.jugadores = sala.jugadores.filter(j => j.id !== socket.id);
      if (sala.host === socket.id && sala.jugadores.length > 0) {
        sala.host = sala.jugadores[0].id; sala.jugadores[0].host = true;
      }
      sala.jugadores = sala.jugadores.filter(j => !j.bot || sala.jugadores.some(h => !h.bot));
      if (sala.jugadores.length === 0 || !sala.jugadores.some(j => !j.bot)) { delete salas[salaActual]; }
      else {
        if (estabaEnJuego && nombreQueSale) {
          socket.to(salaActual).emit('jugadorAbandono', { id: socket.id, nombre: nombreQueSale });
        }
        io.to(salaActual).emit('actualizarLobby', sala);
      }
    }
    socket.leave(salaActual);
    jugadorActual = null; salaActual = null;
    socket.emit('volverMenuConfirmado');
  });

  socket.on('disconnect', () => {
    if (salaActual && salas[salaActual]) {
      const sala = salas[salaActual];
      sala.jugadores = sala.jugadores.filter(j => j.id !== socket.id);
      if (sala.host === socket.id && sala.jugadores.length > 0) {
        sala.host = sala.jugadores[0].id; sala.jugadores[0].host = true;
      }
      if (sala.jugadores.length === 0) { delete salas[salaActual]; }
      else {
        io.to(salaActual).emit('actualizarLobby', sala);
        io.to(salaActual).emit('jugadorDesconectado', socket.id);
      }
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor Habitalia Rush corriendo en puerto ${PORT}`);
});

