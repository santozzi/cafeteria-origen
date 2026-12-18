import { Rol, type Resolvers } from '../generated/types';

const ROLES_VALIDOS = new Set<string>(Object.values(Rol));

function normalizarRol(rol: string): Rol | null {
  const upper = rol.trim().toUpperCase();
  return ROLES_VALIDOS.has(upper) ? (upper as Rol) : null;
}

export const usuarioResolvers: Resolvers = {
  Query: {
    yo: (_parent, _args, ctx) => {
      if (!ctx.usuario) return null;
      const rolValido = normalizarRol(ctx.usuario.rol);
      if (!rolValido) return null;

      return {
        id: String(ctx.usuario.id),
        usuario: ctx.usuario.usuario,
        rol: rolValido,
      };
    },
  },
};