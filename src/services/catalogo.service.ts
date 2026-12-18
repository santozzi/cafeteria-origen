import * as db from '../db';
import { calcularPrecio } from '../catalogo';
import { ErrorValidacion, validarEntero } from '../validacion';
import type { DatosProducto, Producto, ProductoConPrecio } from '../tipos';

export interface FiltrosCatalogo {
  tipo?: string;
  variedad?: string;
  q?: string;
}

export type DatosProductoEntrada = Partial<DatosProducto> & { activo?: boolean };

type Id = number | string;

const TIPOS_PERMITIDOS = new Set<string>(['espresso', 'filtrado', 'pasteleria']);
const VARIEDADES_PERMITIDAS = new Set<string>(['Brasil', 'Colombia', 'Etiopía']);

function validarNumeroNoNegativo(valor: unknown, campo: string): void {
  if (valor === undefined || valor === null) {
    return;
  }
  if (typeof valor === 'boolean' || (typeof valor === 'string' && valor.trim() === '')) {
    throw new ErrorValidacion(`El campo "${campo}" debe ser un número mayor o igual a 0.`);
  }
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero < 0) {
    throw new ErrorValidacion(`El campo "${campo}" debe ser un número mayor o igual a 0.`);
  }
}

function validarDatosProducto(datos: DatosProductoEntrada): void {
  if (typeof datos.nombre !== 'string' || !datos.nombre.trim()) {
    throw new ErrorValidacion('El nombre del producto es obligatorio.');
  }
  if (typeof datos.tipo !== 'string' || !TIPOS_PERMITIDOS.has(datos.tipo)) {
    throw new ErrorValidacion('El tipo de producto no es válido.');
  }
  const variedad: unknown = datos.variedad;
  if (variedad !== undefined && variedad !== null && variedad !== '') {
    if (typeof variedad !== 'string' || !VARIEDADES_PERMITIDAS.has(variedad)) {
      throw new ErrorValidacion('La variedad de café no es válida.');
    }
  }
  validarNumeroNoNegativo(datos.gramos, 'gramos');
  validarNumeroNoNegativo(datos.precio_base, 'precio_base');
  validarNumeroNoNegativo(datos.precio_por_gramo, 'precio_por_gramo');
}

export async function listar(filtros: FiltrosCatalogo = {}): Promise<ProductoConPrecio[]> {
  const { tipo, variedad, q } = filtros;

  const condiciones: string[] = ['activo = true'];
  const valores: unknown[] = [];
  let idx = 1;

  if (tipo) {
    condiciones.push(`tipo = $${idx}`);
    valores.push(tipo);
    idx += 1;
  }

  if (variedad) {
    condiciones.push(`variedad = $${idx}`);
    valores.push(variedad);
    idx += 1;
  }

  if (q) {
    const patron = `%${q}%`;
    condiciones.push(`(nombre ILIKE $${idx} OR descripcion ILIKE $${idx})`);
    valores.push(patron);
    idx += 1;
  }

  const sql = `SELECT * FROM productos WHERE ${condiciones.join(' AND ')} ORDER BY tipo, variedad NULLS FIRST, id`;
  const { rows } = await db.query<Producto>(sql, valores);

  return rows.map((p) => ({ ...p, precio: calcularPrecio(p) }));
}

export async function obtener(id: Id): Promise<ProductoConPrecio | null> {
  const idValido = validarEntero(id, 1, 1_000_000_000, 'id', true);
  const { rows } = await db.query<Producto>(
    'SELECT * FROM productos WHERE id = $1',
    [idValido],
  );
  if (!rows[0]) return null;
  return { ...rows[0], precio: calcularPrecio(rows[0]) };
}

export async function obtenerPorIds(ids: Id[]): Promise<ProductoConPrecio[]> {
  const idsValidos: number[] = [];
  const vistos = new Set<number>();

  for (const id of ids) {
    try {
      const idValido = validarEntero(id, 1, 1_000_000_000, 'id', true);
      if (!vistos.has(idValido)) {
        vistos.add(idValido);
        idsValidos.push(idValido);
      }
    } catch {
      continue;
    }
  }

  if (idsValidos.length === 0) {
    return [];
  }

  const { rows } = await db.query<Producto>(
    'SELECT * FROM productos WHERE id = ANY($1::int[])',
    [idsValidos],
  );
  return rows.map((p) => ({ ...p, precio: calcularPrecio(p) }));
}

export async function crear(datos: DatosProductoEntrada): Promise<Producto> {
  validarDatosProducto(datos);

  const { rows } = await db.query<Producto>(
    `INSERT INTO productos (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      datos.nombre?.trim(),
      datos.tipo,
      datos.variedad || null,
      datos.tamano || null,
      datos.gramos ?? null,
      datos.precio_base ?? 0,
      datos.precio_por_gramo ?? 0,
      datos.descripcion || '',
    ],
  );
  return rows[0];
}

export async function actualizar(id: Id, datos: DatosProductoEntrada): Promise<Producto | null> {
  const idValido = validarEntero(id, 1, 1_000_000_000, 'id', true);
  validarDatosProducto(datos);

  const { rows } = await db.query<Producto>(
    `UPDATE productos
        SET nombre = $1, tipo = $2, variedad = $3, tamano = $4, gramos = $5,
            precio_base = $6, precio_por_gramo = $7, descripcion = $8, activo = $9
      WHERE id = $10
      RETURNING *`,
    [
      datos.nombre?.trim(),
      datos.tipo,
      datos.variedad || null,
      datos.tamano || null,
      datos.gramos ?? null,
      datos.precio_base ?? 0,
      datos.precio_por_gramo ?? 0,
      datos.descripcion || '',
      datos.activo !== false,
      idValido,
    ],
  );
  return rows[0] || null;
}

export async function eliminar(id: Id): Promise<Producto | null> {
  const idValido = validarEntero(id, 1, 1_000_000_000, 'id', true);
  const { rows } = await db.query<Producto>(
    'UPDATE productos SET activo = false WHERE id = $1 RETURNING *',
    [idValido],
  );
  return rows[0] || null;
}

export async function variedades(): Promise<string[]> {
  const { rows } = await db.query<{ variedad: string }>(
    'SELECT DISTINCT variedad FROM productos WHERE variedad IS NOT NULL ORDER BY variedad',
  );
  return rows.map((r) => r.variedad);
}