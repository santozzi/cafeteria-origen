import type { GraphqlContext } from '../contexto';
import * as catalogoServiceModule from '../../services/catalogo.service';
import * as pedidosServiceModule from '../../services/pedidos.service';

interface ServicioCatalogo {
  listar?: (args?: { disponible?: boolean }) => Promise<unknown[]>;
  obtenerTodos?: (args?: { disponible?: boolean }) => Promise<unknown[]>;
}

interface ServicioPedidos {
  obtenerPorId?: (id: string) => Promise<unknown>;
  buscarPorId?: (id: string) => Promise<unknown>;
}

function resolverServicio<T>(modulo: unknown, exportacionNombrada: string): T {
  const mod = modulo as Record<string, unknown> & { default?: T };
  const instancia = mod[exportacionNombrada] ?? mod.default ?? modulo;
  return instancia as T;
}

const catalogoService = resolverServicio<ServicioCatalogo>(
  catalogoServiceModule,
  'catalogoService'
);
const pedidosService = resolverServicio<ServicioPedidos>(
  pedidosServiceModule,
  'pedidosService'
);

export const baseResolvers = {
  Query: {
    productos: async (
      _parent: unknown,
      args: { disponible?: boolean }
    ) => {
      const listarProductos = catalogoService.listar ?? catalogoService.obtenerTodos;
      if (!listarProductos) return [];
      return listarProductos.call(catalogoService, args);
    },

    producto: async (
      _parent: unknown,
      args: { id: string },
      ctx: GraphqlContext
    ) => {
      return ctx.loaders.productoPorId.load(String(args.id));
    },

    pedido: async (
      _parent: unknown,
      args: { id: string }
    ) => {
      const buscarPedido = pedidosService.obtenerPorId ?? pedidosService.buscarPorId;
      if (!buscarPedido) return null;
      return buscarPedido.call(pedidosService, String(args.id));
    },

    yo: (
      _parent: unknown,
      _args: unknown,
      ctx: GraphqlContext
    ) => {
      return ctx.usuario;
    },
  },

  ItemPedido: {
    producto: async (
      parent: { productoId?: string | number; producto_id?: string | number },
      _args: unknown,
      ctx: GraphqlContext
    ) => {
      const rawId = parent.productoId ?? parent.producto_id;
      if (rawId === undefined || rawId === null) return null;
      return ctx.loaders.productoPorId.load(String(rawId));
    },
  },
};