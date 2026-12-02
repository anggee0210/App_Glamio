-- =====================================================================
-- CITAS entre la clienta y la profesional (02/12) — se puede ejecutar más de una vez, no borra nada.
--
-- La clienta pide la cita desde el PERFIL de la profesional (servicio, día y hora) y la
-- profesional la ve en «Mi agenda», donde la confirma o la cancela. No hay pago: se paga en el salón.
-- Del servicio se copian nombre, minutos y precio: así la cita no cambia aunque la profesional
-- cambie o borre después ese servicio en su calculadora.
-- Las mismas líneas están copiadas en schema.sql.
-- =====================================================================
CREATE TABLE IF NOT EXISTS citas (
  id              SERIAL PRIMARY KEY,
  clienta_id      INT NOT NULL REFERENCES usuarias(id) ON DELETE CASCADE,
  profesional_id  INT NOT NULL REFERENCES usuarias(id) ON DELETE CASCADE,
  servicio_id     INT REFERENCES servicios(id) ON DELETE SET NULL,
  servicio_nombre VARCHAR(100) NOT NULL,
  minutos         INT NOT NULL CHECK (minutos > 0),
  precio          NUMERIC(8,2) NOT NULL CHECK (precio >= 0),
  dia             DATE NOT NULL,
  hora            TIME NOT NULL,
  estado          VARCHAR(12) NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'confirmada', 'cancelada')),
  creada_en       TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Una profesional no puede tener dos citas a la misma hora (las canceladas dejan la hora libre)
CREATE UNIQUE INDEX IF NOT EXISTS una_cita_por_hora ON citas (profesional_id, dia, hora) WHERE estado <> 'cancelada';
CREATE INDEX IF NOT EXISTS citas_de_la_clienta ON citas (clienta_id);

-- Regla en la BD: quien pide es una CLIENTA y quien atiende es una PROFESIONAL
CREATE OR REPLACE FUNCTION comprobar_cita() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuarias WHERE id = NEW.clienta_id AND perfil = 'clienta') THEN
    RAISE EXCEPTION 'Solo las clientas pueden pedir cita';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM usuarias WHERE id = NEW.profesional_id AND perfil = 'profesional') THEN
    RAISE EXCEPTION 'La cita tiene que ser con una profesional';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS cita_clienta_y_profesional ON citas;
CREATE TRIGGER cita_clienta_y_profesional BEFORE INSERT ON citas
  FOR EACH ROW EXECUTE FUNCTION comprobar_cita();
