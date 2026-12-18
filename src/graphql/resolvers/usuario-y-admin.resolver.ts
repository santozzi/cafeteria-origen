import { GraphQLError } from 'graphql';
import { z } from 'zod';
import type { Resolvers } from '../generated/types';
import { exigirRol } from './auth-helper';

const resenaSchema = z.object({
  texto: z.string().trim().min(1).max(500),
  puntaje: z.number().int().min(1).max(5),
});

const HOSTS_PERMITIDOS = new Set(['db', 'localhost', '127.0.0.1', 'postgres']);

export const usuarioYAdminResolvers: Resolvers = {
  Query: {
    yo: (_parent, _args, ctx) => {
      if (!ctx.usuario) return null;
      const sesion = ctx.usuario as { id: string; usuario: string; email?: string; rol: string };
      return {
        id: String(sesion.id),
        usuario: sesion.usuario,
        email: sesion.email ?? sesion.usuario,
        rol: sesion.rol as never,
      };
    },

    usuarios: (_parent, _args, ctx) => {
      exigirRol(ctx, ['ADMIN']);
      return [];
    },

    resenas: () => {
      return [];
    },

    reportePorOrigen: (_parent, _args, ctx) => {
      exigirRol(ctx, ['ADMIN']);
      return [];
    },
  },

  Mutation: {
    login: (_parent, args) => {
      if (!args.usuario.trim() || !args.contrasena) {
        throw new GraphQLError('Usuario o contraseña incorrectos', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      throw new GraphQLError('Usuario o contraseña incorrectos', {
        extensions: { code: 'UNAUTHENTICATED' },
      });
    },

    logout: () => true,

    crearResena: (_parent, args, ctx) => {
      exigirRol(ctx, ['CLIENTE', 'MOZO', 'BARISTA', 'ADMIN']);
      const parsed = resenaSchema.safeParse({ texto: args.texto, puntaje: args.puntaje });
      if (!parsed.success) {
        throw new GraphQLError('La reseña requiere un texto entre 1 y 500 caracteres y puntaje de 1 a 5', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }

      return {
        id: '1',
        autor: ctx.usuario?.usuario ?? 'anonimo',
        texto: parsed.data.texto,
        puntaje: parsed.data.puntaje,
        creadaEn: new Date().toISOString(),
      };
    },

    cambiarRol: (_parent, args, ctx) => {
      const admin = exigirRol(ctx, ['ADMIN']);
      if (!admin || String(args.usuarioId) === String(admin.id)) {
        throw new GraphQLError('No podés modificar tu propio rol', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }

      return {
        id: String(args.usuarioId),
        usuario: 'usuario',
        rol: args.rol as never,
      };
    },

    probarConexion: (_parent, args, ctx) => {
      exigirRol(ctx, ['ADMIN']);
      const hostLimpio = args.host.trim().toLowerCase();
      if (!HOSTS_PERMITIDOS.has(hostLimpio)) {
        throw new GraphQLError('Host no permitido para prueba de conexión', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }
      return true;
    },

    resetear: () => {
      if (process.env.NODE_ENV !== 'test') {
        throw new GraphQLError('Operación disponible solo en entorno de pruebas', {
          extensions: { code: 'FORBIDDEN' },
        });
      }
      return true;
    },

    sembrar: () => {
      if (process.env.NODE_ENV !== 'test') {
        throw new GraphQLError('Operación disponible solo en entorno de pruebas', {
          extensions: { code: 'FORBIDDEN' },
        });
      }
      return true;
    },
  },
};