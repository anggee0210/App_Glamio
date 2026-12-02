// =====================================================================
// CITAS entre la clienta y la profesional (02/12)
//
//  GET  /api/citas/ocupadas?profesional=ID&dia=AAAA-MM-DD → horas ya cogidas ese día
//  POST /api/citas            → la CLIENTA pide cita {profesional_id, servicio_id, dia, hora}
//  GET  /api/citas/mias       → clienta: las que ha pedido · profesional: las que le han pedido
//  PUT  /api/citas/:id/estado → {estado}: la profesional confirma o cancela; la clienta solo cancela
//
// La cita se pide desde el perfil de la profesional y llega a «Mi agenda» de ESA profesional.
// No hay pago (se paga en el salón). La administradora no ve las citas (decisión del 01/12).
// =====================================================================
const express = require('express');
const pool = require('../db/pool');
const { requierePerfil } = require('../middleware/auth');
const { esId } = require('../middleware/permisos');
const { tieneCursoDePago, leerNegocio } = require('./profesionales');
const router = express.Router();

// Horario de las citas (el mismo que enseña el simulador) y cuántos días por delante se puede pedir
const HORAS = ['10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30'];
const DIAS_POR_DELANTE = 14;

// Fecha local '2026-12-02' (no UTC: si no, de noche saldría el día equivocado)
const claveDia = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Comprueba día y hora. Devuelve el texto del error o null si están bien.
function errorDiaHora(dia, hora) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dia || ''))) return 'Elige el día de la cita';
  const fecha = new Date(dia + 'T12:00:00');
  if (isNaN(fecha) || claveDia(fecha) !== dia) return 'El día no es válido';
  if (fecha.getDay() === 0) return 'Los domingos no se dan citas';
  const hoy = new Date();
  const ultimo = new Date(); ultimo.setDate(ultimo.getDate() + DIAS_POR_DELANTE);
  if (dia < claveDia(hoy) || dia > claveDia(ultimo)) return `Solo se puede pedir cita para los próximos ${DIAS_POR_DELANTE} días`;
  if (!HORAS.includes(hora)) return 'Elige una de las horas disponibles';
  // Hoy, solo las horas que todavía no han pasado
  const ahora = `${String(hoy.getHours()).padStart(2, '0')}:${String(hoy.getMinutes()).padStart(2, '0')}`;
  if (dia === claveDia(hoy) && hora <= ahora) return 'Esa hora ya ha pasado';
  return null;
}

// ¿Esta profesional puede recibir citas? La misma regla que el directorio: cuenta activa,
// «Mi negocio» rellenado y al menos un curso de pago terminado.
async function profesionalVisible(id) {
  const { rows } = await pool.query(
    `SELECT 1 FROM usuarias WHERE id = $1 AND perfil = 'profesional'
       AND bloqueada_en IS NULL AND email_verificado_en IS NOT NULL`, [id]);
  return rows.length > 0 && !!(await leerNegocio(id)) && (await tieneCursoDePago(id));
}

// Columnas que devuelven las listas (hora como '10:30' y día como '2026-12-02')
const COLUMNAS = `c.id, c.servicio_nombre AS servicio, c.minutos, c.precio, to_char(c.dia, 'YYYY-MM-DD') AS dia,
  to_char(c.hora, 'HH24:MI') AS hora, c.estado, c.creada_en`;

// GET /api/citas/ocupadas → las horas que ya no se pueden coger (para tacharlas en el perfil)
router.get('/ocupadas', requierePerfil('clienta', 'profesional'), async (req, res, next) => {
  try {
    const profesional = req.query.profesional;
    const dia = String(req.query.dia || '');
    if (!esId(profesional) || !/^\d{4}-\d{2}-\d{2}$/.test(dia)) return res.status(400).json({ error: 'Faltan la profesional o el día' });
    const { rows } = await pool.query(
      `SELECT to_char(hora, 'HH24:MI') AS hora FROM citas
       WHERE profesional_id = $1 AND dia = $2 AND estado <> 'cancelada'`, [Number(profesional), dia]);
    res.json(rows.map(r => r.hora));
  } catch (err) { next(err); }
});

// POST /api/citas → la clienta pide la cita
router.post('/', requierePerfil('clienta'), async (req, res, next) => {
  try {
    const { profesional_id, servicio_id, dia, hora } = req.body || {};
    if (!esId(profesional_id) || !esId(servicio_id)) return res.status(400).json({ error: 'Elige la profesional y el servicio' });
    const error = errorDiaHora(dia, hora);
    if (error) return res.status(400).json({ error });
    if (!(await profesionalVisible(Number(profesional_id)))) return res.status(404).json({ error: 'Esa profesional no recibe citas en GLAMIO' });

    // El servicio tiene que ser SUYO y de su carta (los que marcó «Mostrar en mi perfil»)
    const servicio = (await pool.query(
      `SELECT id, nombre, minutos, COALESCE(precio_sugerido, 0) AS precio FROM servicios
       WHERE id = $1 AND usuaria_id = $2 AND publico = TRUE`, [Number(servicio_id), Number(profesional_id)])).rows[0];
    if (!servicio) return res.status(400).json({ error: 'Ese servicio no está en su carta' });

    const { rows } = await pool.query(
      `INSERT INTO citas (clienta_id, profesional_id, servicio_id, servicio_nombre, minutos, precio, dia, hora)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [req.session.usuaria.id, Number(profesional_id), servicio.id, servicio.nombre, servicio.minutos, servicio.precio, dia, hora]);
    res.status(201).json({ id: rows[0].id });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Esa hora acaba de cogerla otra persona. Elige otra.' });
    if (err.code === 'P0001') return res.status(403).json({ error: err.message }); // trigger
    next(err);
  }
});

// GET /api/citas/mias → cada una ve SOLO las suyas, con el nombre de la otra persona
router.get('/mias', requierePerfil('clienta', 'profesional'), async (req, res, next) => {
  try {
    const esClienta = req.session.usuaria.perfil === 'clienta';
    const { rows } = await pool.query(
      `SELECT ${COLUMNAS}, otra.id AS persona_id, otra.nombre AS persona
       FROM citas c JOIN usuarias otra ON otra.id = ${esClienta ? 'c.profesional_id' : 'c.clienta_id'}
       WHERE ${esClienta ? 'c.clienta_id' : 'c.profesional_id'} = $1
       ORDER BY c.dia, c.hora`, [req.session.usuaria.id]);
    res.json(rows);
  } catch (err) { next(err); }
});

// PUT /api/citas/:id/estado → la profesional confirma o cancela; la clienta solo puede cancelar
router.put('/:id/estado', requierePerfil('clienta', 'profesional'), async (req, res, next) => {
  try {
    if (!esId(req.params.id)) return res.status(400).json({ error: 'Cita no válida' });
    const estado = (req.body || {}).estado;
    const esClienta = req.session.usuaria.perfil === 'clienta';
    const permitidos = esClienta ? ['cancelada'] : ['confirmada', 'cancelada', 'pendiente'];
    if (!permitidos.includes(estado)) return res.status(400).json({ error: 'Ese cambio no está permitido' });

    const { rows } = await pool.query(
      `UPDATE citas SET estado = $1
       WHERE id = $2 AND ${esClienta ? 'clienta_id' : 'profesional_id'} = $3
       RETURNING ${COLUMNAS.replace(/c\./g, '')}`, [estado, Number(req.params.id), req.session.usuaria.id]);
    // Si no es suya, el mismo 404 que si no existe (no se dice si existe la de otra)
    if (!rows[0]) return res.status(404).json({ error: 'Cita no encontrada' });
    res.json(rows[0]);
  } catch (err) {
    // Recuperar una cancelada cuya hora ya ha cogido otra clienta
    if (err.code === '23505') return res.status(409).json({ error: 'Esa hora ya la tiene otra cita' });
    next(err);
  }
});

module.exports = router;
module.exports.HORAS = HORAS;
