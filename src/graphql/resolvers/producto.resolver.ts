import type { Resolvers } from '../generated/types';
import * as catalogoServiceModule from '../../services/catalogo.service';

interface ServicioCatalogo {
  listar?: (filtro?: Record<string, unknown>) => Promise<unknown[]>;
}

function obtenerCatalogo(): ServicioCatalogo {
  const mod = catalogoServiceModule as unknown as {
    catalogoService?: ServicioCatalogo;
    default?: ServicioCatalogo;
  };
  return mod.catalogoService ?? mod.default ?? (catalogoServiceModule as unknown as ServicioCatalogo);
}

export const productoResolvers: Resolvers = {
  Query: {
    productos: async (_parent, args) => {
      const servicio = obtenerCatalogo();
      if (!servicio.listar) return [];
      const filtroArg = (args as { filtro?: Record<string, unknown> | null }).filtro ?? undefined;
      const rows = await servicio.listar(filtroArg);
      return rows.map((r) => {
        const obj = r as Record<string, unknown>;
        return {
          id: String(obj.id),
          tipo: String(obj.tipo ?? 'EXPRESO') as never,
          nombre: String(obj.nombre ?? ''),
          tamanio: obj.tamanio ? String(obj.tamanio) : null,
          gramosCafe:
            obj.gramosCafe !== undefined && obj.gramosCafe !== null
              ? Number(obj.gramosCafe)
              : null,
          variedad:
            obj.variedad && typeof obj.variedad === 'object'
              ? {
                  nombre: String((obj.variedad as Record<string, unknown>).nombre ?? ''),
                  descripcion: String((obj.variedad as Record<string, unknown>).descripcion ?? ''),
                }
              : null,
          precio: Number(obj.precio ?? 0),
        };
      });
    },

    producto: async (_parent, args, ctx) => {
      return ctx.loaders.productoPorId.load(String(args.id));
    },
  },
};