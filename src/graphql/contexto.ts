import type { Request, Response } from 'express';
import { obtenerSesion } from '../middleware/sesion';
import type { UsuarioSesion } from '../tipos';
import { crearLoaders, type Loaders } from './loaders';

export type RolSesion = 'ADMIN' | 'BARISTA' | 'MOZO' | 'CLIENTE';

export interface UsuarioSesion {
  id: string;
  usuario: string;
  rol: RolSesion;
}

export interface GraphqlContext {
  req: Request;
  res?: Response;
  usuario: UsuarioSesion | null;
  loaders: Loaders;
}

export async function crearContexto({
  req,
  res,
}: {
  req: Request;
  res?: Response;
}): Promise<GraphqlContext> {
  const sesion = obtenerSesion(req);
  const usuario = sesion ? sesion.usuario : null;

  if (sesion) {
    req.usuario = sesion.usuario;
    req.sesion = sesion;
  } else {
    delete req.usuario;
    delete req.sesion;
  }

  return {
    req,
    res,
    usuario,
    loaders: crearLoaders(),
  };
}