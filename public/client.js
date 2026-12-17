const socket = io();

let nombreJugador = '';
let personajeSeleccionado = null;
let salaActual = null;
let soyHost = false;
let modoBots = false;
let botLobbyPlayer = { id: null, nombre: '', ready: false };
let salaEstadoLobby = null;

function guardarDatosSesion() {
  try {
    if (nombreJugador) sessionStorage.setItem('habitaliaNombreJugador', nombreJugador);
    if (salaActual) sessionStorage.setItem('habitaliaSalaActual', salaActual);
    if (socket && socket.id) sessionStorage.setItem('habitaliaJugadorId', socket.id);
  } catch (e) {}
}

socket.on('connect', guardarDatosSesion);
let estadoJuegoActual = {};
let mapaActual = null;
let canvas, ctx, minimapa, mCtx;
let animFrame;
let camara = { x: 0, y: 0 };
let teclas = {};
let mensajeTrampaTemporizador = null;
let efectoActivo = null;
let juegoPausado = false;
let joinTransitionTimer = null;
let joinTransitionInterval = null;
let errorOnlineTimer = null;
let personajeOcupadoTimer = null;
const TODAS_HABILIDADES_DISPONIBLES = [
  { id: 'sprint', nombre: 'Sprint', emoji: '⚡' },
  { id: 'casco', nombre: 'Blindado', emoji: '🛡️' },
  { id: 'iman', nombre: 'Imán', emoji: '🧲' },
  { id: 'plano', nombre: 'Fantasma', emoji: '👻' },
  { id: 'doble', nombre: 'Doble', emoji: '✍️' },
  { id: 'dron', nombre: 'Dron', emoji: '📡' }
];
let ruletaAnimando = false;
let ultimaHabilidadIdConocida = null;
let alertaEfectoTimer = null;
let ruletaFlotanteTimer = null;

function ocultarTodosLosAvisosSuperiores() {
  if (alertaEfectoTimer) {
    clearTimeout(alertaEfectoTimer);
    alertaEfectoTimer = null;
  }
  if (ruletaFlotanteTimer) {
    clearTimeout(ruletaFlotanteTimer);
    ruletaFlotanteTimer = null;
  }
  const alertaEl = document.getElementById('alerta-efecto');
  if (alertaEl) {
    alertaEl.classList.remove('visible');
    alertaEl.style.display = 'none';
  }
  const flotante = document.getElementById('ruleta-flotante');
  if (flotante) {
    flotante.classList.remove('visible');
    flotante.style.display = 'none';
  }
  ruletaAnimando = false;
}

const RESCATE_FANTASMA_MS = 7000;
const COSTE_RESCATE_FANTASMA = 5;
const MAP_SIZE_CLIENTE = 2400;
const HITBOX_JUGADOR_CLIENTE = 24;
let rescateDeadlineLocal = 0;
let rescateJugadorId = null;
let fantasmaActivaAnterior = false;

function hitboxJugadorCliente(x, y) {
  return {
    x: x - HITBOX_JUGADOR_CLIENTE / 2,
    y: y - HITBOX_JUGADOR_CLIENTE / 2,
    w: HITBOX_JUGADOR_CLIENTE,
    h: HITBOX_JUGADOR_CLIENTE
  };
}

function solapaRectCliente(r1, r2) {
  return r1.x < r2.x + r2.w && r1.x + r1.w > r2.x && r1.y < r2.y + r2.h && r1.y + r1.h > r2.y;
}

function estaDentroDeEdificio(jugador, mapa) {
  if (!jugador || !mapa || !Array.isArray(mapa.paredes)) return false;
  const rect = hitboxJugadorCliente(jugador.x, jugador.y);
  return mapa.paredes.some(pared => solapaRectCliente(rect, pared));
}

function puntoLibreJugadorCliente(x, y, mapa) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (x < HITBOX_JUGADOR_CLIENTE / 2 || x > MAP_SIZE_CLIENTE - HITBOX_JUGADOR_CLIENTE / 2) return false;
  if (y < HITBOX_JUGADOR_CLIENTE / 2 || y > MAP_SIZE_CLIENTE - HITBOX_JUGADOR_CLIENTE / 2) return false;
  const rect = hitboxJugadorCliente(x, y);
  return !(mapa.paredes || []).some(pared => solapaRectCliente(rect, pared));
}

function esPosicionLibreDeEntidades(x, y, radioMinimo, listasEntidades) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const margenBorde = Math.min(radioMinimo, 24);
  if (x < margenBorde || x > MAP_SIZE_CLIENTE - margenBorde) return false;
  if (y < margenBorde || y > MAP_SIZE_CLIENTE - margenBorde) return false;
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

function esPosicionLibreRespawnJugadorCliente(x, y, mapa, jugador) {
  if (!esPosicionLibreDeEntidades(x, y, 24, [(mapa && mapa.paredes) || []])) return false;
  const otros = Object.values(estadoJuegoActual || {}).filter(j =>
    j && j !== jugador && (!jugador || j.id !== jugador.id) && Number.isFinite(j.x) && Number.isFinite(j.y)
  );
  if (!esPosicionLibreDeEntidades(x, y, 180, [otros])) return false;
  const objetos = [
    ...((mapa && mapa.cofres) || []),
    ...((mapa && mapa.cofresSorpresa) || []),
    ...((mapa && mapa.contratos) || [])
  ];
  if (!esPosicionLibreDeEntidades(x, y, 65, [objetos])) return false;
  return true;
}

function liberarDeEdificio(jugador, mapa) {
  if (!jugador || !mapa) return;
  const inicioX = Number.isFinite(jugador.x) ? jugador.x : MAP_SIZE_CLIENTE / 2;
  const inicioY = Number.isFinite(jugador.y) ? jugador.y : MAP_SIZE_CLIENTE / 2;

  if (esPosicionLibreRespawnJugadorCliente(inicioX, inicioY, mapa, jugador)) {
    jugador.isTrapped = false;
    jugador.trappedUntil = 0;
    return;
  }

  const paso = 8;
  const radioMax = Math.ceil(Math.hypot(MAP_SIZE_CLIENTE, MAP_SIZE_CLIENTE));
  for (let radio = paso; radio <= radioMax; radio += paso) {
    const pasos = Math.max(12, Math.ceil((2 * Math.PI * radio) / paso));
    const desfase = radio % (2 * paso) === 0 ? Math.PI / pasos : 0;
    for (let i = 0; i < pasos; i++) {
      const angulo = (i / pasos) * Math.PI * 2 + desfase;
      const x = inicioX + Math.cos(angulo) * radio;
      const y = inicioY + Math.sin(angulo) * radio;
      if (esPosicionLibreRespawnJugadorCliente(x, y, mapa, jugador)) {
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
    if (!esPosicionLibreRespawnJugadorCliente(spawn.x, spawn.y, mapa, jugador)) continue;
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

function iniciarRuletaHabilidad(habilidadRealId) {
  ocultarTodosLosAvisosSuperiores();
  ruletaAnimando = true;
  const slotHud = document.getElementById('hud-habilidad-slot');
  const btnHabEl = document.getElementById('btn-habilidad');
  const flotante = document.getElementById('ruleta-flotante');
  const flotanteTrack = document.getElementById('ruleta-flotante-track');

  aplicarEstadoSinHabilidad();

  const items = [];
  for (let i = 0; i < 4; i++) {
    const arr = [...TODAS_HABILIDADES_DISPONIBLES].sort(() => Math.random() - 0.5);
    items.push(...arr);
  }
  const realObj = TODAS_HABILIDADES_DISPONIBLES.find(h => h.id === habilidadRealId) || { id: habilidadRealId, nombre: habilidadRealId, emoji: '✨' };
  items.push(realObj);
  const targetIndex = items.length - 1;

  if (slotHud) {
    slotHud.innerHTML = `<div id="ruleta-hud-track" class="ruleta-track"></div>`;
    const trackHud = document.getElementById('ruleta-hud-track');
    items.forEach(h => {
      const div = document.createElement('div');
      div.className = 'ruleta-item';
      div.innerHTML = `<span>${h.emoji}</span><span>${h.nombre}</span>`;
      trackHud.appendChild(div);
    });

    const itemHeight = 28;
    const finalTranslateY = -targetIndex * itemHeight;
    trackHud.style.transition = 'transform 2s cubic-bezier(0.15, 0.85, 0.15, 1)';
    trackHud.style.transform = `translateY(${finalTranslateY}px)`;
  }

  if (flotante && flotanteTrack) {
    flotanteTrack.innerHTML = '';
    items.forEach(h => {
      const div = document.createElement('div');
      div.className = 'ruleta-flotante-item';
      div.innerHTML = `<span>${h.emoji}</span><span>${h.nombre}</span>`;
      flotanteTrack.appendChild(div);
    });
    flotante.style.display = '';
    flotante.classList.add('visible');
    const floatItemHeight = 38;
    const finalFloatY = -targetIndex * floatItemHeight;
    flotanteTrack.style.transition = 'transform 2s cubic-bezier(0.15, 0.85, 0.15, 1)';
    flotanteTrack.style.transform = `translateY(${finalFloatY}px)`;
  }

  ruletaFlotanteTimer = setTimeout(() => {
    ruletaFlotanteTimer = null;
    ruletaAnimando = false;
    if (flotante) {
      flotante.classList.remove('visible');
      flotante.style.display = 'none';
    }
    if (slotHud) {
      slotHud.classList.add('ruleta-brillo');
      setTimeout(() => slotHud.classList.remove('ruleta-brillo'), 700);
    }
  }, 2000);
}

// Seguimiento del momento en que cada jugador alcanza cada cantidad de contratos (desempate por quien llegó primero)
// id -> { [cantidadContratos]: timestamp }
const tiempoAlcanzadoContratos = {};
// id -> ultima cantidad de contratos vista
const contratosPreviosPorId = {};
const rivalesAvisados15 = new Set();

// Personajes: nombre interno = identificador, rol = cargo que se muestra, avatar único y sin repetir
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

const TRAMPA_NOMBRE = {
  inspeccion: 'Inspección de Trabajo',
  cemento: 'Cemento Fresco',
  multa: 'Multa Urbanística',
  luz: 'Corte de Luz'
};

const views = {
  menu: document.getElementById('view-menu'),
  online: document.getElementById('view-online'),
  joinTransition: document.getElementById('view-join-transition'),
  lobby: document.getElementById('view-lobby'),
  cofreHabilidad: document.getElementById('view-cofre-habilidad'),
  countdown: document.getElementById('view-countdown'),
  game: document.getElementById('view-game'),
  podium: document.getElementById('view-podium')
};

function mostrarView(nombre) {
  Object.values(views).forEach(v => v.classList.remove('active'));
  if (views[nombre]) views[nombre].classList.add('active');
}

function aplicarEstadoSinHabilidad() {
  const hudHab = document.getElementById('hud-habilidad');
  const btnHabEl = document.getElementById('btn-habilidad');
  if (hudHab) {
    hudHab.textContent = 'Sin habilidad';
    hudHab.classList.add('habilidad-apagada');
    hudHab.style.color = '#64748B';
  }
  if (btnHabEl) {
    btnHabEl.textContent = 'USAR [T]';
    btnHabEl.disabled = true;
    btnHabEl.className = 'btn-habilidad';
    btnHabEl.style.cssText = 'background-color: #F1F5F9 !important; color: #94A3B8 !important; border-color: #CBD5E1 !important; box-shadow: none !important; opacity: 1 !important; filter: none !important; cursor: not-allowed !important; pointer-events: auto !important;';
  }
}

function resetEstadoClienteSala() {
  salaActual = null; soyHost = false; modoBots = false;
  botLobbyPlayer = { id: null, nombre: '', ready: false };
  salaEstadoLobby = null;
  personajeSeleccionado = null; estadoJuegoActual = {}; mapaActual = null;
  pendingJoin = null; ruletaAnimando = false; ultimaHabilidadIdConocida = null;
  rescateDeadlineLocal = 0; rescateJugadorId = null; fantasmaActivaAnterior = false;
  ocultarModalRescate();
  try {
    sessionStorage.removeItem('habitaliaSalaActual');
    sessionStorage.removeItem('habitaliaJugadorId');
  } catch (e) {}
  
  const slotHud = document.getElementById('hud-habilidad-slot');
  if (slotHud) slotHud.innerHTML = '<span id="hud-habilidad" class="hud-valor habilidad-apagada">Sin habilidad</span>';
  aplicarEstadoSinHabilidad();
  const btnHabEl = document.getElementById('btn-habilidad');
  if (btnHabEl) btnHabEl.style.display = '';
  const slotWrapEl = document.getElementById('hud-habilidad-slot-wrap');
  if (slotWrapEl) slotWrapEl.classList.remove('hud-habilidad-gastada');

  const flotante = document.getElementById('ruleta-flotante');
  if (flotante) flotante.classList.remove('visible');

  const slotCofre = document.getElementById('cofre-ruleta-slot');
  if (slotCofre) slotCofre.classList.remove('visible');
  const trackCofre = document.getElementById('cofre-ruleta-track');
  if (trackCofre) { trackCofre.innerHTML = ''; trackCofre.style.transform = 'translateY(0px)'; }
  const estadoCofreTxt = document.getElementById('cofre-estado-texto');
  if (estadoCofreTxt) estadoCofreTxt.textContent = 'Listo para abrir';
  const btnAbrirCofre = document.getElementById('btn-abrir-cofre');
  if (btnAbrirCofre) {
    btnAbrirCofre.style.display = 'inline-block';
    btnAbrirCofre.disabled = false;
    btnAbrirCofre.textContent = 'ABRIR COFRE';
  }
  const otorgadaEl = document.getElementById('cofre-habilidad-otorgada');
  if (otorgadaEl) { otorgadaEl.textContent = ''; otorgadaEl.classList.remove('visible'); }

  actualizarEstadoBotonListo();
  const codigoDisplay = document.getElementById('display-codigo-sala');
  if (codigoDisplay) codigoDisplay.textContent = '';
  const grid = document.getElementById('jugadores-grid');
  if (grid) grid.innerHTML = '';
  window.estadoJugadoresLobby = [];
  ocultarErrorOnline();
  limpiarJoinTransition();
}

function mostrarErrorOnline(msg) {
  const el = document.getElementById('mensaje-error-online');
  const input = document.getElementById('input-codigo-sala');
  if (!el) return;
  el.textContent = msg;
  el.style.display = 'block';
  el.classList.remove('shake'); input && input.classList.remove('shake');
  void el.offsetWidth; // restart animation
  el.classList.add('shake'); input && input.classList.add('shake');
  clearTimeout(errorOnlineTimer);
  errorOnlineTimer = setTimeout(() => ocultarErrorOnline(), 4000);
}
function ocultarErrorOnline() {
  const el = document.getElementById('mensaje-error-online');
  if (el) { el.style.display = 'none'; el.textContent = ''; el.classList.remove('shake'); }
  document.getElementById('input-codigo-sala')?.classList.remove('shake');
  clearTimeout(errorOnlineTimer);
}

function limpiarJoinTransition() {
  clearInterval(joinTransitionInterval); clearTimeout(joinTransitionTimer);
  joinTransitionInterval = null; joinTransitionTimer = null;
}

function finalizarUnionSala() {
  limpiarJoinTransition();
  if (views.joinTransition.classList.contains('active')) {
    mostrarView('lobby');
  }
  renderizarCarruselLobby();
  const codigoDisplay = document.getElementById('display-codigo-sala');
  if (codigoDisplay && salaActual) codigoDisplay.textContent = salaActual;
  if (pendingJoin) {
    const data = pendingJoin; pendingJoin = null;
    aplicarSalaUnida(data);
  }
}

function iniciarTransicionUnion(codigo) {
  limpiarJoinTransition();
  mostrarView('joinTransition');
  const codeEl = document.getElementById('join-transition-code');
  const countEl = document.getElementById('join-transition-count');
  const bar = document.getElementById('join-transition-bar');
  if (codeEl) codeEl.textContent = `Sala: ${codigo}`;
  let n = 3;
  if (countEl) { countEl.textContent = n; countEl.classList.remove('pop'); }
  if (bar) { bar.style.transition = 'none'; bar.style.width = '0%'; setTimeout(() => { bar.style.transition = 'width 1s linear'; bar.style.width = '33.34%'; }, 30); }
  joinTransitionInterval = setInterval(() => {
    n--;
    if (countEl) { countEl.textContent = n; countEl.classList.remove('pop'); void countEl.offsetWidth; countEl.classList.add('pop'); }
    if (bar) bar.style.width = `${((3 - n) / 3) * 100}%`;
    if (n <= 0) { clearInterval(joinTransitionInterval); joinTransitionInterval = null; }
  }, 1000);
  joinTransitionTimer = setTimeout(() => {
    finalizarUnionSala();
  }, 3000);
}

// SISTEMA DE AUDIO: se desbloquea con el primer clic en cualquier parte de la pantalla
let volumenActivado = sessionStorage.getItem('habitaliaVolumen') !== '0';
let audioDesbloqueado = false;
let audioCtx = null;
let musicInterval = null;

function iniciarMusicaFondo() {
  if (musicInterval) return;
  const notas = [220, 246.94, 277.18, 329.63, 369.99, 440, 493.88, 554.37];
  let index = 0;
  musicInterval = setInterval(() => {
    if (!volumenActivado || !audioDesbloqueado) return;
    try {
      if (!audioCtx && typeof window.AudioContext !== 'undefined') {
        audioCtx = window.__habitaliaAudioContext || new window.AudioContext();
      }
      if (!audioCtx) return;
      if (audioCtx.state === 'suspended') audioCtx.resume();

      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notas[index % notas.length], audioCtx.currentTime);
      index++;

      gain.gain.setValueAtTime(0.025, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.35);

      osc.connect(gain);
      gain.connect(audioCtx.destination);

      osc.start();
      osc.stop(audioCtx.currentTime + 0.4);
    } catch (e) {}
  }, 450);
}

function agregarNotificacion(texto) {
  const contenedor = document.getElementById('notificaciones');
  if (!contenedor) return;
  const item = document.createElement('div');
  item.className = 'notificacion';
  item.textContent = texto;
  contenedor.appendChild(item);
  while (contenedor.children.length > 3) {
    contenedor.removeChild(contenedor.firstChild);
  }
  setTimeout(() => {
    item.classList.add('salida');
    setTimeout(() => item.remove(), 300);
  }, 2500);
}

function mostrarAlertaEfecto(texto, dur = 3000) {
  ocultarTodosLosAvisosSuperiores();
  const el = document.getElementById('alerta-efecto');
  if (!el) return;
  el.textContent = texto;
  el.style.display = '';
  el.classList.add('visible');
  alertaEfectoTimer = setTimeout(() => {
    alertaEfectoTimer = null;
    el.classList.remove('visible');
    el.style.display = 'none';
  }, dur);
}

function actualizarIconoVolumen() {
  const btnVol = document.getElementById('btn-volumen');
  if (btnVol) {
    btnVol.textContent = volumenActivado ? '🔊' : '🔇';
    btnVol.title = volumenActivado ? 'Desactivar sonido' : 'Activar sonido';
  }
}

function desbloquearAudio() {
  if (audioDesbloqueado) return;
  audioDesbloqueado = true;
  if (typeof window.AudioContext !== 'undefined' && window.__habitaliaAudioContext === undefined) {
    window.__habitaliaAudioContext = new window.AudioContext();
  }
  iniciarMusicaFondo();
}

document.addEventListener('click', desbloquearAudio);

const btnVolumen = document.getElementById('btn-volumen');
if (btnVolumen) {
  btnVolumen.addEventListener('click', (e) => {
    e.stopPropagation();
    desbloquearAudio();
    volumenActivado = !volumenActivado;
    sessionStorage.setItem('habitaliaVolumen', volumenActivado ? '1' : '0');
    actualizarIconoVolumen();
  });
}
actualizarIconoVolumen();

const modalReglas = document.getElementById('modalReglas');
const btnReglas = document.getElementById('btn-reglas');

function toggleReglas(mostrar) {
  if (!modalReglas) return;
  const abrir = typeof mostrar === 'boolean' ? mostrar : !modalReglas.classList.contains('visible');
  modalReglas.classList.toggle('visible', abrir);
  modalReglas.setAttribute('aria-hidden', abrir ? 'false' : 'true');
  if (btnReglas) btnReglas.setAttribute('aria-expanded', abrir ? 'true' : 'false');
}

if (btnReglas) {
  btnReglas.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleReglas();
  });
}
if (modalReglas) {
  modalReglas.addEventListener('click', (e) => {
    if (e.target === modalReglas) toggleReglas(false);
  });
}
document.getElementById('btn-cerrar-reglas')?.addEventListener('click', () => toggleReglas(false));
document.getElementById('btn-cerrar-reglas-pie')?.addEventListener('click', () => toggleReglas(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalReglas && modalReglas.classList.contains('visible')) toggleReglas(false);
});

// VISTA 1: MENÚ
const inputNombre = document.getElementById('input-nombre');
const btnJugarOnline = document.getElementById('btn-jugar-online');
const btnJugarBots = document.getElementById('btn-jugar-bots');
const nombreError = document.getElementById('nombre-error');

function mostrarErrorNombre() {
  if (nombreError) nombreError.style.display = 'block';
  if (inputNombre) {
    inputNombre.classList.add('input-error', 'shake');
    setTimeout(() => inputNombre.classList.remove('shake'), 350);
    inputNombre.focus();
  }
}
function ocultarErrorNombre() {
  if (nombreError) nombreError.style.display = 'none';
  if (inputNombre) inputNombre.classList.remove('input-error', 'shake');
}
if (inputNombre) {
  inputNombre.addEventListener('input', () => {
    if (inputNombre.value.trim()) ocultarErrorNombre();
  });
}

btnJugarOnline.addEventListener('click', () => {
  const nombre = inputNombre.value.trim();
  if (!nombre) { mostrarErrorNombre(); return; }
  ocultarErrorNombre();
  nombreJugador = nombre;
  guardarDatosSesion();
  resetEstadoClienteSala();
  if (inputCodigo) inputCodigo.value = '';
  ocultarErrorOnline();
  mostrarView('online');
});

btnJugarBots.addEventListener('click', () => {
  const nombre = inputNombre.value.trim();
  if (!nombre) { mostrarErrorNombre(); return; }
  ocultarErrorNombre();
  nombreJugador = nombre;
  guardarDatosSesion();
  resetEstadoClienteSala();
  modoBots = true;
  socket.emit('crearSala', { nombre: nombreJugador, max: 10, dificultad: selectDificultadLobby?.value || 'medio', modoBots: true });
});

// VISTA 2: ONLINE
const selectMax = document.getElementById('select-max-jugadores');
const btnCrearSala = document.getElementById('btn-crear-sala');
const btnUnirseSala = document.getElementById('btn-unirse-sala');
const inputCodigo = document.getElementById('input-codigo-sala');

btnCrearSala.onclick = () => {
  const max = selectMax.value;
  modoBots = false;
  socket.emit('crearSala', { nombre: nombreJugador, max, modoBots: false });
};

inputCodigo.addEventListener('input', () => ocultarErrorOnline());

// Selector visual de límite de jugadores (mantiene sincronizado el input oculto #select-max-jugadores)
const btnsJugadores = document.querySelectorAll('.btn-jugadores');
const inputMaxJugadores = document.getElementById('select-max-jugadores');
if (btnsJugadores.length && inputMaxJugadores) {
  btnsJugadores.forEach(b => {
    b.addEventListener('click', () => {
      btnsJugadores.forEach(x => {
        x.classList.remove('activo'); x.setAttribute('aria-pressed', 'false');
      });
      b.classList.add('activo'); b.setAttribute('aria-pressed', 'true');
      inputMaxJugadores.value = b.dataset.valor;
    });
  });
}

btnUnirseSala.onclick = () => {
  const codigo = inputCodigo.value.trim().toUpperCase();
  if (!codigo) { mostrarErrorOnline('⚠️ Introduce un código de sala'); return; }
  ocultarErrorOnline();
  socket.emit('unirseSala', { nombre: nombreJugador, codigo });
};

socket.on('salaCreada', ({ codigo, jugador, modoBots: esBots }) => {
  salaActual = codigo;
  guardarDatosSesion();
  soyHost = true;
  modoBots = !!esBots;
  personajeSeleccionado = jugador.personaje ? PERSONAJES.find(p => p.nombre === jugador.personaje) : null;
  indiceCarruselLobby = personajeSeleccionado ? Math.max(0, PERSONAJES.findIndex(p => p.nombre === personajeSeleccionado.nombre)) : 0;
  renderizarCarruselLobby();
  mostrarView('lobby');
});

function aplicarSalaUnida({ codigo, jugador }) {
  salaActual = codigo;
  guardarDatosSesion();
  soyHost = false;
  modoBots = false;
  personajeSeleccionado = jugador.personaje ? PERSONAJES.find(p => p.nombre === jugador.personaje) : null;
  const codigoDisplay = document.getElementById('display-codigo-sala');
  if (codigoDisplay) codigoDisplay.textContent = codigo;
  renderizarCarruselLobby();
  mostrarView('lobby');
}

socket.on('salaEncontrada', ({ codigo }) => {
  iniciarTransicionUnion(codigo);
});

socket.on('salaUnida', (data) => {
  if (views.joinTransition.classList.contains('active')) {
    pendingJoin = data;
    if (!joinTransitionTimer && !joinTransitionInterval) {
      const d = pendingJoin; pendingJoin = null;
      aplicarSalaUnida(d);
    }
  } else {
    aplicarSalaUnida(data);
  }
});

socket.on('errorSala', (msg) => {
  limpiarJoinTransition();
  pendingJoin = null;
  if (views.joinTransition.classList.contains('active')) mostrarView('online');
  mostrarErrorOnline(msg || '⚠️ Código incorrecto: no existe ninguna sala con ese código');
});

socket.on('errorInicioPartida', (msg) => {
  const el = asegurarAvisoMinJugadoresOnline();
  if (el) {
    el.textContent = msg || '👥 Se necesitan al menos 2 jugadores reales en la sala para iniciar la partida';
    el.style.display = 'block';
  }
});

// VISTA 3: LOBBY
let indiceCarruselLobby = 0;
const trackLobby = document.getElementById('carousel-lobby-track');
const selectDificultadLobby = document.getElementById('select-dificultad-lobby');

const btnsDificultad = document.querySelectorAll('.btn-dificultad');
const inputDificultadLobby = document.getElementById('select-dificultad-lobby');
if (btnsDificultad.length && inputDificultadLobby) {
  btnsDificultad.forEach(b => {
    b.addEventListener('click', () => {
      btnsDificultad.forEach(x => {
        x.classList.remove('activo'); x.setAttribute('aria-pressed', 'false');
      });
      b.classList.add('activo'); b.setAttribute('aria-pressed', 'true');
      inputDificultadLobby.value = b.dataset.valor;
      if (salaActual) socket.emit('elegirDificultad', { codigo: salaActual, dificultad: b.dataset.valor });
    });
  });
}

function scrollCarruselLobby(delta) {
  const track = document.getElementById('carousel-lobby-track');
  if (!track) return;
  track.scrollTo({ left: track.scrollLeft + delta, behavior: 'smooth' });
}

function mostrarPanelDificultadLobby() {
  const panel = document.getElementById('lobby-dificultad');
  const codigoBox = document.querySelector('.codigo-sala-display');
  if (panel) panel.style.display = modoBots ? 'block' : 'none';
  if (codigoBox) codigoBox.style.display = modoBots ? 'none' : 'flex';
}

function actualizarTarjetaLocalLobby() {
  const grid = document.getElementById('jugadores-grid');
  if (!grid) return;
  const cards = grid.querySelectorAll('.jugador-card');
  const isReady = obtenerIsReadyLobby(salaEstadoLobby);
  cards.forEach(card => {
    const nombreEl = card.querySelector('.nombre-jugador');
    const esLocal = card.dataset.jugadorId
      ? card.dataset.jugadorId === socket.id
      : (nombreEl && nombreEl.textContent.trim() === nombreJugador);
    if (esLocal) {
      const av = card.querySelector('.avatar-jugador');
      const rolEl = card.querySelector('.personaje-jugador');
      const estadoEl = card.querySelector('.estado-listado');
      const ocupado = personajeSeleccionado && personajeEstaOcupado(personajeSeleccionado.nombre);
      if (!personajeSeleccionado) {
        if (av) av.textContent = '❓';
        if (rolEl) { rolEl.textContent = 'Sin personaje elegido'; rolEl.style.color = ''; rolEl.style.fontWeight = ''; }
        if (estadoEl) { estadoEl.textContent = '❌ Esperando'; estadoEl.className = 'estado-listado no-listado'; }
      } else if (ocupado) {
        if (av) av.textContent = '🚫';
        if (rolEl) { rolEl.textContent = '—'; rolEl.style.color = ''; rolEl.style.fontWeight = ''; }
        if (estadoEl) { estadoEl.textContent = '🚫 Personaje ocupado'; estadoEl.className = 'estado-listado no-listado'; estadoEl.style.color = '#c0392b'; }
      } else {
        if (av) av.textContent = personajeSeleccionado.avatar;
        if (rolEl) { rolEl.textContent = personajeSeleccionado.rol; rolEl.style.color = ''; rolEl.style.fontWeight = ''; }
        if (estadoEl) {
          estadoEl.textContent = isReady ? '✅ Listo' : '❌ Esperando';
          estadoEl.className = `estado-listado ${isReady ? 'listo' : 'no-listado'}`;
          estadoEl.style.color = '';
        }
      }
    }
  });
}
function renderizarCarruselLobby() {
  trackLobby.innerHTML = '';
  mostrarPanelDificultadLobby();
  const tieneSeleccion = !!personajeSeleccionado;
  PERSONAJES.forEach((p, i) => {
    const ocupado = window.estadoJugadoresLobby && window.estadoJugadoresLobby.some(j => j.personaje === p.nombre && j.id !== socket.id);
    const esSeleccionado = tieneSeleccion && i === indiceCarruselLobby;
    const card = document.createElement('div');
    card.className = `personaje-card ${esSeleccionado ? 'selected' : ''} ${ocupado ? 'locked' : ''}`;
    card.innerHTML = `
      <span class="avatar-badge">${p.avatar}</span>
      <div class="nombre-personaje">${p.rol}</div>
      <div class="color-chip" style="background:${p.color}"></div>
      ${ocupado ? '<div style="color:#c0392b;font-size:0.75rem;margin-top:0.25rem">Ocupado</div>' : ''}
    `;
    if (!ocupado) card.onclick = () => {
      personajeSeleccionadoAnterior = personajeSeleccionado;
      indiceCarruselLobby = i;
      personajeSeleccionado = p;
      desmarcarListoSiCambiaPersonaje();
      renderizarCarruselLobby();
      actualizarTarjetaLocalLobby();
      actualizarEstadoBotonListo();
      setTimeout(() => {
        const track = document.getElementById('carousel-lobby-track');
        const el = track ? track.children[indiceCarruselLobby] : null;
        if (el) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }, 0);
      if (salaActual) socket.emit('elegirPersonaje', { codigo: salaActual, nombrePersonaje: p.nombre });
    };
    trackLobby.appendChild(card);
  });
  actualizarTarjetaLocalLobby();
  actualizarEstadoBotonListo();
}

window.estadoJugadoresLobby = [];

function asegurarAvisoMinJugadoresOnline() {
  let el = document.getElementById('aviso-min-jugadores-online');
  if (!el) {
    el = document.createElement('div');
    el.id = 'aviso-min-jugadores-online';
    const row = document.querySelector('.lobby-actions-row');
    if (row) {
      el.style.gridColumn = '1 / -1';
      el.style.textAlign = 'center';
      el.style.marginTop = '0.5rem';
      row.appendChild(el);
    }
  }
  return el;
}

function actualizarAvisoMinJugadoresOnline(sala) {
  const el = asegurarAvisoMinJugadoresOnline();
  if (!sala || sala.modoBots) {
    if (el) el.style.display = 'none';
    return;
  }
  const humanos = (sala ? sala.jugadores : []).filter(j => !j.bot);
  if (humanos.length < 2) {
    if (el) {
      el.textContent = '👥 Se necesitan al menos 2 jugadores reales en la sala para iniciar la partida';
      el.style.display = 'block';
    }
  } else if (el) {
    el.style.display = 'none';
  }
}

socket.on('actualizarLobby', (sala) => {
  salaEstadoLobby = sala;
  window.estadoJugadoresLobby = sala.jugadores;
  modoBots = !!sala.modoBots;
  mostrarPanelDificultadLobby();

  const jugadores = sala.jugadores || [];
  const yo = jugadores.find(j => j.id === socket.id);
  if (modoBots) {
    const yoBots = yo || jugadores.find(j => !j.bot && j.nombre === nombreJugador);
    if (yoBots) {
      botLobbyPlayer = {
        ...botLobbyPlayer,
        ...yoBots,
        ready: Boolean(yoBots.ready)
      };
    }
  }
  if (yo) {
    personajeSeleccionado = yo.personaje ? PERSONAJES.find(p => p.nombre === yo.personaje) : null;
    indiceCarruselLobby = personajeSeleccionado ? Math.max(0, PERSONAJES.findIndex(p => p.nombre === personajeSeleccionado.nombre)) : 0;
  }

  const isReady = obtenerIsReadyLobby(sala);
  const grid = document.getElementById('jugadores-grid');
  grid.innerHTML = '';
  const codigoDisplay = document.getElementById('display-codigo-sala');
  const codigoBox = document.querySelector('.codigo-sala-display');
  if (codigoDisplay) codigoDisplay.textContent = sala.codigo || '';
  if (codigoBox) codigoBox.style.display = modoBots ? 'none' : 'flex';
  jugadores.forEach(j => {
    const card = document.createElement('div');
    card.className = `jugador-card ${j.host ? 'host' : ''}`;
    card.dataset.jugadorId = j.id;
    const esLocal = j.id === socket.id;
    const listoJugador = esLocal ? isReady : Boolean(j.ready);
    const estado = listoJugador ? 'listo' : 'no-listado';
    const icono = listoJugador ? '✅' : '❌';
    card.innerHTML = `
      <span class="avatar-jugador">${j.avatar || '❓'}</span>
      <div class="nombre-jugador">${j.nombre}</div>
      <div class="personaje-jugador">${j.rol || 'Sin personaje elegido'}</div>
      <div class="estado-listado ${estado}">${icono} ${listoJugador ? 'Listo' : 'Esperando'}</div>
    `;
    grid.appendChild(card);
  });
  actualizarEstadoBotonListo(sala);
  actualizarBotonIniciarLobby(sala);
  actualizarAvisoMinJugadoresOnline(sala);
});

document.getElementById('carousel-lobby-prev').onclick = () => {
  let nuevoIndice;
  if (!personajeSeleccionado) {
    nuevoIndice = PERSONAJES.length - 1;
  } else {
    nuevoIndice = (indiceCarruselLobby - 1 + PERSONAJES.length) % PERSONAJES.length;
  }
  const nuevoPersonaje = PERSONAJES[nuevoIndice];
  personajeSeleccionadoAnterior = personajeSeleccionado;
  indiceCarruselLobby = nuevoIndice;
  personajeSeleccionado = nuevoPersonaje;
  desmarcarListoSiCambiaPersonaje();
  renderizarCarruselLobby();
  actualizarTarjetaLocalLobby();
  actualizarEstadoBotonListo();
  setTimeout(() => {
    const track = document.getElementById('carousel-lobby-track');
    const el = track ? track.children[indiceCarruselLobby] : null;
    if (el) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, 0);
  if (salaActual && !personajeEstaOcupado(nuevoPersonaje.nombre)) socket.emit('elegirPersonaje', { codigo: salaActual, nombrePersonaje: nuevoPersonaje.nombre });
};
document.getElementById('carousel-lobby-next').onclick = () => {
  let nuevoIndice;
  if (!personajeSeleccionado) {
    nuevoIndice = 0;
  } else {
    nuevoIndice = (indiceCarruselLobby + 1) % PERSONAJES.length;
  }
  const nuevoPersonaje = PERSONAJES[nuevoIndice];
  personajeSeleccionadoAnterior = personajeSeleccionado;
  indiceCarruselLobby = nuevoIndice;
  personajeSeleccionado = nuevoPersonaje;
  desmarcarListoSiCambiaPersonaje();
  renderizarCarruselLobby();
  actualizarTarjetaLocalLobby();
  actualizarEstadoBotonListo();
  setTimeout(() => {
    const track = document.getElementById('carousel-lobby-track');
    const el = track ? track.children[indiceCarruselLobby] : null;
    if (el) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, 0);
  if (salaActual && !personajeEstaOcupado(nuevoPersonaje.nombre)) socket.emit('elegirPersonaje', { codigo: salaActual, nombrePersonaje: nuevoPersonaje.nombre });
};

const btnListo = document.getElementById('btn-listo-lobby');
let personajeSeleccionadoAnterior = null;

function personajeEstaOcupado(nombre) {
  if (!nombre) return false;
  return window.estadoJugadoresLobby && window.estadoJugadoresLobby.some(j => j.personaje === nombre && j.id !== socket.id);
}

function obtenerIsReadyLobby(sala) {
  if (modoBots) return Boolean(botLobbyPlayer && botLobbyPlayer.ready);
  const jugadores = (sala && sala.jugadores) || [];
  const yo = jugadores.find(j => j.id === socket.id);
  return Boolean(yo?.ready);
}

function actualizarBotonIniciarLobby(sala) {
  const btnIniciar = document.getElementById('btn-iniciar-partida-host');
  if (!btnIniciar) return;
  const salaActualLobby = sala || salaEstadoLobby;
  if (!salaActualLobby) {
    btnIniciar.disabled = true;
    return;
  }
  const isReady = obtenerIsReadyLobby(salaActualLobby);
  if (salaActualLobby.modoBots) {
    btnIniciar.disabled = !soyHost || !isReady;
    return;
  }
  const humanos = (salaActualLobby.jugadores || []).filter(j => !j.bot);
  const todosListos = humanos.length >= 2 && humanos.every(j => Boolean(j.ready));
  btnIniciar.disabled = !soyHost || humanos.length < 2 || !todosListos || !isReady;
}

function actualizarEstadoBotonListo(sala) {
  const btn = document.getElementById('btn-listo-lobby');
  const elAviso = document.getElementById('toast-personaje-ocupado');
  const isReady = obtenerIsReadyLobby(sala !== undefined ? sala : salaEstadoLobby);
  const sinPersonaje = !personajeSeleccionado;
  const ocupado = personajeSeleccionado && personajeEstaOcupado(personajeSeleccionado.nombre);
  if (btn) {
    btn.textContent = isReady ? '❌ NO LISTO' : '✅ LISTO';
    btn.className = `btn ${isReady ? 'btn-outline' : 'btn-primary'} lobby-action-btn`;
    const bloqueado = sinPersonaje || ocupado;
    btn.disabled = bloqueado;
    btn.classList.toggle('btn-disabled-ocupado', !!bloqueado);
  }
  if (elAviso) {
    if (ocupado) {
      elAviso.textContent = '⚠️ Este personaje ya está elegido por otro jugador. Selecciona uno libre para continuar';
      elAviso.style.display = 'flex';
      elAviso.classList.remove('salida');
    } else {
      elAviso.style.display = 'none';
      elAviso.classList.add('salida');
    }
  }
}

function aplicarReadyLocalLobby(ready) {
  const valor = Boolean(ready);
  if (modoBots) botLobbyPlayer.ready = valor;
  if (salaEstadoLobby && Array.isArray(salaEstadoLobby.jugadores)) {
    const yo = salaEstadoLobby.jugadores.find(j => j.id === socket.id);
    if (yo) yo.ready = valor;
  }
  if (Array.isArray(window.estadoJugadoresLobby)) {
    const yo = window.estadoJugadoresLobby.find(j => j.id === socket.id);
    if (yo) yo.ready = valor;
  }
  actualizarEstadoBotonListo(salaEstadoLobby);
  actualizarBotonIniciarLobby(salaEstadoLobby);
  actualizarTarjetaLocalLobby();
}

function desmarcarListoSiCambiaPersonaje() {
  const isReady = obtenerIsReadyLobby(salaEstadoLobby);
  if (!isReady) return;
  if (modoBots) {
    botLobbyPlayer.ready = false;
    aplicarReadyLocalLobby(false);
  }
  if (salaActual) socket.emit('toggleListo', { codigo: salaActual, ready: false });
}

btnListo.onclick = () => {
  const isReady = obtenerIsReadyLobby(salaEstadoLobby);
  if (modoBots) {
    botLobbyPlayer.ready = !isReady;
    aplicarReadyLocalLobby(botLobbyPlayer.ready);
    if (salaActual) socket.emit('toggleListo', { codigo: salaActual, ready: botLobbyPlayer.ready });
  } else if (salaActual) {
    socket.emit('toggleListo', { codigo: salaActual, ready: !isReady });
  }
};

const btnIniciarHost = document.getElementById('btn-iniciar-partida-host');
btnIniciarHost.onclick = () => {
  socket.emit('iniciarPartida', { codigo: salaActual, dificultad: modoBots ? (selectDificultadLobby?.value || 'medio') : undefined });
};

document.getElementById('btn-abandonar-lobby').onclick = () => {
  socket.emit('volverMenu');
  resetEstadoClienteSala();
  if (inputCodigo) inputCodigo.value = '';
  ocultarErrorOnline();
  mostrarView('menu');
};

document.getElementById('btn-copiar-codigo').onclick = () => {
  const codigo = document.getElementById('display-codigo-sala').textContent;
  navigator.clipboard.writeText(codigo);
  const btn = document.getElementById('btn-copiar-codigo');
  const originalTexto = btn.textContent;
  const originalBg = btn.style.background;
  const originalColor = btn.style.color;
  btn.textContent = '✅ ¡Copiado!';
  btn.style.background = '#16A34A';
  btn.style.color = '#FFFFFF';
  setTimeout(() => {
    btn.textContent = originalTexto;
    btn.style.background = originalBg;
    btn.style.color = originalColor;
  }, 2000);
};

document.getElementById('btn-back-menu-online').onclick = () => { resetEstadoClienteSala(); mostrarView('menu'); };

// VISTA 4: COFRE DE HABILIDAD
let cofreAbiertoLocal = false;
let cofreListoLocal = false;
let cofreJugadoresLista = [];
let cofreAbiertosIds = [];
let cofreListosIds = [];

socket.on('mostrarCofreHabilidad', ({ codigo, jugadores }) => {
  cofreAbiertoLocal = false;
  cofreListoLocal = false;
  cofreJugadoresLista = jugadores;
  cofreAbiertosIds = [];
  cofreListosIds = [];
  mostrarView('cofreHabilidad');
  const btnAbrir = document.getElementById('btn-abrir-cofre');
  const btnListo = document.getElementById('btn-listo-cofre');
  const estadoTxt = document.getElementById('cofre-estado-texto');
  const otorgadaEl = document.getElementById('cofre-habilidad-otorgada');
  const slotCofre = document.getElementById('cofre-ruleta-slot');
  const trackCofre = document.getElementById('cofre-ruleta-track');
  if (slotCofre) slotCofre.classList.remove('visible');
  if (trackCofre) { trackCofre.innerHTML = ''; trackCofre.style.transform = 'translateY(0px)'; }
  if (btnAbrir) { btnAbrir.disabled = false; btnAbrir.style.display = 'inline-block'; btnAbrir.textContent = 'ABRIR COFRE'; }
  if (btnListo) { btnListo.style.display = 'none'; btnListo.disabled = false; btnListo.textContent = 'LISTO'; btnListo.style.background = '#16a34a'; btnListo.style.borderColor = '#16a34a'; }
  if (estadoTxt) estadoTxt.textContent = 'Listo para abrir';
  if (otorgadaEl) { otorgadaEl.textContent = ''; otorgadaEl.classList.remove('visible'); }

  clearInterval(window.__cofreTimer);
  renderizarListaCofreJugadores(cofreJugadoresLista, cofreAbiertosIds, cofreListosIds);
});

function renderizarListaCofreJugadores(jugadores, abiertosIds, listosIds) {
  const lista = document.getElementById('cofre-lista-jugadores');
  if (!lista) return;
  lista.innerHTML = '';
  jugadores.forEach(j => {
    const abierto = abiertosIds.includes(j.id);
    const listo = listosIds.includes(j.id);
    const div = document.createElement('div');
    div.className = 'cofre-jugador-item';
    let estadoHTML;
    if (listo) {
      estadoHTML = `<span style="margin-left:auto" class="abierto-ok">✅ Listo</span>`;
    } else if (abierto && j.habilidad) {
      estadoHTML = `<span style="margin-left:auto" class="abierto-ok">📦 Abierto (${j.habilidad.emoji} ${j.habilidad.nombre})</span>`;
    } else if (abierto) {
      estadoHTML = `<span style="margin-left:auto" class="abierto-ok">📦 Abierto</span>`;
    } else {
      estadoHTML = `<span style="margin-left:auto" class="abierto-pendiente">⏳ Esperando</span>`;
    }
    div.innerHTML = `<span>${j.nombre}</span> ${estadoHTML}`;
    lista.appendChild(div);
  });
}

document.getElementById('btn-abrir-cofre')?.addEventListener('click', () => {
  if (cofreAbiertoLocal) return;
  cofreAbiertoLocal = true;
  const btn = document.getElementById('btn-abrir-cofre');
  if (btn) {
    btn.style.display = 'none';
  }
  const estadoTxt = document.getElementById('cofre-estado-texto');
  if (estadoTxt) estadoTxt.textContent = 'Abriendo cofre...';
  socket.emit('abrirCofreHabilidad', { codigo: salaActual });
});

document.getElementById('btn-listo-cofre')?.addEventListener('click', () => {
  if (cofreListoLocal) return;
  cofreListoLocal = true;
  const btn = document.getElementById('btn-listo-cofre');
  if (btn) {
    btn.textContent = '✅ LISTO (Esperando...)';
    btn.disabled = true;
    btn.style.background = '#059669';
  }
  cofreListosIds.push(socket.id);
  renderizarListaCofreJugadores(cofreJugadoresLista, cofreAbiertosIds, cofreListosIds);
  socket.emit('cofreListo', { codigo: salaActual });
});

function iniciarRuletaCofreHabilidad(habilidadRealId, onTerminado) {
  const slotCofre = document.getElementById('cofre-ruleta-slot');
  const trackCofre = document.getElementById('cofre-ruleta-track');
  const estadoTxt = document.getElementById('cofre-estado-texto');
  if (estadoTxt) estadoTxt.textContent = '¡Girando ruleta de habilidad!';
  if (slotCofre) slotCofre.classList.add('visible');

  const items = [];
  for (let i = 0; i < 5; i++) {
    const arr = [...TODAS_HABILIDADES_DISPONIBLES].sort(() => Math.random() - 0.5);
    items.push(...arr);
  }
  const realObj = normalizarHabilidadCofre(habilidadRealId);
  items.push(realObj);
  const targetIndex = items.length - 1;

  if (trackCofre) {
    trackCofre.innerHTML = '';
    items.forEach(h => {
      const div = document.createElement('div');
      div.className = 'cofre-ruleta-item';
      div.innerHTML = `<span>${h.emoji}</span><span>${h.nombre}</span>`;
      trackCofre.appendChild(div);
    });

    const itemHeight = 64;
    const finalY = -targetIndex * itemHeight;
    trackCofre.style.transition = 'none';
    trackCofre.style.transform = 'translateY(0px)';
    void trackCofre.offsetWidth;
    trackCofre.style.transition = 'transform 2.2s cubic-bezier(0.12, 0.85, 0.12, 1)';
    trackCofre.style.transform = `translateY(${finalY}px)`;
  }

  setTimeout(() => {
    if (slotCofre) {
      slotCofre.classList.add('cofre-ruleta-brillo');
      setTimeout(() => slotCofre.classList.remove('cofre-ruleta-brillo'), 800);
    }
    if (typeof onTerminado === 'function') onTerminado();
  }, 2200);
}



function formatearHabilidad(hab) {
  if (typeof hab === 'object' && hab !== null) {
    return {
      nombre: hab.nombre || hab.name || '',
      emoji: hab.emoji || hab.icon || '✨',
      desc: hab.desc || hab.descripcion || ''
    };
  }
  return { nombre: String(hab || ''), emoji: '✨', desc: '' };
}

function formatearTextoCofreHabilidad(hab) {
  const textoHabilidad = typeof hab === 'object' && hab !== null
    ? `${hab.emoji || hab.icon || '✨'} ${hab.nombre || hab.name || ''}`.trim()
    : String(hab || '✨ Habilidad');
  return textoHabilidad || '✨ Habilidad';
}

function normalizarHabilidadCofre(hab) {
  if (typeof hab === 'object' && hab !== null) {
    const base = TODAS_HABILIDADES_DISPONIBLES.find(h => h.id === hab.id);
    return {
      id: hab.id || base?.id || '',
      nombre: hab.nombre || hab.name || base?.nombre || '',
      emoji: hab.emoji || hab.icon || base?.emoji || '✨'
    };
  }
  return TODAS_HABILIDADES_DISPONIBLES.find(h => h.id === hab)
    || { id: hab, nombre: String(hab || ''), emoji: '✨' };
}

socket.on('cofreHabilidadAbierto', ({ jugadorId, habilidad, abiertos }) => {
  cofreAbiertosIds = abiertos || [];
  const j = cofreJugadoresLista.find(x => x.id === jugadorId);
  if (j) j.habilidad = habilidad;
  renderizarListaCofreJugadores(cofreJugadoresLista, cofreAbiertosIds, cofreListosIds);
  if (jugadorId === socket.id) {
    iniciarRuletaCofreHabilidad(habilidad, () => {
      const habMap = {
        sprint: { nombre: 'Sprint de Obra', emoji: '⚡', desc: '+65% velocidad 5s' },
        casco: { nombre: 'Casco Blindado', emoji: '🛡️', desc: 'Inmune a trampas 6s' },
        iman: { nombre: 'Imán de Contratos', emoji: '🧲', desc: 'Atrae contratos 5s' },
        plano: { nombre: 'Fantasma', emoji: '👻', desc: 'Atraviesa muros 4s' },
        doble: { nombre: 'Doble Firma', emoji: '✍️', desc: 'Contratos dobles 5s' },
        dron: { nombre: 'Dron Topográfico', emoji: '📡', desc: 'Flecha hacia el Cofre Sorpresa Dorado más cercano.' }
      };
      const habBase = typeof habilidad === 'object' && habilidad !== null
        ? habMap[habilidad.id]
        : habMap[habilidad];
      const habObj = typeof habilidad === 'object' && habilidad !== null
        ? { ...formatearHabilidad(habilidad), desc: habilidad.desc || habilidad.descripcion || (habBase?.desc || '') }
        : (habBase || formatearHabilidad(habilidad));

      const textoHabilidad = formatearTextoCofreHabilidad(habObj);
      const estadoTxt = document.getElementById('cofre-estado-texto');
      if (estadoTxt) estadoTxt.textContent = `¡Has obtenido ${textoHabilidad}!`;
      const otorgada = document.getElementById('cofre-habilidad-otorgada');
      if (otorgada) {
        otorgada.innerHTML = `<div>¡Habilidad desbloqueada!</div><div style="font-size:1.1rem;margin-top:4px">${textoHabilidad}</div><div style="font-size:0.85rem;font-weight:600;margin-top:2px;opacity:0.85">${habObj.desc || 'Habilidad especial'}</div>`;
        otorgada.classList.add('visible');
      }
      const btnListo = document.getElementById('btn-listo-cofre');
      if (btnListo) btnListo.style.display = 'inline-block';
    });
  }
});

socket.on('cofreJugadorListo', ({ jugadorId, listos }) => {
  cofreListosIds = listos || [];
  renderizarListaCofreJugadores(cofreJugadoresLista, cofreAbiertosIds, cofreListosIds);
});

function actualizarNumeroCuentaAtras(display, texto) {
  if (!display) return;
  display.textContent = texto;
  display.classList.toggle('es-numero', /^[1-5]$/.test(String(texto)));
  display.classList.remove('popCuentaAtras');
  void display.offsetWidth;
  display.classList.add('popCuentaAtras');
}

// VISTA 5: CUENTA ATRÁS
socket.on('iniciarCuentaAtras', () => {
  mostrarView('countdown');
  let n = 5;
  const display = document.getElementById('countdown-num');
  const msg = document.getElementById('countdown-msg');
  actualizarNumeroCuentaAtras(display, n);
  msg.textContent = '¡Prepárate!';
  const intervalo = setInterval(() => {
    n--;
    if (n > 0) {
      actualizarNumeroCuentaAtras(display, n);
      msg.textContent = '¡Prepárate!';
    } else {
      actualizarNumeroCuentaAtras(display, '¡A LA OBRA!');
      msg.textContent = '';
      clearInterval(intervalo);
    }
  }, 1000);
});

// VISTA 6: JUEGO
const btnJuegoAbandonar = document.getElementById('btn-juego-abandonar');
const btnJuegoPausar = document.getElementById('btn-juego-pausar');

function actualizarIconoPausa() {
  if (!btnJuegoPausar) return;
  btnJuegoPausar.textContent = juegoPausado ? '▶️ Reanudar partida' : '⏸️ Pausar partida';
  btnJuegoPausar.title = juegoPausado ? 'Reanudar la partida' : 'Pausar la partida (congela el juego)';
}

function mostrarPanelJuego(mostrar) {
  if (btnJuegoPausar) btnJuegoPausar.style.display = (mostrar && modoBots) ? 'inline-block' : 'none';
  if (btnJuegoAbandonar) btnJuegoAbandonar.style.display = mostrar ? 'block' : 'none';
}

function ocultarModalRescate() {
  const modal = document.getElementById('modal-rescate-fantasma');
  if (!modal) return;
  modal.classList.remove('visible');
  modal.setAttribute('aria-hidden', 'true');
}

function liberarJugadorAtrapadoLocal(yo) {
  if (!yo) return;
  if (mapaActual) liberarDeEdificio(yo, mapaActual);
  yo.isTrapped = false;
  yo.trappedUntil = 0;
  yo.rescateRestante = 0;
  rescateDeadlineLocal = 0;
  rescateJugadorId = null;
  ocultarModalRescate();
}

function actualizarModalRescate(yo) {
  const modal = document.getElementById('modal-rescate-fantasma');
  if (!modal) return;
  if (!yo || !yo.isTrapped) {
    if (!yo || rescateJugadorId === yo.id) {
      rescateDeadlineLocal = 0;
      rescateJugadorId = null;
    }
    ocultarModalRescate();
    return;
  }

  modal.classList.add('visible');
  modal.setAttribute('aria-hidden', 'false');
  modal.style.pointerEvents = 'auto';

  const contratos = Number(yo.contratos) || 0;
  const btnPagar = document.getElementById('btn-pagar-rescate');
  if (btnPagar) {
    btnPagar.disabled = contratos < COSTE_RESCATE_FANTASMA;
    btnPagar.style.pointerEvents = 'auto';
    btnPagar.textContent = 'PAGAR RESCATE (5 CONTRATOS)';
  }
  const info = document.getElementById('rescate-contratos-info');
  if (info) {
    info.textContent = contratos >= COSTE_RESCATE_FANTASMA
      ? `Tienes ${contratos} contratos disponibles.`
      : `Tienes ${contratos} contratos: necesitas al menos 5 para pagar el rescate.`;
  }

  if (rescateJugadorId !== yo.id || !rescateDeadlineLocal) {
    rescateJugadorId = yo.id;
    const restante = typeof yo.rescateRestante === 'number' && yo.rescateRestante > 0
      ? yo.rescateRestante
      : (yo.trappedUntil && yo.trappedUntil > Date.now() ? yo.trappedUntil - Date.now() : RESCATE_FANTASMA_MS);
    rescateDeadlineLocal = Date.now() + Math.max(0, restante);
  }
  yo.trappedUntil = rescateDeadlineLocal;
  const restanteMs = rescateDeadlineLocal - Date.now();
  if (restanteMs <= 0) {
    liberarJugadorAtrapadoLocal(yo);
    return;
  }
  const segundos = Math.max(0, Math.ceil(restanteMs / 1000));
  const countdown = document.getElementById('rescate-countdown');
  if (countdown) countdown.textContent = segundos;
  const btnEsperar = document.getElementById('btn-esperar-rescate');
  if (btnEsperar) btnEsperar.textContent = `Esperar rescate (${segundos}s)`;
}

document.getElementById('btn-pagar-rescate')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const yo = estadoJuegoActual[socket.id];
  if (!yo || !yo.isTrapped) return;
  if ((Number(yo.contratos) || 0) < COSTE_RESCATE_FANTASMA) return;
  if (modoBots) {
    yo.contratos = Math.max(0, (Number(yo.contratos) || 0) - COSTE_RESCATE_FANTASMA);
    yo.isTrapped = false;
    liberarJugadorAtrapadoLocal(yo);
    ocultarModalRescate();
    socket.emit('pagarRescateFantasma', { codigo: salaActual });
  } else {
    const btnPagar = document.getElementById('btn-pagar-rescate');
    if (btnPagar) btnPagar.disabled = true;
    socket.emit('pagarRescateFantasma', { codigo: salaActual });
  }
});

btnJuegoAbandonar.addEventListener('click', () => {
  socket.emit('volverMenu');
  resetEstadoClienteSala();
  mostrarView('menu');
});

btnJuegoPausar && btnJuegoPausar.addEventListener('click', () => {
  juegoPausado = !juegoPausado;
  socket.emit(juegoPausado ? 'pausarPartida' : 'reanudarPartida', { codigo: salaActual });
  actualizarIconoPausa();
});

socket.on('partidaPausada', () => { juegoPausado = true; actualizarIconoPausa(); });
socket.on('partidaReanudada', () => { juegoPausado = false; actualizarIconoPausa(); });

function registrarAvanceContratos(jugadores) {
  const ahora = Date.now();
  for (const j of jugadores) {
    const prev = contratosPreviosPorId[j.id] ?? 0;
    const actual = j.contratos || 0;
    if (actual > prev) {
      if (!tiempoAlcanzadoContratos[j.id]) tiempoAlcanzadoContratos[j.id] = {};
      for (let n = prev + 1; n <= actual; n++) {
        if (tiempoAlcanzadoContratos[j.id][n] === undefined) {
          tiempoAlcanzadoContratos[j.id][n] = ahora;
        }
      }
    }
    if (actual > prev && j.id !== socket.id && prev < 15 && actual >= 15 && !rivalesAvisados15.has(j.id)) {
      rivalesAvisados15.add(j.id);
      agregarNotificacion(`📄 ${j.nombre || 'Un rival'} llegó a 15/20 contratos`);
    }
    contratosPreviosPorId[j.id] = actual;
  }
}

function calcularPosicion() {
  const miId = socket.id;
  const yo = estadoJuegoActual[miId];
  if (!yo) return { pos: null, total: 0 };
  const lista = Object.values(estadoJuegoActual);
  const total = lista.length;
  // Orden: contratos descendente. Desempate: quien alcanzó esa cifra antes sube arriba.
  // Array.prototype.sort es estable, empates totales mantienen orden sin saltos bruscos.
  const orden = [...lista].sort((a, b) => {
    const ca = a.contratos || 0;
    const cb = b.contratos || 0;
    if (cb !== ca) return cb - ca;
    const ta = (tiempoAlcanzadoContratos[a.id] && tiempoAlcanzadoContratos[a.id][ca]) || 0;
    const tb = (tiempoAlcanzadoContratos[b.id] && tiempoAlcanzadoContratos[b.id][cb]) || 0;
    if (ta && tb) return ta - tb;
    if (ta && !tb) return -1;
    if (!ta && tb) return 1;
    return 0;
  });
  const idx = orden.findIndex(j => j.id === miId);
  return { pos: idx >= 0 ? idx + 1 : null, total };
}

function actualizarHUDPosicion() {
  const { pos, total } = calcularPosicion();
  const el = document.getElementById('hud-posicion');
  if (!el) return;
  if (pos === null || total === 0) {
    el.textContent = '0';
    el.classList.remove('posicion-lider');
    return;
  }
  el.textContent = pos;
  if (pos === 1) {
    el.classList.add('posicion-lider');
  } else {
    el.classList.remove('posicion-lider');
  }
}

  socket.on('comenzarJuego', ({ mapa, jugadores }) => {
    mapaActual = mapa;
    estadoJuegoActual = {};
    ruletaAnimando = false;
    rescateDeadlineLocal = 0;
    rescateJugadorId = null;
    fantasmaActivaAnterior = false;
    ocultarModalRescate();
    // Reset del seguimiento de posiciones para la nueva partida
    Object.keys(tiempoAlcanzadoContratos).forEach(k => delete tiempoAlcanzadoContratos[k]);
    Object.keys(contratosPreviosPorId).forEach(k => delete contratosPreviosPorId[k]);
    rivalesAvisados15.clear();
    registrarAvanceContratos(jugadores);
    jugadores.forEach(j => { estadoJuegoActual[j.id] = j; });
    mostrarView('game');
    mostrarPanelJuego(true);
    // Evitar foco que bloquee teclado
    try { document.activeElement && document.activeElement.blur && document.activeElement.blur(); } catch (e) {}
    canvas = document.getElementById('canvas-juego');
    ctx = canvas.getContext('2d');
    minimapa = document.getElementById('minimapa');
    minimapa.width = 230;
    minimapa.height = 230;
    mCtx = minimapa.getContext('2d');
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
  // Tecla única T (y t) para habilidad o clic en botón del HUD
  function usarHabilidad() {
    const yo = estadoJuegoActual[socket.id];
    console.log('[CLICK HABILIDAD]', yo);
    if (yo && yo.habilidad && !yo.habilidadActiva) {
      const enEnfriamiento = yo.habilidadUsada && Date.now() < yo.habilidadUsada;
      if (!enEnfriamiento && !yo.habilidadGastada) {
        yo.habilidadGastada = true;
        const slotWrapEl = document.getElementById('hud-habilidad-slot-wrap');
        aplicarEstadoSinHabilidad();
        if (slotWrapEl) slotWrapEl.classList.remove('hud-habilidad-gastada');
        socket.emit('usarHabilidad', { codigo: salaActual });
      }
    }
  }

  // Tecla única T (y t) para habilidad o clic en botón del HUD
  function onKeyDownJuego(e) {
    const targetTag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (targetTag === 'input' || targetTag === 'textarea' || targetTag === 'select') return;

    const k = (e.key || '').toLowerCase();
    const code = e.code;
    if (code === 'KeyW' || k === 'w') { teclas['KeyW'] = true; teclas['w'] = true; }
    if (code === 'KeyA' || k === 'a') { teclas['KeyA'] = true; teclas['a'] = true; }
    if (code === 'KeyS' || k === 's') { teclas['KeyS'] = true; teclas['s'] = true; }
    if (code === 'KeyD' || k === 'd') { teclas['KeyD'] = true; teclas['d'] = true; }
    if (code === 'KeyT' || k === 't') {
      e.preventDefault();
      usarHabilidad();
    }
  }

  const btnHab = document.getElementById('btn-habilidad');
  if (btnHab) {
    btnHab.onclick = (e) => {
      e.stopPropagation();
      usarHabilidad();
    };
  }
  function onKeyUpJuego(e) {
    const k = (e.key || '').toLowerCase();
    const code = e.code;
    if (code === 'KeyW' || k === 'w') { teclas['KeyW'] = false; teclas['w'] = false; }
    if (code === 'KeyA' || k === 'a') { teclas['KeyA'] = false; teclas['a'] = false; }
    if (code === 'KeyS' || k === 's') { teclas['KeyS'] = false; teclas['s'] = false; }
    if (code === 'KeyD' || k === 'd') { teclas['KeyD'] = false; teclas['d'] = false; }
  }
  function onBlurJuego() { teclas = {}; }
  window.removeEventListener('keydown', onKeyDownJuego);
  window.removeEventListener('keyup', onKeyUpJuego);
  window.removeEventListener('blur', onBlurJuego);
  window.addEventListener('keydown', onKeyDownJuego);
  window.addEventListener('keyup', onKeyUpJuego);
  window.addEventListener('blur', onBlurJuego);
  bucleJuego();
});

function resizeCanvas() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}

socket.on('estadoJuego', ({ jugadores, contratos, cofres, cofresSorpresa }) => {
  registrarAvanceContratos(jugadores);
  const miId = socket.id;
  const ahora = Date.now();
  (jugadores || []).forEach(j => {
    let viejo = estadoJuegoActual[j.id];
    if (viejo) {
      // Lerp smoothing for remote/bot coordinates
      if (j.id !== miId) {
        const dist = Math.hypot(j.x - viejo.displayX, j.y - viejo.displayY);
        if (dist > 150) {
          viejo.displayX = j.x;
          viejo.displayY = j.y;
        } else {
          viejo.targetX = j.x;
          viejo.targetY = j.y;
        }
      } else {
        viejo.displayX = j.x;
        viejo.displayY = j.y;
      }
      Object.assign(viejo, j, { displayX: viejo.displayX ?? j.x, displayY: viejo.displayY ?? j.y });
    } else {
      estadoJuegoActual[j.id] = { ...j, displayX: j.x, displayY: j.y, targetX: j.x, targetY: j.y };
    }
  });
  // Clean up disconnected players
  const idsActuales = new Set((jugadores || []).map(j => j.id));
  Object.keys(estadoJuegoActual).forEach(id => {
    if (!idsActuales.has(id)) delete estadoJuegoActual[id];
  });

  if (mapaActual) {
    (mapaActual.contratos || []).forEach(c => {
      const actual = (contratos || []).find(cc => cc.id === c.id);
      if (actual) { c.recogido = actual.recogido; c.x = actual.x; c.y = actual.y; }
    });
    (mapaActual.cofres || []).forEach(k => {
      const actual = (cofres || []).find(kk => kk.id === k.id);
      if (actual) { k.activa = actual.activa; k.x = actual.x; k.y = actual.y; k.sorpresa = actual.sorpresa; }
    });
    (mapaActual.cofresSorpresa || []).forEach(k => {
      const actual = (cofresSorpresa || []).find(kk => kk.id === k.id);
      if (actual) { k.activa = actual.activa; k.x = actual.x; k.y = actual.y; k.sorpresa = actual.sorpresa; }
    });
  }
});

function bucleJuego() {
  if (!canvas) return;
  const miId = socket.id;
  const yo = estadoJuegoActual[miId];
  if (yo) {
    camara.x = yo.x - canvas.width / 2;
    camara.y = yo.y - canvas.height / 2;
    camara.x = Math.max(0, Math.min(2400 - canvas.width, camara.x));
    camara.y = Math.max(0, Math.min(2400 - canvas.height, camara.y));
  }

  if (yo && modoBots) {
    const activaFantasma = !!(yo.habilidad && yo.habilidad.id === 'plano' && yo.habilidadActiva);
    if (fantasmaActivaAnterior && !activaFantasma && !yo.isTrapped && estaDentroDeEdificio(yo, mapaActual)) {
      yo.isTrapped = true;
      rescateJugadorId = yo.id;
      rescateDeadlineLocal = Date.now() + RESCATE_FANTASMA_MS;
      yo.trappedUntil = rescateDeadlineLocal;
      yo.rescateRestante = RESCATE_FANTASMA_MS;
    }
    fantasmaActivaAnterior = activaFantasma;
  }

  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#f3ede2';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 1. Clean, Unified Ground Color & Out-of-bounds Exterior Tint
  ctx.fillStyle = 'rgba(30, 41, 59, 0.08)';
  ctx.fillRect(-4000, -4000, 10400, 10400);
  ctx.fillStyle = '#f3ede2';
  ctx.fillRect(0, 0, 2400, 2400);

  // Perimeter border around playable arena (0, 0, 2400, 2400)
  ctx.save();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 4;
  ctx.strokeRect(0, 0, 2400, 2400);
  ctx.restore();

  ctx.save();
  ctx.translate(-camara.x, -camara.y);

  if (mapaActual) {
    // 2.5D Buildings & Obstacles
    (mapaActual.paredes || []).forEach(p => {
      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.18)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = '#2b4c7e';
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.restore();

      ctx.strokeStyle = '#162844';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(p.x, p.y, p.w, p.h);

      // Subtle inner roof/bevel border & architectural roof details
      ctx.strokeStyle = '#3b629c';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(p.x + 3, p.y + 3, p.w - 6, p.h - 6);

      if (p.w > 40 && p.h > 40) {
        ctx.strokeStyle = 'rgba(22, 40, 68, 0.25)';
        ctx.lineWidth = 1;
        ctx.strokeRect(p.x + 8, p.y + 8, p.w - 16, p.h - 16);
      }
    });

    // Collectible Item Glows & Ground Shadows (Contratos 📄)
    (mapaActual.contratos || []).forEach(c => {
      if (!c.recogido) {
        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.12)';
        ctx.beginPath();
        ctx.ellipse(c.x, c.y + 6, 12, 6, 0, 0, Math.PI * 2);
        ctx.fill();

        const grad = ctx.createRadialGradient(c.x, c.y, 2, c.x, c.y, 22);
        grad.addColorStop(0, 'rgba(245, 158, 11, 0.26)');
        grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(c.x, c.y, 22, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(217, 119, 6, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.shadowColor = '#d97706';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(c.x, c.y, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.shadowBlur = 0;

        ctx.font = '24px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('📄', c.x, c.y);
        ctx.restore();
      }
    });

    // Trampas
    (mapaActual.trampas || []).forEach(t => {
      if (t.activa) {
        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.12)';
        ctx.beginPath();
        ctx.ellipse(t.x, t.y + 6, 12, 6, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.font = '24px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(t.emoji, t.x, t.y);
        ctx.restore();
      }
    });

    // Cofres normales (📦) con ground shadow y aura violeta
    (mapaActual.cofres || []).forEach(k => {
      if (k.activa && !k.recogido) {
        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.12)';
        ctx.beginPath();
        ctx.ellipse(k.x, k.y + 6, 14, 7, 0, 0, Math.PI * 2);
        ctx.fill();

        const grad = ctx.createRadialGradient(k.x, k.y, 2, k.x, k.y, 24);
        grad.addColorStop(0, 'rgba(139, 92, 246, 0.24)');
        grad.addColorStop(1, 'rgba(139, 92, 246, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(k.x, k.y, 24, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(124, 58, 237, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.shadowColor = '#7c3aed';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(k.x, k.y, 15, 0, Math.PI * 2);
        ctx.stroke();
        ctx.shadowBlur = 0;

        ctx.font = '22px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('📦', k.x, k.y);
        ctx.restore();
      }
    });

    // Cofres Sorpresa dorados (🏆) con aura dorada animada
    const pulso = 1 + 0.18 * Math.sin(Date.now() / 180);
    const radioAura = 30 * pulso;
    (mapaActual.cofresSorpresa || []).forEach(k => {
      if (k.activa && !k.recogido) {
        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.15)';
        ctx.beginPath();
        ctx.ellipse(k.x, k.y + 6, 16, 8, 0, 0, Math.PI * 2);
        ctx.fill();

        const grad = ctx.createRadialGradient(k.x, k.y, 4, k.x, k.y, radioAura);
        grad.addColorStop(0, 'rgba(255,215,0,0.9)');
        grad.addColorStop(1, 'rgba(255,215,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(k.x, k.y, radioAura, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(k.x - 13, k.y - 13, 26, 26);
        ctx.strokeStyle = '#b45309';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(k.x - 13, k.y - 13, 26, 26);

        ctx.font = '20px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🏆', k.x, k.y + 1);
        ctx.restore();
      }
    });

    Object.values(estadoJuegoActual || {}).forEach(j => {
        ctx.save();
        // Smooth interpolation (lerp) toward server coordinates
        if (j.id === miId) {
          j.displayX = j.x;
          j.displayY = j.y;
        } else {
          if (j.displayX === undefined) j.displayX = j.x;
          if (j.displayY === undefined) j.displayY = j.y;
          if (j.targetX !== undefined && j.targetY !== undefined) {
            j.displayX += (j.targetX - j.displayX) * 0.25;
            j.displayY += (j.targetY - j.displayY) * 0.25;
          } else {
            j.displayX = j.x;
            j.displayY = j.y;
          }
        }

        const renderX = j.displayX;
        const renderY = j.displayY;

        // Ground shadow under each player token
        ctx.fillStyle = 'rgba(15, 23, 42, 0.2)';
        ctx.beginPath();
        ctx.ellipse(renderX, renderY + 8, 12, 6, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = j.color;
        ctx.beginPath();
        ctx.arc(renderX, renderY, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 3;
        ctx.stroke();

        // Aro circular cuando el jugador tiene un efecto de trampa activo
        if (j.id === miId && efectoActivo && Date.now() < efectoActivo.fin) {
          ctx.strokeStyle = efectoActivo.color;
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.arc(renderX, renderY, 22, 0, Math.PI * 2);
          ctx.stroke();
          ctx.lineWidth = 3;
        }

        // Readable Name Pill
        const etiqueta = j.bot ? (j.rol || j.nombre) : j.nombre;
        ctx.font = 'bold 12px Arial';
        ctx.textAlign = 'center';
        const textWidth = ctx.measureText(etiqueta).width;
        const pillWidth = textWidth + 16;
        const pillHeight = 20;
        const pillX = renderX - pillWidth / 2;
        const pillY = renderY - 36;

        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(pillX, pillY, pillWidth, pillHeight, 6);
        } else {
          ctx.rect(pillX, pillY, pillWidth, pillHeight);
        }
        ctx.fill();

        ctx.fillStyle = '#fff';
        ctx.textBaseline = 'middle';
        ctx.fillText(etiqueta, renderX, pillY + pillHeight / 2);
        ctx.restore();
      });

    // Dron Topográfico: puntero compacto orbitando al jugador hacia el Cofre Sorpresa Dorado más cercano
    if (yo && yo.habilidad && yo.habilidad.id === 'dron' && yo.habilidadActiva && mapaActual) {
      let masCercano = null;
      let mejorDist = Infinity;
      for (const c of mapaActual.cofresSorpresa || []) {
        if (!c.activa || c.recogido) continue;
        const d = Math.hypot(c.x - yo.x, c.y - yo.y);
        if (d < mejorDist) { mejorDist = d; masCercano = c; }
      }
      if (masCercano) {
        const ang = Math.atan2(masCercano.y - yo.y, masCercano.x - yo.x);
        const pulso = 1 + 0.08 * Math.sin(Date.now() / 150);
        ctx.save();
        ctx.translate(yo.x, yo.y);
        ctx.rotate(ang);
        ctx.translate(36, 0);
        ctx.scale(pulso, pulso);
        ctx.beginPath();
        ctx.moveTo(8, 0);
        ctx.lineTo(-8, 7);
        ctx.lineTo(-4, 0);
        ctx.lineTo(-8, -7);
        ctx.closePath();
        ctx.fillStyle = '#FBBF24';
        ctx.strokeStyle = '#1E293B';
        ctx.lineWidth = 2;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
        ctx.shadowBlur = 6;
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  ctx.restore();

  if (yo) {
    document.getElementById('hud-contratos').textContent = `${Math.min(20, yo.contratos)} / 20`;
    document.getElementById('hud-personaje').textContent = yo.rol;
    const hudHab = document.getElementById('hud-habilidad');
    const btnHabEl = document.getElementById('btn-habilidad');
    const slotWrapEl = document.getElementById('hud-habilidad-slot-wrap');

    if (yo.habilidad) {
      const habObj = {
        sprint: { nombre: 'Sprint', emoji: '⚡' },
        casco: { nombre: 'Blindado', emoji: '🛡️' },
        iman: { nombre: 'Imán', emoji: '🧲' },
        plano: { nombre: 'Fantasma', emoji: '👻' },
        doble: { nombre: 'Doble', emoji: '✍️' },
        dron: { nombre: 'Dron', emoji: '📡' }
      }[yo.habilidad.id] || { nombre: yo.habilidad.nombre, emoji: '✨' };

      // Detectar nueva habilidad asignada para iniciar ruleta
      if (yo.habilidad.id !== ultimaHabilidadIdConocida) {
        ultimaHabilidadIdConocida = yo.habilidad.id;
        iniciarRuletaHabilidad(yo.habilidad.id);
      }

      if (true) {
        if (slotWrapEl) slotWrapEl.classList.remove('hud-habilidad-gastada');

        if (yo.habilidadGastada) {
          aplicarEstadoSinHabilidad();
          if (btnHabEl) btnHabEl.style.display = '';
        } else {
          if (hudHab) {
            hudHab.textContent = `${habObj.emoji} ${habObj.nombre}`;
            hudHab.classList.remove('habilidad-apagada');
            hudHab.style.color = '';
          }
          if (btnHabEl) {
            btnHabEl.style.display = '';
            if (yo.habilidadActiva) {
              btnHabEl.textContent = '¡ACTIVA!';
              btnHabEl.className = 'btn-habilidad activa';
              btnHabEl.disabled = true;
              btnHabEl.style.cssText = 'pointer-events: auto !important; background-color: #22c55e !important; color: #ffffff !important; border-color: #16a34a !important; box-shadow: 0 0 14px rgba(34, 197, 94, 0.8) !important; opacity: 1 !important; filter: none !important; cursor: pointer !important;';
            } else {
              btnHabEl.disabled = false;
              btnHabEl.textContent = 'USAR [T]';
              btnHabEl.className = 'btn-habilidad listo';
              btnHabEl.style.cssText = 'pointer-events: auto !important; background-color: #22c55e !important; color: #ffffff !important; border-color: #16a34a !important; box-shadow: 0 0 14px rgba(34, 197, 94, 0.8) !important; opacity: 1 !important; filter: none !important; cursor: pointer !important;';
              console.log('[DEBUG HABILIDAD]', yo.habilidad, yo.habilidadGastada, btnHabEl?.className);
            }
          }
        }
      }
    } else {
      ultimaHabilidadIdConocida = null;
      if (slotWrapEl) slotWrapEl.classList.remove('hud-habilidad-gastada');
      aplicarEstadoSinHabilidad();
    }
  }

  actualizarHUDPosicion();
  if (yo) actualizarModalRescate(yo);

  const escalaX = minimapa.width / MAP_SIZE_CLIENTE;
  const escalaY = minimapa.height / MAP_SIZE_CLIENTE;
  mCtx.clearRect(0, 0, minimapa.width, minimapa.height);
  mCtx.fillStyle = '#0f172a';
  mCtx.fillRect(0, 0, minimapa.width, minimapa.height);
  if (mapaActual) {
    (mapaActual.paredes || []).forEach(p => {
      mCtx.fillStyle = '#64748b';
      mCtx.fillRect(p.x * escalaX, p.y * escalaY, p.w * escalaX, p.h * escalaY);
    });
    (mapaActual.contratos || []).forEach(c => {
      if (!c.recogido) {
        mCtx.fillStyle = '#fbbf24';
        mCtx.fillRect(c.x * escalaX - 1, c.y * escalaY - 1, 2, 2);
      }
    });
    (mapaActual.cofres || []).forEach(k => {
      if (k.activa && !k.recogido) {
        mCtx.fillStyle = '#3b82f6';
        mCtx.fillRect(k.x * escalaX - 1.5, k.y * escalaY - 1.5, 3, 3);
      }
    });
    (mapaActual.cofresSorpresa || []).forEach(k => {
      if (k.activa && !k.recogido) {
        mCtx.fillStyle = '#f59e0b';
        mCtx.fillRect(k.x * escalaX - 2.5, k.y * escalaY - 2.5, 5, 5);
      }
    });
    Object.values(estadoJuegoActual || {}).forEach(j => {
      mCtx.fillStyle = j.id === miId ? '#ffffff' : j.color;
      mCtx.fillRect(j.x * escalaX - 2, j.y * escalaY - 2, 4, 4);
    });
  }

  animFrame = requestAnimationFrame(bucleJuego);
}

socket.on('habilidadActivada', ({ jugadorId, habilidad }) => {
  const j = estadoJuegoActual[jugadorId];
  if (!j) return;
  j.habilidadActiva = true;
  if (jugadorId === socket.id) {
    const slotWrapEl = document.getElementById('hud-habilidad-slot-wrap');
    if (slotWrapEl) slotWrapEl.classList.add('hud-habilidad-gastada');
  }
  const habObj = TODAS_HABILIDADES_DISPONIBLES.find(h => h.id === habilidad) || { nombre: habilidad, emoji: '✨' };
  mostrarAlertaEfecto(`${j.nombre} · ${habObj.emoji} ${habObj.nombre} · Efecto activo`, 4000);
});

// Contratos que aparecen dinámicamente durante la partida
socket.on('contratoCreado', ({ contratoId, x, y }) => {
  if (!mapaActual) return;
  const existente = mapaActual.contratos.find(c => c.id === contratoId);
  if (existente) {
    existente.x = x; existente.y = y; existente.recogido = false;
    return;
  }
  mapaActual.contratos.push({ id: contratoId, x, y, recogido: false });
});

socket.on('contratoRecogido', ({ jugadorId, contratos }) => {
  const j = estadoJuegoActual[jugadorId];
  if (j) j.contratos = Math.min(20, contratos);
});

socket.on('contratosPerdidos', ({ jugadorId, contratos }) => {
  const j = estadoJuegoActual[jugadorId];
  if (j) j.contratos = Math.min(20, contratos);
});

socket.on('rescateFantasmaResuelto', ({ jugadorId, x, y, contratos }) => {
  const j = estadoJuegoActual[jugadorId];
  if (j) {
    j.x = x;
    j.y = y;
    j.contratos = Math.min(20, contratos);
    j.isTrapped = false;
    j.trappedUntil = 0;
    j.rescateRestante = 0;
  }
  if (jugadorId === socket.id) {
    rescateDeadlineLocal = 0;
    rescateJugadorId = null;
    ocultarModalRescate();
  }
});

const TRAMPA_DATOS = {
  inspeccion: { dur: 5000, icono: '👮‍♂️', titulo: 'INSPECCIÓN DE TRABAJO', desc: 'Inmovilizado 5s', color: '#f59e0b' },
  cemento: { dur: 4000, icono: '🥣', titulo: 'CEMENTO FRESCO', desc: 'Velocidad al 50% durante 4s', color: '#3b82f6' },
  multa: { dur: 3000, icono: '💸', titulo: 'MULTA URBANÍSTICA', desc: 'Perdiste contratos', color: '#ef4444' },
  luz: { dur: 5000, icono: '⚡', titulo: 'CORTE DE LUZ', desc: 'Controles invertidos durante 5s', color: '#8b5cf6' }
};

function mostrarAvisoTrampa({ tipo, quien, dur, icono, titulo, desc, color }) {
  const aviso = document.getElementById('aviso-trampa');
  const iconoEl = document.getElementById('aviso-icono');
  const tituloEl = document.getElementById('aviso-titulo');
  const quienEl = document.getElementById('aviso-quien');
  const contadorEl = document.getElementById('aviso-contador');
  const segEl = document.getElementById('aviso-segundos');
  if (!aviso) return;
  if (iconoEl) iconoEl.textContent = icono || '⚠️';
  if (tituloEl) tituloEl.textContent = (titulo || tipo) + ' ' + (desc ? '· ' + desc : '');
  if (quienEl) quienEl.textContent = quien ? 'Afectado: ' + quien : '';
  aviso.style.borderColor = color || '#fff';
  aviso.style.display = 'flex';
  aviso.classList.remove('aviso-oculto');
  aviso.classList.add('aviso-visible');

  const total = Math.max(1, Math.round((dur || 3000) / 1000));
  let resto = total;
  if (segEl) segEl.textContent = resto;
  if (contadorEl) contadorEl.style.display = 'flex';
  clearInterval(window.__avisoTrampaInterval);
  window.__avisoTrampaInterval = setInterval(() => {
    resto--;
    if (segEl) segEl.textContent = Math.max(0, resto);
    if (resto <= 0) {
      clearInterval(window.__avisoTrampaInterval);
      window.__avisoTrampaInterval = null;
      ocultarAvisoTrampa();
    }
  }, 1000);
  setTimeout(() => { ocultarAvisoTrampa(); }, dur || 3000);
}

function ocultarAvisoTrampa() {
  const aviso = document.getElementById('aviso-trampa');
  if (!aviso) return;
  aviso.classList.remove('aviso-visible');
  aviso.classList.add('aviso-oculto');
  setTimeout(() => { aviso.style.display = 'none'; }, 400);
  clearInterval(window.__avisoTrampaInterval);
  window.__avisoTrampaInterval = null;
}

socket.on('trampaPisada', ({ jugadorId, tipo }) => {
  const datos = TRAMPA_DATOS[tipo] || {};
  const esYo = jugadorId === socket.id;
  if (esYo && datos.dur) {
    efectoActivo = { tipo, fin: Date.now() + datos.dur, color: datos.color };
    setTimeout(() => { if (efectoActivo && efectoActivo.tipo === tipo) efectoActivo = null; }, datos.dur);
  }
});

// Cofre Sorpresa recogido: aviso distinto para el abridor y para los rivales
socket.on('cofreRecogido', ({ jugadorId, nombre, tipo, sorpresa }) => {
  if (!sorpresa) return;
  const quien = nombre || 'Un jugador';
  const nombreTrampa = TRAMPA_NOMBRE[tipo] || tipo;
  if (jugadorId === socket.id) {
    mostrarAlertaEfecto('🏆 ¡Cofre Sorpresa! Saboteaste a tus rivales', 4500);
  } else {
    mostrarAlertaEfecto(`⚠️ ¡${quien} activó Cofre Sorpresa: ${nombreTrampa}!`, 4500);
    agregarNotificacion(`🏆 ${quien} activó Cofre Sorpresa`);
  }
});

// Resultado del Cofre Normal misterioso (solo para el abridor, en banner central)
socket.on('cofreNormalResultado', ({ resultado, trampa, nombre, habilidad }) => {
  if (resultado === 'cheque') {
    mostrarAlertaEfecto('💸 ¡CHEQUE EN BLANCO! +6 Contratos', 4500);
  } else if (resultado === 'trampa') {
    const nombreTrampa = nombre || TRAMPA_NOMBRE[trampa] || 'Trampa';
    mostrarAlertaEfecto(`⚠️ ${nombreTrampa} · Efecto activo`, 4000);
  } else if (resultado === 'habilidad' && habilidad) {
    if (!ruletaAnimando) {
      ultimaHabilidadIdConocida = habilidad.id;
      iniciarRuletaHabilidad(habilidad.id);
    }
  }
});

socket.on('cofreCreado', ({ cofreId, x, y }) => {
  if (!mapaActual) return;
  const existente = (mapaActual.cofres || []).find(c => c.id === cofreId) ||
    (mapaActual.cofresSorpresa || []).find(c => c.id === cofreId);
  if (existente) {
    existente.x = x; existente.y = y; existente.activa = true; existente.recogido = false;
  }
});

setInterval(() => {
  if (socket.id && estadoJuegoActual && estadoJuegoActual[socket.id]) {
    socket.emit('input', { codigo: salaActual, teclas });
  }
}, 1000 / 30);

// VISTA 7: PODIO
socket.on('partidaFinalizada', ({ podio, sala }) => {
  cancelAnimationFrame(animFrame);
  rescateDeadlineLocal = 0;
  rescateJugadorId = null;
  fantasmaActivaAnterior = false;
  ocultarModalRescate();
  mostrarView('podium');
  mostrarPanelJuego(false);
  const contenedor = document.getElementById('podio');
  contenedor.innerHTML = '';
  podio.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = `podio-escalon`;
    div.style.transitionDelay = `${i * 0.12}s`;
    div.innerHTML = `
      <div class="puesto">${i + 1}º PUESTO</div>
      <div class="avatar-podio">${p.avatar || '👤'}</div>
      <div class="nombre-podio">${p.nombre}</div>
      ${!p.bot && p.rol ? `<div class="rol-podio">${p.rol}</div>` : ''}
      <div class="contratos-podio">${p.contratos} contratos</div>
    `;
    contenedor.appendChild(div);
  });
  setTimeout(() => {
    document.querySelectorAll('.podio-escalon').forEach(el => el.classList.add('podio-animado'));
  }, 120);
});

document.getElementById('btn-volver-jugar').onclick = () => {
  socket.emit('volverLobby', { codigo: salaActual });
  rescateDeadlineLocal = 0;
  rescateJugadorId = null;
  fantasmaActivaAnterior = false;
  ocultarModalRescate();
  if (estadoJuegoActual && estadoJuegoActual[socket.id]) {
    estadoJuegoActual[socket.id].isTrapped = false;
    estadoJuegoActual[socket.id].trappedUntil = 0;
  }
  const slotCofre = document.getElementById('cofre-ruleta-slot');
  if (slotCofre) slotCofre.classList.remove('visible');
  const trackCofre = document.getElementById('cofre-ruleta-track');
  if (trackCofre) { trackCofre.innerHTML = ''; trackCofre.style.transform = 'translateY(0px)'; }
  const estadoCofreTxt = document.getElementById('cofre-estado-texto');
  if (estadoCofreTxt) estadoCofreTxt.textContent = 'Listo para abrir';
  const btnAbrirCofre = document.getElementById('btn-abrir-cofre');
  if (btnAbrirCofre) {
    btnAbrirCofre.style.display = 'inline-block';
    btnAbrirCofre.disabled = false;
    btnAbrirCofre.textContent = 'ABRIR COFRE';
  }
  const otorgadaEl = document.getElementById('cofre-habilidad-otorgada');
  if (otorgadaEl) { otorgadaEl.textContent = ''; otorgadaEl.classList.remove('visible'); }
  mostrarView('lobby');
};

document.getElementById('btn-menu-principal').onclick = () => {
  socket.emit('volverMenu');
  resetEstadoClienteSala();
  mostrarView('menu');
};

socket.on('volverMenuConfirmado', () => {
  resetEstadoClienteSala();
  mostrarView('menu');
});

socket.on('jugadorDesconectado', (id) => {
  if (id && id !== socket.id && estadoJuegoActual[id]) {
    agregarNotificacion(`🚪 ${estadoJuegoActual[id].nombre || 'Un jugador'} abandonó la sala`);
  }
  delete estadoJuegoActual[id];
});

socket.on('jugadorAbandono', ({ id, nombre }) => {
  if (!id || id === socket.id) return;
  const nombreJugador = nombre || (estadoJuegoActual[id] && estadoJuegoActual[id].nombre) || 'Un jugador';
  agregarNotificacion(`🚪 ${nombreJugador} abandonó la sala`);
  delete estadoJuegoActual[id];
});

socket.on('personajeOcupado', (nombre) => {
  personajeSeleccionado = personajeSeleccionadoAnterior;
  if (personajeSeleccionado) {
    indiceCarruselLobby = Math.max(0, PERSONAJES.findIndex(p => p.nombre === personajeSeleccionado.nombre));
  } else {
    indiceCarruselLobby = 0;
  }
  renderizarCarruselLobby();
  actualizarTarjetaLocalLobby();
  actualizarEstadoBotonListo();
});

function mostrarToastPersonajeOcupado() {
  const el = document.getElementById('toast-personaje-ocupado');
  if (!el) return;
  el.style.display = 'flex';
  el.classList.remove('salida');
  clearTimeout(personajeOcupadoTimer);
  personajeOcupadoTimer = setTimeout(() => {
    el.classList.add('salida');
    setTimeout(() => { el.style.display = 'none'; el.classList.remove('salida'); }, 300);
  }, 3000);
}
