// Pruebas del SIMULADOR de citas (02/12): la clienta pide cita desde el perfil de la profesional
// y la cita le llega a ESA profesional («Mi agenda»). Sin pago.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../../db/pool');
const { Sesion, nuevaUsuaria } = require('../ayudantes');

test.after(() => pool.end());

const idDe = async (s) => (await s.get('/api/auth/yo')).datos.id;

// Un día válido: el próximo día laborable a partir de pasado mañana (nunca domingo, nunca hoy)
function diaValido(masDias = 2) {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + masDias);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Una profesional VISIBLE (curso de pago terminado + negocio del registro) con un servicio en su carta
async function profesionalConCarta() {
  const sesion = await nuevaUsuaria('profesional');
  const id = await idDe(sesion);
  await pool.query(
    `INSERT INTO inscripciones (usuaria_id, curso_id, pagado, importe, terminado, terminado_en)
     SELECT $1, id, TRUE, precio, TRUE, NOW() FROM cursos WHERE precio > 0 ORDER BY id LIMIT 1`, [id]);
  const servicio = (await pool.query(
    `INSERT INTO servicios (usuaria_id, nombre, minutos, precio_hora, margen, precio_sugerido, publico)
     VALUES ($1, 'Manicura de prueba', 45, 20, 30, 25.50, TRUE) RETURNING id`, [id])).rows[0].id;
  return { sesion, id, servicio };
}

test('la clienta pide cita y le llega a la profesional elegida (y solo a ella)', async () => {
  const pro = await profesionalConCarta();
  const otraPro = await profesionalConCarta();
  const clienta = await nuevaUsuaria('clienta');
  const dia = diaValido();

  const res = await clienta.post('/api/citas', { profesional_id: pro.id, servicio_id: pro.servicio, dia, hora: '10:30' });
  assert.equal(res.estado, 201);

  // La profesional elegida la ve, con el nombre de la clienta, el servicio y el precio copiados
  const agenda = await pro.sesion.get('/api/citas/mias');
  assert.equal(agenda.datos.length, 1);
  assert.equal(agenda.datos[0].servicio, 'Manicura de prueba');
  assert.equal(agenda.datos[0].hora, '10:30');
  assert.equal(agenda.datos[0].dia, dia);
  assert.equal(Number(agenda.datos[0].precio), 25.5);
  assert.equal(agenda.datos[0].estado, 'pendiente');
  assert.equal(agenda.datos[0].persona, clienta.usuaria.nombre);

  // La otra profesional no la ve; la clienta la ve en «Mis citas»
  assert.equal((await otraPro.sesion.get('/api/citas/mias')).datos.length, 0);
  assert.equal((await clienta.get('/api/citas/mias')).datos.length, 1);

  // Esa hora sale ocupada
  const ocupadas = await clienta.get(`/api/citas/ocupadas?profesional=${pro.id}&dia=${dia}`);
  assert.deepEqual(ocupadas.datos, ['10:30']);
});

test('la misma hora no se puede coger dos veces → 409', async () => {
  const pro = await profesionalConCarta();
  const dia = diaValido(3);
  const cita = { profesional_id: pro.id, servicio_id: pro.servicio, dia, hora: '16:00' };
  assert.equal((await (await nuevaUsuaria('clienta')).post('/api/citas', cita)).estado, 201);
  assert.equal((await (await nuevaUsuaria('clienta')).post('/api/citas', cita)).estado, 409);
});

test('solo la clienta pide cita; sin sesión 401', async () => {
  const pro = await profesionalConCarta();
  const cita = { profesional_id: pro.id, servicio_id: pro.servicio, dia: diaValido(), hora: '11:00' };
  assert.equal((await new Sesion().post('/api/citas', cita)).estado, 401);
  assert.equal((await (await nuevaUsuaria('alumna')).post('/api/citas', cita)).estado, 403);
  assert.equal((await pro.sesion.post('/api/citas', cita)).estado, 403);
});

test('día, hora y servicio se comprueban en el servidor', async () => {
  const pro = await profesionalConCarta();
  const otra = await profesionalConCarta();
  const clienta = await nuevaUsuaria('clienta');
  const base = { profesional_id: pro.id, servicio_id: pro.servicio, dia: diaValido(), hora: '12:00' };
  // Domingo
  const d = new Date(); d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7));
  const domingo = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  assert.equal((await clienta.post('/api/citas', { ...base, dia: domingo })).estado, 400);
  assert.equal((await clienta.post('/api/citas', { ...base, dia: '2020-01-07' })).estado, 400); // pasado
  assert.equal((await clienta.post('/api/citas', { ...base, hora: '13:15' })).estado, 400);     // fuera del horario
  // Un servicio de OTRA profesional
  assert.equal((await clienta.post('/api/citas', { ...base, servicio_id: otra.servicio })).estado, 400);
});

test('una profesional sin curso de pago no recibe citas → 404', async () => {
  const sesion = await nuevaUsuaria('profesional');
  const id = await idDe(sesion);
  const servicio = (await pool.query(
    `INSERT INTO servicios (usuaria_id, nombre, minutos, precio_sugerido, publico) VALUES ($1, 'S', 30, 10, TRUE) RETURNING id`, [id])).rows[0].id;
  const res = await (await nuevaUsuaria('clienta')).post('/api/citas', { profesional_id: id, servicio_id: servicio, dia: diaValido(), hora: '10:00' });
  assert.equal(res.estado, 404);
});

test('la profesional confirma o cancela SUS citas; la clienta solo cancela', async () => {
  const pro = await profesionalConCarta();
  const otraPro = await profesionalConCarta();
  const clienta = await nuevaUsuaria('clienta');
  const { datos } = await clienta.post('/api/citas', { profesional_id: pro.id, servicio_id: pro.servicio, dia: diaValido(4), hora: '17:00' });

  assert.equal((await otraPro.sesion.put(`/api/citas/${datos.id}/estado`, { estado: 'confirmada' })).estado, 404); // no es suya
  assert.equal((await clienta.put(`/api/citas/${datos.id}/estado`, { estado: 'confirmada' })).estado, 400);       // la clienta no confirma
  const ok = await pro.sesion.put(`/api/citas/${datos.id}/estado`, { estado: 'confirmada' });
  assert.equal(ok.estado, 200);
  assert.equal(ok.datos.estado, 'confirmada');
  const cancelada = await clienta.put(`/api/citas/${datos.id}/estado`, { estado: 'cancelada' });
  assert.equal(cancelada.datos.estado, 'cancelada');
  // Cancelada → la hora vuelve a estar libre
  assert.deepEqual((await clienta.get(`/api/citas/ocupadas?profesional=${pro.id}&dia=${diaValido(4)}`)).datos, []);
});
