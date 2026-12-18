import bcrypt from 'bcryptjs';
import * as db from '../db';
import { ErrorValidacion, validarEntero, validarListaBlanca } from '../validacion';
import type { Rol, Usuario } from '../tipos';

export type UsuarioPublico = Omit<Usuario, 'password'>;

const SALT_ROUNDS = 12;
const ROLES_PERMITIDOS: readonly Rol[] = ['admin', 'barista', 'mozo', 'cliente'];
const CAMPOS_ACTUALIZABLES = new Set<string>(['username', 'password', 'rol', 'nombre']);

export async function buscarPorUsername(username: string): Promise<Usuario | null> {
  const { rows } = await db.query<Usuario>(
    'SELECT * FROM usuarios WHERE username = $1',
    [username],
  );
  return rows[0] || null;
}

export async function autenticar(username: string, password: string): Promise<Usuario | null> {
  const { rows } = await db.query<Usuario>(
    'SELECT * FROM usuarios WHERE username = $1',
    [username],
  );
  const usuario = rows[0];
  if (!usuario) return null;

  const coincide = await bcrypt.compare(password, usuario.password);
  return coincide ? usuario : null;
}

export async function listar(): Promise<Usuario[]> {
  const { rows } = await db.query<Usuario>('SELECT * FROM usuarios ORDER BY id');
  return rows;
}

export async function listarPublicos(): Promise<UsuarioPublico[]> {
  const { rows } = await db.query<UsuarioPublico>(
    'SELECT id, username, rol, nombre FROM usuarios ORDER BY id',
  );
  return rows;
}

export async function actualizar(
  id: number | string,
  cambios: Partial<Usuario>,
): Promise<Usuario | null> {
  const idValido = validarEntero(id, 1, 1_000_000_000, 'id', true);

  const campos: string[] = [];
  const valores: unknown[] = [];
  let i = 1;

  for (const [campo, valor] of Object.entries(cambios)) {
    if (valor === undefined) {
      continue;
    }

    if (!CAMPOS_ACTUALIZABLES.has(campo)) {
      throw new ErrorValidacion('Campo no permitido para actualización.');
    }

    if (campo === 'password') {
      if (typeof valor !== 'string' || valor.length === 0) {
        throw new ErrorValidacion('La contraseña no es válida.');
      }
      const hash = /^\$2[aby]\$\d{2}\$/.test(valor)
        ? valor
        : await bcrypt.hash(valor, SALT_ROUNDS);
      campos.push(`password = $${i}`);
      valores.push(hash);
    } else if (campo === 'rol') {
      if (typeof valor !== 'string') {
        throw new ErrorValidacion('El rol debe ser un texto válido.');
      }
      const rolValido = validarListaBlanca(valor, ROLES_PERMITIDOS, 'rol');
      campos.push(`rol = $${i}`);
      valores.push(rolValido);
    } else if (campo === 'username') {
      if (typeof valor !== 'string' || !valor.trim()) {
        throw new ErrorValidacion('El nombre de usuario no es válido.');
      }
      campos.push(`username = $${i}`);
      valores.push(valor.trim());
    } else if (campo === 'nombre') {
      if (typeof valor !== 'string' || !valor.trim()) {
        throw new ErrorValidacion('El nombre no es válido.');
      }
      campos.push(`nombre = $${i}`);
      valores.push(valor.trim());
    }
    i += 1;
  }

  if (campos.length === 0) return null;

  valores.push(idValido);
  const { rows } = await db.query<Usuario>(
    `UPDATE usuarios SET ${campos.join(', ')} WHERE id = $${i} RETURNING *`,
    valores,
  );
  return rows[0] || null;
}

export async function cambiarRol(
  id: number | string,
  rol: string,
): Promise<UsuarioPublico | null> {
  const idValido = validarEntero(id, 1, 1_000_000_000, 'id', true);
  const rolValido = validarListaBlanca(rol, ROLES_PERMITIDOS, 'rol');

  const { rows } = await db.query<UsuarioPublico>(
    'UPDATE usuarios SET rol = $1 WHERE id = $2 RETURNING id, username, rol, nombre',
    [rolValido, idValido],
  );
  return rows[0] || null;
}

export async function cambiarPassword(id: number, nuevaPassword: string): Promise<Usuario | null> {
  const idValido = validarEntero(id, 1, 1_000_000_000, 'id', true);
  if (typeof nuevaPassword !== 'string' || nuevaPassword.length === 0) {
    throw new ErrorValidacion('La contraseña no es válida.');
  }

  const hash = await bcrypt.hash(nuevaPassword, SALT_ROUNDS);
  const { rows } = await db.query<Usuario>(
    'UPDATE usuarios SET password = $1 WHERE id = $2 RETURNING *',
    [hash, idValido],
  );
  return rows[0] || null;
}