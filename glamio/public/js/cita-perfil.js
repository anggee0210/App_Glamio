// =====================================================================
// SIMULADOR · Pedir cita desde el PERFIL de una profesional (02/12)
// Vista previa de la fase 2: no hay pago (se paga en el salón) ni correos.
// La cita SÍ se guarda en el servidor (POST /api/citas) para que le llegue a
// ESA profesional: la ve en Notificaciones y en «Mi agenda», aunque esté en
// otro ordenador. La clienta la ve en su perfil → «Mis citas».
// Los servicios, la duración y el precio son los REALES de la profesional
// (los que marcó «Mostrar en mi perfil» en su calculadora).
// Necesita: /js/api.js (api, esc) y /simuladores/datos-simulador.js (HORAS, claveDia, euros...).
// =====================================================================

const DIAS_CITA_PERFIL = 14; // se puede reservar en los próximos 14 días (sin domingos)

// Pinta la ventana y la abre.
//   pro:         el perfil que devuelve /api/perfil/:id (id, nombre, servicios)
//   vistaPrevia: true cuando la profesional mira su propio perfil (ve la ventana pero no reserva)
function abrirCitaPerfil(pro, vistaPrevia) {
  const eleccion = { servicio: null, dia: null, hora: null };
  let hecha = null;   // la cita recién pedida (para enseñar el mensaje final)
  let error = '';
  let ocupadas = [];  // horas ya cogidas ese día (las da el servidor)
  let enviando = false;

  // Próximos días laborables (lunes a sábado)
  function proximosDias() {
    const dias = [];
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    while (dias.length < DIAS_CITA_PERFIL) {
      if (d.getDay() !== 0) dias.push(claveDia(d));
      d.setDate(d.getDate() + 1);
    }
    return dias;
  }

  // Una hora no se puede coger si ya tiene cita (servidor) o si es de hoy y ya ha pasado
  function horaOcupada(dia, hora) {
    if (ocupadas.includes(hora)) return true;
    const ahora = new Date();
    return dia === claveDia(ahora) && hora <= ahora.toTimeString().slice(0, 5);
  }

  // Pide al servidor las horas cogidas del día elegido y vuelve a pintar
  async function cargarOcupadas() {
    try { ocupadas = await api(`/api/citas/ocupadas?profesional=${pro.id}&dia=${eleccion.dia}`); }
    catch { ocupadas = []; }
    pintarTodo();
  }

  // ---------- La ventana ----------
  const ventana = document.createElement('div');
  ventana.className = 'ventana-pro cita-perfil';
  ventana.setAttribute('role', 'dialog');
  ventana.setAttribute('aria-modal', 'true');
  ventana.innerHTML = `
    <div class="ventana-pro-caja">
      <div class="ventana-pro-cabeza">
        <p class="ventana-pro-paso">${vistaPrevia ? 'Vista previa · así reservan tus clientas' : 'Simulador · Fase 2'}</p>
        <h2>Pedir cita con ${esc(pro.nombre)}</h2>
      </div>
      <div class="ventana-pro-cuerpo cita-perfil-cuerpo">
        <div class="cita-perfil-pasos">
          <section class="sim-paso"><h2><span>1</span> Servicio</h2><div class="sim-servicios" id="cp-servicios"></div></section>
          <section class="sim-paso"><h2><span>2</span> Día</h2><div class="sim-dias" id="cp-dias"></div></section>
          <section class="sim-paso"><h2><span>3</span> Hora</h2><div class="sim-horas" id="cp-horas"></div></section>
        </div>
        <aside class="sim-caja cita-perfil-resumen" id="cp-resumen"></aside>
      </div>
      <div class="ventana-pro-pie">
        <p class="sim-nota">Es un simulador: no se paga nada por la app. La profesional recibe la cita en sus Notificaciones y en «Mi agenda».</p>
        <div class="ventana-pro-botones">
          <button type="button" class="boton secundario" id="cp-cerrar">Cerrar</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(ventana);
  document.body.classList.add('con-ventana');

  function cerrar() {
    ventana.remove();
    document.body.classList.remove('con-ventana');
    document.removeEventListener('keydown', alPulsarTecla);
  }
  const alPulsarTecla = (e) => { if (e.key === 'Escape') cerrar(); };
  document.addEventListener('keydown', alPulsarTecla);
  ventana.querySelector('#cp-cerrar').onclick = cerrar;
  ventana.onclick = (e) => { if (e.target === ventana) cerrar(); }; // clic en el fondo oscuro

  // ---------- Pasos ----------
  function pintarServicios() {
    const caja = ventana.querySelector('#cp-servicios');
    caja.innerHTML = pro.servicios.map(s => `
      <button type="button" class="sim-opcion sim-servicio ${eleccion.servicio === s.id ? 'elegida' : ''}" data-id="${s.id}">
        <span><b>${esc(s.nombre)}</b><small>${duracion(s.minutos)}</small></span>
        <span class="catalogo-precio">${euros(s.precio_sugerido)}</span>
      </button>`).join('');
    caja.querySelectorAll('button').forEach(b => b.onclick = () => { eleccion.servicio = Number(b.dataset.id); hecha = null; pintarTodo(); });
  }

  function pintarDias() {
    const dias = proximosDias();
    if (!eleccion.dia) eleccion.dia = dias[0];
    const caja = ventana.querySelector('#cp-dias');
    caja.innerHTML = dias.map(iso => {
      const d = new Date(iso + 'T12:00:00');
      return `<button type="button" class="sim-dia ${eleccion.dia === iso ? 'elegida' : ''}" data-dia="${iso}">
        <small>${d.toLocaleDateString('es-ES', { weekday: 'short' })}</small><b>${d.getDate()}</b>
        <small>${d.toLocaleDateString('es-ES', { month: 'short' })}</small></button>`;
    }).join('');
    caja.querySelectorAll('button').forEach(b => b.onclick = () => { eleccion.dia = b.dataset.dia; eleccion.hora = null; hecha = null; error = ''; cargarOcupadas(); });
  }

  function pintarHoras() {
    const caja = ventana.querySelector('#cp-horas');
    caja.innerHTML = HORAS.map(h => {
      const ocupada = horaOcupada(eleccion.dia, h);
      return `<button type="button" class="sim-hora ${eleccion.hora === h ? 'elegida' : ''}" data-hora="${h}" ${ocupada ? 'disabled title="Ocupada"' : ''}>${h}</button>`;
    }).join('') + '<p class="sim-nota">Las horas tachadas están ocupadas.</p>';
    caja.querySelectorAll('.sim-hora:not([disabled])').forEach(b => b.onclick = () => { eleccion.hora = b.dataset.hora; hecha = null; pintarTodo(); });
  }

  // ---------- Resumen y confirmar ----------
  function pintarResumen() {
    const s = pro.servicios.find(x => x.id === eleccion.servicio);
    const lista = !!(s && eleccion.hora);
    const caja = ventana.querySelector('#cp-resumen');
    caja.innerHTML = `
      <h2 class="sim-carrito-titulo">Tu cita</h2>
      ${hecha ? `<p class="sim-ok">✓ Cita pedida el ${textoDia(hecha.dia)} a las ${hecha.hora}. ${esc(pro.nombre)} la confirmará.
        La tienes en <a href="/simuladores/citas.html">Mis citas</a>.</p>` : ''}
      ${error ? `<p class="mensaje error">${esc(error)}</p>` : ''}
      <dl class="sim-datos">
        <div><dt>Profesional</dt><dd>${esc(pro.nombre)}</dd></div>
        <div><dt>Servicio</dt><dd>${s ? esc(s.nombre) + ` <small>(${duracion(s.minutos)})</small>` : '—'}</dd></div>
        <div><dt>Día</dt><dd>${eleccion.dia ? textoDia(eleccion.dia) : '—'}</dd></div>
        <div><dt>Hora</dt><dd>${eleccion.hora || '—'}</dd></div>
      </dl>
      <p class="sim-total"><span>Precio</span><b>${s ? euros(s.precio_sugerido) : '—'}</b></p>
      <button type="button" class="boton sim-pagar" id="cp-confirmar" ${lista && !vistaPrevia && !enviando ? '' : 'disabled'}>Pedir cita</button>
      <p class="sim-nota">${vistaPrevia
        ? 'Es tu propio perfil: puedes probar los pasos, pero solo una clienta puede confirmar la cita.'
        : 'Se paga en el salón. Tras la cita te llegaría el enlace para reseñar a la profesional.'}</p>`;
    const boton = caja.querySelector('#cp-confirmar');
    boton.onclick = async () => {
      enviando = true; error = ''; pintarResumen(); // evita el doble clic
      try {
        await api('/api/citas', { method: 'POST',
          body: { profesional_id: pro.id, servicio_id: s.id, dia: eleccion.dia, hora: eleccion.hora } });
        hecha = { dia: eleccion.dia, hora: eleccion.hora };
        eleccion.hora = null; // esa hora ya sale ocupada
      } catch (err) { error = err.message; } // p. ej. 409: otra clienta la ha cogido justo antes
      enviando = false;
      cargarOcupadas();
    };
  }

  function pintarTodo() { pintarServicios(); pintarDias(); pintarHoras(); pintarResumen(); }
  pintarTodo();
  cargarOcupadas();
  ventana.querySelector('#cp-cerrar').focus();
}
