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
  { id: 'facil', nombre: 'Fácil', reactionMs: 950, randomChance: 0.45, avoidClaimed: false, priorityContract: 1.0, retargetOnCloser: false, denyPlayer: false, reaccion: 65, radioObjeto: 200, ruido: 0.6, delayHabilidad: 4000, profile: 'facil' },
  { id: 'medio', nombre: 'Medio', reactionMs: 420, randomChance: 0.15, avoidClaimed: true, priorityContract: 1.35, retargetOnCloser: false, denyPlayer: false, reaccion: 45, radioObjeto: 300, ruido: 0.25, delayHabilidad: 2500, profile: 'medio' },
  { id: 'dificil', nombre: 'Difícil', reactionMs: 60, randomChance: 0.0, avoidClaimed: true, priorityContract: 2.5, retargetOnCloser: true, denyPlayer: false, abilityAggression: 'high', reaccion: 22, radioObjeto: 550, ruido: 0.05, delayHabilidad: 800, profile: 'dificil' },
  { id: 'extremo', nombre: 'Extremo', reactionMs: 0, randomChance: 0.0, avoidClaimed: true, priorityContract: 3.5, retargetOnCloser: true, denyPlayer: true, abilityAggression: 'instant', reaccion: 5, radioObjeto: Infinity, ruido: 0, delayHabilidad: 200, profile: 'extremo' }
];
const DIFICULTAD_DEFAULT = 'medio';

function dificultadDeSala(sala) {
  return DIFICULTADES.find(d => d.id === sala.dificultad) || DIFICULTADES.find(d => d.id === DIFICULTAD_DEFAULT);
}
function resolverColisionMovimiento(entidad, mapaParedes, velX, velY) {
  const isGhost = entidad.habilidadActiva && entidad.habilidad && entidad.habilidad.id === 'plano';
  let rx = Math.max(14, Math.min(MAP_SIZE - 14, entidad.x + velX));
  let ry = Math.max(14, Math.min(MAP_SIZE - 14, entidad.y + velY));

  if (isGhost) {
    entidad.x = rx;
    entidad.y = ry;
    return;
  }

  const radius = 14;
  for (const p of mapaParedes) {
    // True Circle-vs-Rectangle AABB Push-Out
    const closestX = Math.max(p.x, Math.min(rx, p.x + p.w));
    const closestY = Math.max(p.y, Math.min(ry, p.y + p.h));
    const distX = rx - closestX;
    const distY = ry - closestY;
    const distSq = distX * distX + distY * distY;

    if (distSq < radius * radius) {
      const dist = Math.sqrt(distSq);
      if (dist > 0.0001) {
        const overlap = radius - dist;
        rx += (distX / dist) * overlap;
        ry += (distY / dist) * overlap;
      } else {
        // exact center overlap fallback
        rx += radius;
      }
    }
  }

  entidad.x = Math.max(14, Math.min(MAP_SIZE - 14, rx));
  entidad.y = Math.max(14, Math.min(MAP_SIZE - 14, ry));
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
const RADIO_MIN_OBJETOS = 70;
const RADIO_MIN_OBJETOS_RESPAWN = 65;
const RADIO_MIN_JUGADOR_OBJETOS = 220;
const RADIO_MIN_JUGADOR_JUGADORES = 180;
const RADIO_MIN_JUGADOR_SORPRESA = 450;
const RADIO_MIN_MURO = 24;
const DISTANCIA_MIN_SORPRESA_SORPRESA = Math.max(900, Math.hypot(MAP_SIZE, MAP_SIZE) * 0.45);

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

function esPosicionLibreDeEntidades(x, y, radioMinimo, listasEntidades) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const margenBorde = Math.min(radioMinimo, 24);
  if (x < margenBorde || x > MAP_SIZE - margenBorde) return false;
  if (y < margenBorde || y > MAP_SIZE - margenBorde) return false;
  const listas = Array.isArray(listasEntidades) ? listasEntidades : [];
  const entidades = listas.every(l => Array.isArray(l)) ? listas.flat() : listas;
  for (const ent of entidades) {
    if (!ent) continue;
    if (ent.recogido === true || ent.activa === false || ent.vivo === false) continue;
    if (Number.isFinite(ent.w) && Number.isFinite(ent.h)) {
      const cercaX = Math.max(ent.x, Math.min(x, ent.x + ent.w));
      const cercaY = Math.max(ent.y, Math.min(y, ent.y + ent.h));
      if (Math.hypot(x - cercaX, y - cercaY) < radioMinimo) return false;
    } else if (Number.isFinite(ent.x) && Number.isFinite(ent.y)) {
      if (Math.hypot(x - ent.x, y - ent.y) < radioMinimo) return false;
    }
  }
  return true;
}

function objetosActivosMapa(mapa) {
  return [
    ...((mapa && mapa.contratos) || []),
    ...((mapa && mapa.cofres) || []),
    ...((mapa && mapa.cofresSorpresa) || [])
  ];
}

function buscarPosicionLibreParaEntidad(mapa, radioJugadores, radioObjetos, jugadores = [], intentos = 300) {
  const margin = 80;
  const paredes = (mapa && mapa.paredes) || [];
  const objetos = objetosActivosMapa(mapa);
  const comprobar = (x, y) => {
    if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_MURO, [paredes])) return false;
    if (!esPosicionLibreDeEntidades(x, y, radioObjetos, [objetos])) return false;
    if (radioJugadores > 0 && !esPosicionLibreDeEntidades(x, y, radioJugadores, [jugadores || []])) return false;
    return true;
  };
  for (let intento = 0; intento < intentos; intento++) {
    const x = margin + Math.random() * (MAP_SIZE - margin * 2);
    const y = margin + Math.random() * (MAP_SIZE - margin * 2);
    if (comprobar(x, y)) return { x, y };
  }
  const paso = Math.max(40, Math.floor(radioObjetos));
  for (let y = margin; y <= MAP_SIZE - margin; y += paso) {
    for (let x = margin; x <= MAP_SIZE - margin; x += paso) {
      if (comprobar(x, y)) return { x, y };
    }
  }
  return null;
}

function elegirPosicionCofreSorpresa(mapa, jugadores = []) {
  const paredes = (mapa && mapa.paredes) || [];
  const otrosSorpresa = ((mapa && mapa.cofresSorpresa) || []).filter(c => c.activa && !c.recogido);
  const objetos = objetosActivosMapa(mapa).filter(o => !(o && o.sorpresa === true));
  const jugadoresVivos = (jugadores || []).filter(j => j && Number.isFinite(j.x) && Number.isFinite(j.y));
  const margin = 80;
  let mejorCumpleSorpresa = null;
  let mejorCumpleJugadores = null;
  let mejorGeneral = null;
  for (let intento = 0; intento < 40; intento++) {
    const x = margin + Math.random() * (MAP_SIZE - margin * 2);
    const y = margin + Math.random() * (MAP_SIZE - margin * 2);
    if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_MURO, [paredes])) continue;
    if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_OBJETOS_RESPAWN, [objetos])) continue;
    if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_OBJETOS_RESPAWN, [otrosSorpresa])) continue;
    let distSorpresa = Infinity;
    for (const c of otrosSorpresa) {
      const d = Math.hypot(x - c.x, y - c.y);
      if (d < distSorpresa) distSorpresa = d;
    }
    let distJugadores = Infinity;
    for (const j of jugadoresVivos) {
      const d = Math.hypot(x - j.x, y - j.y);
      if (d < distJugadores) distJugadores = d;
    }
    const cumpleSorpresa = otrosSorpresa.length === 0 || distSorpresa >= DISTANCIA_MIN_SORPRESA_SORPRESA;
    const cumpleJugadores = jugadoresVivos.length === 0 || distJugadores >= RADIO_MIN_JUGADOR_SORPRESA;
    const candidato = { x, y, distSorpresa, distJugadores };
    if (cumpleSorpresa && cumpleJugadores) return { x, y };
    if (cumpleSorpresa) {
      if (!mejorCumpleSorpresa || distJugadores > mejorCumpleSorpresa.distJugadores) mejorCumpleSorpresa = candidato;
    } else if (cumpleJugadores) {
      if (!mejorCumpleJugadores || distSorpresa > mejorCumpleJugadores.distSorpresa) mejorCumpleJugadores = candidato;
    } else if (!mejorGeneral || distSorpresa > mejorGeneral.distSorpresa ||
      (distSorpresa === mejorGeneral.distSorpresa && distJugadores > mejorGeneral.distJugadores)) {
      mejorGeneral = candidato;
    }
  }
  if (mejorCumpleSorpresa) return { x: mejorCumpleSorpresa.x, y: mejorCumpleSorpresa.y };
  if (mejorCumpleJugadores) return { x: mejorCumpleJugadores.x, y: mejorCumpleJugadores.y };
  if (mejorGeneral) return { x: mejorGeneral.x, y: mejorGeneral.y };

  let mejorFallback = null;
  let mejorDistJugadoresFallback = -Infinity;
  for (let intento = 0; intento < 200; intento++) {
    const x = margin + Math.random() * (MAP_SIZE - margin * 2);
    const y = margin + Math.random() * (MAP_SIZE - margin * 2);
    if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_MURO, [paredes])) continue;
    if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_OBJETOS_RESPAWN, [objetos])) continue;
    if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_OBJETOS_RESPAWN, [otrosSorpresa])) continue;
    let distJugadores = Infinity;
    for (const j of jugadoresVivos) {
      const d = Math.hypot(x - j.x, y - j.y);
      if (d < distJugadores) distJugadores = d;
    }
    if (distJugadores > mejorDistJugadoresFallback) {
      mejorDistJugadoresFallback = distJugadores;
      mejorFallback = { x, y };
    }
  }
  return mejorFallback || buscarPosicionLibreParaEntidad(mapa, 0, RADIO_MIN_OBJETOS_RESPAWN, [], 400);
}

function esPosicionLibreSpawnJugador(x, y, mapa, spawnsExistentes) {
  if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_MURO, [(mapa && mapa.paredes) || []])) return false;
  if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_JUGADOR_OBJETOS, [objetosActivosMapa(mapa)])) return false;
  if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_JUGADOR_SORPRESA, [((mapa && mapa.cofresSorpresa) || [])])) return false;
  if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_JUGADOR_JUGADORES, [spawnsExistentes || []])) return false;
  return true;
}

function generarSpawnsJugadores(mapa, numSpawns) {
  const spawns = [];
  const margin = 250;
  const cols = Math.ceil(Math.sqrt(Math.max(1, numSpawns)));
  const rows = Math.ceil(numSpawns / cols);
  const stepX = (MAP_SIZE - margin * 2) / cols;
  const stepY = (MAP_SIZE - margin * 2) / rows;
  const candidatos = [];
  for (let i = 0; i < numSpawns; i++) {
    candidatos.push({
      x: margin + (i % cols) * stepX + stepX / 2,
      y: margin + Math.floor(i / cols) * stepY + stepY / 2
    });
  }
  for (const cand of candidatos) {
    if (spawns.length >= numSpawns) break;
    if (esPosicionLibreSpawnJugador(cand.x, cand.y, mapa, spawns)) spawns.push(cand);
  }
  for (let intento = 0; spawns.length < numSpawns && intento < 3000; intento++) {
    const x = 100 + Math.random() * (MAP_SIZE - 200);
    const y = 100 + Math.random() * (MAP_SIZE - 200);
    if (esPosicionLibreSpawnJugador(x, y, mapa, spawns)) spawns.push({ x, y });
  }
  for (let y = 100; y <= MAP_SIZE - 100 && spawns.length < numSpawns; y += 80) {
    for (let x = 100; x <= MAP_SIZE - 100 && spawns.length < numSpawns; x += 80) {
      if (esPosicionLibreSpawnJugador(x, y, mapa, spawns)) spawns.push({ x, y });
    }
  }
  for (let intento = 0; spawns.length < numSpawns && intento < 2000; intento++) {
    const x = 60 + Math.random() * (MAP_SIZE - 120);
    const y = 60 + Math.random() * (MAP_SIZE - 120);
    if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_MURO, [(mapa && mapa.paredes) || []])) continue;
    if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_OBJETOS_RESPAWN, [objetosActivosMapa(mapa)])) continue;
    if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_JUGADOR_JUGADORES, [spawns])) continue;
    spawns.push({ x, y });
  }
  return spawns;
}

function esPosicionLibreRespawnJugador(x, y, mapa, jugador, jugadores = []) {
  if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_MURO, [(mapa && mapa.paredes) || []])) return false;
  const otros = (jugadores || []).filter(j => j && (!jugador || j.id !== jugador.id) && Number.isFinite(j.x) && Number.isFinite(j.y));
  if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_JUGADOR_JUGADORES, [otros])) return false;
  if (!esPosicionLibreDeEntidades(x, y, RADIO_MIN_OBJETOS_RESPAWN, [objetosActivosMapa(mapa)])) return false;
  return true;
}

function liberarDeEdificio(jugador, mapa, jugadores = []) {
  if (!jugador || !mapa) return;
  const inicioX = Number.isFinite(jugador.x) ? jugador.x : MAP_SIZE / 2;
  const inicioY = Number.isFinite(jugador.y) ? jugador.y : MAP_SIZE / 2;

  if (esPosicionLibreRespawnJugador(inicioX, inicioY, mapa, jugador, jugadores)) {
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
      if (esPosicionLibreRespawnJugador(x, y, mapa, jugador, jugadores)) {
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
    if (!esPosicionLibreRespawnJugador(spawn.x, spawn.y, mapa, jugador, jugadores)) continue;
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

function generarMapa(numSpawns) {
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
      if (!paredes.some(p2 => rectaSolapada(p, p2))) {
        paredes.push(p);
        break;
      }
    }
  }

  const mapa = { paredes, spawns: [], contratos: [], cofres: [], cofresSorpresa: [], trampas: [] };

  function sortearTrampa() {
    return TIPOS_TRAMPA[Math.floor(Math.random() * TIPOS_TRAMPA.length)];
  }

  // 1) Cofres Sorpresa dorados: primero, bien separados entre sí y lejos de obstáculos
  for (let i = 0; i < COFRES_SORPRESA_TOTAL; i++) {
    const pos = elegirPosicionCofreSorpresa(mapa, []);
    const x = pos ? pos.x : 100 + Math.random() * (MAP_SIZE - 200);
    const y = pos ? pos.y : 100 + Math.random() * (MAP_SIZE - 200);
    mapa.cofresSorpresa.push({ id: 's' + i, x, y, activa: true, recogido: false, reaparicion: 0, tipo: 'sorpresa', sorpresa: true, trampa: sortearTrampa() });
  }

  // 2) Cofres normales: después de los dorados y a >=70px de cualquier objeto activo
  for (let i = 0; i < COFRES_NORMALES_TOTAL; i++) {
    const pos = buscarPosicionLibreParaEntidad(mapa, 0, RADIO_MIN_OBJETOS, [], 500);
    const x = pos ? pos.x : 100 + Math.random() * (MAP_SIZE - 200);
    const y = pos ? pos.y : 100 + Math.random() * (MAP_SIZE - 200);
    mapa.cofres.push({ id: 'k' + i, x, y, activa: true, recogido: false, reaparicion: 0, tipo: 'normal', sorpresa: false, trampa: sortearTrampa() });
  }

  // 3) Contratos: después de todos los cofres y a >=70px de cualquier objeto activo
  for (let i = 0; i < CONTRATOS_TOTAL; i++) {
    const pos = buscarPosicionLibreParaEntidad(mapa, 0, RADIO_MIN_OBJETOS, [], 500);
    const x = pos ? pos.x : 100 + Math.random() * (MAP_SIZE - 200);
    const y = pos ? pos.y : 100 + Math.random() * (MAP_SIZE - 200);
    mapa.contratos.push({ id: 'c' + i, x, y, recogido: false });
  }

  // 4) Spawns de jugadores y bots: al final, a >=220px de cofres/contratos y >=450px de dorados
  mapa.spawns = generarSpawnsJugadores(mapa, numSpawns);

  return mapa;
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
      const pos = buscarPosicionLibreParaEntidad(mapa, RADIO_MIN_JUGADOR_JUGADORES, RADIO_MIN_OBJETOS_RESPAWN, sala.jugadores || [], 300);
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
// ---------------------------------------------------------------------------
// 2D Grid A* Pathfinding (CELL_SIZE = 40)
// ---------------------------------------------------------------------------
const CELL_SIZE = 40;
const GRID_COLS = Math.ceil(MAP_SIZE / CELL_SIZE);
const GRID_ROWS = Math.ceil(MAP_SIZE / CELL_SIZE);

function construirGridNavegacion(mapaParedes) {
  const walkable = Array.from({ length: GRID_COLS }, () => Array(GRID_ROWS).fill(true));
  const playerRadius = 14;
  const pad = playerRadius + Math.ceil(CELL_SIZE * 0.65); // playerRadius + 26px

  for (let c = 0; c < GRID_COLS; c++) {
    for (let r = 0; r < GRID_ROWS; r++) {
      const cx = c * CELL_SIZE + CELL_SIZE / 2;
      const cy = r * CELL_SIZE + CELL_SIZE / 2;
      const cellRect = { x: cx - pad, y: cy - pad, w: pad * 2, h: pad * 2 };
      for (const p of mapaParedes) {
        if (colisionRect(cellRect, p)) {
          walkable[c][r] = false;
          break;
        }
      }
    }
  }
  return walkable;
}

function getNearestWalkableCell(x, y, walkable) {
  let c = Math.floor(x / CELL_SIZE);
  let r = Math.floor(y / CELL_SIZE);
  c = Math.max(0, Math.min(GRID_COLS - 1, c));
  r = Math.max(0, Math.min(GRID_ROWS - 1, r));

  if (walkable[c][r]) return { c, r, x: c * CELL_SIZE + CELL_SIZE / 2, y: r * CELL_SIZE + CELL_SIZE / 2 };

  let radius = 1;
  while (radius < Math.max(GRID_COLS, GRID_ROWS)) {
    for (let dc = -radius; dc <= radius; dc++) {
      for (let dr = -radius; dr <= radius; dr++) {
        if (Math.abs(dc) !== radius && Math.abs(dr) !== radius) continue;
        const nc = c + dc;
        const nr = r + dr;
        if (nc >= 0 && nc < GRID_COLS && nr >= 0 && nr < GRID_ROWS) {
          if (walkable[nc][nr]) {
            return { c: nc, r: nr, x: nc * CELL_SIZE + CELL_SIZE / 2, y: nr * CELL_SIZE + CELL_SIZE / 2 };
          }
        }
      }
    }
    radius++;
  }
  return { c, r, x: c * CELL_SIZE + CELL_SIZE / 2, y: r * CELL_SIZE + CELL_SIZE / 2 };
}

function calcularRutaAStar(startX, startY, targetX, targetY, walkable) {
  const startCell = getNearestWalkableCell(startX, startY, walkable);
  const goalCell = getNearestWalkableCell(targetX, targetY, walkable);

  if (startCell.c === goalCell.c && startCell.r === goalCell.r) {
    return [{ x: targetX, y: targetY }];
  }

  const openSet = [];
  const closedSet = new Set();
  const nodeMap = new Map();

  const getKey = (c, r) => `${c},${r}`;

  const startNode = {
    c: startCell.c,
    r: startCell.r,
    x: startCell.x,
    y: startCell.y,
    g: 0,
    h: Math.hypot(startCell.x - goalCell.x, startCell.y - goalCell.y),
    f: 0,
    parent: null
  };
  startNode.f = startNode.h;

  openSet.push(startNode);
  nodeMap.set(getKey(startCell.c, startCell.r), startNode);

  const neighborsDirs = [
    { dc: 0, dr: -1, cost: CELL_SIZE },
    { dc: 0, dr: 1, cost: CELL_SIZE },
    { dc: -1, dr: 0, cost: CELL_SIZE },
    { dc: 1, dr: 0, cost: CELL_SIZE },
    { dc: -1, dr: -1, cost: CELL_SIZE * 1.414 },
    { dc: 1, dr: -1, cost: CELL_SIZE * 1.414 },
    { dc: -1, dr: 1, cost: CELL_SIZE * 1.414 },
    { dc: 1, dr: 1, cost: CELL_SIZE * 1.414 }
  ];

  let iterations = 0;
  while (openSet.length > 0 && iterations < 600) {
    iterations++;
    let lowestIndex = 0;
    for (let i = 1; i < openSet.length; i++) {
      if (openSet[i].f < openSet[lowestIndex].f) lowestIndex = i;
    }
    const current = openSet.splice(lowestIndex, 1)[0];
    const currentKey = getKey(current.c, current.r);

    if (current.c === goalCell.c && current.r === goalCell.r) {
      const path = [];
      let temp = current;
      while (temp.parent) {
        path.unshift({ x: temp.x, y: temp.y });
        temp = temp.parent;
      }
      path.push({ x: targetX, y: targetY });
      return path;
    }

    closedSet.add(currentKey);

    for (const d of neighborsDirs) {
      const nc = current.c + d.dc;
      const nr = current.r + d.dr;
      const nKey = getKey(nc, nr);

      if (nc < 0 || nc >= GRID_COLS || nr < 0 || nr >= GRID_ROWS) continue;
      if (!walkable[nc][nr]) continue;
      if (closedSet.has(nKey)) continue;

      if (d.dc !== 0 && d.dr !== 0) {
        if (!walkable[current.c + d.dc][current.r] || !walkable[current.c][current.r + d.dr]) {
          continue;
        }
      }

      const tentativeG = current.g + d.cost;
      let neighborNode = nodeMap.get(nKey);

      if (!neighborNode) {
        neighborNode = {
          c: nc,
          r: nr,
          x: nc * CELL_SIZE + CELL_SIZE / 2,
          y: nr * CELL_SIZE + CELL_SIZE / 2,
          g: tentativeG,
          h: Math.hypot((nc * CELL_SIZE + CELL_SIZE / 2) - goalCell.x, (nr * CELL_SIZE + CELL_SIZE / 2) - goalCell.y),
          f: 0,
          parent: current
        };
        neighborNode.f = neighborNode.g + neighborNode.h;
        openSet.push(neighborNode);
        nodeMap.set(nKey, neighborNode);
      } else if (tentativeG < neighborNode.g) {
        neighborNode.g = tentativeG;
        neighborNode.f = neighborNode.g + neighborNode.h;
        neighborNode.parent = current;
        if (!openSet.includes(neighborNode)) openSet.push(neighborNode);
      }
    }
  }

  return [{ x: targetX, y: targetY }];
}

function lineaLibreDeParedes(mapaParedes, x1, y1, x2, y2) {
  const pasos = 4;
  for (let i = 1; i <= pasos; i++) {
    const t = i / pasos;
    const px = x1 + (x2 - x1) * t;
    const py = y1 + (y2 - y1) * t;
    const rrect = { x: px - 8, y: py - 8, w: 16, h: 16 };
    for (const pared of mapaParedes) {
      if (colisionRect(rrect, pared)) return false;
    }
  }
  return true;
}

function actualizarObjetivosBots(sala, bots, items, cfg, ahora) {
  const claimedIds = new Set();
  const itemMap = new Map();
  for (const it of items) {
    if (it && !it.recogido) {
      const id = it.id || (it.x + '_' + it.y);
      itemMap.set(id, it);
    }
  }

  // Find human player for denial
  const humanPlayer = bots.find(j => !j.bot);

  // Pass 1: Keep each bot's existing bot.targetId locked as long as that item still exists
  for (const j of bots) {
    if (!j.bot || j.isTrapped || j.efectoCongelado) continue;
    if (j._botTargetId && itemMap.has(j._botTargetId)) {
      const it = itemMap.get(j._botTargetId);
      const currentDist = Math.hypot(j.x - it.x, j.y - it.y);

      // Dynamic Retargeting (retargetOnCloser): if a new item is much closer (< 60%)
      let switched = false;
      if (cfg.retargetOnCloser) {
        for (const [otherId, otherIt] of itemMap.entries()) {
          if (otherId === j._botTargetId || claimedIds.has(otherId)) continue;
          const otherDist = Math.hypot(j.x - otherIt.x, j.y - otherIt.y);
          if (otherDist < currentDist * 0.6) {
            j._botTargetId = otherId;
            j._currentObj = otherIt;
            claimedIds.add(otherId);
            switched = true;
            break;
          }
        }
      }

      if (!switched) {
        if (!cfg.avoidClaimed || !claimedIds.has(j._botTargetId)) {
          claimedIds.add(j._botTargetId);
          j._currentObj = it;
        } else {
          j._botTargetId = null;
          j._currentObj = null;
        }
      }
    } else {
      j._botTargetId = null;
      j._currentObj = null;
    }
  }

  // Pass 2: For bots without a target
  for (const j of bots) {
    if (!j.bot || j.isTrapped || j.efectoCongelado) continue;
    if (j._botTargetId && j._currentObj) continue;

    if (j._nextDecisionAt && ahora < j._nextDecisionAt) {
      continue;
    }
    j._nextDecisionAt = ahora + cfg.reactionMs;

    let freeItems = items.filter(it => !it.recogido && !claimedIds.has(it.id || (it.x + '_' + it.y)));
    let pool = freeItems.length > 0 && cfg.avoidClaimed ? freeItems : items.filter(it => !it.recogido);

    if (pool.length === 0) {
      j._botTargetId = null;
      j._currentObj = null;
      continue;
    }

    // Random choice behavior for easy mode
    if (cfg.randomChance > 0 && Math.random() < cfg.randomChance) {
      const randomItem = pool[Math.floor(Math.random() * pool.length)];
      const rid = randomItem.id || (randomItem.x + '_' + randomItem.y);
      j._botTargetId = rid;
      j._currentObj = randomItem;
      claimedIds.add(rid);
      continue;
    }

    let bestItem = null;
    let bestScore = Infinity;

    for (const it of pool) {
      const d = Math.hypot(j.x - it.x, j.y - it.y);
      let score = d / (cfg.priorityContract || 1.0);
      if (it.sorpresa) {
        score *= 0.6; // highly prioritize golden mystery boxes
      }

      // Player Denial (denyPlayer — extremo only): prioritize stealing items close to human player
      if (cfg.denyPlayer && humanPlayer) {
        const distToPlayer = Math.hypot(humanPlayer.x - it.x, humanPlayer.y - it.y);
        const distBotToItem = d;
        if (distToPlayer < 250 && distBotToItem <= distToPlayer + 50) {
          score /= 1.7; // strongly prioritize
        }
      }

      if (score < bestScore) {
        bestScore = score;
        bestItem = it;
      }
    }

    if (bestItem) {
      const bid = bestItem.id || (bestItem.x + '_' + bestItem.y);
      j._botTargetId = bid;
      j._currentObj = bestItem;
      claimedIds.add(bid);
    }
  }
}

// Ángulos de escape en abanico cuando hay colisión inminente
const ANGULOS_ESCAPE = [35, -35, 70, -70, 110, -110, 150];

function getLineRectIntersection(x1, y1, x2, y2, rect) {
  // Check if line segment (x1,y1)-(x2,y2) intersects or is inside rect
  const rx1 = rect.x, ry1 = rect.y, rx2 = rect.x + rect.w, ry2 = rect.y + rect.h;
  // Simple sampling along line segment
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = x1 + (x2 - x1) * t;
    const py = y1 + (y2 - y1) * t;
    if (px >= rx1 && px <= rx2 && py >= ry1 && py <= ry2) return true;
  }
  return false;
}

function buscarObjetivoConWaypoints(sala, j, confDif, tipoObjeto = 'contrato') {
  const ahora = Date.now();
  const mapaParedes = sala.partida.mapa.paredes || [];

  if (j._botBlacklist && j._botBlacklist.size > 0) {
    for (const [id, exp] of j._botBlacklist.entries()) {
      if (ahora > exp) j._botBlacklist.delete(id);
    }
  }

  let lista = tipoObjeto === 'contrato'
    ? sala.partida.mapa.contratos.filter(c => !c.recogido)
    : tipoObjeto === 'cofre'
      ? [...sala.partida.mapa.cofres, ...sala.partida.mapa.cofresSorpresa].filter(c => c.activa && !c.recogido)
      : [];

  if (j._botBlacklist && j._botBlacklist.size > 0) {
    lista = lista.filter(item => !j._botBlacklist.has(item.id || (item.x + '_' + item.y)));
  }

  // If bot already has a valid target locked and item is not collected/gone, keep it!
  if (j._botTargetId) {
    const lockedItem = lista.find(item => (item.id || (item.x + '_' + item.y)) === j._botTargetId);
    if (lockedItem) {
      // Check clear line of sight
      if (lineaLibreDeParedes(mapaParedes, j.x, j.y, lockedItem.x, lockedItem.y)) {
        return { targetX: lockedItem.x, targetY: lockedItem.y, mejorDistancia: Math.hypot(j.x - lockedItem.x, j.y - lockedItem.y), objetivo: lockedItem };
      }
    } else {
      // Target was collected or gone, clear lock
      j._botTargetId = null;
    }
  }

  if (tipoObjeto === 'cofre' && Math.random() < (confDif.ignorarCofreP || 0)) {
    return { targetX: null, targetY: null, mejorDistancia: Infinity, objetivo: null };
  }

  if (confDif.id === 'facil' && tipoObjeto === 'contrato') {
    const ordenados = lista
      .map(obj => ({ obj, d: Math.hypot(j.x - obj.x, j.y - obj.y) }))
      .filter(item => item.d <= confDif.radioObjeto)
      .sort((a, b) => a.d - b.d);

    if (ordenados.length > 0) {
      const candidatos = ordenados.slice(0, 3);
      const elegido = candidatos[Math.floor(Math.random() * candidatos.length)];
      j._botTargetId = elegido.obj.id || (elegido.obj.x + '_' + elegido.obj.y);
      return { targetX: elegido.obj.x, targetY: elegido.obj.y, mejorDistancia: elegido.d, objetivo: elegido.obj };
    }
  }

    const targetCounts = new Map();
    for (const other of sala.jugadores) {
      if (other.id !== j.id && other.bot && other._botTargetId) {
        targetCounts.set(other._botTargetId, (targetCounts.get(other._botTargetId) || 0) + 1);
      }
    }

    let objetivo = null;
    let mejorScore = Infinity;
    let mejorDistancia = Infinity;

    for (const obj of lista) {
      const d = Math.hypot(j.x - obj.x, j.y - obj.y);
      if (d > confDif.radioObjeto && confDif.id !== 'extremo') continue;

      let score = d;
      const conLineOfSight = lineaLibreDeParedes(mapaParedes, j.x, j.y, obj.x, obj.y);
      if (!conLineOfSight) {
        score += 1500;
      }

      const itemId = obj.id || (obj.x + '_' + obj.y);
      const claimedCount = targetCounts.get(itemId) || 0;
      if (claimedCount > 0) {
        // Difícil / Extremo: penaliza ítems ya seleccionados por otros bots (+500 por cada bot) para dispersar la manada
        const penaltyMultiplier = confDif.id === 'extremo' ? 700 : (confDif.id === 'dificil' ? 500 : 200);
        score += penaltyMultiplier * claimedCount;
      }

      if (confDif.id === 'extremo') {
        for (const other of sala.jugadores) {
          if (other.id === j.id) continue;
          const dOther = Math.hypot(other.x - obj.x, other.y - obj.y);
          if (dOther < d - 40) {
            score += 2500;
            break;
          }
        }
      }

      if (score < mejorScore) {
        mejorScore = score;
        mejorDistancia = d;
        objetivo = obj;
      }
    }

  if (!objetivo) {
    const fallbackLista = tipoObjeto === 'contrato' ? sala.partida.mapa.contratos.filter(c => !c.recogido) : [...sala.partida.mapa.cofres, ...sala.partida.mapa.cofresSorpresa].filter(c => c.activa && !c.recogido);
    if (fallbackLista.length > 0) {
      let closestFallback = null;
      let minD = Infinity;
      for (const obj of fallbackLista) {
        const d = Math.hypot(j.x - obj.x, j.y - obj.y);
        if (d < minD) {
          minD = d;
          closestFallback = obj;
        }
      }
      objetivo = closestFallback;
      mejorDistancia = minD;
    }
  }

  if (!objetivo) {
    j._botTargetId = null;
    return { targetX: MAP_SIZE / 2, targetY: MAP_SIZE / 2, mejorDistancia: Infinity, objetivo: null };
  }

  const finalItemId = objetivo.id || (objetivo.x + '_' + objetivo.y);
  j._botTargetId = finalItemId;

  // Clear line of sight shortcut: move directly toward target without waypoint detour if unobstructed
  if (lineaLibreDeParedes(mapaParedes, j.x, j.y, objetivo.x, objetivo.y)) {
    return { targetX: objetivo.x, targetY: objetivo.y, mejorDistancia, objetivo };
  }

  // Sticky Corner Waypoint Lock check
  if (j._stickyCorner && j._stickyCornerUntil && ahora < j._stickyCornerUntil) {
    if (Math.hypot(j.x - j._stickyCorner.x, j.y - j._stickyCorner.y) > 20) {
      return { targetX: j._stickyCorner.x, targetY: j._stickyCorner.y, mejorDistancia, objetivo };
    } else {
      j._stickyCorner = null;
      j._stickyCornerUntil = 0;
    }
  }

  let blockingWall = null;
  const pad = 46;
  for (const p of mapaParedes) {
    const paddedRect = { x: p.x - pad, y: p.y - pad, w: p.w + pad * 2, h: p.h + pad * 2 };
    if (getLineRectIntersection(j.x, j.y, objetivo.x, objetivo.y, paddedRect)) {
      blockingWall = p;
      break;
    }
  }

  if (blockingWall && confDif.id !== 'facil') {
    const corners = [
      { x: blockingWall.x - pad, y: blockingWall.y - pad },
      { x: blockingWall.x + blockingWall.w + pad, y: blockingWall.y - pad },
      { x: blockingWall.x - pad, y: blockingWall.y + blockingWall.h + pad },
      { x: blockingWall.x + blockingWall.w + pad, y: blockingWall.y + blockingWall.h + pad }
    ];

    let bestCorner = null;
    let minPath = Infinity;
    for (const corner of corners) {
      let insideWall = false;
      for (const p of mapaParedes) {
        if (corner.x >= p.x && corner.x <= p.x + p.w && corner.y >= p.y && corner.y <= p.y + p.h) {
          insideWall = true;
          break;
        }
      }
      if (!insideWall && lineaLibreDeParedes(mapaParedes, j.x, j.y, corner.x, corner.y)) {
        const pathDist = Math.hypot(j.x - corner.x, j.y - corner.y) + Math.hypot(corner.x - objetivo.x, corner.y - objetivo.y);
        if (pathDist < minPath) {
          minPath = pathDist;
          bestCorner = corner;
        }
      }
    }

    if (bestCorner) {
      if (Math.hypot(j.x - bestCorner.x, j.y - bestCorner.y) < 25) {
        return { targetX: objetivo.x, targetY: objetivo.y, mejorDistancia, objetivo };
      }
      j._stickyCorner = bestCorner;
      j._stickyCornerUntil = ahora + 1200;
      return { targetX: bestCorner.x, targetY: bestCorner.y, mejorDistancia, objetivo };
    }
  }

  return { targetX: objetivo.x, targetY: objetivo.y, mejorDistancia, objetivo };
}

function decidirDireccionBot(sala, j) {
  const confDif = dificultadDeSala(sala);
  const ahora = Date.now();
  const { targetX, targetY, objetivo } = buscarObjetivoConWaypoints(sala, j, confDif, 'contrato');

  let angulo;
  if (targetX !== null && targetY !== null) {
    angulo = Math.atan2(targetY - j.y, targetX - j.x);
    // Remove noise in open space to prevent jittering/vibration
    const conLineOfSight = lineaLibreDeParedes(sala.partida.mapa.paredes || [], j.x, j.y, targetX, targetY);
    if (!conLineOfSight) {
      angulo += (Math.random() - 0.5) * confDif.ruido * 2;
    }
  } else {
    angulo = Math.random() * Math.PI * 2;
  }

  // Failsafe unstick timer: rolling 500ms displacement check (< 15px)
  if (!j._posHistory) j._posHistory = [];
  j._posHistory.push({ x: j.x, y: j.y, t: ahora });
  j._posHistory = j._posHistory.filter(p => ahora - p.t <= 500);

  if (j._posHistory.length >= 2) {
    const pStart = j._posHistory[0];
    const pEnd = j._posHistory[j._posHistory.length - 1];
    const disp = Math.hypot(pEnd.x - pStart.x, pEnd.y - pStart.y);
    if (disp < 15 && objetivo) {
      const itemId = objetivo.id || (objetivo.x + '_' + objetivo.y);
      if (!j._botBlacklist) j._botBlacklist = new Map();
      j._botBlacklist.set(itemId, ahora + 6000);
      j._botTargetId = null;
      j._stickyCorner = null;
      j._posHistory = [];
    }
  }

  const norm = Math.hypot(Math.cos(angulo), Math.sin(angulo)) || 1;
  j.dirX = Math.cos(angulo) / norm;
  j.dirY = Math.sin(angulo) / norm;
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

    // Spawn dinámico de contratos y garantía de mínimo 6-8 ítems activos
    const contratosActivosCount = mapaDin.contratos.filter(c => !c.recogido).length;
    const cofresActivosCount = [...mapaDin.cofres, ...mapaDin.cofresSorpresa].filter(c => c.activa && !c.recogido).length;
    const totalItemsActivos = contratosActivosCount + cofresActivosCount;

    if (totalItemsActivos < 7 && ahora - (sala.partida.ultimoSpawnForzado || 0) > 1000) {
      sala.partida.ultimoSpawnForzado = ahora;
      const pos = buscarPosicionLibreParaEntidad(mapaDin, 0, RADIO_MIN_OBJETOS_RESPAWN, sala.jugadores || [], 300);
      if (pos) {
        const esCofreNuevo = Math.random() < 0.25;
        if (esCofreNuevo) {
          const nuevoCofre = { id: 'kMin_' + ahora + '_' + Math.floor(Math.random() * 1000), x: pos.x, y: pos.y, activa: true, recogido: false, reaparicion: 0, tipo: 'normal', sorpresa: false, trampa: TIPOS_TRAMPA[Math.floor(Math.random() * TIPOS_TRAMPA.length)] };
          mapaDin.cofres.push(nuevoCofre);
          io.to(codigo).emit('cofreCreado', { cofreId: nuevoCofre.id, x: pos.x, y: pos.y });
        } else {
          const contratoNuevo = { id: 'cMin_' + ahora + '_' + Math.floor(Math.random() * 1000), x: pos.x, y: pos.y, recogido: false };
          mapaDin.contratos.push(contratoNuevo);
          io.to(codigo).emit('contratoCreado', { contratoId: contratoNuevo.id, x: pos.x, y: pos.y });
        }
      }
    }

    if (mapaDin.contratos.filter(c => !c.recogido).length < CONTRATOS_MAX &&
      ahora - sala.partida.ultimoSpawnContrato > sala.partida.intervaloSpawnContrato) {
      sala.partida.ultimoSpawnContrato = ahora;
      sala.partida.intervaloSpawnContrato = Math.max(3000, sala.partida.intervaloSpawnContrato - 500);
      const pos = buscarPosicionLibreParaEntidad(mapaDin, RADIO_MIN_JUGADOR_JUGADORES, RADIO_MIN_OBJETOS_RESPAWN, sala.jugadores || [], 300);
      if (pos) {
        const contratoNuevo = { id: 'cDyn_' + ahora + '_' + Math.floor(Math.random() * 1000), x: pos.x, y: pos.y, recogido: false };
        mapaDin.contratos.push(contratoNuevo);
        io.to(codigo).emit('contratoCreado', { contratoId: contratoNuevo.id, x: pos.x, y: pos.y });
      }
    }

    // Respawn inmediato de contratos recogidos en posición libre lejos de edificios y jugadores
    (mapaDin.contratos || []).forEach(c => {
      if (c.recogido && c.reaparicion && ahora > c.reaparicion) {
        const pos = buscarPosicionLibreParaEntidad(mapaDin, 0, RADIO_MIN_OBJETOS_RESPAWN, sala.jugadores || [], 300);
        if (pos) {
          c.x = pos.x; c.y = pos.y; c.recogido = false; c.reaparicion = 0;
          io.to(codigo).emit('contratoCreado', { contratoId: c.id, x: pos.x, y: pos.y });
        }
      }
    });

    // Respawn de cofres normales (15s): libres de muros, jugadores >=180px y otros objetos >=65px
    (mapaDin.cofres || []).forEach(cofre => {
      if (cofre.recogido && cofre.reaparicion && ahora > cofre.reaparicion) {
        const pos = buscarPosicionLibreParaEntidad(mapaDin, RADIO_MIN_JUGADOR_JUGADORES, RADIO_MIN_OBJETOS_RESPAWN, sala.jugadores || [], 300);
        if (pos) {
          cofre.x = pos.x; cofre.y = pos.y; cofre.activa = true; cofre.recogido = false; cofre.reaparicion = 0;
          io.to(codigo).emit('cofreCreado', { cofreId: cofre.id, x: pos.x, y: pos.y });
        }
      }
    });

    // Respawn de Cofres Sorpresa dorados (20s): lejos de otros dorados y de jugadores/bots vivos
    (mapaDin.cofresSorpresa || []).forEach(cofre => {
      if (cofre.recogido && cofre.reaparicion && ahora > cofre.reaparicion) {
        const pos = elegirPosicionCofreSorpresa(mapaDin, sala.jugadores || []);
        if (pos) {
          cofre.x = pos.x; cofre.y = pos.y; cofre.activa = true; cofre.recogido = false; cofre.reaparicion = 0;
          io.to(codigo).emit('cofreCreado', { cofreId: cofre.id, x: pos.x, y: pos.y });
        }
      }
    });

    // Respawn de trampas consumidas (tras unos segundos)
    (mapaDin.trampas || []).forEach(trampa => {
      if (!trampa.activa && trampa.reaparicion && ahora > trampa.reaparicion) {
        const pos = buscarPosicionLibreParaEntidad(mapaDin, RADIO_MIN_JUGADOR_JUGADORES, RADIO_MIN_OBJETOS_RESPAWN, sala.jugadores || [], 300);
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
          liberarDeEdificio(j, mapaDin, sala.jugadores || []);
        }
      }
    });

    // Actualizar objetivos de bots con Pass 1 / Pass 2 (claimedIds)
    const todosLosItems = [...(mapaDin.contratos || []), ...(mapaDin.cofres || []), ...(mapaDin.cofresSorpresa || [])];
    actualizarObjetivosBots(sala, sala.jugadores || [], todosLosItems, confDif, ahora);

    (sala.jugadores || []).forEach(j => {
      if (!j.bot || sala.partida.fin) return;
      if (j.isTrapped) return;
      if (j.efectoCongelado) return;

      // Uso inteligente de habilidades según dificultad
      if (j.habilidad && !j.habilidadGastada && !j.habilidadActiva) {
        if (!j._ultimoUsoHab) j._ultimoUsoHab = ahora;
        const delayHab = confDif.abilityAggression === 'instant' ? 0 : (confDif.abilityAggression === 'high' ? 500 : (confDif.delayHabilidad || 2000));
        if (ahora - j._ultimoUsoHab > delayHab) {
          j._ultimoUsoHab = ahora;
          let activar = false;
          if (confDif.id === 'extreño' || confDif.id === 'extremo') {
            activar = true; // Uso inmediato y constante
          } else if (confDif.id === 'dificil') {
            activar = Math.random() < 0.90; // Muy agresivo
          } else if (confDif.id === 'medio') {
            activar = Math.random() < 0.45;
          } else if (confDif.id === 'facil') {
            activar = Math.random() < 0.10;
          }
          if (activar) {
            j.habilidadGastada = true;
            j.habilidadActiva = true;
            j.habilidadFin = ahora + (j.habilidad.dur || 5000);
            io.to(codigo).emit('habilidadActivada', { jugadorId: j.id, habilidad: j.habilidad.id });
          }
        }
      }

      // Dirección basada en _currentObj (asignado por actualizarObjetivosBots)
      let targetX = MAP_SIZE / 2, targetY = MAP_SIZE / 2;
      if (j._currentObj && !j._currentObj.recogido) {
        targetX = j._currentObj.x;
        targetY = j._currentObj.y;
      }

      let angulo = Math.atan2(targetY - j.y, targetX - j.x);
      if (confDif.ruido > 0) {
        angulo += (Math.random() - 0.5) * confDif.ruido;
      }

      let dirX = Math.cos(angulo);
      let dirY = Math.sin(angulo);

      // Gentle bot-to-bot separation (within 2.4 * playerRadius = 2.4 * 14 = 33.6px, weight 0.6)
      let sepX = 0, sepY = 0;
      const playerRadius = 14;
      const sepDistThreshold = 2.4 * playerRadius;
      for (const other of sala.jugadores) {
        if (other.id === j.id) continue;
        const dx = j.x - other.x;
        const dy = j.y - other.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 0 && dist < sepDistThreshold) {
          const force = (sepDistThreshold - dist) / sepDistThreshold;
          sepX += (dx / dist) * force * 0.6;
          sepY += (dy / dist) * force * 0.6;
        }
      }

      let combinedX = dirX + sepX;
      let combinedY = dirY + sepY;
      const combNorm = Math.hypot(combinedX, combinedY);
      if (combNorm > 0) {
        combinedX /= combNorm;
        combinedY /= combNorm;
      } else {
        combinedX = dirX;
        combinedY = dirY;
      }

      let vel = VELOCIDAD_BASE;
      if (j.habilidadActiva && j.habilidad.id === 'sprint') vel *= 1.65;
      if (j.efectoCemento) vel *= 0.5;

      let velX = combinedX * vel;
      let velY = combinedY * vel;

      // Axis-separated movement (Wall Sliding)
      if (j._unstuckUntil && ahora < j._unstuckUntil && j._unstuckAngle !== undefined) {
        velX = Math.cos(j._unstuckAngle) * vel;
        velY = Math.sin(j._unstuckAngle) * vel;
      }

      // Test X movement first, then Y movement separately for smooth wall sliding
      resolverColisionMovimiento(j, mapaDin.paredes, velX, 0);
      resolverColisionMovimiento(j, mapaDin.paredes, 0, velY);

      // Anti-stuck detector (for every bot)
      const dt = 1000 / 30;
      if (!j.lastX) { j.lastX = j.x; j.lastY = j.y; j.stuckTime = 0; }
      const movedDist = Math.hypot(j.x - j.lastX, j.y - j.lastY);

      if (j._currentObj && movedDist < 1.5) {
        j.stuckTime = (j.stuckTime || 0) + dt;
      } else {
        j.stuckTime = 0;
        j.lastX = j.x;
        j.lastY = j.y;
      }

      if (j.stuckTime >= 450) {
        j._unstuckUntil = ahora + 700;
        j._unstuckAngle = Math.atan2(j.y - (j._currentObj ? j._currentObj.y : j.y), j.x - (j._currentObj ? j._currentObj.x : j.x)) + (Math.random() > 0.5 ? Math.PI / 2 : -Math.PI / 2);
        j._botTargetId = null;
        j._currentObj = null;
        j.stuckTime = 0;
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
  sala.cofreHabilidad = { abiertos: new Set(), listos: new Set(), habilidadPorJugador: {} };
  sala.jugadores.forEach(j => { j.readyCofre = false; });
  io.to(codigo).emit('mostrarCofreHabilidad', {
    codigo,
    jugadores: sala.jugadores.map(j => ({ id: j.id, nombre: j.nombre, bot: j.bot, abierto: false, listo: false, habilidad: null }))
  });
  // Bots abren su cofre y se ponen listos automáticamente a los 1-2s
  sala.jugadores.filter(j => j.bot).forEach(j => {
    const t = 1000 + Math.floor(Math.random() * 1000);
    setTimeout(() => {
      const s = salas[codigo];
      if (!s || s.estado !== 'cofreHabilidad') return;
      if (!s.cofreHabilidad.abiertos.has(j.id)) {
        abrirCofreHabilidad(s, j.id, codigo);
      }
      j.readyCofre = true;
      s.cofreHabilidad.listos.add(j.id);
      io.to(codigo).emit('cofreJugadorListo', {
        jugadorId: j.id,
        listos: Array.from(s.cofreHabilidad.listos)
      });
      comprobarTodosListosCofre(s, codigo);
    }, t);
  });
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

function comprobarTodosListosCofre(sala, codigo) {
  if (sala.estado !== 'cofreHabilidad') return;
  const humanos = sala.modoBots ? sala.jugadores : sala.jugadores.filter(j => !j.bot);
  const todosListos = humanos.length > 0 && humanos.every(j => j.readyCofre);
  if (todosListos) {
    avanzarACountdown(codigo);
  }
}

function avanzarACountdown(codigo) {
  const sala = salas[codigo];
  if (!sala) return;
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

  socket.on('toggleListoCofre', ({ codigo, ready }) => {
    const sala = salas[codigo];
    if (!sala || sala.estado !== 'cofreHabilidad') return;
    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (!jugador || jugador.bot) return;
    jugador.readyCofre = Boolean(ready);
    if (jugador.readyCofre) {
      sala.cofreHabilidad.listos.add(socket.id);
    } else {
      sala.cofreHabilidad.listos.delete(socket.id);
    }
    io.to(codigo).emit('cofreJugadorListo', {
      jugadorId: socket.id,
      listos: Array.from(sala.cofreHabilidad.listos)
    });
    comprobarTodosListosCofre(sala, codigo);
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
    liberarDeEdificio(jugador, sala.partida.mapa, sala.jugadores || []);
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

