// Fase 2 · Perfil público de quien hace los trabajos (alumna y profesional)
// Lo puede ver CUALQUIERA, también sin cuenta (decisión del 18/11), así que aquí solo
// salen datos públicos: nombre, insignia, cursos terminados, trabajos y los servicios
// que ella marcó como públicos. Nunca el email ni el desglose de costes.
const express = require('express');
const pool = require('../db/pool');
const { esId } = require('../middleware/permisos');
const { leerNegocio, tieneCursoDePago } = require('./profesionales'); // «Mi negocio» (25/11)
const { requierePerfil } = require('../middleware/auth');
const { subir, rutaPublica, borrarArchivo, rechazar } = require('../middleware/subidas');
const router = express.Router();

// Foto de perfil (01/12): un retrato no necesita más (multer admite hasta 50 MB por los vídeos)
const MAX_FOTO_PERFIL = 5 * 1024 * 1024;

// Perfiles que tienen página pública (la clienta y la administradora no publican trabajos)
const CON_PERFIL = ['alumna', 'profesional'];
// Igual que en el muro (routes/trabajos.js): quien estudia o trabaja en GLAMIO ve todas las fotos;
// la clienta y quien no tiene cuenta, solo las que tienen permiso de su autora.
const VEN_TODO_EL_MURO = ['alumna', 'profesional', 'administradora'];

// -----------------------------------------
// FOTO DE PERFIL (01/12): la pone o la quita ella misma desde su perfil.
// Solo quien tiene perfil público (alumna y profesional). Va en usuarias.foto.
// -----------------------------------------

// PUT /api/perfil/mi-foto  (campo "foto": una imagen)
router.put('/mi-foto', requierePerfil(...CON_PERFIL), subir.single('foto'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Elige una foto' });
    if (!req.file.mimetype.startsWith('image/')) return rechazar(req, res, 400, 'La foto de perfil tiene que ser una imagen');
    if (req.file.size > MAX_FOTO_PERFIL) return rechazar(req, res, 400, 'La foto es demasiado grande (máximo 5 MB)');

    const nueva = rutaPublica(req.file);
    // Guardamos la nueva y borramos el archivo de la anterior, para no dejar fotos sueltas
    const antes = (await pool.query('SELECT foto FROM usuarias WHERE id = $1', [req.session.usuaria.id])).rows[0];
    await pool.query('UPDATE usuarias SET foto = $1 WHERE id = $2', [nueva, req.session.usuaria.id]);
    if (antes && antes.foto) borrarArchivo(antes.foto);
    res.json({ foto: nueva });
  } catch (err) {
    borrarArchivo(rutaPublica(req.file)); // si falla la BD, que no quede el archivo suelto
    next(err);
  }
});

// DELETE /api/perfil/mi-foto  → vuelve a salir el círculo con la inicial
router.delete('/mi-foto', requierePerfil(...CON_PERFIL), async (req, res, next) => {
  try {
    const antes = (await pool.query('SELECT foto FROM usuarias WHERE id = $1', [req.session.usuaria.id])).rows[0];
    await pool.query('UPDATE usuarias SET foto = NULL WHERE id = $1', [req.session.usuaria.id]);
    if (antes && antes.foto) borrarArchivo(antes.foto);
    res.json({ foto: null });
  } catch (err) { next(err); }
});

// GET /api/perfil/:id
router.get('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    // Mismo mensaje si el id es raro, si no existe o si es una clienta/administradora:
    // así no se puede averiguar qué cuentas existen.
    const noExiste = () => res.status(404).json({ error: 'Este perfil no existe' });
    if (!esId(id)) return noExiste();

    const persona = (await pool.query(
      'SELECT id, nombre, perfil, foto, creada_en FROM usuarias WHERE id = $1', [id])).rows[0];
    if (!persona || !CON_PERFIL.includes(persona.perfil)) return noExiste();

    // Cursos terminados en GLAMIO (lo mismo que dice su certificado)
    const cursos = (await pool.query(
      `SELECT c.id, c.titulo, cat.nombre AS categoria, cat.icono, i.terminado_en
       FROM inscripciones i
       JOIN cursos c ON c.id = i.curso_id
       LEFT JOIN categorias cat ON cat.id = c.categoria_id
       WHERE i.usuaria_id = $1 AND i.terminado = TRUE
       ORDER BY i.terminado_en DESC NULLS LAST`, [id])).rows;

    // Trabajos: nunca los reportados; y la regla del permiso según quién mira
    const quienMira = req.session.usuaria ? req.session.usuaria.perfil : null;
    const soloConPermiso = !VEN_TODO_EL_MURO.includes(quienMira);
    const trabajos = (await pool.query(
      `SELECT t.id, t.foto, t.descripcion, t.fecha, t.permiso_mi_estilo, c.titulo AS curso
       FROM trabajos t LEFT JOIN cursos c ON c.id = t.curso_id
       WHERE t.usuaria_id = $1 AND t.oculto = FALSE
         ${soloConPermiso ? 'AND t.permiso_mi_estilo = TRUE' : ''}
       ORDER BY t.fecha DESC`, [id])).rows;

    // Servicios: solo los que ella marcó como públicos, y sin los costes de materiales
    const servicios = (await pool.query(
      `SELECT s.id, s.nombre, s.minutos, s.precio_sugerido, cat.nombre AS categoria, cat.icono
       FROM servicios s LEFT JOIN categorias cat ON cat.id = s.categoria_id
       WHERE s.usuaria_id = $1 AND s.publico = TRUE
       ORDER BY s.nombre`, [id])).rows;

    // Profesional: su «Mi negocio» (ciudad, zona, especialidades…). Nunca sus datos personales.
    // Regla (02/12): solo se enseña si ha terminado al menos un curso DE PAGO en GLAMIO.
    const certificada = cursos.length > 0; // la insignia «certificada»: cualquier curso terminado
    const cursoDePago = persona.perfil === 'profesional' ? await tieneCursoDePago(id) : false;
    const negocio = cursoDePago ? await leerNegocio(id) : null;

    // Insignia: "certificada" solo si de verdad ha terminado algún curso
    const nombrePerfil = persona.perfil === 'profesional' ? 'Profesional' : 'Alumna';
    res.json({
      id: persona.id,
      nombre: persona.nombre,
      perfil: persona.perfil,
      foto: persona.foto, // foto de perfil (01/12); null = círculo con la inicial
      insignia: certificada ? `${nombrePerfil} certificada` : nombrePerfil,
      certificada,
      curso_de_pago: cursoDePago, // profesional: ¿ya puede enseñar su negocio?
      miembro_desde: persona.creada_en,
      cursos, trabajos, servicios, negocio
    });
  } catch (err) { next(err); }
});

module.exports = router;
